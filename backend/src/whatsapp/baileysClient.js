import { guardedSend, noteIncoming, noteConnected, notePaired, noteDelivered, runAs } from "./sendGuard.js";
import crypto from "crypto";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  downloadMediaMessage,
  BufferJSON,
  Browsers
} from "baileys";
import { supabase, findGroupSender } from "../config/db.js";
import QRCode from "qrcode";
const callCache = new Map();
/** Configuração de ligações do canal (guardada em account_integrations, provider "channel_calls"). */
export async function getCallSettings(accountId, channelId) {
  const k = accountId, hit = callCache.get(k);
  if (hit && Date.now() - hit.t < 60000) return hit.v[channelId] || null;
  const { data } = await supabase.from("account_integrations").select("config").eq("account_id", accountId).eq("provider", "channel_calls").maybeSingle();
  const v = data?.config || {};
  callCache.set(k, { t: Date.now(), v });
  return v[channelId] || null;
}
export function clearCallCache(accountId) { callCache.delete(accountId); }
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import pino from "pino";

import {
  findOrCreateConversation,
  addMessage,
  updateConversation,
  setChannelStatus,
  listWhatsAppChannels,
  getMessageByWhatsAppId,
  addReaction,
  upsertContacts,
  setConversationAvatar,
  markConversationAsGroup,
  updateMessageStatusByWaId,
  markDeletedByWaId,
  getCloudChannel,
  mergeDuplicateConversations,
  dedupeContacts,
  markEditedByWaId,
  invalidateConversations,
  freshDepartment
} from "../config/db.js";
import { cloudSendText, cloudSendMediaLink, cloudSendLocation, cloudSendContact, cloudReact } from "../meta/cloudClient.js";
import { toWebp } from "../imageTools.js";
import { logChannelDrop } from "../governance.js";
import { waUp, waDown, waForget } from "../alerts.js";

// Status do WhatsApp (proto WebMessageInfo.Status) -> tiques do painel
const WA_STATUS = { 1: "pending", 2: "sent", 3: "delivered", 4: "read", 5: "read" };

/** Texto de qualquer tipo de mensagem (pra mostrar o trecho citado). */
function textOf(m) {
  if (!m) return "";
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption || (m.imageMessage ? "📷 Foto" : "") ||
    m.videoMessage?.caption || (m.videoMessage ? "🎥 Vídeo" : "") ||
    (m.audioMessage ? "🎤 Áudio" : "") ||
    m.documentMessage?.fileName || (m.documentMessage ? "📄 Documento" : "") ||
    (m.contactMessage ? `👤 ${m.contactMessage.displayName || "Contato"}` : "") ||
    (m.locationMessage ? "📍 Localização" : "") ||
    (m.stickerMessage ? "Figurinha" : "")
  );
}

// Nome dos grupos (cache por 1h para não consultar o WhatsApp a cada mensagem)
const groupNames = new Map();
async function groupSubject(sock, jid) {
  const hit = groupNames.get(jid);
  if (hit && Date.now() - hit.at < 3600000) return hit.name;
  try {
    const meta = await sock.groupMetadata(jid);
    groupNames.set(jid, { name: meta.subject, at: Date.now() });
    return meta.subject;
  } catch {
    return hit?.name || "Grupo";
  }
}

// Quem é quem nos grupos (para mostrar @Nome no lugar do código e para marcar pessoas).
// Chave: só os dígitos do id (número ou @lid) -> { name, phone }
const memberBook = new Map();
const digitsOf = (j) => String(j || "").split("@")[0].split(":")[0];
function rememberMember(groupJid, ids, info) {
  if (!info?.name && !info?.phone) return;
  let book = memberBook.get(groupJid);
  if (!book) { book = new Map(); memberBook.set(groupJid, book); }
  for (const id of ids) { const d = digitsOf(id); if (d) book.set(d, { ...(book.get(d) || {}), ...Object.fromEntries(Object.entries(info).filter(([, v]) => v)) }); }
}
async function memberInfo(groupJid, conversationId, jid) {
  const d = digitsOf(jid);
  const hit = memberBook.get(groupJid)?.get(d);
  if (hit?.name) return hit;
  const found = conversationId ? await findGroupSender(conversationId, d).catch(() => null) : null;
  if (found) { rememberMember(groupJid, [d], found); return found; }
  return hit || (/^\d{8,15}$/.test(d) && !jid.endsWith("@lid") ? { phone: d } : null);
}

/** Participantes de um grupo, com nome quando o Helora já viu a pessoa falar. */
export async function getGroupMembers(channelId, groupJid, conversationId) {
  const sock = liveSock(channelId);
  const meta = await sock.groupMetadata(groupJid);
  const me = digitsOf(sock.user?.id), meLid = digitsOf(sock.user?.lid);
  const out = [];
  for (const p of meta.participants || []) {
    const ids = [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean);
    if (ids.some((i) => [me, meLid].includes(digitsOf(i)))) continue;
    let info = null;
    for (const i of ids) { info = await memberInfo(groupJid, conversationId, i); if (info?.name) break; }
    const phone = info?.phone || digitsOf(ids.find((i) => i.endsWith("@s.whatsapp.net")) || "") || null;
    out.push({ jid: p.id, name: info?.name || null, phone: /^\d{8,15}$/.test(phone || "") ? phone : null, admin: !!p.admin });
  }
  return out.sort((a, b) => (a.name || "~").localeCompare(b.name || "~", "pt-BR"));
}
import { handleIncoming } from "../bot/engine.js";
import { uploadMedia } from "../storage.js";
import { restoreSession, scheduleBackup, deleteSessionBackup, hasBackup, claimSession, ownsSession, flushBackup } from "./sessionBackup.js";


