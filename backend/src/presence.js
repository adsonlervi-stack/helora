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
  return { users: c.users || {}, departments: c.departments || {} };
}
export async function saveAwayConfig(accountId, cfg) {
  const clean = (o) => Object.fromEntries(Object.entries(o || {}).slice(0, 500).map(([k, v]) => [k, { enabled: !!v?.enabled, idleMinutes: Math.min(480, Math.max(1, parseInt(v?.idleMinutes) || 15)), text: String(v?.text || "").slice(0, 1000), hours: v?.hours?.days ? { enabled: !!v.hours.enabled, tz: "America/Sao_Paulo", days: v.hours.days } : null }]));
  const out = { users: clean(cfg.users), departments: clean(cfg.departments) };
  await saveIntegration(accountId, "away_messages", out);
  return out;
}

export const DEFAULT_AWAY = "Olá! No momento estou ausente, mas já já retorno e continuo o seu atendimento. 🙂";

/** Texto de ausência para a conversa, ou null se alguém responsável está online / nada configurado. */
export async function awayTextFor(accountId, conversation) {
  if (Date.now() - STARTED < SEEN_MS) return null;
  const cfg = await getAwayConfig(accountId);
  const agent = conversation.assignedAgentId;
  if (agent) {
    const u = cfg.users[agent];
    // Ausente = fora do próprio horário (se definiu um) ou sem mexer no Helora há 15 min
    if (!u?.enabled) return null;
    const inHours = !u.hours?.enabled || isOpenNow(u.hours);
    if (inHours && isOnline(agent, idleOf(cfg, agent))) return null;
    return u.text || DEFAULT_AWAY;
  }
  const dep = conversation.departmentId;
  if (dep) {
    const d = cfg.departments[dep];
    if (!d?.enabled) return null;
    const inHours = !d.hours?.enabled || isOpenNow(d.hours);
    const { data } = await supabase.from("profile_departments").select("profile_id").eq("department_id", dep);
    if (inHours && (data || []).some((r) => isOnline(r.profile_id, idleOf(cfg, r.profile_id)))) return null;
    return d.text || DEFAULT_AWAY;
  }
  return null;
}
