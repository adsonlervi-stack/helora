// Barreira anti-banimento (alta intensidade) para o WhatsApp por QR code.
//
// Todo envio do Helora por um número passa por aqui. Regras:
//  1. Fila única por número: um envio por vez, com intervalo humano e "digitando…".
//  2. Tipos de envio: "reply" (resposta numa conversa ativa), "auto" (agendadas, lembretes,
//     integrações) e "bulk" (campanhas / API de disparo). Auto e bulk têm limites duros.
//  3. Contato "frio" (nunca mandou mensagem para o número): limite diário conforme a idade do número
//     (aquecimento), e a 1ª mensagem não pode ter link.
//  4. Texto idêntico para muitos contatos diferentes é bloqueado (exige variação).
//  5. Quem pede para sair ("sair", "parar"...) não recebe mais campanha nem mensagem automática.
//  6. Sinais de risco (erro de limite do WhatsApp, muitos pedidos de saída) pausam o número
//     para automáticos e campanhas e avisam o suporte.
//  7. Disparo (bulk) só em horário comercial (8h–20h, seg–sáb, horário de Brasília).
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { AsyncLocalStorage } from "async_hooks";
import { fileURLToPath } from "url";
import { supabase } from "../config/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.SESSIONS_DIR ? path.dirname(process.env.SESSIONS_DIR) : path.join(__dirname, "..", "..");
const FILE = path.join(DIR, ".helora-send-guard.json");

const kindStore = new AsyncLocalStorage();
/** Roda fn marcando todos os envios dentro dela como "auto" ou "bulk". */
export const runAs = (kind, fn) => kindStore.run(kind, fn);
const currentKind = () => kindStore.getStore() || "reply";

export class GuardError extends Error {
  constructor(message, code) { super(message); this.code = code; this.guard = true; }
}

// ---------- Limites ----------
// Conversas novas (contatos frios) por dia, conforme os dias desde que o número entrou no Helora.
function coldLimit(ageDays) {
  if (ageDays < 3) return 10;
  if (ageDays < 7) return 20;
  if (ageDays < 14) return 40;
  if (ageDays < 21) return 70;
  return 120;
}
// Atendente iniciando conversa com contato que nunca falou com o número:
// só na 1ª hora depois de ativar o número fica travado; depois, o limite diário normal.
function humanColdLimit(ageDays) {
  if (ageDays < 5 / 1440) return 0; // 5 minutos depois de conectar
  return EXTRA.humanColdPerDay;
}
const LIMITS = {
  autoBulkPerDay: (age) => (age < 7 ? 80 : age < 21 ? 200 : 400), // auto + bulk somados
  bulkPerHour: 30,
  sameTextMaxRecipients: 5, // mesmo texto (auto/bulk) para no máximo 5 contatos em 24h
  optOutPause: 3 // 3 pedidos de saída em 24h pausam campanhas
};
const GAP = { reply: [300, 900], bot: [900, 2200], auto: [8000, 20000], bulk: [25000, 75000] }; // ms entre envios
const EXTRA = {
  perContactAutoDay: 3,      // automáticas+campanha para o mesmo contato por dia
  bulkPerContactDays: 7,     // campanha para o mesmo contato no máximo 1 vez a cada 7 dias
  quietFrom: 22, quietTo: 7, // automáticas não saem de madrugada
  afterConnectMin: 3,        // logo após conectar/reconectar, espera antes de automáticas/campanhas
  botLoopMax: 12,            // robô respondendo o mesmo contato mais que isso em 10 min = loop
  humanColdPerDay: 60,       // atendentes iniciando conversa com números novos por dia
  undeliveredMin: 20, undeliveredRatio: 0.5 // entrega: 50%+ sem entrega (de 20+) pausa 24h
};
const BULK_HOURS = { from: 8, to: 20 }; // seg–sáb

// ---------- Estado (persistido no volume) ----------
let S = { channels: {}, optOut: {} };
try { S = { channels: {}, optOut: {}, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch {}
let dirty = false;
setInterval(() => {
  if (!dirty) return;
  dirty = false;
  try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(S)); } catch {}
}, 15000).unref?.();

