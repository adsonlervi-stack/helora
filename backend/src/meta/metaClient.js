import axios from "axios";

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v19.0";

/**
 * Envia uma mensagem de texto via Graph API.
 * Funciona tanto para Messenger quanto para Instagram Direct, pois ambos
 * usam o mesmo formato de "Send API" quando a conta do Instagram está
 * vinculada à Página do Facebook.
 *
 * @param {string} accessToken - Page Access Token da CONTA dona do canal
 *   (cada cliente tem o próprio, vindo da tabela `channels`)
 * @param {string} recipientId - PSID (Messenger) ou IGSID (Instagram) do destinatário
 * @param {string} text
 */
export async function sendMetaMessage(accessToken, recipientId, text, senderId = null, quickReplies = null) {
  if (!accessToken) {
    console.warn("[Meta] Nenhum access_token disponível — mensagem não enviada.");
    return;
  }

  // Token do "Login do Instagram" (começa com IG) usa o graph.instagram.com
  const url = String(accessToken).startsWith("IG") ? `https://graph.instagram.com/${GRAPH_VERSION === "v19.0" ? "v21.0" : GRAPH_VERSION}/me/messages` : `https://graph.facebook.com/${GRAPH_VERSION}/me/messages`;

  const message = { text };
  // Respostas rápidas (balões clicáveis): até 13, título até 20 caracteres
  if (quickReplies?.length && quickReplies.length <= 13) {
    message.quick_replies = quickReplies.map((c) => { const a = Array.from(String(c.label || "").trim()); return { content_type: "text", title: a.length > 20 ? a.slice(0, 19).join("") + "…" : a.join(""), payload: c.id }; });
  }
  const body = { recipient: { id: recipientId }, message };
  // Login unificado (token de usuário do sistema): envia em nome da conta, /<id da conta>/messages
  if (senderId && !String(accessToken).startsWith("IG")) {
    try { await axios.post(`https://graph.facebook.com/v21.0/${senderId}/messages`, body, { params: { access_token: accessToken } }); return; }
    catch (e) { if (e.response?.status !== 400 && e.response?.status !== 404) throw e; }
  }
  await axios.post(url, body, { params: { access_token: accessToken } });
}
