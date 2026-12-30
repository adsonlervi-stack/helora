import { listAutoReplies, updateConversation, addCsatResponse, getBotFlow, getActiveFlow, getAccountSettings, getContactRouting, lastTeamMessageAfter } from "../config/db.js";
import { isOpenNow, DEFAULT_OOH_MESSAGE } from "./businessHours.js";
import { runFlow } from "./flowEngine.js";
import { runActiveFlow, runChannelAttendant, stripSignature } from "./flowRunner.js";
import { supabase as attDb } from "../config/db.js";

// Atendente IA ligado no canal (cache de 30s)
const attCache = new Map();
async function channelAttendant(channelId) {
  if (!channelId) return null;
  const hit = attCache.get(channelId);
  if (hit && Date.now() - hit.at < 30000) return hit.id;
  const { data, error } = await attDb.from("channels").select("ai_prompt_id").eq("id", channelId).maybeSingle();
  const id = error ? null : data?.ai_prompt_id || null;
  attCache.set(channelId, { at: Date.now(), id });
  return id;
}
// Limite de mensagens automáticas por número: 30 a cada 10 minutos (protege contra bloqueio do WhatsApp).
const autoLog = new Map();
function autoBudget(channelId) {
  const k = channelId || "-", now = Date.now();
  const l = (autoLog.get(k) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (l.length >= 30) { autoLog.set(k, l); return false; }
  l.push(now); autoLog.set(k, l); return true;
}

export const clearAttendantCache = () => attCache.clear();

const RESTART_AFTER_MS = 60 * 60 * 1000; // fluxo terminou há mais de 1h → começa de novo

const MENU_TEXT =
  "Olá! 👋 Escolha uma opção:\n" +
  "1 - Horário de atendimento\n" +
  "2 - Falar com um atendente\n" +
  "3 - Ver nossos planos";

const CSAT_THANKS_TEXT = "Muito obrigado pela sua avaliação! 🙏";
export const CSAT_PROMPT_TEXT =
  "Antes de encerrar: de 1 a 5, como você avalia esse atendimento? (responda só com o número)";

/** Textos da pesquisa de satisfação que a empresa pode editar (Configurações → Pesquisa de satisfação). */
export async function csatTexts(accountId) {
  try {
    const { getIntegration } = await import("../integrations/store.js");
    const c = (await getIntegration(accountId, "csat_config"))?.config || {};
    return { question: c.question || CSAT_PROMPT_TEXT, thanks: c.thanks || CSAT_THANKS_TEXT, lowThanks: c.lowThanks || null };
  } catch { return { question: CSAT_PROMPT_TEXT, thanks: CSAT_THANKS_TEXT, lowThanks: null }; }
}

function normalize(text = "") {
  return stripSignature(text)
    // ignora a assinatura do atendente e a formatação do WhatsApp
    .replace(/[*_~`]/g, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * Decide a resposta do bot para uma mensagem recebida.
 * Retorna `null` quando o bot não deve responder (ex: conversa em modo humano).
 *
 * A conta pode ter um fluxo próprio configurado (Etapa 5 — construtor de
 * árvore de decisão, editável em Agentes → Fluxo do bot). Enquanto a conta
 * não configura nada, o bot usa o menu fixo abaixo — exatamente o
 * comportamento de antes dessa etapa existir, então nenhuma conta em
 * produção quebra por causa disso.
 *
 * @param {string} accountId - conta (tenant) dona dessa conversa
 * @param {object} conversation - registro da conversa (vindo do db)
 * @param {string} rawText - texto recebido do usuário
 * @returns {Promise<string|null>}
 */
// ---------- Mensagens automáticas (fora do horário, ausência, horário especial) ----------
// O WhatsApp bloqueia números que mandam a mesma mensagem automática muitas vezes. Regras:
//  · no máximo UMA automática por conversa a cada 12 h (todas contam juntas);
//  · nada se a última coisa enviada já foi a automática (cliente mandando várias seguidas);
//  · nada se a equipe falou com o cliente (Helora ou celular) nas últimas 12 h;
//  · por número, no máximo 30 automáticas a cada 10 minutos;
//  · até 3 versões da mensagem, sorteadas, para não sair sempre o mesmo texto.
const AUTO_GAP = 12 * 3600 * 1000;
// Trava na hora (em memória): o cliente manda 3 mensagens no mesmo segundo e as 3 chegam aqui
// juntas, antes de a primeira gravar que já respondeu. Só a primeira pega a vez.
const autoClaims = new Map(); // conversationId -> quando pegou a vez
setInterval(() => { const now = Date.now(); for (const [k, t] of autoClaims) if (now - t > AUTO_GAP) autoClaims.delete(k); }, 30 * 60e3).unref?.();
async function canAuto(accountId, conversation) {
  const claimedAt = autoClaims.get(conversation.id);
  if (claimedAt && Date.now() - claimedAt < AUTO_GAP) return false;
  const mine = Date.now();
  autoClaims.set(conversation.id, mine);
  const ok = await canAutoCheck(accountId, conversation).catch(() => false);
  if (!ok && autoClaims.get(conversation.id) === mine) autoClaims.delete(conversation.id);
  return ok;
}
async function canAutoCheck(accountId, conversation) {
  const v = conversation.flowVars || {};
  const lastAuto = Math.max(...["__autoAt", "__oohAt", "__awayAt"].map((k) => (v[k] ? new Date(v[k]).getTime() : 0)));
  if (Date.now() - lastAuto < AUTO_GAP) return false;
  const phoneAt = v.__phoneAt ? new Date(v.__phoneAt).getTime() : 0;
  if (phoneAt && Date.now() - phoneAt < AUTO_GAP) return false;
  const { data: lastOut } = await attDb.from("messages").select("author, timestamp").eq("conversation_id", conversation.id).eq("direction", "out").or("extra->>kind.is.null,extra->>kind.neq.note").order("timestamp", { ascending: false }).limit(1).maybeSingle();
  if (lastOut?.author === "operator" && Date.now() - new Date(lastOut.timestamp).getTime() < AUTO_GAP) return false;
  return autoBudget(conversation.channelId);
}
function markAuto(accountId, conversation, kind) {
  const v = { ...(conversation.flowVars || {}), __autoAt: new Date().toISOString(), __autoKind: kind };
  conversation.flowVars = v;
  return updateConversation(accountId, conversation.id, { flowVars: v }).catch(() => {});
}
/** Aceita um texto ou uma lista de até 3 versões; devolve uma delas, sorteada. */
function pickText(t) {
  const list = (Array.isArray(t) ? t : [t]).map((x) => String(x || "").trim()).filter(Boolean);
  return list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

// ---------------------------------------------------------------- Trava robô x robô
// Quando o outro lado também é um robô (ex.: "Thanks for your message. The messages sent in this channel
// are automatic..."), cada resposta nossa gera outra deles e vira uma guerra infinita — e o WhatsApp
// bloqueia números que fazem isso. Aqui o nosso bot detecta e se cala naquela conversa.
const BOT_LOOP_PAUSE = 6 * 3600e3; // depois de detectar, o bot fica calado nessa conversa por 6 h
const loopState = new Map(); // conversationId -> { ins: [{t, text}], lastBotAt, fastStreak }
const AUTOMATED_PATTERNS = [
  /messages? (sent )?in this channel are automati/i,
  /this (is an?|message is) automat(ed|ic)/i,
  /\bauto(matic|mated)?[- ]?(reply|response|message)\b/i,
  /\b(do not|don't|please do not) reply\b/i,
  /\bno[- ]?reply\b/i,
  /we can'?t process replies/i,
  /mensage(m|ns) autom[aá]tica/i,
  /resposta autom[aá]tica/i,
  /(este|esse) (é um )?(n[uú]mero|canal) (é )?(apenas )?(autom[aá]tico|de envio|n[aã]o recebe)/i,
  /n[aã]o (responda|respondemos|recebe(mos)?) (a )?(esta|essa|as )?mensage/i,
  /n[aã]o monitorad[oa]/i
];
const normLoop = (t) => stripSignature(t).toLowerCase().replace(/\s+/g, " ").trim().slice(0, 300);

function botLoopReason(conversation, rawText) {
  const now = Date.now();
  const st = loopState.get(conversation.id) || { ins: [], lastBotAt: 0, fastStreak: 0 };
  loopState.set(conversation.id, st);
  const text = normLoop(rawText);
  st.ins = st.ins.filter((m) => now - m.t < 10 * 60e3);
  const repeats = st.ins.filter((m) => m.text && m.text === text).length;
  st.ins.push({ t: now, text });
  // Chegou poucos segundos depois de uma resposta nossa, várias vezes seguidas = resposta de máquina
  if (st.lastBotAt && now - st.lastBotAt < 2500) st.fastStreak += 1; else st.fastStreak = 0;

  if (text && AUTOMATED_PATTERNS.some((re) => re.test(text))) return "mensagem automática do outro lado";
  if (text.length > 15 && repeats >= 2) return "mesma mensagem repetida";
  if (st.fastStreak >= 4) return "respostas instantâneas seguidas";
  if (st.ins.length >= 10 && now - st.ins[st.ins.length - 10].t < 2 * 60e3) return "muitas mensagens em sequência";
  return null;
}
// Limpa memória de conversas paradas
setInterval(() => {
  const now = Date.now();
  for (const [id, st] of loopState) if (now - Math.max(st.lastBotAt, st.ins.at(-1)?.t || 0) > 30 * 60e3) loopState.delete(id);
}, 10 * 60e3).unref?.();

// Uma mensagem por vez por conversa: o cliente manda "Bom dia" e "Não recebi o contrato" no mesmo segundo
// e o robô respondia o menu duas vezes (as duas chegavam antes do primeiro passo ser salvo).
const convQueue = new Map();
const lastBotText = new Map(); // conversa -> { text, at }
const DUP_MS = 90 * 1000;
export async function handleIncoming(accountId, conversation, rawText, send) {
  const key = conversation?.id;
  if (!key) return handleIncomingGuarded(accountId, conversation, rawText, send);
  const prev = convQueue.get(key) || Promise.resolve();
  const waited = convQueue.has(key);
  const run = prev.catch(() => {}).then(async () => {
    let conv = conversation;
    if (waited) {
      // Pega o estado atualizado (o passo do robô que a mensagem anterior acabou de gravar)
      const { getConversation } = await import("../config/db.js");
      const fresh = await getConversation(accountId, key).catch(() => null);
      if (fresh) conv = { ...conversation, ...fresh };
    }
    const isDup = (t) => {
      const l = lastBotText.get(key);
      return !!t && !!l && l.text === String(t) && Date.now() - l.at < DUP_MS;
    };
    const mark = (t) => { if (t) lastBotText.set(key, { text: String(t), at: Date.now() }); };
    const guardedSend = send ? async (t, ...rest) => { if (typeof t === "string" && isDup(t)) return null; mark(typeof t === "string" ? t : null); return send(t, ...rest); } : send;
    const out = await handleIncomingGuarded(accountId, conv, rawText, guardedSend);
    if (typeof out === "string") { if (isDup(out)) return null; mark(out); }
    return out;
  });
  const tail = run.finally(() => { if (convQueue.get(key) === tail) convQueue.delete(key); });
  convQueue.set(key, tail);
  return run;
}

async function handleIncomingGuarded(accountId, conversation, rawText, send) {
  const v = conversation.flowVars || {};
  const pausedUntil = v.__botLoopUntil ? new Date(v.__botLoopUntil).getTime() : 0;
  if (pausedUntil > Date.now()) return null;

  const reason = botLoopReason(conversation, rawText);
  if (reason) {
    const until = new Date(Date.now() + BOT_LOOP_PAUSE).toISOString();
    const patch = { flowVars: { ...v, __botLoopUntil: until, __botLoopReason: reason } };
    conversation.flowVars = patch.flowVars;
    await updateConversation(accountId, conversation.id, patch).catch(() => {});
    console.log(`[Bot] conversa ${conversation.id}: possível robô do outro lado (${reason}). Bot calado até ${until}.`);
    return null;
  }

  const st = loopState.get(conversation.id);
  const sendTracked = typeof send === "function"
    ? async (...a) => { if (st) st.lastBotAt = Date.now(); return send(...a); }
    : send;
  const reply = await handleIncomingInner(accountId, conversation, rawText, sendTracked);
  if (reply && st) st.lastBotAt = Date.now();
  return reply;
}

async function handleIncomingInner(accountId, conversation, rawText, send) {
  // A pesquisa de satisfação tem prioridade sobre tudo — mesmo que a
  // conversa esteja em modo "Atendente", ainda queremos capturar a nota
  // que o cliente está respondendo.
  if (conversation.awaitingCsat) {
    const askedAt = conversation.flowVars?.__csatAt ? new Date(conversation.flowVars.__csatAt).getTime() : 0;
    // O cliente pode responder a nota bem depois (ex.: 11 min, horas): vale por 24h.
    const expired = askedAt && Date.now() - askedAt > 24 * 60 * 60 * 1000;
    const csatText = stripSignature(rawText).trim();
    // Aceita "5", "5!", "nota 5", "5 ⭐", "5 estrelas"
    const m = csatText.match(/^(?:nota\s*)?([1-5])(?:\s*(?:estrelas?|⭐️?)+)?\s*[!.]*$/i);
    const rating = m ? parseInt(m[1], 10) : NaN;
    if (!expired && Number.isInteger(rating)) {
      await addCsatResponse({ accountId, conversationId: conversation.id, rating });
      await updateConversation(accountId, conversation.id, { awaitingCsat: false });
      const t = await csatTexts(accountId);
      return rating <= 2 && t.lowThanks ? t.lowThanks : t.thanks;
    }
    // Não respondeu a nota (ou passaram 24h): não insiste — segue o atendimento normal.
    await updateConversation(accountId, conversation.id, { awaitingCsat: false }).catch(() => {});
    conversation.awaitingCsat = false;
  }

  // Horário especial (ex.: feriado): o fluxo não roda, o cliente recebe só a mensagem de ausência.
  let sp = null;
  try {
    const { specialClosureFor } = await import("../presence.js");
    sp = await specialClosureFor(accountId, conversation.channelId);
  } catch (err) { console.error("[Horário especial] erro:", err.message); }

  // Conversa resolvida que recebeu mensagem nova = novo atendimento: reabre (também no horário especial,
  // senão a mensagem fica escondida em Fechados e ninguém vê na volta).
  let resumed = false;
  if (conversation.status === "resolved") {
    // Exceção: a equipe voltou a falar com o cliente depois de encerrar (ex.: retomou no dia seguinte).
    // A resposta dele continua com o atendente, sem reiniciar o robô.
    resumed = await lastTeamMessageAfter(conversation.id, conversation.resolvedAt).catch(() => false);
    if (resumed) {
      const back = { status: "open", mode: "human", isNew: false, botNodeId: null };
      await updateConversation(accountId, conversation.id, back).catch(() => {});
      Object.assign(conversation, back);
    } else {
      // Encerrou = acabou aquele atendimento: o próximo entra no setor padrão do canal, não no último setor que atendeu.
      const { freshDepartment } = await import("../config/db.js");
      const v = conversation.flowVars || {};
      // No horário especial guarda quando saiu o último aviso automático, para não repetir ao mesmo cliente.
      const keep = sp ? Object.fromEntries(["__autoAt", "__autoKind", "__oohAt", "__awayAt", "__phoneAt"].filter((k) => v[k]).map((k) => [k, v[k]])) : {};
      const reset = { status: "open", mode: "bot", assignedAgentId: null, botNodeId: null, flowVars: keep, ...(await freshDepartment(conversation.channelId).catch(() => ({}))) };
      await updateConversation(accountId, conversation.id, reset).catch(() => {});
      Object.assign(conversation, reset, { isNew: true });
    }
  }
  if (sp) {
    if (!(await canAuto(accountId, conversation))) return null;
    await markAuto(accountId, conversation, "special");
    return pickText(sp.texts);
  }
  if (resumed) return null;

  // Palavra-chave de direcionamento ("Maria", "financeiro"...): enquanto está no bot,
  // manda a conversa direto para o atendente ou setor configurado.
  let keywordText = null;
  if (conversation.mode === "bot") {
    try {
      const { matchKeywordRoute } = await import("../keywordRoutes.js");
      // Se o fluxo acabou de perguntar algo (ex.: "qual seu nome?"), a resposta não conta como palavra-chave.
      let answering = false;
      if (conversation.botNodeId) {
        const fl = await getActiveFlow(accountId, conversation.channelId).catch(() => null);
        answering = (fl?.graph?.nodes || []).some((n) => n.id === conversation.botNodeId && n.type === "question");
      }
      const kw = answering ? null : await matchKeywordRoute(accountId, rawText);
      if (kw) {
        const patch = { mode: "human", isNew: false, botNodeId: null, flowVars: { ...(conversation.flowVars || {}), __ended: true, __endedAt: new Date().toISOString() } };
        if (kw.targetType === "user") patch.assignedAgentId = kw.targetId; else patch.departmentId = kw.targetId;
        await updateConversation(accountId, conversation.id, patch);
        Object.assign(conversation, patch);
        keywordText = kw.text || null;
      }
    } catch (err) { console.error("[Palavra-chave] erro:", err.message); }
  }

  // Contato com atendente/setor padrão: não passa pelo bot, vai direto.
  if (conversation.mode === "bot" && !conversation.assignedAgentId) {
    const route = await getContactRouting(accountId, conversation).catch(() => null);
    if (route) {
      const patch = { mode: "human", isNew: false };
      if (route.agentId) patch.assignedAgentId = route.agentId;
      if (route.departmentId) patch.departmentId = route.departmentId;
      await updateConversation(accountId, conversation.id, patch).catch(() => {});
      Object.assign(conversation, patch);
      // segue para o aviso de horário/ausência; como está em modo humano, o bot não responde depois
    }
  }

  // Mensagens automáticas (fora do horário e ausência) — regras contra repetição, porque o WhatsApp
  // bloqueia números que mandam a mesma mensagem automática muitas vezes:
  //  · no máximo UMA mensagem automática por conversa a cada 12 h (fora do horário e ausência contam juntas);
  //  · nunca se a última mensagem enviada na conversa já foi automática (cliente mandando várias seguidas);
  //  · nunca se a equipe falou com o cliente (pelo Helora ou pelo celular) nas últimas 12 h;
  //  · por número, no máximo 30 automáticas a cada 10 minutos.
  // Fora do horário: vale o do FLUXO do canal (definido ao criar o fluxo); sem horário no fluxo, o da empresa.
  // Só para conversa fechada / no bot. Conversa aberta (com atendente ou setor) segue o horário do
  // atendente ou do setor, logo abaixo (ausência) — nunca o do fluxo/empresa.
  if (conversation.mode !== "human") {
    try {
      const flowForHours = await getActiveFlow(accountId, conversation.channelId).catch(() => null);
      const hours = flowForHours?.graph?.hours?.enabled ? flowForHours.graph.hours : (await getAccountSettings(accountId)).businessHours;
      if (hours?.enabled && !isOpenNow(hours)) {
        if (!(await canAuto(accountId, conversation))) return null;
        await markAuto(accountId, conversation, "ooh");
        return pickText(hours.message || DEFAULT_OOH_MESSAGE);
      }
    } catch (err) {
      console.error("[Horário] erro:", err.message);
    }
  }

  if (keywordText) return keywordText;

  if (conversation.mode === "human") {
    // Atendente (ou setor) ausente: avisa o cliente, com as mesmas regras contra repetição.
    try {
      const { awayTextFor } = await import("../presence.js");
      const away = await awayTextFor(accountId, conversation);
      if (away && (await canAuto(accountId, conversation))) { await markAuto(accountId, conversation, "away"); return pickText(away); }
    } catch (err) { console.error("[Ausência] erro:", err.message); }
    return null;
  }

  const text = normalize(rawText);

  // ---------- Atendente IA no canal: responde tudo com o que a empresa alimentou ----------
  const attendantId = await channelAttendant(conversation.channelId).catch(() => null);
  let quotaOk = true;
  if (attendantId) {
    const { claimAtendimento } = await import("../aiQuota.js");
    quotaOk = (await claimAtendimento(accountId, conversation).catch(() => ({ ok: true }))).ok;
  }
  if (attendantId && quotaOk) {
    try {
      const reply = await runChannelAttendant({ accountId, conversation, promptId: attendantId });
      if (reply && send) { await send(reply, { ai: true }); return null; }
      return reply;
    } catch (err) {
      console.error("[Atendente IA] erro:", err.message);
    }
  }

  // ---------- Construtor de fluxos (canvas) — tem prioridade quando há um fluxo ativo ----------
  const activeFlow = await getActiveFlow(accountId, conversation.channelId);
  if (activeFlow) {
    const vars = conversation.flowVars || {};
    if (vars.__ended && !conversation.botNodeId) {
      const endedAt = vars.__endedAt ? new Date(vars.__endedAt).getTime() : 0;
      if (Date.now() - endedAt < RESTART_AFTER_MS) return null; // acabou de terminar: não repete o menu
      conversation.flowVars = {};
    }
    const collected = [];
    const sender = send || (async (t) => collected.push(t));
    await runActiveFlow({ accountId, conversation, flow: activeFlow, text: rawText, send: sender });
    return send ? null : collected.join("\n\n") || null;
  }

  const flow = await getBotFlow(accountId);

  if (flow) {
    const flowReply = await runFlow(accountId, conversation, rawText, flow);
    if (flowReply !== null) return flowReply;
    // flowReply === null: mensagem fora do roteiro configurado — cai pras
    // respostas por palavra-chave / fallback genérico, mais abaixo.
  } else {
    // ---------- Menu padrão fixo (só roda se a conta não tem fluxo próprio) ----------
    if (conversation.isNew) {
      return MENU_TEXT;
    }
    if (text === "1") {
      return "Nosso atendimento funciona de segunda a sexta, das 9h às 18h.";
    }
    if (text === "2") {
      await updateConversation(accountId, conversation.id, { mode: "human" });
      return "Ok! Um atendente humano vai continuar essa conversa a partir de agora. 🙋";
    }
    if (text === "3") {
      return "Temos planos a partir de R$ 99/mês. Digite 'preco' para mais detalhes ou '2' para falar com um atendente.";
    }
  }

  // Respostas automáticas configuráveis por palavra-chave (funcionam com
  // ou sem um fluxo configurado — é a camada mais simples de todas).
  const autoReplies = await listAutoReplies(accountId);
  const match = autoReplies.find((a) => text.includes(a.keyword));
  if (match) {
    return match.response;
  }

  // Fallback
  return flow ? "Desculpe, não entendi. 🤔" : "Desculpe, não entendi. 🤔\n" + MENU_TEXT;
}