const today = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // dia em Brasília
function ch(channelId) {
  const c = (S.channels[channelId] ||= { firstSeen: null, day: today(), cold: 0, autoBulk: 0, bulkHour: [], texts: {}, pausedUntil: 0, pauseReason: "", optOuts: [], warm: {} });
  c.perContact ||= {}; c.lastBulk ||= {}; c.botHits ||= {}; c.sentIds ||= {}; c.humanCold ||= 0;
  if (c.day !== today()) { c.day = today(); c.cold = 0; c.autoBulk = 0; c.perContact = {}; c.humanCold = 0; c.hs = {}; }
  const cut = Date.now() - 86400e3;
  for (const [h, v] of Object.entries(c.texts)) { v.list = v.list.filter((x) => x.at > cut); if (!v.list.length) delete c.texts[h]; }
  c.bulkHour = c.bulkHour.filter((t) => t > Date.now() - 3600e3);
  c.optOuts = c.optOuts.filter((t) => t > cut);
  for (const [k, t] of Object.entries(c.lastBulk)) if (t < Date.now() - EXTRA.bulkPerContactDays * 86400e3) delete c.lastBulk[k];
  for (const [k, v] of Object.entries(c.sentIds)) if (v.at < cut) delete c.sentIds[k];
  return c;
}
async function ageDays(channelId) {
  const c = ch(channelId);
  if (!c.firstSeen) {
    const { data } = await supabase.from("channels").select("created_at").eq("id", channelId).maybeSingle();
    c.firstSeen = data?.created_at ? new Date(data.created_at).getTime() : Date.now();
    dirty = true;
  }
  return (Date.now() - c.firstSeen) / 86400e3;
}

// ---------- Contato quente/frio ----------
const bare = (jid) => String(jid || "").split("@")[0].split(":")[0];
export function markWarm(channelId, jid) {
  const c = ch(channelId);
  if (!c.warm[bare(jid)]) { c.warm[bare(jid)] = Date.now(); dirty = true; }
}
const coldCache = new Map(); // "canal|número" -> verificado em (evita consultar o banco a cada envio)
async function isWarm(channelId, jid) {
  const c = ch(channelId);
  if (c.warm[bare(jid)]) return true;
  const ck = `${channelId}|${bare(jid)}`;
  if (Date.now() - (coldCache.get(ck) || 0) < 10 * 60e3) return false;
  if (String(jid).endsWith("@g.us")) return true;
  // Já existe conversa com mensagem recebida desse contato?
  const { data: conv } = await supabase.from("conversations").select("id").eq("channel_id", channelId).eq("external_id", jid).limit(1).maybeSingle();
  if (conv?.id) {
    const { data: m } = await supabase.from("messages").select("id").eq("conversation_id", conv.id).eq("direction", "in").limit(1).maybeSingle();
    if (m?.id) { markWarm(channelId, jid); return true; }
  }
  coldCache.set(ck, Date.now());
  return false;
}

// ---------- Pedido de saída ----------
const OPT_OUT = /^(sair|parar|pare|stop|cancelar|descadastrar|remover|nao quero( mais)?|nao tenho interesse|me tira( da lista)?|nao me mande mais.*)[.! ]*$/;
const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
/** Chamar a cada mensagem recebida. Retorna true se for pedido de saída. */
export function noteIncoming(channelId, jid, text) {
  markWarm(channelId, jid);
  if (!OPT_OUT.test(norm(text))) return false;
  S.optOut[bare(jid)] = Date.now();
  const c = ch(channelId);
  c.optOuts.push(Date.now());
  if (c.optOuts.length >= LIMITS.optOutPause) pause(channelId, 24, "Vários contatos pediram para não receber mensagens");
  dirty = true;
  return true;
}
export const isOptedOut = (jid) => !!S.optOut[bare(jid)];

