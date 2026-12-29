import { Router } from "express";
import {
  findOrCreateConversation,
  addMessage,
  updateConversation,
  findChannelByPage,
  findCloudChannelByPhoneId,
  updateMessageStatusByWaId,
  getMessageByWhatsAppId
} from "../config/db.js";
import { cloudSendText, cloudSendChoices, cloudMarkRead, cloudDownloadMedia } from "./cloudClient.js";
import { uploadMedia } from "../storage.js";
import { handleIncoming } from "../bot/engine.js";
import { sendMetaMessage } from "./metaClient.js";
import { igProfile } from "./instagram.js";

const router = Router();
const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || "changeme";

// 1) Verificação do webhook (o Meta chama esse GET uma vez, ao configurar)
// Como TODAS as contas apontam pra essa mesma URL de webhook, o verify
// token é único e compartilhado (definido no .env do backend).
router.get("/webhook/meta", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("[Meta] Webhook verificado com sucesso.");
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// 2) Recebimento de eventos (mensagens do Messenger e do Instagram)
router.post("/webhook/meta", async (req, res) => {
  const body = req.body;

  // Responde rápido pro Meta não reenviar o evento
  res.sendStatus(200);

  if (!body.object) return;

  // WhatsApp API oficial (Cloud API)
  if (body.object === "whatsapp_business_account") {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        try {
          await handleCloudChange(change.value || {});
        } catch (err) {
          console.error("[WhatsApp Cloud] erro:", err.message);
        }
      }
    }
    return;
  }

  // body.object é 'page' (Messenger) ou 'instagram'
  const platform = body.object === "instagram" ? "instagram" : "messenger";

  for (const entry of body.entry || []) {
    // O ID da página/conta do Instagram identifica de qual CLIENTE (conta)
    // essa mensagem é — é assim que uma única URL de webhook atende todo
    // mundo, sem precisar de um endpoint por cliente.
    const pageId = entry.id;
    const channel = pageId ? await findChannelByPage(platform, pageId) : null;

    if (!channel) {
      console.warn(`[Meta] Nenhuma conta cadastrada para ${platform} page_id=${pageId} — ignorando evento.`);
      continue;
    }

    const { id: channelId, accountId, accessToken } = channel;
    const events = entry.messaging || [];

    for (const event of events) {
      const senderId = event.sender?.id;
      const att = (event.message?.attachments || [])[0];
      const text = event.message?.text || (att ? "" : null);

      if (!senderId || text == null) continue;
      if (event.message?.is_echo) continue; // ignora eco de mensagens enviadas por nós mesmos
      if (senderId === pageId) continue;

      const prof = await igProfile(accessToken, senderId);
      const conversation = await findOrCreateConversation({
        accountId,
        platform,
        externalId: senderId,
        name: prof?.name || senderId,
        channelId
      });
      if (prof?.name && (conversation.name === senderId || !conversation.name)) await updateConversation(accountId, conversation.id, { name: prof.name }).catch(() => {});

      // Foto, áudio, vídeo ou arquivo enviados pelo Instagram/Messenger
      let mediaUrl = null, mediaType = null;
      if (att?.payload?.url) {
        try {
          const r = await fetch(att.payload.url);
          const buf = Buffer.from(await r.arrayBuffer());
          const ct = r.headers.get("content-type") || "";
          const kind = att.type === "image" ? "image" : att.type === "video" ? "video" : att.type === "audio" ? "audio" : "document";
          const ext = (ct.split("/")[1] || (kind === "image" ? "jpg" : kind === "audio" ? "mp4" : "bin")).split(";")[0];
          mediaUrl = await uploadMedia({ accountId, buffer: buf, extension: ext, contentType: ct || undefined });
          mediaType = kind;
        } catch (e) { console.warn("[Meta] mídia:", e.message); }
      }

      await addMessage({
        accountId,
        conversationId: conversation.id,
        direction: "in",
        author: "user",
        text: text || (att ? ({ image: "📷 Foto", video: "🎥 Vídeo", audio: "🎤 Áudio", share: "🔗 Publicação compartilhada", story_mention: "📣 Mencionou você no story" }[att.type] || "📎 Anexo") : ""),
        mediaUrl, mediaType
      });

      // Clique num botão (resposta rápida): o bot recebe o código da opção; o painel mostra o título.
      const qrPayload = event.message?.quick_reply?.payload;
      const botText = qrPayload && /^opt:\d+$/.test(qrPayload) ? qrPayload : text;
      const metaSend = async (t, extra) => {
        const useButtons = extra?.choices?.length && extra.choices.length <= 13;
        const out = useButtons ? (extra.intro || t) : t;
        try { await sendMetaMessage(accessToken, senderId, out, pageId, useButtons ? extra.choices : null); }
        catch (err) { console.error(`[Meta] Falha ao enviar resposta (${platform}, conta ${accountId}):`, err.response?.data || err.message); return; }
        await addMessage({ accountId, conversationId: conversation.id, direction: "out", author: "bot", text: useButtons ? `${out}\n\n${extra.choices.map((c) => `[ ${c.label} ]`).join("\n")}` : out });
      };
      // Mídia sem texto numa conversa encerrada: reabre na fila (o robô não reage a mídia)
      if (!text && conversation.status === "resolved") await updateConversation(accountId, conversation.id, { status: "open", isNew: true, mode: "human", assignedAgentId: null, botNodeId: null, ...(await (await import("../config/db.js")).freshDepartment(conversation.channelId).catch(() => ({}))) }).catch(() => {});
      const reply = text ? await handleIncoming(accountId, conversation, botText, metaSend) : null;

      if (conversation.isNew) {
        await updateConversation(accountId, conversation.id, { isNew: false });
      }

      if (reply) {
        try {
          await sendMetaMessage(accessToken, senderId, reply, pageId);
        } catch (err) {
          console.error(
            `[Meta] Falha ao enviar resposta (${platform}, conta ${accountId}):`,
            err.response?.data || err.message
          );
        }
        await addMessage({
          accountId,
          conversationId: conversation.id,
          direction: "out",
          author: "bot",
          text: reply
        });
      }
    }
  }
});

