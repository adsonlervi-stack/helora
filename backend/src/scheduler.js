import { isMyAccount } from "./serverScope.js";
import {
  getDueScheduledMessages,
  markScheduledMessageSent,
  markScheduledMessageFailed,
  scheduledStillPending,
  talkedSince,
  updateScheduledRaw,
  insertScheduledRaw,
  createTask,
  addNote,
  updateConversation,
  logConversationEvent,
  markConversationUnread
} from "./config/db.js";
import { pushToUsers } from "./push.js";

// Nota interna agendada: o texto começa com esta marca (não vai para o cliente)
export const NOTE_MARK = "::nota::";
import { sendTextToConversation, sendMediaUrlToConversation } from "./messaging.js";
import { runAs } from "./whatsapp/sendGuard.js";

const CHECK_INTERVAL_MS = 60 * 1000; // checa a cada 1 minuto

/** Próxima data de uma mensagem recorrente (mesmo horário). */
export function nextOccurrence(row, from = new Date(row.send_at)) {
  const d = new Date(from);
  if (row.recurrence === "monthly") {
    const day = Math.min(28, Math.max(1, row.recur_day || d.getUTCDate()));
    d.setUTCMonth(d.getUTCMonth() + 1, day);
    return d;
  }
  if (row.recurrence === "interval") {
    d.setUTCDate(d.getUTCDate() + Math.max(1, row.recur_every_days || 15));
    return d;
  }
  return null;
}

/** Agenda o próximo ciclo de uma recorrente (anexo variável volta a ficar vazio). */
async function scheduleNext(row) {
  const next = nextOccurrence(row);
  if (!next) return;
  const copy = {
    account_id: row.account_id,
    conversation_id: row.conversation_id,
    text: row.text,
    send_at: next.toISOString(),
    created_by: row.created_by,
    created_by_id: row.created_by_id,
    sign: row.sign,
    recurrence: row.recurrence,
    recur_day: row.recur_day,
    recur_every_days: row.recur_every_days,
    needs_attachment: row.needs_attachment
  };
  if (!row.needs_attachment && row.media_url) {
    copy.media_url = row.media_url;
    copy.media_type = row.media_type;
    copy.file_name = row.file_name;
  }
  await insertScheduledRaw(copy);
}

// Uma rodada pode passar de 1 minuto (há 8 a 20 s entre um envio e outro no mesmo número). Sem esta trava,
// a rodada seguinte pegava as mesmas mensagens ainda na fila e mandava duas vezes.
let running = false, again = false;
const doneIds = new Set(); // já saiu para o cliente, mesmo que gravar "enviada" no banco tenha falhado
const retryAt = new Map(); // id -> quando tentar de novo (send_at fica como está: a tela e a recorrência usam ele)
const HOUR = 3600e3;
const OFFLINE = /connection closed|connection lost|connection failure|desconectad|não está conectado|stream errored/i;
const WAIT_CODES = ["off_hours", "just_connected", "daily_limit", "cold_limit", "paused", "hour_limit"];

async function dispatchDueMessages() {
  if (running) { again = true; return; }
  running = true;
  try {
    do { again = false; await dispatchRound(); } while (again);
  } finally { running = false; }
}
/** Roda já (sem esperar o próximo minuto). */
export function kickScheduled() {
  runAs("scheduled", dispatchDueMessages).catch((err) => console.error("[Agendadas] Erro no dispatch:", err));
}

async function dispatchRound() {
  let due;
  try {
    due = await getDueScheduledMessages();
  } catch (err) {
    console.error("[Agendadas] Falha ao buscar mensagens vencidas:", err.message);
    return;
  }
  const ids = new Set(due.map((r) => r.id));
  for (const id of retryAt.keys()) if (!ids.has(id)) retryAt.delete(id);
  // Um número não espera o outro; dentro do mesmo número, uma por vez.
  const byChannel = new Map();
  for (const row of due) {
    if ((retryAt.get(row.id) || 0) > Date.now()) continue;
    const k = row.conversations?.channel_id || row.account_id;
    if (!byChannel.has(k)) byChannel.set(k, []);
    byChannel.get(k).push(row);
  }
  await Promise.all([...byChannel.values()].map(async (rows) => {
    for (const row of rows) {
      try { await dispatchOne(row); }
      catch (err) { console.error(`[Agendadas] ${row.id}:`, err.message); }
    }
  }));
}

/** Marca a falha e avisa quem agendou (celular/navegador) e a conversa (nota interna, o cliente não vê). */
async function giveUp(row, conversation, reason) {
  await markScheduledMessageFailed(row.id, reason);
  retryAt.delete(row.id);
  const name = conversation?.name || "cliente";
  if (conversation) await addNote({ accountId: row.account_id, conversationId: conversation.id, content: `Mensagem agendada NÃO enviada: ${reason}\n"${String(row.text || "").slice(0, 160)}"` }).catch(() => {});
  if (row.created_by_id) pushToUsers([row.created_by_id], { title: `Agendada não enviada: ${name}`, body: reason.slice(0, 140), url: conversation ? `/conversas/${conversation.id}` : "/configuracoes/mensagens-agendadas", tag: `sched-${row.id}` });
  if (row.recurrence && row.recurrence !== "none") await scheduleNext(row).catch((e) => console.error("[Agendadas] próximo ciclo:", e.message));
}

