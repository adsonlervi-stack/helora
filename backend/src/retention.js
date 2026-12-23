import { supabase } from "./config/db.js";

/**
 * Política de retenção da Helora:
 *  - Cada mensagem (e seu anexo) fica 365 dias a partir do dia em que foi enviada/recebida.
 *  - A conversa some quando não sobra nenhuma mensagem dela (sem mensagem nova há 365 dias).
 * Roda uma vez por dia. Prazos podem ser ajustados com RETENTION_CONVERSATION_DAYS / RETENTION_MEDIA_DAYS.
 */
const CONV_DAYS = () => parseInt(process.env.RETENTION_CONVERSATION_DAYS || "365", 10);
const MEDIA_DAYS = () => parseInt(process.env.RETENTION_MEDIA_DAYS || "365", 10);
const MEDIA_BUCKET = "media";
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

/** Caminho do arquivo no bucket a partir da URL pública do Supabase Storage. */
function storagePath(url) {
  const m = /\/(?:storage\/v1\/object\/public|arquivos)\/media\/(.+)$/.exec(String(url || "").split("?")[0]);
  return m ? decodeURIComponent(m[1]) : null;
}

async function purgeMedia() {
  const cutoff = daysAgo(MEDIA_DAYS());
  let removed = 0;
  for (let round = 0; round < 40; round++) {
    const { data, error } = await supabase
      .from("messages")
      .select("id, media_url")
      .not("media_url", "is", null)
      .lt("timestamp", cutoff)
      .limit(500);
    if (error) throw error;
    if (!data.length) break;
    const paths = data.map((m) => storagePath(m.media_url)).filter(Boolean);
    if (paths.length) await supabase.storage.from(MEDIA_BUCKET).remove(paths).catch(() => {});
    const ids = data.map((m) => m.id);
    const { error: upErr } = await supabase.from("messages").update({ media_url: null, extra: { mediaExpired: true } }).in("id", ids);
    if (upErr) {
      // banco sem a coluna extra: limpa só o link
      await supabase.from("messages").update({ media_url: null }).in("id", ids);
    }
    removed += ids.length;
    if (data.length < 500) break;
  }
  return removed;
}

async function purgeConversations() {
  const cutoff = daysAgo(CONV_DAYS());
  let removed = 0;
  // 1) Mensagens com mais de 365 dias, uma a uma (conversa ativa perde só o que é antigo)
  for (let round = 0; round < 80; round++) {
    const { data, error } = await supabase.from("messages").select("id").lt("timestamp", cutoff).limit(500);
    if (error) throw error;
    if (!data.length) break;
    const { error: delErr } = await supabase.from("messages").delete().in("id", data.map((m) => m.id));
    if (delErr) throw delErr;
    removed += data.length;
    if (data.length < 500) break;
  }
  // 2) Notas internas antigas
  await supabase.from("notes").delete().lt("created_at", cutoff).then(() => {}, () => {});
  // 3) Conversas sem mensagem nova há 365 dias (já sem mensagens)
  for (let round = 0; round < 40; round++) {
    const { data, error } = await supabase.from("conversations").select("id").lt("last_message_at", cutoff).limit(200);
    if (error) throw error;
    if (!data.length) break;
    const { error: delErr } = await supabase.from("conversations").delete().in("id", data.map((c) => c.id));
    if (delErr) throw delErr;
    if (data.length < 200) break;
  }
  return removed;
}

async function purgeAudit() {
  // a trigger da auditoria só deixa apagar o que já passou do prazo de retenção
  const { error } = await supabase.from("message_audit").delete().lt("at", daysAgo(CONV_DAYS()));
  if (error && !/message_audit/.test(error.message)) throw error;
}

export async function runRetention() {
  await purgeAudit().catch((e) => console.error("[Retenção] auditoria:", e.message));
  const media = await purgeMedia().catch((e) => { console.error("[Retenção] anexos:", e.message); return 0; });
  const convs = await purgeConversations().catch((e) => { console.error("[Retenção] conversas:", e.message); return 0; });
  if (media || convs) console.log(`[Retenção] ${media} anexo(s) e ${convs} mensagem(ns) com mais de ${CONV_DAYS()} dias removidos.`);
  return { media, conversations: convs };
}

export function startRetentionJob() {
  if (process.env.RETENTION_DISABLED === "1") return;
  setTimeout(() => runRetention(), 5 * 60 * 1000); // 5 min depois de subir
  setInterval(() => runRetention(), 24 * 60 * 60 * 1000);
}
