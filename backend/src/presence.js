// Presença dos atendentes: online se o painel está aberto (ping nos últimos 3 min)
// e a pessoa mexeu no mouse/teclado nos últimos 15 min. Fica em memória.
import { supabase } from "./config/db.js";
import { getIntegration, saveIntegration } from "./integrations/store.js";
import { isOpenNow } from "./bot/businessHours.js";

const IDLE_MS = 15 * 60 * 1000;
const SEEN_MS = 3 * 60 * 1000;
const STARTED = Date.now(); // logo após reiniciar ninguém pingou ainda: não dá ausência nos 3 primeiros minutos
const seen = new Map(); // userId -> { accountId, seenAt, activeAt }

export function ping(accountId, userId, idleMs = 0) {
  const now = Date.now();
  seen.set(userId, { accountId, seenAt: now, activeAt: now - Math.max(0, Math.min(Number(idleMs) || 0, 24 * 3600e3)) });
}
export function goOffline(userId) { seen.delete(userId); }
export function isOnline(userId, idleMs = IDLE_MS) {
  const s = seen.get(userId); if (!s) return false;
  const now = Date.now();
  return now - s.seenAt < SEEN_MS && now - s.activeAt < idleMs;
}
/** Minutos parado para virar ausente (cada usuário escolhe; padrão 15). */
const idleOf = (cfg, id) => { const m = Number(cfg?.users?.[id]?.idleMinutes); return (m >= 1 && m <= 480 ? m : 15) * 60 * 1000; };
export async function onlineIds(accountId) {
  const cfg = await getAwayConfig(accountId).catch(() => ({ users: {} }));
  return [...seen.entries()].filter(([id, s]) => s.accountId === accountId && isOnline(id, idleOf(cfg, id))).map(([id]) => id);
}

// Mensagens de ausência: { users: { [id]: { enabled, text } }, departments: { [id]: { enabled, text } } }
export async function getAwayConfig(accountId) {
  const c = (await getIntegration(accountId, "away_messages").catch(() => null))?.config || {};
  return { users: c.users || {}, departments: c.departments || {}, channels: c.channels || {}, specials: Array.isArray(c.specials) ? c.specials : [] };
}
export async function saveAwayConfig(accountId, cfg) {
  const clean = (o) => Object.fromEntries(Object.entries(o || {}).slice(0, 500).map(([k, v]) => [k, { enabled: !!v?.enabled, idleMinutes: Math.min(480, Math.max(1, parseInt(v?.idleMinutes) || 15)), text: String(v?.text || "").slice(0, 1000), texts: (Array.isArray(v?.texts) ? v.texts : []).slice(0, 3).map((t) => String(t || "").slice(0, 1000)), hours: v?.hours?.days ? { enabled: !!v.hours.enabled, tz: "America/Sao_Paulo", days: v.hours.days } : null }]));
  const specials = (Array.isArray(cfg.specials) ? cfg.specials : []).slice(0, 100).filter((x) => x?.from && x?.to).map((x) => ({
    id: String(x.id || Math.random().toString(36).slice(2, 10)), name: String(x.name || "").slice(0, 80), from: x.from, to: x.to,
    channels: (Array.isArray(x.channels) ? x.channels : []).map(String).slice(0, 50),
    texts: (Array.isArray(x.texts) ? x.texts : []).slice(0, 5).map((t) => String(t || "").slice(0, 1000))
  })).filter((x) => new Date(x.to).getTime() > Date.now() - 7 * 86400000); // some sozinho 7 dias depois de acabar
  const out = { users: clean(cfg.users), departments: clean(cfg.departments), channels: clean(cfg.channels), specials };
  await saveIntegration(accountId, "away_messages", out);
  return out;
}

export const DEFAULT_AWAY = "Olá! No momento estou ausente, mas já já retorno e continuo o seu atendimento. 🙂";

/**
 * Texto de ausência para a conversa, ou null se quem cuida dela está no horário / nada configurado.
 * Segue à risca o horário definido (do atendente, ou do setor): não olha mais se a pessoa mexeu no Helora.
 */
async function mainDepartmentCfg(accountId, cfg) {
  try {
    const { listDepartments } = await import("./config/db.js");
    const deps = await listDepartments(accountId);
    const main = deps.find((x) => /^atendimento/i.test(String(x.name || "").trim()));
    return main ? cfg.departments[main.id] : null;
  } catch { return null; }
}

export async function awayTextFor(accountId, conversation) {
  const cfg = await getAwayConfig(accountId);
  const agent = conversation.assignedAgentId;
  if (agent) {
    const u = cfg.users[agent];
    // Atendente com horário próprio: vale o dele. Sem horário próprio: herda o do setor (abaixo).
    if (u?.hours?.enabled) return !u.enabled || isOpenNow(u.hours) ? null : versions(u);
  }
  const dep = conversation.departmentId;
  if (dep) {
    let d = cfg.departments[dep];
    if (d && d.enabled === false) return null; // setor com ausência desligada de propósito
    // Setor sem horário próprio: herda o do setor principal (Atendimento), que vale para todos os fluxos.
    if (!d?.hours?.enabled) d = await mainDepartmentCfg(accountId, cfg);
    if (!d?.enabled || !d.hours?.enabled) return null;
    return isOpenNow(d.hours) ? null : versions(d);
  }
  return null;
}


/**
 * Horário do canal (número): se o canal tem horário próprio ligado e está fora dele, devolve a mensagem.
 * null = canal sem horário próprio (vale o do fluxo/empresa) · "" = canal dentro do horário.
 */
export async function channelHoursText(accountId, channelId) {
  if (!channelId) return null;
  const cfg = await getAwayConfig(accountId);
  const c = cfg.channels[channelId];
  if (!c?.enabled || !c.hours?.enabled) return null;
  return isOpenNow(c.hours) ? "" : versions(c);
}

const versions = (c) => { const l = [c?.text, ...(c?.texts || [])].map((t) => String(t || "").trim()).filter(Boolean); return l.length ? l : [DEFAULT_AWAY]; };

/** Horário especial em vigor agora para este canal (fechamento fora do normal). */
export async function specialClosureFor(accountId, channelId) {
  const cfg = await getAwayConfig(accountId);
  const now = Date.now();
  const sp = cfg.specials.find((x) => new Date(x.from).getTime() <= now && now < new Date(x.to).getTime() && (!x.channels.length || x.channels.includes(channelId)));
  if (!sp) return null;
  const texts = sp.texts.map((t) => t.trim()).filter(Boolean);
  return { ...sp, texts: texts.length ? texts : ["Olá! Hoje estamos com horário especial e já encerramos o atendimento. Retornamos no próximo horário de funcionamento."] };
}