async function dispatchOne(row) {
    if (!(await isMyAccount(row.account_id))) return; // empresa de outro servidor
    if (doneIds.has(row.id)) { await markScheduledMessageSent(row.id); return; }
    if (!(await scheduledStillPending(row.id))) return; // cancelada ou enviada enquanto esperava a vez
    const conversation = row.conversations;
    if (!conversation) {
      await giveUp(row, null, "Conversa vinculada não existe mais.");
      return;
    }

    // Recorrente com anexo que muda (ex.: boleto): não envia sem o arquivo do ciclo → vira tarefa
    if (row.needs_attachment && !row.media_url) {
      try {
        await updateScheduledRaw(row.id, { status: "waiting_attachment" });
        await createTask(conversation.account_id, {
          title: `Anexar arquivo: mensagem agendada para ${conversation.name || "cliente"}`,
          description: `A mensagem recorrente "${String(row.text || "").slice(0, 120)}" precisa do arquivo deste ciclo (ex.: boleto) para ser enviada. Anexe na aba Tarefas.`,
          assigneeId: row.created_by_id || null,
          createdById: row.created_by_id || null,
          dueAt: row.send_at,
          kind: "attachment",
          scheduledMessageId: row.id,
          conversationId: conversation.id
        });
      } catch (err) {
        console.error(`[Agendadas] Falha ao criar tarefa de anexo ${row.id}:`, err.message);
      }
      return;
    }

    // Lembrete (nota interna): não manda nada para o cliente. Reabre a conversa para quem agendou,
    // registra a nota e avisa a pessoa.
    if (String(row.text || "").startsWith(NOTE_MARK)) {
      const note = String(row.text).slice(NOTE_MARK.length).trim();
      try {
        await addNote({ accountId: row.account_id, conversationId: conversation.id, content: `Lembrete${row.created_by ? ` de ${row.created_by}` : ""}: ${note}` });
        await updateConversation(row.account_id, conversation.id, {
          status: "open", mode: "human", isNew: false, botNodeId: null,
          ...(row.created_by_id ? { assignedAgentId: row.created_by_id } : {})
        });
        await markConversationUnread(row.account_id, conversation.id).catch(() => {});
        await logConversationEvent(row.account_id, conversation.id, "reminder", `Lembrete${row.created_by ? ` de ${row.created_by}` : ""}: ${note.slice(0, 300)}`, row.created_by).catch(() => {});
        if (row.created_by_id) pushToUsers([row.created_by_id], { title: `Lembrete: ${conversation.name || "conversa"}`, body: note.slice(0, 140), url: `/conversas/${conversation.id}`, tag: `rem-${row.id}` }).catch(() => {});
        await markScheduledMessageSent(row.id);
        if (row.recurrence && row.recurrence !== "none") await scheduleNext(row).catch(() => {});
      } catch (err) {
        await markScheduledMessageFailed(row.id, err.message);
      }
      return;
    }

    const conv = {
      id: conversation.id,
      platform: conversation.platform,
      externalId: conversation.external_id,
      channelId: conversation.channel_id,
      name: conversation.name
    };
    const opts = { senderName: row.created_by || null, sign: !!row.sign };
    const late = Date.now() - new Date(row.send_at).getTime();
    // Saindo com atraso (o número estava fora): se a conversa já andou, um "você não me respondeu" ficaria errado.
    // Não envia sozinha e avisa quem agendou, que pode usar "Enviar agora". Com arquivo (ex.: boleto) envia assim mesmo.
    if (late > 15 * 60e3 && !row.media_url && (await talkedSince(conversation.id, row.send_at))) {
      return giveUp(row, conversation, "O envio atrasou e a conversa continuou nesse meio-tempo. Confira se ainda faz sentido e use Enviar agora.");
    }
    try {
      if (row.media_url) {
        await sendMediaUrlToConversation(conversation.account_id, conv, { url: row.media_url, mediaType: row.media_type || "document", caption: row.text, fileName: row.file_name || undefined }, opts);
      } else {
        await sendTextToConversation(conversation.account_id, conv, row.text, opts);
      }
    } catch (err) {
      // Número fora do ar: espera voltar e envia (até 24 h). Proteção por horário/volume: espera até 48 h.
      const offline = !err.guard && OFFLINE.test(String(err.message || ""));
      const waiting = err.guard && WAIT_CODES.includes(err.code);
      if ((offline && late < 24 * HOUR) || (waiting && late < 48 * HOUR)) {
        retryAt.set(row.id, Date.now() + (offline ? 2 : err.code === "just_connected" ? 3 : 30) * 60000);
        console.warn(`[Agendadas] ${row.id} vai tentar de novo: ${err.message}`);
        return;
      }
      console.error(`[Agendadas] Falha ao enviar mensagem ${row.id}:`, err.message);
      return giveUp(row, conversation, offline ? "O WhatsApp deste canal ficou desconectado por mais de 24 horas." : err.message);
    }
    doneIds.add(row.id);
    if (doneIds.size > 5000) doneIds.delete(doneIds.values().next().value);
    retryAt.delete(row.id);
    await markScheduledMessageSent(row.id);
    if (row.recurrence && row.recurrence !== "none") await scheduleNext(row);
}

// Roda em loop enquanto o processo do backend estiver de pé — cada tick
// verifica se alguma mensagem agendada já venceu (send_at <= agora).
export function startScheduledMessagesDispatcher() {
  runAs("scheduled", dispatchDueMessages).catch((err) => console.error("[Agendadas] Erro no dispatch inicial:", err));
  setInterval(() => {
    runAs("scheduled", dispatchDueMessages).catch((err) => console.error("[Agendadas] Erro no dispatch:", err));
  }, CHECK_INTERVAL_MS);
}