// Versão do WhatsApp Web: o WhatsApp recusa (código 405, "cliente antigo") versões velhas.
// Lê a versão atual direto do web.whatsapp.com; se falhar, usa a publicada pelo Baileys. Guarda por 1h.
let waVer = null;
export async function waVersion(force = false) {
  if (!force && waVer && Date.now() - waVer.at < 3600e3) return waVer.version;
  let r = await fetchLatestWaWebVersion({}).catch(() => null);
  if (!r?.isLatest) r = await fetchLatestBaileysVersion().catch(() => null);
  const version = r?.version || waVer?.version;
  if (version && String(version) !== String(waVer?.version)) console.log(`[WhatsApp] versão do WhatsApp Web: ${version.join(".")}${r?.isLatest ? "" : " (padrão)"}`);
  waVer = { version, at: r?.isLatest ? Date.now() : Date.now() - 3300e3 };
  return version;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// No Railway, aponte SESSIONS_DIR pro volume persistente (ex: /data/sessions).
const SESSIONS_ROOT = process.env.SESSIONS_DIR || path.join(__dirname, "..", "..", "sessions");
fs.mkdirSync(SESSIONS_ROOT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sessionFolder = (channelId) => path.join(SESSIONS_ROOT, channelId);
const hasSavedSession = (channelId) => fs.existsSync(path.join(sessionFolder(channelId), "creds.json"));

// Uma conexão Baileys por DISPOSITIVO (não mais por conta — uma conta pode
// ter vários números de WhatsApp).
// channelId -> { sock, status, qr, pairingCode, phone, accountId, retries, stopped }
const connections = new Map();
// Último sinal recebido de cada número (qualquer pacote do WhatsApp). Fica mesmo se a conexão cair,
// para a tela de Canais mostrar "sem sinal desde 17:23".
const lastSignal = new Map();
// Reenvio quando o celular do contato não consegue abrir a mensagem (chave de criptografia nova/quebrada):
// o WhatsApp dele pede de novo e o Baileys precisa do conteúdo original (getMessage). Sem isso a mensagem
// ficava com 1 risquinho para sempre e não aparecia nem no celular do número.
const sentCache = new Map(); // id da mensagem -> conteúdo
function cacheSent(m) {
  if (!m?.key?.id || !m.message) return;
  sentCache.set(m.key.id, m.message);
  if (sentCache.size > 5000) sentCache.delete(sentCache.keys().next().value);
}
// Depois de ler o QR Code o número vira um "aparelho novo" com chaves novas. O celular do contato ainda
// pode guardar a chave antiga e não conseguir abrir a mensagem (fica 1 risquinho até ele responder).
// Na 1ª mensagem para cada contato após o pareamento, força buscar a chave atual dele antes de enviar.
const freshPairAt = new Map(); // canal -> quando leu o QR Code
const forcedJids = new Map();  // canal -> contatos que já tiveram a chave renovada
// Mensagem recebida que o WhatsApp entrega duas vezes seguidas: grava uma só.
const recentIn = new Map();
const retryCounter = (() => {
  const m = new Map();
  return { get: (k) => m.get(k), set: (k, v) => { m.set(k, v); if (m.size > 5000) m.delete(m.keys().next().value); }, del: (k) => m.delete(k), flushAll: () => m.clear() };
})();
const connectedSince = new Map();
// Motivo da última queda de cada número, para a tela de Canais explicar o que aconteceu.
const lastDrop = new Map();
const noteDrop = (channelId, reason) => lastDrop.set(channelId, { reason, at: new Date().toISOString() });
let shuttingDown = false;
// Ao desligar (deploy novo), solta os números na hora e grava a sessão, para o processo novo assumir limpo
async function shutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[WhatsApp] ${sig}: soltando ${connections.size} número(s) para o novo servidor.`);
  await Promise.all([...connections.entries()].map(async ([id, c]) => {
    c.stopped = true;
    clearTimeout(c.reconnectTimer);
    await flushBackup(id, sessionFolder(id));
    try { c.sock?.end(undefined); } catch {}
  }));
  setTimeout(() => process.exit(0), 1500);
}
process.once("SIGTERM", () => shutdown("SIGTERM"));

// Monitor: conexão "conectada" mas sem nenhum sinal há 3 min está morta por dentro (rede caiu sem aviso).
// Fecha de propósito para o religamento automático entrar.
setInterval(() => {
  if (shuttingDown) return;
  for (const [id, c] of connections) {
    if (c.stopped || c.status !== "connected" || !c.wsHooked || !c.lastSignalAt) continue;
    if (Date.now() - c.lastSignalAt > 3 * 60 * 1000) {
      console.warn(`[WhatsApp] Dispositivo ${id}: sem sinal há mais de 3 min. Reconectando.`);
      c.lastSignalAt = Date.now();
      try { c.sock?.end(new Error("sem sinal")); } catch {}
    }
  }
}, 60 * 1000).unref?.();
process.once("SIGINT", () => shutdown("SIGINT"));

// Mesma pessoa em duas conversas (uma pelo número, outra pelo ID interno "@lid" que o WhatsApp
// passou a usar): a cada 10 min junta as duplicadas de cada número conectado, um por vez.
setInterval(async () => {
  if (shuttingDown) return;
  for (const [id, c] of [...connections]) {
    if (c.stopped || c.status !== "connected" || !c.accountId) continue;
    try { await mergeDuplicateConversations(c.accountId, id); } catch (e) { console.error("[Mesclar]", e?.message); }
  }
}, 10 * 60 * 1000).unref?.();

const MEDIA_TYPE_MAP = {
  imageMessage: "image",
  videoMessage: "video",
  documentMessage: "document",
  audioMessage: "audio",
  stickerMessage: "sticker"
};

// Documento com legenda, mensagem temporária e visualização única chegam "embrulhados":
// tira o embrulho para o arquivo ser reconhecido (senão o PDF com legenda some).
function unwrapMessage(msg) {
  for (let i = 0; i < 5 && msg?.message; i++) {
    const m = msg.message;
    const w = m.documentWithCaptionMessage || m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension;
    if (w?.message && !m.protocolMessage) msg.message = w.message; else break;
  }
  return msg;
}

export function getWhatsAppStatus(channelId) {
  const conn = connections.get(channelId);
  const last = lastSignal.get(channelId) || null;
  const signal = { lastSignalAt: last ? new Date(last).toISOString() : null, connectedSince: connectedSince.get(channelId) || null, lastDrop: lastDrop.get(channelId) || null };
  if (!conn) return { status: "disconnected", qr: null, pairingCode: null, phone: null, ...signal };
  // "Conectado" só vale com sinal recente; sem sinal há mais de 3 min é mostrado como instável
  const stale = conn.status === "connected" && last && Date.now() - last > 3 * 60 * 1000;
  return {
    status: stale ? "unstable" : conn.status,
    qr: conn.qr,
    pairingCode: conn.pairingCode || null,
    phone: conn.phone || null,
    ...signal
  };
}

const dropLog = new Map(); // quedas recentes por canal (proteção contra tempestade de reconexão)
function liveSock(channelId) {
  const conn = connections.get(channelId);
  if (!conn?.sock || conn.status !== "connected") throw new Error("O WhatsApp deste canal está desconectado. Reconecte em Canais.");
  return conn.sock;
}

/**
 * Mensagem que a empresa mandou direto pelo celular / WhatsApp Web (fromMe).
 * Se não foi o próprio Helora que enviou: grava na conversa como "Celular" e
 * põe a conversa em modo atendente, para o bot não responder o cliente.
 */
async function handleOwnPhoneMessage(accountId, channelId, msg) {
  let jid = cleanJid(msg.key.remoteJid);
  if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter") || jid.endsWith("@broadcast")) return;
  const ts = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp ?? 0) * 1000;
  // Até 7 dias: o WhatsApp entrega depois o que foi enviado pelo celular enquanto o Helora estava fora do ar
  if (ts && Date.now() - ts > 7 * 86400000) return;
  const late = !!ts && Date.now() - ts > 15 * 60 * 1000;
  // Dá tempo do Helora gravar o que ele mesmo enviou (painel, bot, campanhas)
  await new Promise((r) => setTimeout(r, 6000));
  if (await getMessageByWhatsAppId(accountId, msg.key.id).catch(() => null)) return;

  const inner = msg.message.ephemeralMessage?.message || msg.message.viewOnceMessage?.message || msg.message;
  const mediaKey = Object.keys(inner).find((k) => MEDIA_TYPE_MAP[k]);
  const text = inner.conversation || inner.extendedTextMessage?.text || (mediaKey ? inner[mediaKey]?.caption || "" : "");
  const mediaType = mediaKey ? MEDIA_TYPE_MAP[mediaKey] : null;
  // Localização e contato enviados pelo celular da empresa também entram na conversa
  const locMsg = inner.locationMessage || inner.liveLocationMessage;
  const cardMsg = inner.contactMessage;
  const specialExtra = locMsg
    ? { type: "location", lat: locMsg.degreesLatitude, lng: locMsg.degreesLongitude, name: locMsg.name || null, address: locMsg.address || null }
    : cardMsg
      ? { type: "contact", name: cardMsg.displayName || "Contato", phone: /waid=(\d+)/.exec(cardMsg.vcard || "")?.[1] || null }
      : null;
  if (!text && !mediaType && !specialExtra) return;

  const isGroup = jid.endsWith("@g.us");
  // ID interno (@lid): tenta descobrir o número real, para cair na conversa do cliente (e não criar uma com o código)
  let pnJid = [msg.key.remoteJidAlt, jid].map(cleanJid).find(isPn) || "";
  if (!pnJid && !isGroup && isLid(jid)) pnJid = await resolvePnJid(connections.get(channelId)?.sock, jid, { msg }).catch(() => "") || "";
  const lidJid = isLid(jid) ? jid : "";
  if (pnJid && lidJid) jid = pnJid;
  const phone = pnJid.split("@")[0].split(":")[0];
  const groupName = isGroup ? await groupSubject(connections.get(channelId)?.sock, jid) : null;
  const conversation = await findOrCreateConversation({
    accountId,
    platform: "whatsapp",
    externalId: jid,
    altExternalIds: isGroup ? [] : [pnJid, lidJid].filter((j) => j && j !== jid),
    phone: !isGroup && /^\d{10,15}$/.test(phone) ? phone : null,
    name: isGroup ? groupName : /^\d{10,15}$/.test(phone) ? `+${phone}` : "Contato (número não identificado)",
    channelId
  });
  if (await getMessageByWhatsAppId(accountId, msg.key.id).catch(() => null)) return;

  // Foto, áudio, vídeo, documento e figurinha também ficam registrados
  let mediaUrl = null;
  if (mediaType) {
    try {
      let buffer = await downloadMediaMessage(msg, "buffer", {}, { logger: pino({ level: "silent" }) });
      let ext = { image: "jpg", video: "mp4", document: "pdf", audio: "ogg", sticker: "webp" }[mediaType] || "bin";
      let contentType = inner[mediaKey]?.mimetype || "application/octet-stream";
      if (mediaType === "document" && inner[mediaKey]?.fileName?.includes(".")) ext = inner[mediaKey].fileName.split(".").pop();
      if (mediaType === "image") {
        const webp = await toWebp(buffer);
        if (webp) { buffer = webp; ext = "webp"; contentType = "image/webp"; }
      }
      mediaUrl = await uploadMedia({ accountId, buffer, extension: ext, contentType });
    } catch (err) {
      console.error("[WhatsApp] Falha ao baixar mídia enviada pelo celular:", err.message);
    }
  }

  await addMessage({
    accountId,
    conversationId: conversation.id,
    direction: "out",
    author: "operator",
    text: text || (mediaUrl ? "" : mediaType === "audio" ? "🎤 Áudio enviado pelo celular" : "📎 Arquivo enviado pelo celular"),
    mediaUrl,
    mediaType: mediaUrl ? mediaType : null,
    whatsappMessageId: msg.key.id,
    senderName: "Envio externo (celular)",
    status: "sent",
    forwarded: isForwardedMsg(inner),
    extra: { fromPhone: true, ...(specialExtra || {}) },
    ...(ts ? { timestamp: new Date(ts).toISOString() } : {})
  });

  if (isGroup) {
    // Grupo nunca entra na fila: marca como grupo, com o nome real
    if (!conversation.isGroup || conversation.isNew || /@g\.us$/.test(conversation.name || "")) {
      await markConversationAsGroup(conversation.id, groupName).catch(() => {});
      if (conversation.isNew) await updateConversation(accountId, conversation.id, { isNew: false }).catch(() => {});
    }
    return;
  }
  if (late) return;
  // Empresa está falando com o cliente: bot sai do caminho.
  const patch = {
    mode: "human",
    isNew: false,
    botNodeId: null,
    flowVars: { ...(conversation.flowVars || {}), __phoneAt: new Date().toISOString() }
  };
  if (conversation.status === "resolved") patch.status = "open";
  await updateConversation(accountId, conversation.id, patch);
}

export async function sendWhatsAppMessage(channelId, jid, text, { quoted = null, forwarded = false, mentions = null } = {}) {
  const cloud = await getCloudChannel(channelId);
  if (cloud) return cloudSendText(cloud, jid, text, { quotedWaId: quoted?.key?.id });
  const sock = liveSock(channelId);
  const content = forwarded ? { text, contextInfo: { isForwarded: true, forwardingScore: 1 } } : { text };
  if (mentions?.length && jid.endsWith("@g.us")) {
    content.mentions = mentions === "all" || mentions.includes("all")
      ? (await sock.groupMetadata(jid)).participants.map((p) => p.id)
      : mentions;
  }
  const sent = await guardedSend(channelId, jid, { text, sock }, () => sock.sendMessage(jid, content, quoted ? { quoted } : undefined));
  return sent?.key?.id || null;
}

/** Envia qualquer conteúdo já montado (contato, localização...). */
export async function sendWhatsAppPayload(channelId, jid, payload) {
  const cloud = await getCloudChannel(channelId);
  if (cloud) {
    if (payload.location)
      return cloudSendLocation(cloud, jid, { lat: payload.location.degreesLatitude, lng: payload.location.degreesLongitude, name: payload.location.name, address: payload.location.address });
    if (payload.contacts) {
      const vcard = payload.contacts.contacts?.[0]?.vcard || "";
      return cloudSendContact(cloud, jid, { name: payload.contacts.displayName, phone: /waid=(\d+)/.exec(vcard)?.[1] || "" });
    }
    if (payload.sticker) {
      const url = await uploadMedia({ accountId: cloud.accountId, buffer: payload.sticker, extension: "webp", contentType: "image/webp" });
      return cloudSendMediaLink(cloud, jid, { url, mediaType: "sticker" });
    }
    throw new Error("Este tipo de envio ainda não é suportado pela API oficial.");
  }
  const sock = liveSock(channelId);
  const sent = await guardedSend(channelId, jid, { text: "", sock }, () => sock.sendMessage(jid, payload));
  return sent?.key?.id || null;
}

/** Quem está online agora (presença recebida nos últimos 2 min) — só de quem o painel acompanha. */
export function getOnlineJids(channelId) {
  const conn = connections.get(channelId);
  const out = new Set();
  for (const [jid, p] of conn?.presence || []) {
    if (Date.now() - p.at < 120000 && ["available", "composing", "recording"].includes(p.state)) out.add(jid);
  }
  return out;
}

/** Avisa o cliente que o atendente está digitando ("composing") ou parou ("paused"). */
export async function sendPresence(channelId, jid, state) {
  if (await getCloudChannel(channelId)) return; // a API oficial não tem "digitando"
  const conn = connections.get(channelId);
  if (!conn?.sock || conn.status !== "connected") return;
  await conn.sock.sendPresenceUpdate(state, jid);
}

/** Painel pergunta se o cliente está digitando (inscreve na presença dele na 1ª vez). */
export async function watchPresence(channelId, jid) {
  const conn = connections.get(channelId);
  if (!conn?.sock || conn.status !== "connected") return { typing: false };
  conn.presence = conn.presence || new Map();
  conn.presenceSubs = conn.presenceSubs || new Map();
  const subAt = conn.presenceSubs.get(jid) || 0;
  if (Date.now() - subAt > 5 * 60 * 1000) {
    conn.presenceSubs.set(jid, Date.now());
    conn.sock.presenceSubscribe(jid).catch(() => {});
  }
  const p = conn.presence.get(jid);
  const fresh = p && Date.now() - p.at < 12000;
  return { typing: !!(fresh && p.state === "composing"), recording: !!(fresh && p.state === "recording") };
}

/** "Apagar para todos". */
/** Edita uma mensagem já enviada (o WhatsApp aceita até 15 minutos depois do envio). */
export async function editWhatsAppMessage(channelId, jid, id, text) {
  await liveSock(channelId).sendMessage(jid, { text, edit: { remoteJid: jid, id, fromMe: true } });
}

export async function deleteWhatsAppMessage(channelId, jid, { id, fromMe = true }) {
  if (await getCloudChannel(channelId)) throw new Error("A API oficial do WhatsApp não permite apagar mensagens enviadas.");
  await liveSock(channelId).sendMessage(jid, { delete: { remoteJid: jid, id, fromMe } });
}

/** Marca "Encaminhada" do WhatsApp — sem ela, áudio encaminhado parece gravado por quem enviou. */
const FORWARDED = { contextInfo: { isForwarded: true, forwardingScore: 1 } };
const isForwardedMsg = (inner) => Object.values(inner || {}).some((v) => !!v?.contextInfo?.isForwarded);

export async function sendWhatsAppMedia(channelId, jid, { buffer, mediaType, mimetype, caption, fileName, quoted = null, seconds, forwarded = false }) {
  const cloud = await getCloudChannel(channelId);
  if (cloud) {
    const ext = (fileName || "").split(".").pop() || (mediaType === "audio" ? "ogg" : "bin");
    const url = await uploadMedia({ accountId: cloud.accountId, buffer, extension: ext, contentType: mimetype || (mediaType === "audio" ? "audio/ogg" : "application/octet-stream") });
    return cloudSendMediaLink(cloud, jid, { url, mediaType, caption, fileName });
  }
  const conn = { sock: liveSock(channelId) };

  const payload =
    mediaType === "image"
      ? { image: buffer, caption }
      : mediaType === "video"
        ? { video: buffer, caption }
        : mediaType === "audio"
          ? { audio: buffer, mimetype: "audio/ogg; codecs=opus", ptt: true, ...(seconds ? { seconds } : {}) }
          : { document: buffer, mimetype, fileName: fileName || "arquivo", caption };

  const sent = await guardedSend(channelId, jid, { text: caption || "", sock: conn.sock }, () => conn.sock.sendMessage(jid, forwarded ? { ...payload, ...FORWARDED } : payload, quoted ? { quoted } : undefined));
  return sent?.key?.id || null;
}

export async function sendWhatsAppReaction(channelId, jid, { id, fromMe }, emoji) {
  const cloud = await getCloudChannel(channelId);
  if (cloud) return cloudReact(cloud, jid, id, emoji);
  const conn = connections.get(channelId);
  if (!conn?.sock) throw new Error("Este dispositivo de WhatsApp não está conectado.");
  await conn.sock.sendMessage(jid, {
    react: { text: emoji || "", key: { remoteJid: jid, id, fromMe } }
  });
}

/** Marca como lidas no WhatsApp do aparelho (tique azul pro cliente e some o "não lida" no celular). */
export async function markWhatsAppRead(channelId, jid, ids = []) {
  if (!channelId || !jid || !ids.length) return;
  const cloud = await getCloudChannel(channelId).catch(() => null);
  if (cloud) return;
  const conn = connections.get(channelId);
  if (!conn?.sock) return;
  try {
    await conn.sock.readMessages(ids.map((id) => ({ remoteJid: jid, id, fromMe: false })));
    if (conn.sock.chatModify) {
      await conn.sock.chatModify({ markRead: true, lastMessages: [] }, jid).catch(() => {});
    }
  } catch (err) {
    console.warn("[WhatsApp] Falha ao marcar como lida:", err.message);
  }
}

async function publishStatus(channelId) {
  const conn = connections.get(channelId);
  if (!conn) return;
  try {
    await setChannelStatus(channelId, { status: conn.status, qr: conn.qr });
  } catch (err) {
    console.error(`[Supabase] Falha ao gravar status do canal ${channelId}:`, err.message);
  }
}

/**
 * Desliga a conexão de um dispositivo.
 * - logout: avisa o WhatsApp (o aparelho some da lista "Aparelhos conectados")
 * - wipe: apaga a sessão salva em disco (o próximo connect gera QR novo)
 */
export async function stopWhatsAppForChannel(channelId, { logout = false, wipe = false } = {}) {
  waForget(channelId);
  const conn = connections.get(channelId);
  if (conn) {
    conn.stopped = true;
    clearTimeout(conn.reconnectTimer);
    if (wipe) await noteGap(conn, channelId).catch(() => {});
    if (logout) {
      try {
        await conn.sock?.logout();
      } catch {}
    }
    try {
      conn.sock?.end(undefined);
    } catch {}
    connections.delete(channelId);
  }
  if (wipe) {
    await fs.promises.rm(sessionFolder(channelId), { recursive: true, force: true });
    await deleteSessionBackup(channelId);
  }
  await setChannelStatus(channelId, { status: "disconnected", qr: null }).catch(() => {});
}

/**
 * Botão "Conectar" do painel: se já está conectado não faz nada; senão
 * (re)abre a conexão — com sessão salva reconecta direto, sem sessão gera QR.
 */
export async function connectWhatsAppChannel(channelId, accountId) {
  const current = connections.get(channelId);
  if (current && (current.status === "connected" || current.qr || current.pairingCode)) return getWhatsAppStatus(channelId);
  await stopWhatsAppForChannel(channelId);
  await startWhatsAppForChannel(channelId, accountId);
  return getWhatsAppStatus(channelId);
}

/** "Gerar novo QR Code": descarta a sessão antiga e começa do zero. */
export async function resetWhatsAppChannel(channelId, accountId) {
  await stopWhatsAppForChannel(channelId, { logout: true, wipe: true });
  await startWhatsAppForChannel(channelId, accountId);
  return getWhatsAppStatus(channelId);
}

/**
 * Conectar pelo número (sem câmera): o WhatsApp devolve um código de 8
 * caracteres que a pessoa digita no celular em
 * Aparelhos conectados → Conectar aparelho → Conectar com número de telefone.
 */
export async function requestWhatsAppPairingCode(channelId, accountId, phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 12 || digits.length > 15) {
    throw new Error("Número inválido. Use DDI + DDD + número, ex: 5584999998888.");
  }

  await stopWhatsAppForChannel(channelId, { logout: true, wipe: true });
  await startWhatsAppForChannel(channelId, accountId, { pairingPhone: digits });

  for (let i = 0; i < 40; i++) {
    const conn = connections.get(channelId);
    if (conn?.pairingCode) return getWhatsAppStatus(channelId);
    if (conn?.pairingError) throw new Error(conn.pairingError);
    await sleep(500);
  }
  throw new Error("O WhatsApp demorou para gerar o código. Tente de novo.");
}

// ---------------------------------------------------------------- Importar histórico
// Ao ler o QR Code, o celular manda o histórico das conversas. Com a importação ligada para o canal,
// o Helora guarda as mensagens dos últimos N dias (sem notificar, sem acionar bot/IA, sem contar como não lida).
const histKey = (channelId) => `hist_import_${channelId}`;
export async function getHistoryImport(accountId, channelId) {
  const { data } = await supabase.from("account_integrations").select("config").eq("account_id", accountId).eq("provider", histKey(channelId)).maybeSingle();
  return data?.config || null;
}
async function saveHistoryImport(accountId, channelId, cfg) {
  await supabase.from("account_integrations").upsert(
    { account_id: accountId, provider: histKey(channelId), config: cfg, status: "connected", updated_at: new Date().toISOString() },
    { onConflict: "account_id,provider" }
  );
}
export const HISTORY_DAYS = 15;

// ---------------------------------------------------------------- Buraco de uma desconexão
// Quando o número é desvinculado (pelo celular, pelo WhatsApp ou pelo botão), o que chega até a nova leitura do QR
// fica só no celular. Guardamos desde quando ficou fora e, ao parear de novo o MESMO número, aproveitamos o
// histórico que o celular manda na conexão para trazer essas mensagens (antes era descartado).
const gapKey = (channelId) => `wa_gap_${channelId}`;
const recoverWin = new Map(); // channelId -> { since, until } janela em que mensagem recuperada reabre a conversa
async function readGaps(accountId, channelId) {
  const { data } = await supabase.from("account_integrations").select("config").eq("account_id", accountId).eq("provider", gapKey(channelId)).maybeSingle();
  return data?.config?.phones || {};
}
const writeGaps = (accountId, channelId, phones) => supabase.from("account_integrations").upsert(
  { account_id: accountId, provider: gapKey(channelId), config: { phones }, status: "connected", updated_at: new Date().toISOString() }, { onConflict: "account_id,provider" }).then(() => {}, () => {});
async function noteGap(conn, channelId) {
  if (!conn?.accountId || !conn.phone) return;
  const phones = await readGaps(conn.accountId, channelId).catch(() => ({}));
  if (phones[conn.phone] && Date.now() - phones[conn.phone] < 7 * 86400000) return; // já fora do ar: vale o começo
  phones[conn.phone] = conn.lastSignalAt || Date.now();
  await writeGaps(conn.accountId, channelId, phones);
}
/** Ao conectar: se este número estava fora, abre a janela de recuperação (máx. 7 dias). */
async function openGap(accountId, channelId, phone) {
  const phones = await readGaps(accountId, channelId).catch(() => ({}));
  const since = phones[phone];
  if (!since) return;
  delete phones[phone];
  recoverWin.set(channelId, { since: Math.max(since - 5 * 60000, Date.now() - 7 * 86400000), until: Date.now() + 40 * 60000 });
  await writeGaps(accountId, channelId, phones);
  console.log(`[Recuperar] ${channelId}: número ficou fora desde ${new Date(since).toISOString()}; buscando o que chegou nesse período`);
}
const recoverOf = (channelId) => { const w = recoverWin.get(channelId); return w && w.until > Date.now() ? w : null; };
// Importação em andamento por canal (com o número conectado): contadores ficam aqui e vão para o banco aos poucos
const histJobs = new Map(); // channelId -> { accountId, since, imported, conversations, done, total, stop }

/**
 * Pede a importação dos últimos 15 dias.
 * - Número conectado: começa na hora, sem desconectar (pede ao celular conversa por conversa).
 * - Número desconectado: fica "pending" e começa sozinho quando o número conectar.
 */
export async function requestHistoryImport(accountId, channelId) {
  const connected = connections.get(channelId)?.status === "connected";
  const cfg = { days: HISTORY_DAYS, mode: "ondemand", status: connected ? "running" : "pending", requestedAt: new Date().toISOString(), imported: 0, conversations: 0, done: 0, total: 0 };
  await saveHistoryImport(accountId, channelId, cfg);
  if (connected) startOnDemandImport(channelId, accountId, cfg);
  return cfg;
}

/**
 * Importa o histórico com o número conectado: para cada conversa com movimento nos últimos 15 dias,
 * pede ao celular as 50 mensagens anteriores à mais antiga que o Helora tem, e repete até cobrir os 15 dias.
 * As mensagens chegam pelo evento de histórico (ON_DEMAND) e entram sem duplicar, sem notificar e sem bot.
 */
function startOnDemandImport(channelId, accountId, cfg) {
  if (histJobs.has(channelId)) return;
  const since = Date.now() - HISTORY_DAYS * 86400000;
  const job = { accountId, since, imported: cfg.imported || 0, conversations: cfg.conversations || 0, done: 0, total: 0, stop: false };
  histJobs.set(channelId, job);
  const save = (extra = {}) => saveHistoryImport(accountId, channelId, { ...cfg, imported: job.imported, conversations: job.conversations, done: job.done, total: job.total, updatedAt: new Date().toISOString(), ...extra }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const oldestOf = async (convId) => (await supabase.from("messages").select("whatsapp_message_id, timestamp, direction")
    .eq("conversation_id", convId).not("whatsapp_message_id", "is", null).order("timestamp", { ascending: true }).limit(1).maybeSingle()).data;

  (async () => {
    const { data: convs } = await supabase.from("conversations").select("id, external_id")
      .eq("account_id", accountId).eq("channel_id", channelId).eq("platform", "whatsapp")
      .gte("last_message_at", new Date(since).toISOString()).order("last_message_at", { ascending: false }).limit(400);
    const list = (convs || []).filter((c) => c.external_id && !c.external_id.endsWith("@newsletter") && !c.external_id.endsWith("@broadcast"));
    job.total = list.length;
    if (!list.length) {
      // Empresa nova: o Helora ainda não tem conversas deste número para puxar uma a uma.
      // O histórico só vem lendo o QR de novo (o WhatsApp manda as conversas recentes na conexão).
      job.needQr = true;
      return;
    }
    await save({ status: "running" });
    console.log(`[Histórico] ${channelId}: importando ${HISTORY_DAYS} dias de ${list.length} conversa(s) com o número conectado`);
    for (const c of list) {
      if (job.stop) break;
      for (let round = 0; round < 8; round++) {
        const oldest = await oldestOf(c.id);
        if (!oldest || new Date(oldest.timestamp).getTime() <= since) break; // já cobre os 15 dias (ou não há ponto de partida)
        const sock = liveSock(channelId); // para se o número cair
        await sock.fetchMessageHistory(50, { remoteJid: c.external_id, id: oldest.whatsapp_message_id, fromMe: oldest.direction === "out" }, new Date(oldest.timestamp).getTime());
        // Espera a resposta do celular chegar e ser gravada
        let moved = false;
        for (let w = 0; w < 6 && !moved; w++) {
          await sleep(1500);
          const now = await oldestOf(c.id);
          moved = now && now.whatsapp_message_id !== oldest.whatsapp_message_id;
        }
        if (!moved) break; // o celular não tem mais mensagens antigas dessa conversa
        await sleep(800);
      }
      job.done++;
      if (job.done % 10 === 0) await save();
      await sleep(1000); // devagar, para não sobrecarregar o celular
    }
  })()
    .then(async () => {
      if (job.needQr) {
        await save({ status: "pending", needQr: true });
        console.log(`[Histórico] ${channelId}: nenhuma conversa no Helora ainda; aguardando nova leitura do QR`);
        return;
      }
      await fixLidConversations(channelId, accountId).catch(() => {});
      await save({ status: "done", finishedAt: new Date().toISOString() });
      console.log(`[Histórico] ${channelId}: concluído, ${job.imported} mensagens em ${job.conversations} conversa(s)`);
    })
    .catch(async (err) => {
      console.warn(`[Histórico] ${channelId}: parou (${err.message}). Continua quando o número reconectar.`);
      await save({ status: "pending", lastError: err.message });
    })
    .finally(() => histJobs.delete(channelId));
}

/** Chamado quando o número conecta: retoma a importação pendente. */
async function resumeHistoryImport(channelId, accountId) {
  const cfg = await getHistoryImport(accountId, channelId).catch(() => null);
  if (!cfg || !(cfg.status === "pending" || cfg.status === "running")) return;
  if (cfg.needQr) cfg.needQr = false; // reconectou: o histórico da conexão já chegou; agora completa conversa por conversa
  // Dá um tempo para o WhatsApp terminar a sincronização inicial da conexão
  setTimeout(() => {
    if (connections.get(channelId)?.status === "connected") startOnDemandImport(channelId, accountId, { ...cfg, days: HISTORY_DAYS, mode: "ondemand" });
  }, 45000);
}

const HIST_TEXT = (inner) => {
  const t = textOf(inner);
  if (inner?.imageMessage) return inner.imageMessage.caption ? `📷 ${inner.imageMessage.caption}` : "📷 Foto (histórico)";
  if (inner?.videoMessage) return inner.videoMessage.caption ? `🎥 ${inner.videoMessage.caption}` : "🎥 Vídeo (histórico)";
  if (inner?.audioMessage) return "🎤 Áudio (histórico)";
  if (inner?.documentMessage) return `📄 ${inner.documentMessage.fileName || "Documento"} (histórico)`;
  return t;
};

// ---------- Número real em vez do ID interno "@lid" ----------
const cleanJid = (j) => String(j || "").replace(/:\d+@/, "@");
const isLid = (j) => /@lid$/.test(String(j || ""));
const isPn = (j) => /@s\.whatsapp\.net$/.test(String(j || ""));

/** Pares @lid -> número que o WhatsApp manda junto do histórico (conversas e contatos). */
function collectLidPairs(chats, contacts) {
  const pairs = new Map();
  for (const it of [...(chats || []), ...(contacts || [])]) {
    if (!it || typeof it !== "object") continue;
    const vals = [it.id, it.jid, it.lid, it.lidJid, it.pnJid, it.phoneNumber, it.pn].filter((v) => typeof v === "string").map(cleanJid);
    const lid = vals.find(isLid);
    let pn = vals.find(isPn);
    if (!pn && typeof it.phoneNumber === "string" && /^\d{8,15}$/.test(it.phoneNumber)) pn = `${it.phoneNumber}@s.whatsapp.net`;
    if (lid && pn) pairs.set(lid, pn);
  }
  return pairs;
}

/** Descobre o número (@s.whatsapp.net) de uma conversa que veio só com @lid. */
async function resolvePnJid(sock, jid, { msg = null, pairs = null } = {}) {
  const fromMsg = [msg?.key?.senderPn, msg?.key?.remoteJidAlt, jid].map(cleanJid).find(isPn);
  if (fromMsg) return fromMsg;
  const lid = [jid, msg?.key?.remoteJidAlt, msg?.key?.senderLid].map(cleanJid).find(isLid);
  if (!lid) return "";
  if (pairs?.get(lid)) return pairs.get(lid);
  try {
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(lid);
    if (pn) return cleanJid(pn);
  } catch {}
  return "";
}

/**
 * Conserta conversas que ficaram com o código "@lid" no lugar do número
 * (ex.: importadas antes desta correção): descobre o número e corrige telefone e nome.
 */
export async function fixLidConversations(channelId, accountId) {
  const sock = connections.get(channelId)?.sock;
  if (!sock || connections.get(channelId)?.status !== "connected") return 0;
  const { data: convs } = await supabase.from("conversations").select("id, external_id, name, phone")
    .eq("account_id", accountId).eq("channel_id", channelId).eq("platform", "whatsapp")
    .like("external_id", "%@lid").is("phone", null).limit(1000);
  let fixed = 0;
  for (const c of convs || []) {
    const pnJid = await resolvePnJid(sock, c.external_id);
    const phone = pnJid.split("@")[0];
    if (!/^\d{10,15}$/.test(phone)) continue;
    const patch = { phone };
    if (!c.name || c.name.includes("@") || /^\+?[\d\s()-]+$/.test(c.name)) patch.name = `+${phone}`;
    await supabase.from("conversations").update(patch).eq("id", c.id).then(() => fixed++, () => {});
  }
  if (fixed) console.log(`[Histórico] ${channelId}: ${fixed} conversa(s) com @lid corrigidas para o número`);
  // Mesma pessoa em duas conversas (@lid e número): junta antes de pôr os nomes
  await mergeDuplicateConversations(accountId, channelId).catch((e) => console.error("[Mesclar]", e?.message));
  await dedupeContacts(accountId).catch((e) => console.error("[Contatos]", e?.message));
  await fixHistoryDates(accountId, channelId).catch((e) => console.error("[Histórico] datas:", e?.message));
  await applyContactNames(accountId, channelId).catch(() => {});
  return fixed;
}

// ---------- Nome da agenda do celular nas conversas ----------
const looksAuto = (n) => !n || String(n).includes("@") || /^\+?[\d\s().-]+$/.test(String(n)) || n === "Contato do WhatsApp";
const brTwinPhone = (p) =>
  /^55\d{2}9\d{8}$/.test(p) ? p.slice(0, 4) + p.slice(5) : /^55\d{2}\d{8}$/.test(p) ? p.slice(0, 4) + "9" + p.slice(4) : null;
const nameTimers = new Map();

/**
 * Põe nas conversas o nome salvo na agenda do celular (tabela contacts).
 * Só troca nome automático: número, código @lid ou o nome do perfil do WhatsApp.
 * Nome que o atendente digitou à mão não é mexido.
 */
export async function applyContactNames(accountId, channelId = null) {
  let q = supabase.from("conversations").select("id, name, phone")
    .eq("account_id", accountId).eq("platform", "whatsapp").eq("is_group", false).not("phone", "is", null).limit(3000);
  if (channelId) q = q.eq("channel_id", channelId);
  const { data: convs, error } = await q;
  if (error || !convs?.length) return 0;
  const phones = [...new Set(convs.flatMap((c) => [c.phone, brTwinPhone(c.phone)].filter(Boolean)))];
  const book = new Map();
  for (let i = 0; i < phones.length; i += 400) {
    const { data } = await supabase.from("contacts").select("phone, name, push_name").eq("account_id", accountId).in("phone", phones.slice(i, i + 400));
    (data || []).forEach((r) => book.set(r.phone, r));
  }
  let fixed = 0;
  for (const c of convs) {
    const ct = book.get(c.phone) || book.get(brTwinPhone(c.phone));
    if (!ct) continue;
    const agenda = String(ct.name || "").trim();
    const perfil = String(ct.push_name || "").trim();
    let next = null;
    if (agenda && agenda !== c.name && (looksAuto(c.name) || c.name === perfil)) next = agenda;
    else if (!agenda && perfil && looksAuto(c.name)) next = perfil;
    if (!next) continue;
    await supabase.from("conversations").update({ name: next }).eq("id", c.id).then(() => fixed++, () => {});
  }
  if (fixed) console.log(`[Contatos] ${accountId}: ${fixed} conversa(s) com o nome da agenda`);
  return fixed;
}

/** Agenda a aplicação dos nomes (vários lotes de contatos chegam em sequência). */
function scheduleContactNames(accountId, channelId, ms = 20000) {
  clearTimeout(nameTimers.get(channelId));
  nameTimers.set(channelId, setTimeout(() => {
    nameTimers.delete(channelId);
    applyContactNames(accountId, channelId).catch((e) => console.error("[Contatos] nomes:", e?.message));
  }, ms));
}

/**
 * Conserta a data da conversa quando ela ficou com a hora da importação do histórico
 * em vez da hora da última mensagem de verdade.
 */
const lastFixDone = new Set();
export async function fixHistoryDates(accountId, channelId) {
  if (lastFixDone.has(channelId)) return 0;
  lastFixDone.add(channelId);
  const since = new Date(Date.now() - 4 * 86400000).toISOString();
  const { data: convs } = await supabase.from("conversations").select("id, last_message_at")
    .eq("account_id", accountId).eq("channel_id", channelId).gte("last_message_at", since).limit(600);
  let fixed = 0;
  for (const c of convs || []) {
    const { data: m } = await supabase.from("messages").select("timestamp, text")
      .eq("conversation_id", c.id).order("timestamp", { ascending: false }).limit(1).maybeSingle();
    if (!m?.timestamp) continue;
    if (new Date(c.last_message_at) - new Date(m.timestamp) < 5 * 60000) continue;
    await supabase.from("conversations").update({ last_message_at: m.timestamp, last_message_preview: String(m.text || "").slice(0, 120) })
      .eq("id", c.id).then(() => fixed++, () => {});
  }
  if (fixed) console.log(`[Histórico] ${channelId}: ${fixed} conversa(s) com a data da última mensagem corrigida`);
  return fixed;
}

/** Grava mensagens antigas vindas da sincronização do WhatsApp. */
async function importHistoryMessages(sock, accountId, channelId, messages, { days = 90, pairs = null, reopenSince = null } = {}) {
  for (const m of messages || []) unwrapMessage(m);
  const since = Date.now() - days * 86400000;
  const byJid = new Map();
  for (const msg of messages || []) {
    const jid = msg?.key?.remoteJid;
    if (!jid || !msg.message || jid === "status@broadcast" || jid.endsWith("@newsletter") || jid.endsWith("@broadcast")) continue;
    if (msg.message.protocolMessage || msg.message.reactionMessage) continue;
    const ts = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp ?? 0) * 1000;
    if (!ts || ts < since) continue;
    const inner = msg.message.ephemeralMessage?.message || msg.message.viewOnceMessage?.message || msg.message.viewOnceMessageV2?.message || msg.message;
    const text = HIST_TEXT(inner);
    if (!text) continue;
    if (!byJid.has(jid)) byJid.set(jid, []);
    byJid.get(jid).push({ msg, ts, text });
  }
  let imported = 0, convs = 0;
  for (const [jid, list] of byJid) {
    try {
      const isGroup = jid.endsWith("@g.us");
      const first = list[0].msg;
      // Número real: o histórico às vezes traz só o ID interno "@lid" — pergunta ao WhatsApp o número
      const pnJid = isGroup ? "" : await resolvePnJid(sock, jid, { msg: first, pairs });
      const lidJid = isGroup ? "" : [jid, first.key.remoteJidAlt].map(cleanJid).find(isLid) || "";
      const phone = pnJid.split("@")[0].split(":")[0];
      const okPhone = /^\d{10,15}$/.test(phone);
      const pushName = list.find((x) => !x.msg.key.fromMe && x.msg.pushName)?.msg.pushName;
      const name = isGroup ? (await groupSubject(sock, jid).catch(() => null)) || jid : pushName || (okPhone ? `+${phone}` : "Contato do WhatsApp");
      const conversation = await findOrCreateConversation({
        accountId, platform: "whatsapp", externalId: jid,
        altExternalIds: isGroup ? [] : [pnJid, lidJid].filter((j) => j && j !== jid),
        phone: !isGroup && okPhone ? phone : null, name, channelId
      });
      // Conversa que já existia com o código @lid: corrige número e nome
      if (!isGroup && okPhone && (!conversation.phone || String(conversation.name || "").includes("@"))) {
        const fix = { phone };
        if (!conversation.name || String(conversation.name).includes("@")) fix.name = pushName || `+${phone}`;
        await supabase.from("conversations").update(fix).eq("id", conversation.id).then(() => {}, () => {});
      }
      if (isGroup) await markConversationAsGroup(conversation.id, name).catch(() => {});
      const ids = list.map((x) => x.msg.key.id);
      const { data: existing } = await supabase.from("messages").select("whatsapp_message_id").eq("account_id", accountId).in("whatsapp_message_id", ids);
      const have = new Set((existing || []).map((r) => r.whatsapp_message_id));
      const { count: before } = await supabase.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversation.id);
      const rows = list.filter((x) => !have.has(x.msg.key.id)).sort((a, b) => a.ts - b.ts).map((x) => ({
        account_id: accountId, conversation_id: conversation.id,
        direction: x.msg.key.fromMe ? "out" : "in",
        author: x.msg.key.fromMe ? "operator" : "user",
        text: x.text,
        whatsapp_message_id: x.msg.key.id,
        sender_name: x.msg.key.fromMe ? "Histórico (celular)" : isGroup ? x.msg.pushName || null : null,
        timestamp: new Date(x.ts).toISOString(),
        status: x.msg.key.fromMe ? "read" : undefined,
        extra: { history: true }
      }));
      for (let i = 0; i < rows.length; i += 200) {
        let batch = rows.slice(i, i + 200);
        let { error } = await supabase.from("messages").insert(batch);
        if (error && /column .* does not exist|schema cache/i.test(error.message)) {
          batch = batch.map(({ status, extra, ...r }) => r);
          ({ error } = await supabase.from("messages").insert(batch));
        }
        if (error) throw error;
      }
      if (!rows.length) continue;
      imported += rows.length; convs++;
      const last = rows[rows.length - 1];
      const { data: cur } = await supabase.from("conversations").select("last_message_at, unread").eq("id", conversation.id).maybeSingle();
      const patch = {};
      // Recuperadas de uma queda (últimos 2 dias, conversa já existente): o cliente escreveu e ninguém viu, então contam como não lidas
      const recentIn = rows.filter((r) => r.direction === "in" && Date.now() - new Date(r.timestamp).getTime() < 2 * 86400000).length;
      if (before && recentIn) patch.unread = (cur?.unread || 0) + recentIn;
      // Conversa sem mensagens antes: a data é a da última mensagem real, não a hora da importação
      if (!before || !cur?.last_message_at || new Date(cur.last_message_at) < new Date(last.timestamp)) {
        patch.last_message_at = last.timestamp;
        patch.last_message_preview = String(last.text).slice(0, 120);
      }
      // Conversa criada só pelo histórico: entra encerrada, sem ir para a fila nem notificar ninguém
      if (!before) Object.assign(patch, { status: "resolved", is_new: false, mode: "human", unread: 0 });
      // Cliente escreveu enquanto o número estava fora e ninguém respondeu depois: volta para a fila.
      if (reopenSince && !isGroup && last.direction === "in" && new Date(last.timestamp).getTime() >= reopenSince
        && (!before || conversation.status === "resolved") && !(before && cur?.last_message_at && new Date(cur.last_message_at) > new Date(last.timestamp))) {
        const dep = (await freshDepartment(channelId).catch(() => ({}))).departmentId;
        Object.assign(patch, { ...(dep ? { department_id: dep } : {}), status: "open", is_new: true, mode: "human", assigned_agent_id: null, bot_node_id: null, unread: Math.max(1, patch.unread || recentIn || 0) });
      }
      if (Object.keys(patch).length) { await supabase.from("conversations").update(patch).eq("id", conversation.id); invalidateConversations(accountId); }
    } catch (err) {
      console.warn(`[Histórico] ${jid}:`, err.message);
    }
  }
  return { imported, conversations: convs };
}

/** Pede ao celular mais 50 mensagens antigas de uma conversa (chegam pelo evento de histórico). */
export async function requestOlderMessages(channelId, jid, oldest) {
  const sock = liveSock(channelId);
  if (!oldest?.whatsappMessageId) throw new Error("Esta conversa ainda não tem mensagens do WhatsApp para servir de ponto de partida.");
  const ts = new Date(oldest.timestamp).getTime();
  return sock.fetchMessageHistory(50, { remoteJid: jid, id: oldest.whatsappMessageId, fromMe: oldest.direction === "out" }, ts);
}

async function blockDuplicateNumber(channelId, conn) {
  if (!conn.phone) return;
  const others = [...connections.entries()].filter(([id, c]) => id !== channelId && !c.stopped && c.phone === conn.phone && c.status === "connected");
  if (!others.length) return;
  const ids = [channelId, ...others.map(([id]) => id)];
  const { data: rows } = await supabase.from("channels").select("id, name, account_id, created_at").in("id", ids);
  const byId = new Map((rows || []).map((r) => [r.id, r]));
  const keep = ids.slice().sort((a, b) => String(byId.get(a)?.created_at || "").localeCompare(String(byId.get(b)?.created_at || "")))[0];
  for (const id of ids) {
    if (id === keep) continue;
    console.warn(`[WhatsApp] Número +${conn.phone} já está no canal "${byId.get(keep)?.name || keep}". Canal "${byId.get(id)?.name || id}" (${id}) foi parado para não duplicar mensagens.`);
    await stopWhatsAppForChannel(id, { logout: false, wipe: false });
    await setChannelStatus(id, { status: "duplicate", qr: JSON.stringify({ phone: conn.phone, keepId: keep, keepName: byId.get(keep)?.name || null }) }).catch(() => {});
  }
}

/**
 * Recupera mensagens que ficaram de fora numa queda: para cada conversa do número com movimento
 * nas últimas `hours` horas, pede ao celular as 50 mensagens anteriores à mais nova que o Helora tem.
 * Chegam pelo evento de histórico e entram sem duplicar (confere pelo id do WhatsApp).
 */
export async function recoverRecentMessages(channelId, accountId, hours = 48, conversationId = null) {
  const sock = liveSock(channelId);
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  recoverWin.set(channelId, { since: Date.now() - hours * 3600e3, until: Date.now() + 20 * 60000 });
  let query = supabase.from("conversations").select("id, external_id, is_group")
    .eq("account_id", accountId).eq("channel_id", channelId).eq("platform", "whatsapp");
  query = conversationId ? query.eq("id", conversationId) : query.gte("last_message_at", since);
  const { data: convs } = await query.order("last_message_at", { ascending: false }).limit(150);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let asked = 0;
  for (const c of convs || []) {
    if (!c.external_id || c.external_id.endsWith("@newsletter") || c.external_id.endsWith("@broadcast")) continue;
    const { data: newest } = await supabase.from("messages").select("whatsapp_message_id, timestamp, direction")
      .eq("conversation_id", c.id).not("whatsapp_message_id", "is", null).order("timestamp", { ascending: false }).limit(1).maybeSingle();
    if (!newest) continue;
    const ask = (id, fromMe, ts) => sock.fetchMessageHistory(50, { remoteJid: c.external_id, id, fromMe }, ts);
    try {
      await ask(newest.whatsapp_message_id, newest.direction === "out", new Date(newest.timestamp).getTime());
      asked++;
      // Mais novas que a última do Helora: não há ponto de partida real, então pede "o que veio antes de agora".
      if (!c.is_group) { await wait(700); await ask(`3EB0${crypto.randomBytes(9).toString("hex").toUpperCase()}`, true, Date.now()); }
    } catch (e) { console.warn(`[Recuperar] ${c.external_id}:`, e.message); }
    await wait(1200); // devagar, para não sobrecarregar o celular
  }
  console.log(`[Recuperar] ${channelId}: pedido feito em ${asked} conversa(s) das últimas ${hours} h`);
  return { conversations: asked };
}

export async function startWhatsAppForChannel(channelId, accountId, { pairingPhone = null, retries = 0, everOpened = false, noFullHistory = false } = {}) {
  // Nunca deixa duas conexões vivas pro mesmo número (isso derruba a sessão).
  const previous = connections.get(channelId);
  if (previous) {
    previous.stopped = true;
    clearTimeout(previous.reconnectTimer);
    try {
      previous.sock?.end(undefined);
    } catch {}
  }

  // Disco do Railway some a cada deploy: traz a sessão de volta do banco
  await restoreSession(channelId, sessionFolder(channelId)).catch(() => {});
  // Este processo passa a ser o dono do número (o antigo, se ainda estiver vivo, se retira)
  await claimSession(channelId).catch(() => {});
  const { state, saveCreds: saveCredsDisk } = await useMultiFileAuthState(sessionFolder(channelId));
  const backup = () => scheduleBackup(channelId, sessionFolder(channelId));
  const saveCreds = async () => { await saveCredsDisk(); backup(); };
  const keysSet = state.keys.set.bind(state.keys);
  state.keys.set = async (data) => { await keysSet(data); backup(); };
  const version = await waVersion();
  const hist = await getHistoryImport(accountId, channelId).catch(() => null);
  // noFullHistory: o WhatsApp recusou o modo "computador" antes do QR; tenta no modo normal
  // O modo "computador" (histórico completo na leitura do QR) era recusado pelo WhatsApp (erro 428).
  // A importação agora é feita com o número já conectado, então ele fica desligado.
  const wantsFull = false && !noFullHistory && hist?.status === "pending" && !state.creds.registered;

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: "silent" }),
    printQRInTerminal: false,
    // Para receber o histórico completo, o WhatsApp exige que o aparelho se apresente como "computador"
    browser: wantsFull ? Browsers.macOS("Desktop") : ["Helora", "Chrome", "1.0.0"],
    syncFullHistory: wantsFull,
    shouldSyncHistoryMessage: () => true,
    markOnlineOnConnect: false,
    // Sinal de vida mais frequente: o WhatsApp encerra menos a conexão de aparelhos vinculados
    keepAliveIntervalMs: 15000,
    connectTimeoutMs: 60000,
    msgRetryCounterCache: retryCounter,
    getMessage: async (key) => {
      const hit = sentCache.get(key?.id);
      if (hit) return hit;
      try {
        const row = await getMessageByWhatsAppId(accountId, key?.id);
        if (row?.text) return { conversation: row.text };
      } catch {}
      return undefined;
    }
  });
  // Guarda o que este número envia, para poder reenviar se o contato pedir
  try {
    const rawSend = sock.sendMessage.bind(sock);
    sock.sendMessage = async (jid, ...rest) => {
      const fp = freshPairAt.get(channelId);
      if (fp && Date.now() - fp < 7 * 86400e3 && typeof jid === "string" && jid.endsWith("@s.whatsapp.net") && typeof sock.assertSessions === "function") {
        const done = forcedJids.get(channelId) || new Set();
        if (!done.has(jid)) {
          try { await sock.assertSessions([jid], true); } catch (e) { console.warn(`[WhatsApp] ${channelId}: não renovou a chave de ${jid.split("@")[0].slice(-4)}: ${e.message}`); }
          done.add(jid); forcedJids.set(channelId, done);
        }
      }
      const r = await rawSend(jid, ...rest);
      cacheSent(r);
      return r;
    };
    sock.ev.on("messages.upsert", ({ messages }) => { for (const m of messages || []) if (m?.key?.fromMe) cacheSent(m); });
  } catch {}

  const conn = {
    sock,
    status: "connecting",
    qr: null,
    pairingCode: null,
    pairingError: null,
    phone: null,
    accountId,
    retries,
    pairingPhone,
    everOpened,
    wantsFull,
    noFullHistory,
    qrShown: false,
    stopped: false,
    reconnectTimer: null
  };
  connections.set(channelId, conn);

  // Sinal de vida: todo pacote que chega do WhatsApp (inclui a resposta do "ping" a cada 15 s)
  const touch = () => { conn.lastSignalAt = Date.now(); lastSignal.set(channelId, conn.lastSignalAt); };
  try { sock.ws?.on?.("message", touch); conn.wsHooked = true; } catch {}

  // Vigia: número já pareado que não conecta em 45 s é religado sozinho. Era o que acontecia na
  // publicação de uma versão nova (o processo antigo ainda vivo segurava a sessão e o novo ficava parado).
  if (state.creds?.me?.id) {
    conn.watchdog = setTimeout(() => {
      if (conn.stopped || connections.get(channelId) !== conn || conn.status === "connected" || conn.qr || conn.pairingCode) return;
      const n = (conn.retries || 0) + 1;
      console.warn(`[WhatsApp] Dispositivo ${channelId}: não conectou em 45 s. Religando sozinho (tentativa ${n}).`);
      conn.stopped = true;
      try { conn.sock?.end(undefined); } catch {}
      setTimeout(() => {
        if (shuttingDown || (connections.get(channelId) && connections.get(channelId) !== conn)) return;
        startWhatsAppForChannel(channelId, accountId, { everOpened: conn.everOpened, retries: n }).catch((e) =>
          console.error(`[WhatsApp] Falha ao religar ${channelId}:`, e.message)
        );
      }, Math.min(30000, 2000 * n));
    }, 45000);
  }
  // Reconexão automática de um número que já estava ligado: não pisca "conectando" na tela
  if (!everOpened) await publishStatus(channelId);

  // Nenhum evento do WhatsApp pode derrubar o servidor: erro vira log.
  const on = (event, fn) => sock.ev.on(event, (...a) => {
    const fail = (e) => console.error(`[WhatsApp] erro no evento ${event} (${channelId}):`, e?.message || JSON.stringify(e));
    try { const r = fn(...a); if (r && typeof r.catch === "function") r.catch(fail); } catch (e) { fail(e); }
  });
  on("creds.update", saveCreds);

  // ---------- Contatos: o WhatsApp manda a agenda ao vincular / sincronizar ----------
  const toContact = async (c) => {
    if (!c || typeof c !== "object") return null;
    let jid = c.phoneNumber || (c.id?.endsWith("@s.whatsapp.net") ? c.id : null);
    if (jid && !String(jid).includes("@")) jid = `${jid}@s.whatsapp.net`;
    // Contato que veio só com o ID interno @lid: descobre o número
    if (!jid && isLid(cleanJid(c.id || c.lid))) jid = await resolvePnJid(sock, cleanJid(c.id || c.lid)).catch(() => "");
    if (!jid) return null;
    return { phone: String(jid).split("@")[0].split(":")[0], name: c.name || null, pushName: c.notify || c.verifiedName || null };
  };
  const saveContacts = async (list) => {
    const items = (await Promise.all((list || []).map(toContact))).filter(Boolean);
    if (!items.length) return;
    conn.contactsSeen = (conn.contactsSeen || 0) + items.length;
    try {
      await upsertContacts(accountId, channelId, items, "whatsapp");
      if (items.some((i) => i.name || i.pushName)) scheduleContactNames(accountId, channelId);
    } catch (err) {
      console.error(`[WhatsApp] Falha ao salvar contatos (${channelId}):`, err.message);
    }
  };
  on("contacts.upsert", saveContacts);
  on("contacts.update", (list) => saveContacts(list.filter((c) => c.name || c.notify)));
  on("messaging-history.set", async ({ contacts, chats, messages, syncType, isLatest, progress }) => {
    saveContacts(contacts);
    try {
      if (messages?.length || syncType === 6) console.log(`[Histórico] ${channelId}: recebido tipo ${syncType}, ${messages?.length || 0} mensagem(ns)`);
      const onDemand = syncType === 6; // pedido ao celular (importação ou "Carregar mensagens antigas")
      const job = histJobs.get(channelId);
      const cfg = job ? null : await getHistoryImport(accountId, channelId);
      const importing = !!job || (cfg && (cfg.status === "pending" || cfg.status === "running"));
      await conn.gapReady;
      const win = recoverOf(channelId);
      if (!onDemand && !importing && !win) return;
      // Importação: 15 dias. "Carregar mensagens antigas" dentro da conversa: até 90 dias.
      const r = await importHistoryMessages(sock, accountId, channelId, messages, { days: importing ? HISTORY_DAYS : onDemand ? 90 : (Date.now() - win.since) / 86400000, pairs: collectLidPairs(chats, contacts), reopenSince: win?.since || null });
      if (job) { job.imported += r.imported; job.conversations += r.conversations; }
      else if (cfg && importing && r.imported) {
        // Histórico que o WhatsApp manda sozinho ao ler o QR: só soma (quem encerra é a importação conversa por conversa)
        await saveHistoryImport(accountId, channelId, { ...cfg, imported: (cfg.imported || 0) + r.imported, conversations: (cfg.conversations || 0) + r.conversations, updatedAt: new Date().toISOString() });
      }
      if (r.imported) console.log(`[Histórico] ${channelId}: +${r.imported} mensagens em ${r.conversations} conversa(s)`);
    } catch (err) {
      console.warn("[Histórico] importação falhou:", err.message);
    }
  });

  // Ligações recebidas: aceita (padrão) ou recusa e, se configurado, manda uma mensagem automática
  on("call", async (calls) => {
    for (const c of calls || []) {
      if (c.status !== "offer" || c.isGroup) continue;
      try {
        const cfg = await getCallSettings(accountId, channelId);
        if (!cfg || cfg.accept !== false) continue;
        await sock.rejectCall(c.id, c.from).catch(() => {});
        // Quem ligou: a ligação vem com o ID interno (@lid, às vezes com ":aparelho").
        // Descobre o número real para a resposta cair na conversa certa do cliente.
        const fromClean = cleanJid(c.from);
        const pn = [c.callerPn, c.fromPn].map(cleanJid).find(isPn) || (await resolvePnJid(sock, fromClean)) || "";
        const target = pn || fromClean;
        if (cfg.message?.trim()) await sock.sendMessage(target, { text: cfg.message.trim() }).catch(() => {});
      } catch {}
    }
  });

  on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;
    // Ignora eventos de uma conexão antiga que já foi substituída/desligada.
    if (conn.stopped || connections.get(channelId) !== conn) return;
    if (update.isNewLogin) { notePaired(channelId); freshPairAt.set(channelId, Date.now()); forcedJids.delete(channelId); }

    if (qr) {
      conn.qrShown = true;
      if (conn.pairingPhone && !state.creds.registered) {
        // Modo "código pelo número": em vez de mostrar QR, pede o código.
        if (!conn.pairingCode && !conn.pairingRequested) {
          conn.pairingRequested = true;
          try {
            const code = await sock.requestPairingCode(conn.pairingPhone);
            conn.pairingCode = code?.match(/.{1,4}/g)?.join("-") || code;
          } catch (err) {
            conn.pairingError = `Não foi possível gerar o código: ${err.message}`;
          }
        }
        conn.qr = null;
      } else {
        conn.qr = await QRCode.toDataURL(qr);
      }
      conn.status = "connecting";
      await publishStatus(channelId);
    }

    if (connection === "open") {
      clearTimeout(conn.watchdog);
      conn.lastSignalAt = Date.now();
      lastSignal.set(channelId, conn.lastSignalAt);
      connectedSince.set(channelId, new Date().toISOString());
      noteConnected(channelId);
      conn.everOpened = true;
      conn.status = "connected";
      conn.qr = null;
      conn.pairingCode = null;
      conn.pairingPhone = null;
      conn.retries = 0;
      scheduleBackup(channelId, sessionFolder(channelId), 500);
      conn.phone = (sock.user?.id || "").split(":")[0].split("@")[0] || null;
      conn.gapReady = openGap(accountId, channelId, conn.phone).catch(() => {});
      await publishStatus(channelId);
      waUp(channelId, conn.phone ? `+${conn.phone}` : channelId);
      console.log(`[WhatsApp] Dispositivo ${channelId} conectado (${conn.phone}).`);
      resumeHistoryImport(channelId, accountId).catch(() => {});
      // Conserta conversas que ficaram com o código @lid no lugar do número
      setTimeout(() => fixLidConversations(channelId, accountId).catch(() => {}), 60000);
      // O mesmo número não pode ficar em dois canais: cada mensagem chegava duas vezes (duplicava,
      // o robô respondia em dobro e a criação de conversa batia uma na outra). Fica o canal mais antigo.
      blockDuplicateNumber(channelId, conn).catch((e) => console.warn("[WhatsApp] checagem de número repetido:", e.message));
    }

    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      clearTimeout(conn.watchdog);
      connectedSince.delete(channelId);
      conn.qr = null;

      // 0) Outro processo do servidor (deploy novo) assumiu este número: sai de cena sem
      //    reconectar, sem apagar nada e sem registrar queda. Evita o "pingue-pongue" que derrubava a sessão.
      if (shuttingDown || !(await ownsSession(channelId).catch(() => true))) {
        waForget(channelId);
        console.log(`[WhatsApp] Dispositivo ${channelId}: outro processo assumiu (código ${statusCode ?? "?"}). Este se retira.`);
        conn.stopped = true;
        clearTimeout(conn.reconnectTimer);
        if (connections.get(channelId) === conn) connections.delete(channelId);
        return;
      }

      // 1) Desconectado pelo celular: sessão inválida. Limpa pra que o
      //    próximo "Conectar" gere um QR novo sem ninguém mexer no servidor.
      if (statusCode === DisconnectReason.loggedOut) {
        console.log(`[WhatsApp] Dispositivo ${channelId}: logout pelo celular. Sessão limpa.`);
        noteDrop(channelId, "O WhatsApp desconectou este aparelho (pelo celular ou por proteção do próprio WhatsApp). Leia o QR Code de novo.");
        waForget(channelId);
        logChannelDrop({ accountId, channelId, code: statusCode, critical: true });
        await stopWhatsAppForChannel(channelId, { wipe: true });
        return;
      }

      // 2) Ninguém escaneou o QR/código a tempo: para e espera o usuário
      //    clicar em "Conectar" de novo (não fica gerando QR pra sempre).
      // Atenção: em sessão lida por QR o Baileys deixa creds.registered = false para sempre.
      // Usar só isso fazia toda queda normal de rede ser tratada como "QR expirou" e o
      // número ficava desconectado. Já pareado = tem creds.me (ou já abriu nesta execução).
      const paired = !!state.creds?.me?.id || conn.everOpened;
      console.log(`[WhatsApp] Dispositivo ${channelId}: conexão fechada (código ${statusCode ?? "?"}, ${paired ? "pareado" : "sem pareamento"}).`);
      // 2a) Caiu ANTES de mostrar qualquer QR (ex.: 428 logo ao abrir). Isso não é "QR expirou":
      //     tenta de novo. Se estava no modo "computador" (importar histórico), o WhatsApp pode estar
      //     recusando esse modo — a nova tentativa vai no modo normal para o QR aparecer.
      if (!paired && !conn.qrShown && !conn.pairingCode && statusCode !== DisconnectReason.restartRequired && conn.retries < 3) {
        const noFullHistory = conn.wantsFull || conn.noFullHistory;
        console.log(`[WhatsApp] Dispositivo ${channelId}: caiu antes do QR (código ${statusCode ?? "?"}). Tentando de novo${noFullHistory ? " sem o modo histórico completo" : ""}.`);
        conn.stopped = true;
        conn.reconnectTimer = setTimeout(() => {
          startWhatsAppForChannel(channelId, accountId, { pairingPhone: conn.pairingPhone, retries: conn.retries + 1, noFullHistory: !!noFullHistory }).catch((err) =>
            console.error(`[WhatsApp] Falha ao tentar de novo ${channelId}:`, err.message)
          );
        }, 1000);
        return;
      }
      if (!paired && statusCode !== DisconnectReason.restartRequired) {
        console.log(`[WhatsApp] Dispositivo ${channelId}: QR/código expirou sem leitura.`);
        noteDrop(channelId, "O QR Code expirou sem ninguém ler. Clique em Conectar para gerar outro.");
        waForget(channelId);
        conn.stopped = true;
        connections.delete(channelId);
        await setChannelStatus(channelId, { status: "disconnected", qr: null }).catch(() => {});
        return;
      }

      // 3) Queda de rede/reinício: reconecta sozinho, com espera crescente.
      waDown(channelId, statusCode, conn.phone ? `+${conn.phone}` : null);
      if (statusCode === 405) waVersion(true).catch(() => {}); // versão recusada: busca a atual antes de reconectar
      const nextRetries = conn.retries + 1;
      // Quedas comuns (conexão encerrada 428, fora do ar 503, sem resposta 408): tenta de novo na hora
      const quick = [428, 503, 408, 500, undefined].includes(statusCode) && conn.retries < 3;
      // Tempestade de reconexões (muitas quedas seguidas) chama atenção do WhatsApp: espera mais.
      const drops = (dropLog.get(channelId) || []).filter((t) => t > Date.now() - 10 * 60e3);
      drops.push(Date.now()); dropLog.set(channelId, drops);
      const storm = drops.length > 6;
      if (storm) console.warn(`[Proteção WhatsApp] ${channelId}: ${drops.length} quedas em 10 min. Esperando 5 min antes de reconectar.`);
      const delay = storm ? 5 * 60e3 : statusCode === DisconnectReason.restartRequired ? 0
        : statusCode === DisconnectReason.connectionReplaced ? 45000
        : quick ? 800
        : Math.min(30000, 1000 * 2 ** conn.retries);
      // Não mostra "conectando" nas quedas que se resolvem sozinhas em segundos:
      // só avisa a tela se ainda não voltou depois de 20s.
      conn.status = "connecting";
      const silentConn = conn;
      setTimeout(() => {
        const cur = connections.get(channelId);
        const back = cur?.status === "connected";
        if (!back) {
          if (cur && !cur.stopped) publishStatus(channelId).catch(() => {});
          // Só registra como queda quando não voltou sozinho em 20s
          if (silentConn.retries === 0) logChannelDrop({ accountId, channelId, code: statusCode });
        }
      }, 20000);
      console.log(`[WhatsApp] Dispositivo ${channelId}: caiu (código ${statusCode}). Reconectando em ${delay}ms.`);
      // Registra só a 1ª queda de uma sequência; se não voltar em 5 tentativas, avisa os donos
      if (nextRetries === 6) logChannelDrop({ accountId, channelId, code: statusCode, critical: true });
      conn.reconnectTimer = setTimeout(() => {
        if (conn.stopped) return;
        startWhatsAppForChannel(channelId, accountId, { retries: nextRetries, everOpened: true }).catch((err) =>
          console.error(`[WhatsApp] Falha ao reconectar ${channelId}:`, err.message)
        );
      }, delay);
    }
  });

  // Presença: cliente digitando / gravando áudio
  on("presence.update", ({ id, presences }) => {
    conn.presence = conn.presence || new Map();
    for (const [, p] of Object.entries(presences || {})) {
      if (p?.lastKnownPresence) conn.presence.set(id, { state: p.lastKnownPresence, at: Date.now() });
    }
  });

  // Tiques: enviado / entregue / lido
  on("messages.update", async (updates) => {
    for (const u of updates || []) {
      const st = WA_STATUS[u.update?.status];
      if (st && u.key?.fromMe) updateMessageStatusByWaId(u.key.id, st).catch(() => {});
      if (u.key?.fromMe && u.update?.status >= 3) noteDelivered(channelId, u.key.id);
    }
  });
  on("message-receipt.update", async (updates) => {
    for (const u of updates || []) {
      const r = u.receipt || {};
      const st = r.readTimestamp || r.playedTimestamp ? "read" : r.receiptTimestamp ? "delivered" : null;
      if (st && u.key?.fromMe) updateMessageStatusByWaId(u.key.id, st).catch(() => {});
      if (st && u.key?.fromMe) noteDelivered(channelId, u.key.id);
    }
  });

  on("messages.upsert", async ({ messages, type }) => {
    // Mensagem enviada pelo CELULAR da empresa (fora do Helora): salva na conversa
    // e tira o bot do caminho, senão o cliente responde e o robô dispara o menu.
    for (const msg of messages || []) {
      unwrapMessage(msg);
      if (msg?.key?.fromMe && msg.message && !msg.message.protocolMessage && !msg.message.reactionMessage) {
        handleOwnPhoneMessage(accountId, channelId, msg).catch((err) =>
          console.error("[WhatsApp] Falha ao salvar mensagem enviada pelo celular:", err.message)
        );
      }
    }
    // "append" = mensagens que o WhatsApp guardou enquanto o Helora estava desconectado e entregou ao voltar.
    // Antes eram ignoradas e sumiam (queda de 30/11). Agora entram com a hora real, sem disparar o robô.
    const offline = type !== "notify";

    for (const msg of messages) {
      if (!msg.message) continue;
      if (!msg.key.fromMe && msg.key.id) {
        const k = `${channelId}|${msg.key.id}`;
        if (recentIn.has(k)) continue;
        recentIn.set(k, Date.now());
        if (recentIn.size > 5000) recentIn.delete(recentIn.keys().next().value);
        // Dois tracinhos para quem mandou. Como o Helora não fica "online" (para o celular continuar tocando),
        // a biblioteca só avisa "inactive" e, com o celular da empresa desligado/sem internet, o cliente via 1 traço.
        // Este é só o "entregue": não é o tique azul e não muda a presença.
        const rj = msg.key.remoteJid || "";
        if (/@(s\.whatsapp\.net|lid)$/.test(rj) && typeof sock.sendReceipt === "function") {
          sock.sendReceipt(rj, undefined, [msg.key.id], undefined).catch((e) => console.warn("[WhatsApp] aviso de entrega:", e.message));
        }
      }
      const tsMs = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp ?? 0) * 1000 || Date.now();
      if (offline) {
        if (msg.key.fromMe || Date.now() - tsMs > 7 * 86400000) continue;
        if (await getMessageByWhatsAppId(accountId, msg.key.id).catch(() => null)) continue;
      }
      const late = Date.now() - tsMs > 15 * 60 * 1000;

      // Mensagem apagada ("apagar para todos") — pelo cliente ou pelo celular da empresa
      const proto = msg.message.protocolMessage;
      if (proto && proto.type === 0 && proto.key?.id) {
        markDeletedByWaId(accountId, proto.key.id, msg.key.fromMe ? "celular" : "cliente").catch(() => {});
        continue;
      }
      // Mensagem editada: guarda o texto novo e mantém o original salvo (a equipe continua vendo)
      if (proto && proto.type === 14 && proto.key?.id) {
        const ed = proto.editedMessage || {};
        const newText = ed.conversation || ed.extendedTextMessage?.text || ed.imageMessage?.caption || ed.videoMessage?.caption || "";
        if (newText) markEditedByWaId(accountId, proto.key.id, newText).catch(() => {});
        continue;
      }
      if (proto) continue;
      if (msg.key.fromMe) continue;

      const jid = msg.key.remoteJid;
      // Status, Canais do WhatsApp (newsletter) e listas de transmissão não entram no atendimento
      if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter") || jid.endsWith("@broadcast")) continue;
      const isGroup = !!jid?.endsWith("@g.us");
      if (!isGroup) noteIncoming(channelId, jid, msg.message?.conversation || msg.message?.extendedTextMessage?.text || "");

      // Resposta citada, contato e localização
      const inner = msg.message;
      const ctx =
        inner.extendedTextMessage?.contextInfo || inner.imageMessage?.contextInfo || inner.videoMessage?.contextInfo ||
        inner.documentMessage?.contextInfo || inner.audioMessage?.contextInfo || null;
      let quoted = null;
      if (ctx?.stanzaId) {
        const original = await getMessageByWhatsAppId(accountId, ctx.stanzaId).catch(() => null);
        quoted = {
          quotedId: original?.id || null,
          quotedText: original?.text || textOf(ctx.quotedMessage) || "Mensagem",
          quotedAuthor: original ? (original.direction === "out" ? "Você" : null) : null
        };
      }
      let extra = null;
      const cm = inner.contactMessage || inner.contactsArrayMessage?.contacts?.[0];
      if (cm) {
        const tel = /waid=(\d+)/.exec(cm.vcard || "")?.[1] || /TEL[^:]*:\+?([\d ()-]+)/.exec(cm.vcard || "")?.[1]?.replace(/\D/g, "");
        extra = { type: "contact", name: cm.displayName || "Contato", phone: tel || null };
      }
      const loc = inner.locationMessage || inner.liveLocationMessage;
      if (loc) extra = { type: "location", lat: loc.degreesLatitude, lng: loc.degreesLongitude, name: loc.name || null, address: loc.address || null };

      const mediaKey = Object.keys(msg.message).find((k) => MEDIA_TYPE_MAP[k]);
      let text = msg.message.conversation || msg.message.extendedTextMessage?.text || "";
      let mediaUrl = null;
      let mediaType = null;

      let pendingMedia = null;
      if (mediaKey && ["image", "video", "document"].includes(MEDIA_TYPE_MAP[mediaKey])) {
        // Foto, vídeo e documento: NÃO baixa agora (deixa o sistema leve).
        // Guarda o necessário para baixar quando o atendente clicar em "Baixar".
        mediaType = MEDIA_TYPE_MAP[mediaKey];
        const m = msg.message[mediaKey] || {};
        text = m.caption || "";
        pendingMedia = {
          raw: JSON.parse(JSON.stringify({ key: msg.key, message: { [mediaKey]: m } }, BufferJSON.replacer)),
          mimetype: m.mimetype || null,
          fileName: m.fileName || null,
          size: Number(m.fileLength || 0) || null,
          seconds: m.seconds || null,
          thumb: m.jpegThumbnail ? `data:image/jpeg;base64,${Buffer.from(m.jpegThumbnail).toString("base64")}` : null
        };
      } else if (mediaKey) {
        mediaType = MEDIA_TYPE_MAP[mediaKey];
        text = msg.message[mediaKey]?.caption || "";
        try {
          let buffer = await downloadMediaMessage(msg, "buffer", {}, { logger: pino({ level: "silent" }) });
          let ext = { image: "jpg", video: "mp4", document: "pdf", audio: "ogg", sticker: "webp" }[mediaType];
          let contentType = msg.message[mediaKey]?.mimetype || "application/octet-stream";
          if (mediaType === "document" && msg.message[mediaKey]?.fileName?.includes(".")) ext = msg.message[mediaKey].fileName.split(".").pop().toLowerCase().slice(0, 8);
          if (mediaType === "image") {
            const webp = await toWebp(buffer);
            if (webp) { buffer = webp; ext = "webp"; contentType = "image/webp"; }
          }
          mediaUrl = await uploadMedia({ accountId, buffer, extension: ext, contentType });
        } catch (err) {
          console.error("[WhatsApp] Falha ao baixar mídia recebida:", err.message);
        }
      }

      // Mensagens com botões / lista (de empresas e robôs) e respostas a botões
      if (!text && !mediaKey) {
        const bx = parseButtons(inner);
        if (bx) { text = bx.text; if (bx.buttons.length) extra = { ...(extra || {}), type: extra?.type || "buttons", buttons: bx.buttons, footer: bx.footer || null }; }
      }

      if (pendingMedia) extra = { ...(extra || {}), pendingMedia };
      if (!text && !mediaUrl && !extra) continue; // ignora tipos não suportados sem conteúdo

      const name = isGroup ? await groupSubject(sock, jid) : msg.pushName || jid;
      // Em grupo: quem mandou vai separado (nome colorido + número no painel, igual WhatsApp)
      let groupSender = null;
      if (isGroup) {
        const pjid = msg.key.participantPn || msg.key.participantAlt || msg.key.participant || "";
        const phone = pjid.split("@")[0].split(":")[0];
        groupSender = { name: msg.pushName || null, phone: /^\d{8,15}$/.test(phone) ? phone : null, id: msg.key.participant || pjid };
        rememberMember(jid, [msg.key.participant, msg.key.participantPn, msg.key.participantAlt, msg.key.participantLid], { name: groupSender.name, phone: groupSender.phone });
      }
      const mentioned = isGroup ? (ctx?.mentionedJid || (mediaKey && inner[mediaKey]?.contextInfo?.mentionedJid) || []) : [];
      let pnJid = [msg.key.senderPn, msg.key.remoteJidAlt, jid].find((j) => j && /@s\.whatsapp\.net$/.test(j)) || "";
      // A mesma pessoa pode ter conversa salva pelo número e outra pelo ID interno (@lid).
      // Pergunta ao WhatsApp o par (número <-> lid) para achar sempre a mesma conversa.
      let lidJid = [msg.key.senderLid, msg.key.remoteJidAlt, jid].find((j) => j && /@lid$/.test(j)) || "";
      if (!isGroup) {
        const lm = sock.signalRepository?.lidMapping;
        try { if (!pnJid && lidJid && lm?.getPNForLID) pnJid = (await lm.getPNForLID(lidJid)) || ""; } catch {}
        try { if (!lidJid && pnJid && lm?.getLIDForPN) lidJid = (await lm.getLIDForPN(pnJid)) || ""; } catch {}
        pnJid = String(pnJid).replace(/:\d+@/, "@"); lidJid = String(lidJid).replace(/:\d+@/, "@");
      }
      const phoneFromJid = pnJid.split("@")[0].split(":")[0];
      if (/^\d{10,15}$/.test(phoneFromJid)) {
        upsertContacts(accountId, channelId, [{ phone: phoneFromJid, pushName: msg.pushName }], "conversa").catch(() => {});
      }
      // Mesma pessoa pode chegar como número (@s.whatsapp.net) ou como ID interno (@lid):
      // procura pelas duas formas para não abrir uma conversa nova quando o cliente responde.
      const conversation = await findOrCreateConversation({
        accountId,
        platform: "whatsapp",
        externalId: jid,
        altExternalIds: isGroup ? [] : [pnJid, lidJid, phoneFromJid ? `${phoneFromJid}@s.whatsapp.net` : null].filter((j) => j && j !== jid),
        phone: isGroup ? null : phoneFromJid || null,
        name,
        channelId
      });
      // Acompanha a presença (online / digitando) de quem acabou de falar
      if (!isGroup) {
        conn.presenceSubs = conn.presenceSubs || new Map();
        if (Date.now() - (conn.presenceSubs.get(jid) || 0) > 5 * 60 * 1000) {
          conn.presenceSubs.set(jid, Date.now());
          sock.presenceSubscribe(jid).catch(() => {});
        }
      }
      // Número real (o WhatsApp às vezes manda só um ID interno "@lid")
      if (!isGroup && /^\d{10,15}$/.test(phoneFromJid) && conversation.phone !== phoneFromJid && !String(jid).startsWith(phoneFromJid + "@s.")) {
        updateConversation(accountId, conversation.id, { phone: phoneFromJid }).catch(() => {});
        conversation.phone = phoneFromJid;
      }
      // Contato sem nome (só número): usa o nome do perfil do WhatsApp da pessoa.
      const pushName = msg.pushName || msg.verifiedBizName;
      if (!isGroup && pushName && (!conversation.name || /^\+?[\d\s@.()-]+$/.test(conversation.name) || conversation.name.includes("@"))) {
        updateConversation(accountId, conversation.id, { name: pushName }).catch(() => {});
        conversation.name = pushName;
      }

      if (mentioned.length) {
        const mentions = [];
        for (const m of mentioned.slice(0, 30)) {
          const info = await memberInfo(jid, conversation.id, m).catch(() => null);
          mentions.push({ tag: digitsOf(m), name: info?.name || (info?.phone ? `+${info.phone}` : null) });
        }
        extra = { ...(extra || {}), mentions };
      }
      await addMessage({
        accountId,
        conversationId: conversation.id,
        direction: "in",
        author: "user",
        text,
        mediaUrl,
        mediaType,
        whatsappMessageId: msg.key.id,
        forwarded: isForwardedMsg(inner),
        senderName: groupSender ? groupSender.name || (groupSender.phone ? `+${groupSender.phone}` : null) : null,
        extra: groupSender ? { ...(extra || {}), sender: groupSender } : extra,
        ...(quoted || {}),
        ...(quoted && !quoted.quotedAuthor ? { quotedAuthor: name } : {}),
        ...(late ? { timestamp: new Date(tsMs).toISOString() } : {})
      });

      // Foto do contato ou do grupo: busca a real quando não tem (ou só tem o bonequinho), no máximo a cada 12 h.
      // Guarda uma cópia no Helora, porque o link do WhatsApp expira em poucos dias.
      {
        const av = conversation.avatarUrl || "";
        const stale = /pps\.whatsapp\.net|mmg\.whatsapp\.net/.test(av);
        if ((!av || /^avatar:/.test(av) || stale) && Date.now() - (photoTried.get(conversation.id) || 0) > 12 * 3600000) {
          photoTried.set(conversation.id, Date.now());
          sock.profilePictureUrl(jid, "image").then(async (url) => {
            if (!url) return;
            try {
              const r = await fetch(url);
              if (!r.ok) throw new Error(String(r.status));
              const buffer = Buffer.from(await r.arrayBuffer());
              const saved = await uploadMedia({ accountId, buffer, extension: "jpg", contentType: "image/jpeg" });
              await setConversationAvatar(conversation.id, saved);
            } catch { await setConversationAvatar(conversation.id, url); }
          }).catch(() => {});
        }
      }

      // Grupo: marca a conversa como grupo e nunca aciona o bot.
      if (isGroup) {
        if (!conversation.isGroup || conversation.isNew || /@g\.us$/.test(conversation.name || "")) {
          await markConversationAsGroup(conversation.id, name).catch(() => {});
          if (conversation.isNew) await updateConversation(accountId, conversation.id, { isNew: false }).catch(() => {});
        }
        continue;
      }

      // O bot só reage a mensagens de texto (com ou sem legenda) — mídia
      // pura sem legenda não aciona o menu, só fica salva na conversa.
      // Mensagem atrasada (chegou depois de uma queda) não aciona o robô: fica para a equipe ver.
      if (late && !isGroup) { if (conversation.status === "resolved") updateConversation(accountId, conversation.id, { status: "open", isNew: true, assignedAgentId: null, ...(await freshDepartment(channelId).catch(() => ({}))) }).catch(() => {}); continue; }
      // Resposta à confirmação de consulta da agenda ("1" confirma, "2" remarca): responde e não aciona o robô
      if (text && !isGroup) {
        const appt = /^\s*\S{1,40}\s*$/.test(text) || text.length <= 40 ? await import("../meetingNotify.js").then((m) => m.handleAppointmentReply(accountId, conversation, text)).catch(() => false) : false;
        if (appt) {
          if (appt.status === "remarcar") updateConversation(accountId, conversation.id, { status: "open", mode: "human" }).catch(() => {});
          continue;
        }
      }
      // Áudio, foto ou arquivo sem texto numa conversa encerrada: o robô não reage a mídia,
      // mas a conversa precisa voltar para a fila (antes ela ficava escondida em "resolvidas").
      if (!text && !isGroup && conversation.status === "resolved") {
        const reopen = { status: "open", isNew: true, mode: "human", assignedAgentId: null, botNodeId: null, ...(await freshDepartment(channelId).catch(() => ({}))) };
        await updateConversation(accountId, conversation.id, reopen).catch((err) => console.error("[WhatsApp] reabrir conversa:", err.message));
        Object.assign(conversation, reopen);
      }
      if (text) {
        // O fluxo novo manda as mensagens uma a uma (com esperas) por aqui.
        const sendBot = async (t, extra) => {
          const id = await runAs("bot", () => sendWhatsAppMessage(channelId, jid, t));
          // Resposta escrita pela IA leva a marca "Helora IA"; o resto é o robô do fluxo ("Bot")
          await addMessage({ accountId, conversationId: conversation.id, direction: "out", author: "bot", text: t, whatsappMessageId: id, status: "sent", ...(extra?.ai ? { extra: { ai: true } } : {}) });
        };
        let reply = null;
        try {
          reply = await runAs("bot", () => handleIncoming(accountId, conversation, text, sendBot));
        } catch (err) {
          console.error(`[Bot] Erro ao processar mensagem (${conversation.id}):`, err.message);
        }


        if (conversation.isNew) {
          await updateConversation(accountId, conversation.id, { isNew: false });
        }

        if (reply) {
          let replyId;
          try { replyId = await runAs("bot", () => sendWhatsAppMessage(channelId, jid, reply)); }
          catch (err) { if (err.guard) { console.warn(`[Proteção WhatsApp] ${err.message}`); continue; } throw err; }
          await addMessage({
            accountId,
            conversationId: conversation.id,
            direction: "out",
            author: "bot",
            text: reply,
            whatsappMessageId: replyId
          });
        }
      }
    }
  });

  // Reações que o cliente deu numa mensagem nossa (ou dele mesmo).
  on("messages.reaction", async (reactions) => {
    for (const r of reactions) {
      try {
        const message = await getMessageByWhatsAppId(accountId, r.key.id);
        if (message) {
          // Reação feita pelo próprio número (Helora ou celular da empresa) volta do WhatsApp como evento:
          // grava como da empresa, para não aparecer repetida ao lado da reação feita no Helora.
          await addReaction(accountId, message.id, r.reaction?.text || null, r.reaction?.key?.fromMe ? "operator" : "user");
        }
      } catch (err) {
        console.error("[WhatsApp] Falha ao salvar reação:", err.message);
      }
    }
  });

  return sock;
}

// Chamado uma vez, no boot do servidor: liga cada dispositivo de WhatsApp
// de cada conta ativa.
export async function startAllChannels() {
  let channels = await listWhatsAppChannels();
  // Vários servidores: cada um só conecta os WhatsApps das empresas dele (SERVER_ID; padrão "main").
  const serverId = String(process.env.SERVER_ID || "1").replace(/^main$/, "1");
  try {
    const ids = [...new Set(channels.map((c) => c.accountId))];
    if (ids.length) {
      const { supabase } = await import("../config/db.js");
      const { data, error } = await supabase.from("accounts").select("id, server_id").in("id", ids);
      if (!error && data) {
        const mine = new Set(data.filter((a) => String(a.server_id || "1").replace(/^main$/, "1") === serverId).map((a) => a.id));
        channels = channels.filter((c) => mine.has(c.accountId));
      }
    }
  } catch (err) {
    console.warn("[WhatsApp] filtro de servidor ignorado:", err.message);
  }
  console.log(`[Servidor] ${serverId}`);
  console.log(`[WhatsApp] Iniciando ${channels.length} dispositivo(s)...`);
  for (const { channelId, accountId } of channels) {
    // Só religa quem já tinha sessão salva. Os demais esperam o "Conectar"
    // no painel (evita gerar dezenas de QR Codes que ninguém vai ler).
    if (!hasSavedSession(channelId) && !(await hasBackup(channelId).catch(() => false))) continue;
    startWhatsAppForChannel(channelId, accountId).catch((err) => {
      console.error(`[WhatsApp] Erro ao iniciar dispositivo ${channelId}:`, err);
    });
  }
}


/**
 * Força o WhatsApp a reenviar a agenda (nomes salvos no celular) e grava
 * tudo na tabela de contatos. Retorna quantos contatos chegaram.
 */
export async function importWhatsAppContacts(channelId) {
  const conn = connections.get(channelId);
  if (!conn?.sock || conn.status !== "connected") throw new Error("Este WhatsApp não está conectado.");
  const before = conn.contactsSeen || 0;
  try {
    await conn.sock.resyncAppState(["critical_block", "critical_unblock_low", "regular_high", "regular_low", "regular"], true);
  } catch (err) {
    console.error(`[WhatsApp] Falha ao sincronizar agenda (${channelId}):`, err.message);
  }
  await sleep(4000);
  return { received: (conn.contactsSeen || 0) - before };
}

/** Confere se o número tem WhatsApp e devolve o JID oficial dele. */
export async function resolveWhatsAppNumber(channelId, phone) {
  if (await getCloudChannel(channelId)) return `${String(phone || "").replace(/\D/g, "")}@s.whatsapp.net`;
  const conn = connections.get(channelId);
  if (!conn?.sock || conn.status !== "connected") throw new Error("O WhatsApp desta empresa não está conectado.");
  const digits = String(phone || "").replace(/\D/g, "");
  const [result] = (await conn.sock.onWhatsApp(digits)) || [];
  if (!result?.exists) throw new Error("Esse número não tem WhatsApp.");
  return result.jid;
}

export async function fetchWhatsAppAvatar(channelId, jid) {
  const conn = connections.get(channelId);
  if (!conn?.sock) return null;
  try {
    return (await conn.sock.profilePictureUrl(jid, "image")) || null;
  } catch {
    return null;
  }
}


/** Envia mídia a partir de uma URL pública (campanhas e API). */
/** Lê mensagens interativas (botões, lista, template) e respostas a elas. */
function parseButtons(raw) {
  let m = raw || {};
  for (let i = 0; i < 4; i++) {
    const w = m.viewOnceMessage || m.viewOnceMessageV2 || m.ephemeralMessage || m.documentWithCaptionMessage || m.viewOnceMessageV2Extension;
    if (w?.message) m = w.message; else break;
  }
  const resp =
    m.buttonsResponseMessage?.selectedDisplayText || m.templateButtonReplyMessage?.selectedDisplayText ||
    m.listResponseMessage?.title || m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    (() => { try { const j = JSON.parse(m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson || "null"); return j?.title || j?.display_text || j?.id || null; } catch { return null; } })() ||
    m.interactiveResponseMessage?.body?.text;
  if (resp) return { text: String(resp), buttons: [] };
  const out = (text, buttons, footer) => ({ text: String(text || "").trim() || "Mensagem com botões", buttons: buttons.filter((b) => b.text).slice(0, 20), footer });
  if (m.buttonsMessage) {
    const b = m.buttonsMessage;
    return out(b.contentText || b.text, (b.buttons || []).map((x) => ({ id: x.buttonId || "", text: x.buttonText?.displayText || "", kind: "reply" })), b.footerText);
  }
  const ht = m.templateMessage?.hydratedTemplate || m.templateMessage?.hydratedFourRowTemplate;
  if (ht) {
    return out(ht.hydratedContentText, (ht.hydratedButtons || []).map((x) =>
      x.quickReplyButton ? { id: x.quickReplyButton.id || "", text: x.quickReplyButton.displayText, kind: "reply" } :
      x.urlButton ? { text: x.urlButton.displayText, url: x.urlButton.url, kind: "url" } :
      x.callButton ? { text: x.callButton.displayText, phone: x.callButton.phoneNumber, kind: "call" } : {}), ht.hydratedFooterText);
  }
  if (m.listMessage) {
    const l = m.listMessage;
    const rows = (l.sections || []).flatMap((sec) => (sec.rows || []).map((r) => ({ id: r.rowId || "", text: r.title, desc: r.description || null, section: sec.title || null, kind: "list" })));
    return out([l.title, l.description].filter(Boolean).join("\n"), rows, l.footerText);
  }
  if (m.interactiveMessage) {
    const it = m.interactiveMessage;
    const btns = (it.nativeFlowMessage?.buttons || []).map((x) => {
      let p = {}; try { p = JSON.parse(x.buttonParamsJson || "{}"); } catch {}
      if (x.name === "cta_url") return { text: p.display_text, url: p.url, kind: "url" };
      if (x.name === "cta_call") return { text: p.display_text, phone: p.phone_number, kind: "call" };
      if (x.name === "cta_copy") return { text: p.display_text, copy: p.copy_code, kind: "copy" };
      if (x.name === "single_select") return (p.sections || []).flatMap((sec) => (sec.rows || []).map((r) => ({ id: r.id || "", text: r.title, desc: r.description || null, kind: "list" })));
      return { id: p.id || "", text: p.display_text, kind: "reply" };
    }).flat();
    return out([it.header?.title, it.body?.text].filter(Boolean).join("\n"), btns, it.footer?.text);
  }
  return null;
}

const photoTried = new Map();

const MIMES = { pdf: "application/pdf", ogg: "audio/ogg", mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "video/mp4", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv", txt: "text/plain", zip: "application/zip" };
function guessMime(name = "") { const e = String(name).split("?")[0].split(".").pop().toLowerCase(); return MIMES[e] || "application/octet-stream"; }
export async function sendWhatsAppMediaUrl(channelId, jid, { url, mediaType, caption, fileName, mimetype, forwarded = false }) {
  const cloud = await getCloudChannel(channelId);
  if (cloud) return cloudSendMediaLink(cloud, jid, { url, mediaType, caption });
  const conn = connections.get(channelId);
  if (!conn?.sock) throw new Error("Este dispositivo de WhatsApp não está conectado.");
  const payload =
    mediaType === "video" ? { video: { url }, caption } :
    mediaType === "audio" ? { audio: { url }, mimetype: mimetype || "audio/ogg; codecs=opus", ptt: true } :
    mediaType === "document" ? { document: { url }, caption, fileName: fileName || url.split("/").pop().split("?")[0] || "arquivo", mimetype: mimetype || guessMime(fileName || url) } :
    { image: { url }, caption };
  const sent = await guardedSend(channelId, jid, { text: caption || "", sock: conn.sock }, () => conn.sock.sendMessage(jid, forwarded ? { ...payload, ...FORWARDED } : payload));
  return sent?.key?.id || null;
}


/** Baixa sob demanda uma mídia que ficou pendente (foto/vídeo/documento). */
export async function downloadPendingMedia(channelId, pending) {
  const conn = connections.get(channelId);
  const msg = JSON.parse(JSON.stringify(pending.raw), BufferJSON.reviver);
  return downloadMediaMessage(
    msg,
    "buffer",
    {},
    { logger: pino({ level: "silent" }), reuploadRequest: conn?.sock ? conn.sock.updateMediaMessage : undefined }
  );
}