// ---------- Pausa ----------
export function pause(channelId, hours, reason) {
  const c = ch(channelId);
  c.pausedUntil = Date.now() + hours * 3600e3;
  c.pauseReason = reason;
  dirty = true;
  console.warn(`[Proteção WhatsApp] canal ${channelId} pausado por ${hours}h: ${reason}`);
  import("../alerts.js").then(({ alertSupport }) => alertSupport(`guard-${channelId}`, {
    subject: "Helora: número pausado pela proteção anti-bloqueio",
    title: "Número pausado preventivamente",
    message: `O canal ${channelId} teve campanhas e mensagens automáticas pausadas por ${hours}h.\nMotivo: ${reason}.\nAs respostas do atendimento continuam funcionando.`
  })).catch(() => {});
}
export function resume(channelId) { const c = ch(channelId); c.pausedUntil = 0; c.pauseReason = ""; dirty = true; }

/** Erros do WhatsApp que indicam limite/risco: pausa o número. */
export function noteSendError(channelId, err) {
  const m = String(err?.message || err?.data || err || "").toLowerCase();
  const code = err?.output?.statusCode || err?.data?.code;
  if (/rate-overlimit|too many|429|463|479|spam|limit/.test(m) || [429, 463, 479].includes(code)) {
    pause(channelId, 6, "O WhatsApp sinalizou excesso de envios");
  }
}

// ---------- Conexão e entrega ----------
const connectedAt = new Map();
const pairedAt = new Map();
export function notePaired(channelId) { pairedAt.set(channelId, Date.now()); }
export function noteConnected(channelId) { connectedAt.set(channelId, Date.now()); }
/** Recibo de entrega/leitura de uma mensagem nossa. */
export function noteDelivered(channelId, id) {
  const c = S.channels[channelId];
  if (c?.sentIds?.[id] && !c.sentIds[id].ok) { c.sentIds[id].ok = 1; dirty = true; }
}
// A cada 10 min: muita mensagem automática/campanha sem entrega = destinatários bloqueando o número.
setInterval(() => {
  for (const [id] of Object.entries(S.channels)) {
    const c = ch(id);
    const old = Object.values(c.sentIds).filter((v) => v.at < Date.now() - 2 * 3600e3);
    if (old.length < EXTRA.undeliveredMin) continue;
    const bad = old.filter((v) => !v.ok).length;
    if (bad / old.length >= EXTRA.undeliveredRatio && !(c.pausedUntil > Date.now())) {
      pause(id, 24, `${Math.round((bad / old.length) * 100)}% das mensagens automáticas/campanhas não foram entregues (sinal de bloqueio pelos destinatários)`);
      c.sentIds = {};
    }
  }
}, 10 * 60e3).unref?.();