export default router;


const CLOUD_MEDIA = { image: "image", video: "video", audio: "audio", document: "document", sticker: "sticker" };
const STATUS_MAP = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };

async function handleCloudChange(value) {
  const phoneNumberId = value.metadata?.phone_number_id;
  if (!phoneNumberId) return;
  const channel = await findCloudChannelByPhoneId(phoneNumberId);
  if (!channel) return console.warn(`[WhatsApp Cloud] Nenhum canal com phone_number_id=${phoneNumberId}.`);
  const { id: channelId, accountId } = channel;

  // Tiques (enviado / entregue / lido)
  for (const st of value.statuses || []) {
    if (STATUS_MAP[st.status]) await updateMessageStatusByWaId(st.id, STATUS_MAP[st.status]).catch(() => {});
  }

  const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
  for (const m of value.messages || []) {
    const phone = m.from;
    const jid = `${phone}@s.whatsapp.net`;
    let text = m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "";
    const choiceId = m.interactive?.button_reply?.id || m.interactive?.list_reply?.id || "";
    let mediaType = null;
    let mediaUrl = null;
    let extra = null;
    if (CLOUD_MEDIA[m.type] && m[m.type]?.id) {
      mediaType = CLOUD_MEDIA[m.type];
      text = m[m.type].caption || text;
      try {
        const { buffer, mimetype } = await cloudDownloadMedia(channel, m[m.type].id);
        const ext = (m[m.type].filename || "").split(".").pop() || (mimetype || "").split("/")[1]?.split(";")[0] || "bin";
        mediaUrl = await uploadMedia({ accountId, buffer, extension: ext, contentType: mimetype });
      } catch (err) {
        console.error("[WhatsApp Cloud] falha ao baixar mídia:", err.message);
      }
    }
    if (m.type === "location") extra = { type: "location", lat: m.location.latitude, lng: m.location.longitude, name: m.location.name, address: m.location.address };
    if (m.type === "contacts") {
      const c = m.contacts?.[0];
      extra = { type: "contact", name: c?.name?.formatted_name || "Contato", phone: c?.phones?.[0]?.wa_id || c?.phones?.[0]?.phone?.replace(/\D/g, "") };
    }
    if (m.type === "reaction") continue;
    if (!text && !mediaUrl && !extra) continue;

    const conversation = await findOrCreateConversation({ accountId, platform: "whatsapp", externalId: jid, name: names[phone] || phone, channelId });
    let quoted = {};
    if (m.context?.id) {
      const original = await getMessageByWhatsAppId(accountId, m.context.id).catch(() => null);
      if (original) quoted = { quotedId: original.id, quotedText: original.text, quotedAuthor: original.direction === "out" ? "Você" : conversation.name };
    }
    await addMessage({ accountId, conversationId: conversation.id, direction: "in", author: "user", text, mediaUrl, mediaType, whatsappMessageId: m.id, forwarded: !!(m.context?.forwarded || m.context?.frequently_forwarded), extra, ...quoted });
    cloudMarkRead(channel, m.id);

    if (text) {
      const send = async (t, extra) => {
        let id = null;
        if (extra?.choices?.length) id = await cloudSendChoices(channel, jid, extra).catch((e) => { console.warn("[WhatsApp Cloud] botões:", e.response?.data?.error?.message || e.message); return null; });
        if (!id) id = await cloudSendText(channel, jid, t);
        await addMessage({ accountId, conversationId: conversation.id, direction: "out", author: "bot", text: t, whatsappMessageId: id, status: "sent" });
      };
      try {
        const reply = await handleIncoming(accountId, conversation, /^opt:\d+$/.test(choiceId) ? choiceId : text, send);
        if (reply) await send(reply);
      } catch (err) {
        console.error("[WhatsApp Cloud] bot:", err.message);
      }
    }
    if (conversation.isNew) await updateConversation(accountId, conversation.id, { isNew: false }).catch(() => {});
  }
}
