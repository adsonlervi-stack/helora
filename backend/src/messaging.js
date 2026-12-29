import { sendWhatsAppMessage, sendWhatsAppPayload, sendWhatsAppMediaUrl } from "./whatsapp/baileysClient.js";
import { sendMetaMessage } from "./meta/metaClient.js";
import { getPrimaryWhatsAppChannel, getChannelForAccount, addMessage, updateConversation, getMessage } from "./config/db.js";

/** Texto de saída com a assinatura do atendente: "*Nome:*" em negrito numa linha antes. */
export function signText(text, senderName, sign) {
  return sign && senderName ? `*${senderName}:*\n${text}` : text;
}

async function quotedFor(accountId, conversation, quotedId) {
  if (!quotedId) return null;
  const q = await getMessage(accountId, quotedId).catch(() => null);
  if (!q || q.conversationId !== conversation.id) return null;
  return q;
}

/** Monta o objeto "quoted" que o Baileys usa para responder em cima de uma mensagem. */
export function baileysQuoted(conversation, q) {
  if (!q?.whatsappMessageId) return null;
  return {
    key: { remoteJid: conversation.externalId, id: q.whatsappMessageId, fromMe: q.direction === "out" },
    message: { conversation: q.text || "" }
  };
}

export async function whatsappChannel(accountId, conversation) {
  const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(accountId));
  if (!channelId) throw new Error("Nenhum dispositivo de WhatsApp conectado.");
  return channelId;
}

/**
 * Manda um texto de saída pra uma conversa (WhatsApp via Baileys, ou
 * Messenger/Instagram via Meta), grava a mensagem no banco e marca a
 * conversa como "modo humano".
 */
export async function sendTextToConversation(
  accountId,
  conversation,
  text,
  { senderName, sign = false, quotedId = null, forwarded = false, mentions = null, mentionNames = null } = {}
) {
  let whatsappMessageId = null;
  const outgoing = signText(text, senderName, sign);
  const q = await quotedFor(accountId, conversation, quotedId);

  if (conversation.platform === "whatsapp") {
    const channelId = await whatsappChannel(accountId, conversation);
    whatsappMessageId = await sendWhatsAppMessage(channelId, conversation.externalId, outgoing, {
      quoted: baileysQuoted(conversation, q),
      forwarded,
      mentions: conversation.isGroup ? mentions : null
    });
  } else {
    const channel = await getChannelForAccount(accountId, conversation.platform);
    if (!channel) throw new Error(`Nenhum canal de ${conversation.platform} cadastrado para esta conta.`);
    await sendMetaMessage(channel.accessToken, conversation.externalId, outgoing, channel.externalPageId);
  }

  const message = await addMessage({
    accountId,
    conversationId: conversation.id,
    direction: "out",
    author: "operator",
    text: outgoing, // o painel mostra igual ao que o cliente recebeu (com a assinatura em negrito)
    whatsappMessageId,
    senderName: senderName || null,
    status: "sent",
    quotedId: q?.id,
    quotedText: q ? q.text || (q.mediaType ? "Anexo" : "") : null,
    quotedAuthor: q ? (q.direction === "out" ? "Você" : conversation.name) : null,
    forwarded,
    ...(conversation.isGroup && Array.isArray(mentionNames) && mentionNames.length ? { extra: { mentions: mentionNames } } : {})
  });

  // Já está em atendimento humano (o normal): não grava de novo nem segura a resposta para a tela.
  if (conversation.mode !== "human") updateConversation(accountId, conversation.id, { mode: "human" }).catch(() => {});
  return message;
}

/** Contato (vCard) ou localização. */
export async function sendSpecialToConversation(accountId, conversation, extra, { senderName, forwarded = false } = {}) {
  if (conversation.platform !== "whatsapp") throw new Error("Contato e localização só funcionam no WhatsApp.");
  const channelId = await whatsappChannel(accountId, conversation);
  let payload;
  if (extra.type === "contact") {
    const phone = String(extra.phone || "").replace(/\D/g, "");
    if (!extra.name || phone.length < 10) throw new Error("Informe nome e telefone do contato.");
    const vcard = `BEGIN:VCARD\nVERSION:3.0\nFN:${extra.name}\nTEL;type=CELL;waid=${phone}:+${phone}\nEND:VCARD`;
    payload = { contacts: { displayName: extra.name, contacts: [{ vcard }] } };
    extra = { type: "contact", name: extra.name, phone };
  } else if (extra.type === "location") {
    const lat = Number(extra.lat), lng = Number(extra.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error("Localização inválida.");
    payload = { location: { degreesLatitude: lat, degreesLongitude: lng, name: extra.name || undefined, address: extra.address || undefined } };
    extra = { type: "location", lat, lng, name: extra.name || null, address: extra.address || null };
  } else throw new Error("Tipo inválido.");
  if (forwarded) payload.contextInfo = { isForwarded: true, forwardingScore: 1 };
  const whatsappMessageId = await sendWhatsAppPayload(channelId, conversation.externalId, payload);
  const message = await addMessage({
    forwarded,
    accountId,
    conversationId: conversation.id,
    direction: "out",
    author: "operator",
    text: "",
    whatsappMessageId,
    senderName: senderName || null,
    status: "sent",
    extra
  });
  await updateConversation(accountId, conversation.id, { mode: "human" });
  return message;
}


/** Mídia por URL (usada nas mensagens agendadas com anexo). */
export async function sendMediaUrlToConversation(accountId, conversation, { url, mediaType, caption, fileName, mimetype }, { senderName, sign = false, fromBot = false } = {}) {
  if (conversation.platform !== "whatsapp") throw new Error("Anexo agendado só funciona no WhatsApp.");
  const channelId = await whatsappChannel(accountId, conversation);
  const text = caption ? signText(caption, senderName, sign) : "";
  const whatsappMessageId = await sendWhatsAppMediaUrl(channelId, conversation.externalId, { url, mediaType, caption: text || undefined, fileName, mimetype });
  const message = await addMessage({
    accountId, conversationId: conversation.id, direction: "out", author: fromBot ? "bot" : "operator",
    text, mediaUrl: url, mediaType, whatsappMessageId, senderName: senderName || null, status: "sent"
  });
  if (!fromBot) await updateConversation(accountId, conversation.id, { mode: "human" });
  return message;
}