// ---------- Fila por número ----------
const queues = new Map(); // channelId -> { tail: Promise, last: ms }
const rnd = ([a, b]) => a + Math.random() * (b - a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function brNow() {
  const d = new Date(Date.now() - 3 * 3600e3);
  return { hour: d.getUTCHours(), dow: d.getUTCDay() };
}

/** Confere as regras e, se passar, coloca o envio na fila do número. */
export async function guardedSend(channelId, jid, { text = "", sock = null }, fn) {
  // "scheduled" = mensagem que o atendente agendou para um cliente: segue as regras das automáticas,
  // menos a de texto repetido quando o cliente já conversa com o número (veja same_text abaixo).
  const personal = currentKind() === "scheduled";
  const kind = personal ? "auto" : currentKind();
  const c = ch(channelId);
  const isAutoBulk = kind === "auto" || kind === "bulk";
  const who = bare(jid);

  // Robô em loop com o mesmo contato (ex.: dois robôs conversando entre si)
  if (kind === "bot") {
    const hits = (c.botHits[who] || []).filter((t) => t > Date.now() - 10 * 60e3);
    if (hits.length >= EXTRA.botLoopMax) throw new GuardError("Robô respondendo demais o mesmo contato (possível loop). Respostas automáticas pausadas para ele por alguns minutos.", "bot_loop");
    hits.push(Date.now()); c.botHits[who] = hits;
  }
  // Atendente iniciando conversa com número que nunca falou com a empresa
  // Logo depois de ler o QR Code o aparelho ainda troca as chaves com o WhatsApp: mensagem enviada nesse
  // intervalo é aceita mas não chega a ninguém. Segura o envio do atendente por 60 s.
  if ((kind === "reply" || kind === "bot") && !String(jid).endsWith("@g.us")) {
    // Só vale para QR recém-lido. Reconexão comum (servidor reiniciou, internet oscilou) já tem as chaves:
    // antes travava o atendente por 60 s a cada atualização do sistema.
    const fresh = Date.now() - (pairedAt.get(channelId) || 0) < 3 * 60e3;
    const since = Date.now() - (connectedAt.get(channelId) || 0);
    if (fresh && since < 60e3) {
      if (kind === "bot") await sleep(60e3 - since);
      else throw new GuardError(`Este número acabou de conectar. Aguarde ${Math.ceil((60e3 - since) / 1000)} segundos e envie de novo (senão a mensagem se perde).`, "just_connected_reply");
    }
  }
  if (kind === "reply" && !String(jid).endsWith("@g.us") && !(await isWarm(channelId, jid))) {
    const age = await ageDays(channelId);
    const lim = humanColdLimit(age);
    if (!(c.hs || {})[who] && c.humanCold >= lim) {
      if (lim === 0) throw new GuardError(`Este número foi ativado há menos de 5 minutos: por enquanto ele só responde quem chamar. Em ${Math.max(1, Math.ceil((5 / 1440 - age) * 1440))} min já pode iniciar conversa com contato novo.`, "warmup_no_cold");
      throw new GuardError(`Número em aquecimento (dia ${Math.floor(age) + 1} de 21): limite de ${lim} conversas novas por hoje atingido. Use outro número ou continue amanhã.`, "human_cold_limit");
    }
  }

  if (isAutoBulk) {
    if (c.pausedUntil > Date.now())
      throw new GuardError(`Envio bloqueado pela proteção anti-bloqueio: número em pausa até ${new Date(c.pausedUntil).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} (${c.pauseReason}).`, "paused");
    if (isOptedOut(jid)) throw new GuardError("Contato pediu para não receber mensagens (lista de saída).", "opted_out");
    if (Date.now() - (connectedAt.get(channelId) || 0) < EXTRA.afterConnectMin * 60e3)
      throw new GuardError("Número acabou de conectar. Automáticas e campanhas aguardam alguns minutos.", "just_connected");
    { const { hour } = brNow(); if (hour >= EXTRA.quietFrom || hour < EXTRA.quietTo) throw new GuardError("Mensagens automáticas não saem entre 22h e 7h.", "off_hours"); }
    if ((c.perContact[who] || 0) >= EXTRA.perContactAutoDay) throw new GuardError("Este contato já recebeu o máximo de mensagens automáticas hoje.", "contact_limit");
    if (kind === "bulk" && c.lastBulk[who]) throw new GuardError("Este contato já recebeu uma campanha nos últimos 7 dias.", "contact_bulk_recent");
    const age = await ageDays(channelId);
    if (c.autoBulk >= LIMITS.autoBulkPerDay(age)) throw new GuardError("Limite diário de mensagens automáticas/campanhas deste número atingido. Continua amanhã.", "daily_limit");
    if (kind === "bulk") {
      const { hour, dow } = brNow();
      if (dow === 0 || hour < BULK_HOURS.from || hour >= BULK_HOURS.to) throw new GuardError("Disparos só saem de segunda a sábado, das 8h às 20h.", "off_hours");
      if (c.bulkHour.length >= LIMITS.bulkPerHour) throw new GuardError("Limite de disparos por hora atingido. Continua na próxima hora.", "hour_limit");
    }
    const warm = await isWarm(channelId, jid);
    if (!warm) {
      if (c.cold >= coldLimit(age)) throw new GuardError(`Limite de conversas novas por dia (${coldLimit(age)}) atingido para este número. Números novos sobem o limite aos poucos.`, "cold_limit");
      if (kind === "bulk" && /https?:\/\/|www\.|\.com(\.br)?\b/i.test(text)) throw new GuardError("Primeira mensagem para um contato novo não pode ter link.", "cold_link");
    }
    // Texto repetido para muitos contatos diferentes
    const n = norm(text).replace(/\d+/g, "#");
    if (n.length > 15) {
      const h = crypto.createHash("sha1").update(n).digest("hex").slice(0, 16);
      const e = (c.texts[h] ||= { list: [] });
      const others = new Set(e.list.map((x) => x.jid));
      others.delete(bare(jid));
      if (others.size >= LIMITS.sameTextMaxRecipients && !(personal && warm)) throw new GuardError("Mesmo texto enviado para muitos contatos. Use variações ou {nome} na mensagem.", "same_text");
    }
  }

  // Fila: um por vez, com intervalo e "digitando…"
  // Três filas por número: atendente, robô e automáticas/campanhas. Com uma só, a resposta do atendente
  // ficava presa atrás de campanha/automática, que espera até 75 s de propósito entre um envio e outro.
  // Automáticas continuam contando o intervalo a partir do último envio do número, seja de quem for.
  const lane = kind === "reply" ? "reply" : kind === "bot" ? "bot" : "slow";
  const all = queues.get(channelId) || { last: 0, reply: { tail: Promise.resolve(), last: 0 }, bot: { tail: Promise.resolve(), last: 0 }, slow: { tail: Promise.resolve(), last: 0 } };
  queues.set(channelId, all);
  const q = all[lane];
  const run = q.tail.then(async () => {
    const wait = (lane === "slow" ? all.last : q.last) + rnd(GAP[kind]) - Date.now();
    if (wait > 0) await sleep(wait);
    if (sock && text && kind !== "reply" && !String(jid).endsWith("@g.us")) {
      try {
        await sock.sendPresenceUpdate("composing", jid);
        await sleep(kind === "bot" ? Math.min(3500, 800 + text.length * 25) : Math.min(6000, 600 + text.length * 35));
        await sock.sendPresenceUpdate("paused", jid);
      } catch {}
    }
    try {
      const r = await fn();
      // Conta só depois de enviado
      const wasWarm = !!c.warm[who];
      c.hs ||= {};
      if (kind === "reply" && !wasWarm && !c.hs[who] && !String(jid).endsWith("@g.us")) { c.humanCold++; c.hs[who] = 1; }
      if (isAutoBulk) {
        c.perContact[who] = (c.perContact[who] || 0) + 1;
        if (kind === "bulk") c.lastBulk[who] = Date.now();
        if (r?.key?.id) c.sentIds[r.key.id] = { at: Date.now() };
        c.autoBulk++;
        if (kind === "bulk") c.bulkHour.push(Date.now());
        if (!c.warm[bare(jid)]) c.cold++;
        const n = norm(text).replace(/\d+/g, "#");
        if (n.length > 15) {
          const h = crypto.createHash("sha1").update(n).digest("hex").slice(0, 16);
          (c.texts[h] ||= { list: [] }).list.push({ jid: bare(jid), at: Date.now() });
        }
      }
      dirty = true;
      return r;
    } catch (err) {
      noteSendError(channelId, err);
      throw err;
    } finally {
      q.last = all.last = Date.now();
    }
  });
  q.tail = run.catch(() => {});
  return run;
}

/** Resumo para a tela de Canais. */
export async function guardStatus(channelId) {
  const c = ch(channelId);
  const age = await ageDays(channelId);
  return {
    ageDays: Math.floor(age),
    warmup: age < 21,
    coldToday: c.cold, coldLimit: coldLimit(age),
    autoToday: c.autoBulk, autoLimit: LIMITS.autoBulkPerDay(age),
    bulkLastHour: c.bulkHour.length, bulkPerHour: LIMITS.bulkPerHour,
    pausedUntil: c.pausedUntil > Date.now() ? c.pausedUntil : null, pauseReason: c.pausedUntil > Date.now() ? c.pauseReason : "",
    optOuts24h: c.optOuts.length,
    humanColdToday: c.humanCold, humanColdLimit: humanColdLimit(age),
    deliveredPct: (() => { const old = Object.values(c.sentIds).filter((v) => v.at < Date.now() - 2 * 3600e3); return old.length >= 5 ? Math.round((old.filter((v) => v.ok).length / old.length) * 100) : null; })()
  };
}
