import { isPilot } from "../pilot.js";
import { authDataChanged } from "./authCacheBus.js";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.warn(
    "[Supabase] SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY não configurados no .env"
  );
}

// O backend usa a service_role key: ela ignora as políticas de RLS,
// então essa chave nunca pode ser exposta no frontend. Isolamento entre
// contas é garantido aqui no código (todo filtro leva account_id).
export const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// Qualquer gravação em perfis, setores dos atendentes ou empresas limpa o cache de login na hora
// (papel, setor, suspensão e remoção de acesso valem imediatamente, mesmo com o cache de 5 min).
const AUTH_TABLES = new Set(["profiles", "profile_departments", "accounts"]);
const rawFrom = supabase.from.bind(supabase);
supabase.from = (table) => {
  const qb = rawFrom(table);
  if (!AUTH_TABLES.has(table)) return qb;
  for (const m of ["update", "insert", "upsert", "delete"]) {
    const fn = qb[m]?.bind(qb);
    if (!fn) continue;
    qb[m] = (...a) => {
      authDataChanged();
      setTimeout(authDataChanged, 1500); // de novo depois que a gravação terminou
      return fn(...a);
    };
  }
  return qb;
};

// ---------- Helpers de mapeamento (snake_case do banco -> camelCase do app) ----------

function mapConversation(row) {
  if (!row) return null;
  const labels = Array.isArray(row.conversation_labels)
    ? row.conversation_labels.map((cl) => cl.labels).filter(Boolean)
    : undefined;

  return {
    id: row.id,
    accountId: row.account_id,
    platform: row.platform,
    externalId: row.external_id,
    phone: row.phone || (/@s\.whatsapp\.net$/.test(row.external_id || "") ? String(row.external_id).split("@")[0] : null),
    name: row.name,
    mode: row.mode,
    status: row.status,
    priority: row.priority,
    awaitingCsat: row.awaiting_csat,
    departmentId: row.department_id,
    departmentName: row.departments?.name,
    assignedAgentId: row.assigned_agent_id,
    assignedAgentName: row.assigned_profile?.name,
    channelId: row.channel_id,
    channelName: row.channels?.name,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    unread: row.unread,
    isNew: row.is_new,
    botNodeId: row.bot_node_id,
    lastMessagePreview: row.last_message_preview || null,
    lastDirection: row.last_direction || null,
    flowId: row.flow_id || null,
    isGroup: !!row.is_group,
    flowVars: row.flow_vars || {},
    avatarUrl: row.avatar_url || null,
    ...(labels ? { labels } : {})
  };
}

function mapMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    conversationId: row.conversation_id,
    direction: row.direction,
    author: row.author,
    text: row.text,
    mediaUrl: row.media_url,
    mediaType: row.media_type,
    whatsappMessageId: row.whatsapp_message_id,
    reactions: row.reactions || [],
    senderName: row.sender_name,
    status: row.status || null,
    quotedId: row.quoted_id || null,
    quotedText: row.quoted_text || null,
    quotedAuthor: row.quoted_author || null,
    deletedAt: row.deleted_at || null,
    deletedBy: row.deleted_by || null,
    forwarded: !!row.forwarded,
    extra: row.extra || null,
    timestamp: row.timestamp
  };
}

function toSnakeCasePatch(patch) {
  const map = {
    externalId: "external_id",
    lastMessageAt: "last_message_at",
    isNew: "is_new",
    awaitingCsat: "awaiting_csat",
    departmentId: "department_id",
    assignedAgentId: "assigned_agent_id",
    channelId: "channel_id",
    botNodeId: "bot_node_id",
    flowId: "flow_id",
    flowVars: "flow_vars"
  };
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    out[map[key] || key] = value;
  }
  return out;
}

let lastDirectionOk = true;
const CONVERSATION_SELECT =
  "*, conversation_labels(labels(*)), departments(name), assigned_profile:profiles!conversations_assigned_agent_id_fkey(name), channels(name)";

// ---------- Contas ----------


export async function createAccount({ name, maxUsers, maxWhatsappChannels, allowCloudApi, serverId }) {
  const row = { name };
  // Servidor da empresa (1 = app1, 2 = app2…). Sem isso toda empresa nascia no servidor 1.
  if (serverId != null && serverId !== "") row.server_id = String(parseInt(String(serverId).replace(/\D/g, ""), 10) || 1);
  if (maxUsers != null) row.max_users = Math.max(1, parseInt(maxUsers, 10) || 1);
  if (maxWhatsappChannels != null) row.max_whatsapp_channels = Math.max(0, parseInt(maxWhatsappChannels, 10) || 0);
  if (allowCloudApi != null) row.allow_cloud_api = !!allowCloudApi;
  const { data, error } = await supabase.from("accounts").insert(row).select().single();
  if (error) throw error;
  return data;
}

export async function getAccount(id) {
  const { data, error } = await supabase.from("accounts").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

export async function updateAccountFooterNote(accountId, footerNote) {
  const { data, error } = await supabase
    .from("accounts")
    .update({ footer_note: footerNote })
    .eq("id", accountId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------- Fluxo do bot (árvore de decisão configurável em JSON) ----------

// Retorna `null` quando a conta ainda não configurou um fluxo próprio —
// nesse caso o motor do bot (bot/engine.js) usa o menu padrão fixo, pra
// não quebrar quem já estava rodando antes dessa etapa existir.
export async function getBotFlow(accountId) {
  const { data, error } = await supabase
    .from("bot_flows")
    .select("flow")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  return data?.flow || null;
}

export async function saveBotFlow(accountId, flow) {
  const { data, error } = await supabase
    .from("bot_flows")
    .upsert({ account_id: accountId, flow, updated_at: new Date().toISOString() })
    .select()
    .single();
  if (error) throw error;
  return data.flow;
}

// ---------- Mensagens agendadas ----------

function mapScheduledMessage(row) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    conversationName: row.conversations?.name,
    conversationPlatform: row.conversations?.platform,
    text: row.text,
    sendAt: row.send_at,
    status: row.status,
    sign: !!row.sign,
    recurrence: row.recurrence || "none",
    recurDay: row.recur_day ?? null,
    recurEveryDays: row.recur_every_days ?? null,
    needsAttachment: !!row.needs_attachment,
    mediaUrl: row.media_url || null,
    mediaType: row.media_type || null,
    fileName: row.file_name || null,
    error: row.error,
    createdBy: row.created_by,
    createdAt: row.created_at,
    sentAt: row.sent_at
  };
}

export async function listScheduledMessages(accountId) {
  const { data, error } = await supabase
    .from("scheduled_messages")
    .select("*, conversations(name, platform)")
    .eq("account_id", accountId)
    .order("send_at", { ascending: true });
  if (error) throw error;
  return data.map(mapScheduledMessage);
}

export async function createScheduledMessage({ accountId, conversationId, text, sendAt, createdBy, createdById, sign, recurrence, recurDay, recurEveryDays, needsAttachment, mediaUrl, mediaType, fileName }) {
  const row = {
    account_id: accountId,
    conversation_id: conversationId,
    text: text || "",
    send_at: sendAt,
    created_by: createdBy || null
  };
  if (createdById) row.created_by_id = createdById;
  if (sign !== undefined) row.sign = !!sign;
  if (recurrence && recurrence !== "none") {
    row.recurrence = recurrence;
    if (recurrence === "monthly") row.recur_day = Math.min(28, Math.max(1, parseInt(recurDay, 10) || new Date(sendAt).getDate()));
    if (recurrence === "interval") row.recur_every_days = Math.max(1, parseInt(recurEveryDays, 10) || 15);
  }
  if (needsAttachment) row.needs_attachment = true;
  if (mediaUrl) { row.media_url = mediaUrl; row.media_type = mediaType || "document"; row.file_name = fileName || null; }
  const { data, error } = await supabase
    .from("scheduled_messages")
    .insert(row)
    .select("*, conversations(name, platform)")
    .single();
  if (error) throw error;
  return mapScheduledMessage(data);
}

export async function cancelScheduledMessage(accountId, id) {
  const { error } = await supabase
    .from("scheduled_messages")
    .update({ status: "canceled" })
    .eq("account_id", accountId)
    .eq("id", id)
    .in("status", ["pending", "waiting_attachment"]);
  if (error) throw error;
}

// Usado só pelo despachante (backend/src/scheduler.js) — varre TODAS as
// contas, por isso não recebe accountId.
export async function getDueScheduledMessages() {
  const { data, error } = await supabase
    .from("scheduled_messages")
    .select("*, conversations(id, account_id, platform, external_id, channel_id, name)")
    .eq("status", "pending")
    .lte("send_at", new Date().toISOString())
    .order("send_at")
    .limit(200);
  if (error) throw error;
  return data;
}
/** Ainda está na fila? (confere na hora de enviar: pode ter sido cancelada ou já enviada) */
export async function scheduledStillPending(id) {
  const { data, error } = await supabase.from("scheduled_messages").select("status").eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.status === "pending";
}
/** Alguém (cliente ou equipe) escreveu nesta conversa depois de `since`? */
export async function talkedSince(conversationId, since) {
  const { data, error } = await supabase.from("messages").select("id").eq("conversation_id", conversationId)
    .in("author", ["user", "operator"]).gt("timestamp", since).limit(1);
  if (error) throw error;
  return !!data?.length;
}

export async function markScheduledMessageSent(id) {
  const { error } = await supabase
    .from("scheduled_messages")
    .update({ status: "sent", sent_at: new Date().toISOString(), error: null })
    .eq("id", id);
  if (error) throw error;
}

export async function markScheduledMessageFailed(id, errorMessage) {
  const { error } = await supabase
    .from("scheduled_messages")
    .update({ status: "failed", error: errorMessage })
    .eq("id", id);
  if (error) throw error;
}

function mapAnnouncement(row) {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    link: row.link,
    buttonText: row.button_text || null,
    scope: row.scope,
    accountId: row.account_id,
    accountName: row.accounts?.name,
    userId: row.user_id,
    userName: row.profiles?.name,
    createdBy: row.created_by,
    createdAt: row.created_at
  };
}

// Todos os comunicados já enviados — só o super admin vê essa lista
// completa (tela de Admin → Comunicados).
export async function listAllAnnouncements() {
  const { data, error } = await supabase
    .from("announcements")
    .select("*, accounts(name), profiles(name)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map(mapAnnouncement);
}

// Comunicados relevantes pro usuário logado: os globais (scope 'all'), os
// da própria conta (scope 'account') e os endereçados só a ele (scope
// 'user') — é o que aparece no Início de cada um.
export async function listAnnouncementsFor({ accountId, userId }) {
  const { data, error } = await supabase
    .from("announcements")
    .select("*")
    .or(`scope.eq.all,and(scope.eq.account,account_id.eq.${accountId}),and(scope.eq.user,user_id.eq.${userId})`)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw error;
  return data.map(mapAnnouncement);
}

export async function createAnnouncement({ title, message, link, buttonText, scope, accountId, userId, createdBy }) {
  const { data, error } = await supabase
    .from("announcements")
    .insert({
      title,
      message,
      link: link || null,
      ...(buttonText ? { button_text: buttonText } : {}),
      scope,
      account_id: scope === "account" ? accountId : null,
      user_id: scope === "user" ? userId : null,
      created_by: createdBy || null
    })
    .select("*, accounts(name), profiles(name)")
    .single();
  if (error) throw error;
  return mapAnnouncement(data);
}

export async function deleteAnnouncement(id) {
  const { error } = await supabase.from("announcements").delete().eq("id", id);
  if (error) throw error;
}

// Todos os usuários de todas as contas — só pro super admin, na tela de
// Admin (visão "quem tem acesso à Helora inteira").
export async function listAllUsers() {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, name, role, is_super_admin, created_at, accounts!profiles_account_id_fkey(id, name, status)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map((p) => ({
    id: p.id,
    name: p.name,
    role: p.role,
    isSuperAdmin: p.is_super_admin,
    createdAt: p.created_at,
    accountId: p.accounts?.id,
    accountName: p.accounts?.name,
    accountStatus: p.accounts?.status
  }));
}

export async function createProfile({ userId, accountId, role, name, isSuperAdmin }) {
  const { data, error } = await supabase
    .from("profiles")
    .insert({
      id: userId,
      account_id: accountId,
      role: role || "owner",
      name,
      is_super_admin: !!isSuperAdmin
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------- Setores (departamentos) ----------

export async function listDepartments(accountId) {
  const { data, error } = await supabase
    .from("departments")
    .select("*")
    .eq("account_id", accountId)
    .order("name");
  if (error) throw error;
  return data;
}

export async function createDepartment({ accountId, name }) {
  const { data, error } = await supabase
    .from("departments")
    .insert({ account_id: accountId, name })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateDepartment(accountId, id, { name, active } = {}) {
  const patch = {};
  if (name !== undefined) patch.name = String(name).trim();
  if (active !== undefined) patch.active = !!active;
  const { data, error } = await supabase.from("departments").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

export async function deleteDepartment(accountId, id) {
  const { error } = await supabase
    .from("departments")
    .delete()
    .eq("account_id", accountId)
    .eq("id", id);
  if (error) throw error;
}

export async function getProfileDepartmentIds(profileId) {
  const { data, error } = await supabase
    .from("profile_departments")
    .select("department_id")
    .eq("profile_id", profileId);
  if (error) throw error;
  return data.map((r) => r.department_id);
}

// Substitui os setores de um atendente pela lista enviada.
export async function setProfileDepartments(profileId, departmentIds) {
  const { error: delError } = await supabase
    .from("profile_departments")
    .delete()
    .eq("profile_id", profileId);
  if (delError) throw delError;

  if (departmentIds.length > 0) {
    const rows = departmentIds.map((departmentId) => ({ profile_id: profileId, department_id: departmentId }));
    const { error: insError } = await supabase.from("profile_departments").insert(rows);
    if (insError) throw insError;
  }
}

// Perfil do próprio usuário logado — usado pra recarregar dados (como a
// foto) sem precisar de um novo login.
export async function getMyProfile(userId) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, name, role, is_super_admin, avatar_url, account_id, accounts!profiles_account_id_fkey(name)")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    name: data.name,
    role: data.role,
    isSuperAdmin: data.is_super_admin,
    avatarUrl: data.avatar_url,
    accountId: data.account_id,
    accountName: data.accounts?.name,
    ...(await getMyPrefs(userId))
  };
}

/** WhatsApp e notificações do usuário (colunas da migration 046; sem elas, devolve vazio). */
async function getMyPrefs(userId) {
  const { data, error } = await supabase.from("profiles").select("notify_prefs, phone").eq("id", userId).maybeSingle();
  if (error || !data) return { notifyPrefs: null, phone: "" };
  return { notifyPrefs: data.notify_prefs || {}, phone: data.phone || "" };
}

export async function updateMyPrefs(userId, { phone, notifyPrefs }) {
  const patch = {};
  if (phone !== undefined) patch.phone = String(phone || "").replace(/\D/g, "").slice(0, 15) || null;
  if (notifyPrefs !== undefined) patch.notify_prefs = notifyPrefs && typeof notifyPrefs === "object" ? notifyPrefs : {};
  if (!Object.keys(patch).length) return;
  const { error } = await supabase.from("profiles").update(patch).eq("id", userId);
  if (error) throw new Error(/notify_prefs|phone/.test(error.message) ? "Falta atualizar o banco (migration 046)." : error.message);
}

export async function updateProfileAvatar(userId, avatarUrl) {
  const { data, error } = await supabase
    .from("profiles")
    .update({ avatar_url: avatarUrl })
    .eq("id", userId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Lista os atendentes da conta + os setores de cada um (pra tela de Equipe
// e pra montar seletores de "atribuir a").
export async function listTeam(accountId) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, name, role, is_super_admin, avatar_url, profile_departments(department_id, departments(id, name))")
    .eq("account_id", accountId)
    .order("name");
  if (error) throw error;
  // canais liberados para cada um (nenhum = todos)
  const { data: pc } = await supabase.from("profile_channels").select("profile_id, channel_id").in("profile_id", data.map((p) => p.id));
  const chOf = {}; for (const r of pc || []) (chOf[r.profile_id] ||= []).push(r.channel_id);
  return data.map((p) => ({
    channelIds: chOf[p.id] || [],
    id: p.id,
    name: p.name,
    role: p.role,
    isSuperAdmin: p.is_super_admin,
    avatarUrl: p.avatar_url,
    departments: (p.profile_departments || []).map((pd) => pd.departments).filter(Boolean)
  }));
}

// ---------- Canais (WhatsApp / Messenger / Instagram) ----------

// Busca em TODAS as contas, por isso não recebe accountId — é assim que o
// webhook do Meta descobre de qual conta é uma mensagem recebida.
export async function findChannelByPage(platform, externalPageId) {
  const { data, error } = await supabase
    .from("channels")
    .select("*")
    .eq("platform", platform)
    .eq("external_page_id", externalPageId)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: data.id, accountId: data.account_id, platform: data.platform, accessToken: data.access_token }
    : null;
}

// Busca o canal (Messenger/Instagram) de UMA conta específica — usado
// quando o próprio backend precisa enviar uma mensagem (resposta manual,
// CSAT), já sabendo de qual conta se trata.
export async function getChannelForAccount(accountId, platform) {
  const { data, error } = await supabase
    .from("channels")
    .select("*")
    .eq("account_id", accountId)
    .eq("platform", platform)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: data.id, accountId: data.account_id, platform: data.platform, accessToken: data.access_token }
    : null;
}


function mapChannel(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    platform: row.platform,
    name: row.name,
    departmentId: row.department_id,
    departmentName: row.departments?.name,
    flowId: row.flow_id || null,
    provider: row.provider || "baileys",
    externalPageId: row.external_page_id || null,
    phoneNumberId: row.phone_number_id || null,
    wabaId: row.waba_id || null,
    hasToken: !!row.access_token,
    createdAt: row.created_at
  };
}

export async function listChannels(accountId) {
  const { data, error } = await supabase
    .from("channels")
    .select("*, departments(name)")
    .eq("account_id", accountId)
    .order("created_at");
  if (error) throw error;
  return data.map(mapChannel);
}

export async function getChannel(accountId, id) {
  const { data, error } = await supabase
    .from("channels")
    .select("*, departments(name)")
    .eq("account_id", accountId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return mapChannel(data);
}

/** Limite de canais: WhatsApp conforme liberado pela Gestão Helora; Messenger e Instagram 1 de cada. */
export async function checkChannelLimit(accountId, platform) {
  const { data: rows } = await supabase.from("channels").select("id").eq("account_id", accountId).eq("platform", platform);
  const used = (rows || []).length;
  let max = 1;
  if (platform === "whatsapp") {
    const acc = await getAccount(accountId);
    max = acc?.max_whatsapp_channels ?? 1;
  }
  if (used >= max) {
    const label = { whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram" }[platform] || platform;
    throw new Error(
      platform === "whatsapp"
        ? `Seu plano permite ${max} número(s) de WhatsApp e todos já estão em uso. Fale com a Helora para liberar mais.`
        : `Só é possível ter 1 canal de ${label} por empresa.`
    );
  }
  return { used, max };
}

const CHANNEL_EXTRA = { externalPageId: "external_page_id", accessToken: "access_token", provider: "provider", phoneNumberId: "phone_number_id", wabaId: "waba_id" };
export async function createChannel({ accountId, platform, name, departmentId, ...extra }) {
  const row = { account_id: accountId, platform, name, department_id: departmentId || null };
  for (const [k, col] of Object.entries(CHANNEL_EXTRA)) if (extra[k]) row[col] = String(extra[k]).trim();
  const { data, error } = await supabase
    .from("channels")
    .insert(row)
    .select("*, departments(name)")
    .single();
  if (error) throw error;
  return mapChannel(data);
}

export async function updateChannel(accountId, id, patch) {
  const dbPatch = {};
  if (patch.name !== undefined) dbPatch.name = patch.name;
  if (patch.departmentId !== undefined) dbPatch.department_id = patch.departmentId;
  if (patch.flowId !== undefined) dbPatch.flow_id = patch.flowId || null;
  for (const [k, col] of Object.entries(CHANNEL_EXTRA)) if (patch[k]) dbPatch[col] = String(patch[k]).trim();
  const { data, error } = await supabase
    .from("channels")
    .update(dbPatch)
    .eq("account_id", accountId)
    .eq("id", id)
    .select("*, departments(name)")
    .maybeSingle();
  if (error) throw error;
  return mapChannel(data);
}

export async function deleteChannel(accountId, id) {
  const { error } = await supabase.from("channels").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}

// Todos os dispositivos de WhatsApp de todas as contas ativas (pra ligar
// as conexões no boot do servidor).
export async function listWhatsAppChannels() {
  const { data, error } = await supabase
    .from("channels")
    .select("id, account_id, accounts!inner(status)")
    .eq("platform", "whatsapp")
    .eq("accounts.status", "active");
  if (error) throw error;
  return data.map((c) => ({ channelId: c.id, accountId: c.account_id }));
}

// Dispositivo de WhatsApp "principal" de uma conta — usado como fallback
// quando uma conversa antiga não tem channel_id definido, e pelo botão
// rápido de conectar no topo do painel (a maioria das contas tem só 1).
export async function getPrimaryWhatsAppChannel(accountId) {
  const { data, error } = await supabase
    .from("channels")
    .select("id")
    .eq("account_id", accountId)
    .eq("platform", "whatsapp")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.id || null;
}

// ---------- Permissão por canal (quais atendentes veem qual dispositivo) ----------

export async function getChannelPermissions(channelId) {
  const { data, error } = await supabase
    .from("channel_permissions")
    .select("profile_id")
    .eq("channel_id", channelId);
  if (error) throw error;
  return data.map((r) => r.profile_id);
}

export async function setChannelPermissions(channelId, profileIds) {
  const { error: delError } = await supabase
    .from("channel_permissions")
    .delete()
    .eq("channel_id", channelId);
  if (delError) throw delError;
  accessCache.clear();

  if (profileIds.length > 0) {
    const rows = profileIds.map((profileId) => ({ channel_id: channelId, profile_id: profileId }));
    const { error: insError } = await supabase.from("channel_permissions").insert(rows);
    if (insError) throw insError;
    accessCache.clear();
  }
}


// ---------- Status/QR Code por dispositivo de WhatsApp ----------

export async function setChannelStatus(channelId, { status, qr }) {
  const { error } = await supabase
    .from("channel_status")
    .upsert({ channel_id: channelId, status, qr, updated_at: new Date().toISOString() });
  if (error) throw error;
}


// ---------- Conversas ----------

// Mensagens chegando juntas do mesmo contato: uma só cria a conversa, as outras esperam e reaproveitam.
const convCreating = new Map();
export function findOrCreateConversation(args) {
  invalidateConversations(args.accountId);
  const key = `${args.accountId}|${args.platform}|${args.channelId || "-"}|${args.externalId}`;
  const prev = convCreating.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => findOrCreateConversationOnce(args));
  convCreating.set(key, run);
  run.finally(() => { if (convCreating.get(key) === run) convCreating.delete(key); }).catch(() => {});
  return run;
}
async function findOrCreateConversationOnce({ accountId, platform, externalId, name, channelId, altExternalIds = [], phone = null }) {
  const ids = [externalId, ...altExternalIds].filter(Boolean);
  // A busca pelo número fica no mesmo número da empresa (canal): a mesma pessoa falando com o SJ
  // e com a Fábrica não pode cair na conversa do outro número (fluxo e equipe errados).
  const sameChannel = (q) => (channelId ? q.or(`channel_id.eq.${channelId},channel_id.is.null`) : q);
  // O mesmo cliente pode falar com vários números da empresa ao mesmo tempo: cada número tem a sua conversa.
  const { data: found, error: findError } = await sameChannel(supabase
    .from("conversations")
    .select(CONVERSATION_SELECT)
    .eq("account_id", accountId)
    .eq("platform", platform)
    .in("external_id", ids))
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1);
  if (findError) throw findError;
  let existing = found?.[0];
  // Também procura pelo número real guardado (conversas abertas pelo painel) e fica com a mais recente,
  // para a resposta do cliente não cair numa conversa antiga do mesmo contato.
  if (phone) {
    const { data: byPhone } = await sameChannel(supabase
      .from("conversations")
      .select(CONVERSATION_SELECT)
      .eq("account_id", accountId)
      .eq("platform", platform)
      .eq("phone", phone)
      .eq("is_group", false))
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1);
    const p = byPhone?.[0];
    if (p && (!existing || new Date(p.last_message_at || 0) > new Date(existing.last_message_at || 0))) existing = p;
  }
  if (existing) return mapConversation(existing);

  // Conversa nova entra no setor configurado no canal.
  let departmentId = null;
  if (channelId) {
    const { data: ch } = await supabase.from("channels").select("department_id").eq("id", channelId).maybeSingle();
    departmentId = ch?.department_id || null;
  }
  const { data, error } = await supabase
    .from("conversations")
    .insert({
      account_id: accountId,
      platform,
      external_id: externalId,
      name: name || externalId,
      channel_id: channelId || null,
      ...(phone ? { phone } : {}),
      ...(departmentId ? { department_id: departmentId } : {})
    })
    .select(CONVERSATION_SELECT)
    .single();

  if (error?.code === "23505") {
    // Outro processo criou no mesmo instante neste canal: usa a que já existe.
    const { data: again } = await sameChannel(supabase.from("conversations").select(CONVERSATION_SELECT)
      .eq("account_id", accountId).eq("platform", platform).eq("external_id", externalId)).limit(1).maybeSingle();
    if (again) return mapConversation(again);
    // Banco ainda com a regra antiga (um contato = uma conversa na empresa toda): passa a conversa
    // para o número em que o cliente escreveu agora, recomeçando o robô.
    const { data: other } = await supabase.from("conversations").select(CONVERSATION_SELECT)
      .eq("account_id", accountId).eq("platform", platform).eq("external_id", externalId).maybeSingle();
    if (other) {
      const move = { channel_id: channelId };
      if (other.bot_node_id || other.mode === "bot") Object.assign(move, { bot_node_id: null, flow_vars: {} });
      await supabase.from("conversations").update(move).eq("id", other.id).then(() => {}, () => {});
      Object.assign(other, move);
      invalidateConversations(accountId);
      return mapConversation(other);
    }
  }
  if (error) throw error;
  return mapConversation(data);
}

// scope: { role, departmentIds, userId } — quando role === 'agent', só
// retorna conversas do(s) setor(es) do atendente OU atribuídas a ele
// ("visão de túnel"). Gestor/owner e super admin veem tudo.
/** Nome salvo na agenda (Contatos) vence o nome de perfil do WhatsApp (ex.: "........."). */
async function applySavedNames(accountId, list) {
  const phones = [...new Set(list.filter((c) => !c.isGroup && c.phone).map((c) => c.phone))];
  if (!phones.length) return list;
  const names = new Map();
  for (let i = 0; i < phones.length; i += 300) {
    const { data } = await supabase
      .from("contacts").select("phone, name").eq("account_id", accountId)
      .in("phone", phones.slice(i, i + 300)).not("name", "is", null);
    for (const r of data || []) if (r.name && r.name.trim()) names.set(r.phone, r.name.trim());
  }
  for (const c of list) if (!c.isGroup && names.has(c.phone)) c.name = names.get(c.phone);
  return list;
}

// ---------- Cache da lista de conversas ----------
// Cada mensagem nova fazia cada aba aberta baixar a lista inteira do banco (era o maior gasto de tráfego
// do Supabase). Agora a lista fica em memória por alguns segundos e é descartada sempre que o servidor
// grava algo numa conversa da empresa; pedidos simultâneos usam a mesma busca.
const CONV_CACHE_TTL = 8000;
const convListCache = new Map(); // accountId -> { at, promise }
// Mensagem nova faz toda aba aberta pedir a MESMA conversa no mesmo instante: uma busca só atende todas.
const convOneCache = new Map(); // accountId -> Map(id -> { at, promise })
function loadOneConversation(accountId, id) {
  let m = convOneCache.get(accountId);
  if (!m) convOneCache.set(accountId, (m = new Map()));
  const hit = m.get(id);
  // 250 ms: menos que a espera da tela (350 ms) depois do aviso, então nunca devolve a versão de antes da mensagem
  if (hit && Date.now() - hit.at < 250) return hit.promise;
  const promise = getConversation(accountId, id).then(async (c) => (c ? (await applySavedNames(accountId, [c]))[0] : null));
  const entry = { at: Date.now(), promise };
  m.set(id, entry);
  promise.catch(() => { if (m.get(id) === entry) m.delete(id); });
  if (m.size > 500) for (const [k, v] of m) if (Date.now() - v.at > 250) m.delete(k);
  return promise;
}
/** Atendimento novo começa no setor padrão do canal. Devolve o trecho para o updateConversation (vazio se o canal não tem setor). */
export async function freshDepartment(channelId) {
  if (!channelId) return {};
  const { data } = await supabase.from("channels").select("department_id").eq("id", channelId).maybeSingle();
  return data?.department_id ? { departmentId: data.department_id } : {};
}
export function invalidateConversations(accountId) {
  if (accountId) { convListCache.delete(accountId); convOneCache.delete(accountId); }
  else { convListCache.clear(); convOneCache.clear(); }
}
async function loadAllConversations(accountId) {
  const hit = convListCache.get(accountId);
  if (hit && Date.now() - hit.at < CONV_CACHE_TTL) return hit.promise;
  const promise = fetchAllConversations(accountId);
  const entry = { at: Date.now(), promise };
  convListCache.set(accountId, entry);
  promise.catch(() => { if (convListCache.get(accountId) === entry) convListCache.delete(accountId); });
  return promise;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of convListCache) if (n - v.at > 60e3) convListCache.delete(k); }, 60e3).unref?.();

/** Canais e grupos que um usuário escolheu ver (vazio = todos). Vale também para gestor/administrador. */
const myChCache = new Map(); // userId -> { at, set } (a Set guarda também .groups)
export async function getMyChannels(userId) {
  if (!userId) { const e = new Set(); e.groups = new Set(); return e; }
  const hit = myChCache.get(userId);
  if (hit && Date.now() - hit.at < 20000) return hit.set;
  const [ch, gr] = await Promise.all([
    supabase.from("profile_channels").select("channel_id").eq("profile_id", userId),
    supabase.from("group_permissions").select("conversation_id").eq("profile_id", userId)
  ]);
  const set = new Set((ch.data || []).map((r) => r.channel_id));
  set.groups = new Set((gr.data || []).map((r) => r.conversation_id));
  myChCache.set(userId, { at: Date.now(), set });
  return set;
}
export const invalidateMyChannels = (userId) => { if (userId) { myChCache.delete(userId); accessCache.delete(userId); } else { myChCache.clear(); accessCache.clear(); } };
/** Gestor/administrador: só os canais e grupos marcados para ele (sem marcação = todos). Conversa sem canal continua visível. */
export const ownerCanSee = (c, mine) => {
  if (c.channelId && mine.size && !mine.has(c.channelId)) return false;
  if (c.isGroup && mine.groups?.size && !mine.groups.has(c.id)) return false;
  return true;
};

export async function listConversations(accountId, scope) {
  // Cópias: a rota acrescenta campos (ex.: online) e não pode mexer na lista guardada
  const all = (await loadAllConversations(accountId)).map((c) => ({ ...c }));
  if (!scope) return all;
  if (scope.role !== "agent") {
    if (!scope.userId || scope.superAdmin) return all;
    const mine = await getMyChannels(scope.userId);
    return mine.size || mine.groups?.size ? all.filter((c) => ownerCanSee(c, mine)) : all;
  }
  const access = await getAgentAccess(accountId, scope.userId, scope.departmentIds);
  return all.filter((c) => canAgentSee(c, access));
}

/** Uma conversa só, já com o nome salvo do contato (usada quando chega mensagem nova). */
export async function getConversationForList(accountId, id, scope) {
  const c = await loadOneConversation(accountId, id);
  if (!c) return null;
  const named = { ...c }; // cópia: a rota acrescenta campos
  if (scope && scope.role === "agent") {
    const access = await getAgentAccess(accountId, scope.userId, scope.departmentIds);
    if (!canAgentSee(named, access)) return null;
  } else if (scope && scope.userId && !scope.superAdmin) {
    if (!ownerCanSee(named, await getMyChannels(scope.userId))) return null;
  }
  return named;
}

async function fetchAllConversations(accountId) {
  // O Supabase devolve no máximo 1000 linhas por consulta: busca em páginas
  const data = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data: page, error } = await supabase
      .from("conversations")
      .select(CONVERSATION_SELECT)
      .eq("account_id", accountId)
      .order("last_message_at", { ascending: false })
      .range(from, from + 999);
    if (error) throw error;
    data.push(...page);
    if (page.length < 1000) break;
  }
  return applySavedNames(accountId, data.map(mapConversation));
}

/** O que um atendente pode ver: setores, canais liberados e grupos liberados. */
const accessCache = new Map(); // userId -> { at, promise } — 3 consultas por pedido de cada atendente
export async function getAgentAccess(accountId, userId, departmentIds = []) {
  let hit = accessCache.get(userId);
  if (!hit || Date.now() - hit.at > 20000) {
    hit = { at: Date.now(), promise: loadAgentAccess(userId) };
    accessCache.set(userId, hit);
    const entry = hit;
    hit.promise.catch(() => { if (accessCache.get(userId) === entry) accessCache.delete(userId); });
  }
  return { userId, departmentIds, ...(await hit.promise) };
}
async function loadAgentAccess(userId) {
  const [mine, channelRules, groups] = await Promise.all([
    supabase.from("profile_channels").select("channel_id").eq("profile_id", userId),
    supabase.from("channel_permissions").select("channel_id, profile_id"),
    supabase.from("group_permissions").select("conversation_id").eq("profile_id", userId)
  ]);
  const myChannels = new Set((mine.data || []).map((r) => r.channel_id));
  const restricted = new Map(); // canal com lista fechada (permissão por canal, tela Canais)
  for (const r of channelRules.data || []) {
    if (!restricted.has(r.channel_id)) restricted.set(r.channel_id, new Set());
    restricted.get(r.channel_id).add(r.profile_id);
  }
  for (const r of [mine, channelRules, groups]) if (r.error) throw r.error;
  return {
    myChannels,
    restricted,
    groups: new Set((groups.data || []).map((r) => r.conversation_id))
  };
}

export function canAgentSee(c, a) {
  if (c.channelId) {
    if (a.myChannels.size && !a.myChannels.has(c.channelId)) return false;
    const r = a.restricted.get(c.channelId);
    if (r && !r.has(a.userId)) return false;
  }
  if (c.isGroup) return a.groups.has(c.id);
  return c.assignedAgentId === a.userId || (c.departmentId && a.departmentIds.includes(c.departmentId));
}

export async function getConversation(accountId, id) {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_SELECT)
    .eq("account_id", accountId)
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return mapConversation(data);
}

export async function updateConversation(accountId, id, patch) {
  invalidateConversations(accountId);
  const dbPatch = toSnakeCasePatch(patch);

  // Preenche/limpa resolved_at automaticamente — é o que alimenta o TMA
  // (tempo médio de atendimento) no dashboard.
  if (patch.status === "resolved") {
    dbPatch.resolved_at = new Date().toISOString();
  } else if (patch.status === "open") {
    dbPatch.resolved_at = null;
  }

  const { data, error } = await supabase
    .from("conversations")
    .update(dbPatch)
    .eq("account_id", accountId)
    .eq("id", id)
    .select(CONVERSATION_SELECT)
    .maybeSingle();

  if (error) throw error;
  invalidateConversations(accountId); // de novo após gravar: uma lista lida durante a gravação ficaria guardada velha
  return mapConversation(data);
}

export async function markConversationSeen(accountId, id) {
  return updateConversation(accountId, id, { unread: 0, isNew: false });
}

// ---------- Mensagens ----------

export async function addMessage({
  accountId,
  conversationId,
  direction,
  author,
  text,
  mediaUrl,
  mediaType,
  whatsappMessageId,
  senderName,
  status,
  quotedId,
  quotedText,
  quotedAuthor,
  forwarded,
  extra,
  timestamp
}) {
  invalidateConversations(accountId);
  const row = {
    account_id: accountId,
    conversation_id: conversationId,
    direction,
    author,
    text: text || "",
    media_url: mediaUrl || null,
    media_type: mediaType || null,
    whatsapp_message_id: whatsappMessageId || null,
    sender_name: senderName || null
  };
  // Campos da migration 016 — só entram quando usados (tolera banco sem a migration).
  if (status) row.status = status;
  if (quotedId) row.quoted_id = quotedId;
  if (quotedText) row.quoted_text = String(quotedText).slice(0, 300);
  if (quotedAuthor) row.quoted_author = quotedAuthor;
  if (forwarded) row.forwarded = true;
  if (extra) row.extra = extra;
  // Mensagem que chegou atrasada (WhatsApp entregou depois de uma queda): fica na hora real em que foi enviada
  if (timestamp) row.timestamp = timestamp;
  let { data: msgRow, error } = await supabase.from("messages").insert(row).select().single();
  if (error && /column .* does not exist|schema cache/i.test(error.message)) {
    for (const k of ["status", "quoted_id", "quoted_text", "quoted_author", "forwarded", "extra"]) delete row[k];
    ({ data: msgRow, error } = await supabase.from("messages").insert(row).select().single());
  }

  if (error) throw error;
  // Eventos do sistema (encerrada, transferida…) ficam no histórico, mas não mexem na lista de conversas
  if (author === "system") return mapMessage(msgRow);

  const preview =
    (text || "").trim().slice(0, 120) ||
    { image: "Foto", video: "Vídeo", audio: "Áudio", document: "Documento" }[mediaType] ||
    (extra?.type === "contact" ? "Contato" : extra?.type === "location" ? "Localização" : "") ||
    "";
  const patch = { last_message_at: msgRow.timestamp, last_message_preview: preview };
  if (timestamp) {
    // atrasada: só vira a "última mensagem" da conversa se for mesmo a mais nova
    const { data: cur } = await supabase.from("conversations").select("last_message_at").eq("id", conversationId).maybeSingle();
    if (cur?.last_message_at && new Date(cur.last_message_at) > new Date(msgRow.timestamp)) { delete patch.last_message_at; delete patch.last_message_preview; }
  }
  if (direction === "in" && author === "user") {
    import("../push.js").then((m) => m.pushIncoming(accountId, conversationId, preview)).catch(() => {});
  }
  import("../webhooks.js").then((m) => m.emitEvent(accountId, direction === "in" ? "mensagem.recebida" : "mensagem.enviada", {
    atendimentoId: conversationId, mensagemId: msgRow.id, texto: msgRow.text || "", midiaUrl: msgRow.media_url || null, tipoMidia: msgRow.media_type || null, autor: author
  })).catch(() => {});
  if (direction === "in") {
    const { data: conv } = await supabase
      .from("conversations")
      .select("unread")
      .eq("id", conversationId)
      .maybeSingle();
    patch.unread = (conv?.unread || 0) + 1;
  }
  // Quem falou por último (cliente ou empresa): filtro "Somente não respondidos"
  if (patch.last_message_at && lastDirectionOk) patch.last_direction = direction;
  let { error: convErr } = await supabase.from("conversations").update(patch).eq("id", conversationId);
  if (convErr && /last_direction/.test(convErr.message)) {
    lastDirectionOk = false; // coluna ainda não criada: segue sem ela
    delete patch.last_direction;
    ({ error: convErr } = await supabase.from("conversations").update(patch).eq("id", conversationId));
  }
  if (convErr && /last_message_preview/.test(convErr.message)) {
    // Banco ainda sem a migration 013: grava sem a prévia.
    delete patch.last_message_preview;
    await supabase.from("conversations").update(patch).eq("id", conversationId);
  }

  return mapMessage(msgRow);
}

export async function listMessages(accountId, conversationId, opts = {}) {
  if (opts.limit) {
    let q = supabase.from("messages").select("*").eq("account_id", accountId).eq("conversation_id", conversationId);
    if (opts.before) q = q.lt("timestamp", opts.before);
    const { data, error } = await q.order("timestamp", { ascending: false }).limit(opts.limit + 1);
    if (error) throw error;
    const more = data.length > opts.limit;
    const page = data.slice(0, opts.limit).reverse().map(mapMessage);
    page.hasMore = more;
    return page;
  }
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("account_id", accountId)
    .eq("conversation_id", conversationId)
    .order("timestamp", { ascending: true });

  if (error) throw error;
  return data.map(mapMessage);
}

export async function getMessage(accountId, id) {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("account_id", accountId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return mapMessage(data);
}

export async function getMessageByWhatsAppId(accountId, whatsappMessageId) {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("account_id", accountId)
    .eq("whatsapp_message_id", whatsappMessageId)
    .maybeSingle();
  if (error) throw error;
  return mapMessage(data);
}

export async function addReaction(accountId, messageId, emoji, author) {
  const { data: existing, error: findError } = await supabase
    .from("messages")
    .select("reactions")
    .eq("account_id", accountId)
    .eq("id", messageId)
    .maybeSingle();
  if (findError) throw findError;
  if (!existing) return null;

  const reactions = (existing.reactions || []).filter((r) => r.author !== author);
  if (emoji) reactions.push({ emoji, author });

  const { data, error } = await supabase
    .from("messages")
    .update({ reactions })
    .eq("account_id", accountId)
    .eq("id", messageId)
    .select()
    .maybeSingle();
  if (error) throw error;
  return mapMessage(data);
}

// ---------- Respostas automáticas (bot por palavra-chave) ----------

export async function listAutoReplies(accountId) {
  const { data, error } = await supabase
    .from("auto_replies")
    .select("*")
    .eq("account_id", accountId);
  if (error) throw error;
  return data;
}

export async function addAutoReply({ accountId, keyword, response }) {
  const { data, error } = await supabase
    .from("auto_replies")
    .insert({ account_id: accountId, keyword: keyword.toLowerCase(), response })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteAutoReply(accountId, id) {
  const { error } = await supabase
    .from("auto_replies")
    .delete()
    .eq("account_id", accountId)
    .eq("id", id);
  if (error) throw error;
}

// ---------- Etiquetas (labels) ----------

export async function listLabels(accountId) {
  const { data, error } = await supabase
    .from("labels")
    .select("*")
    .eq("account_id", accountId)
    .order("title");
  if (error) throw error;
  return data;
}

/** Já existe etiqueta com esse nome (sem diferenciar maiúsculas/minúsculas)? */
async function labelNameTaken(accountId, title, exceptId = null) {
  const { data } = await supabase.from("labels").select("id, title").eq("account_id", accountId).ilike("title", title.replace(/[%_\\]/g, "\\$&"));
  return (data || []).some((l) => l.id !== exceptId && l.title.toLowerCase() === title.toLowerCase());
}

/** Cria etiqueta mantendo o nome como foi digitado (maiúsculas e minúsculas). */
export async function createLabel({ accountId, title, color }) {
  const name = String(title || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) throw Object.assign(new Error("Dê um nome para a etiqueta."), { status: 400 });
  if (await labelNameTaken(accountId, name)) throw Object.assign(new Error("Já existe uma etiqueta com esse nome."), { status: 400 });
  const { data, error } = await supabase
    .from("labels")
    .insert({ account_id: accountId, title: name, color: color || "#2b82ea" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateLabel(accountId, id, { title, color } = {}) {
  const patch = {};
  if (title !== undefined) {
    const name = String(title).trim().replace(/\s+/g, " ").slice(0, 40);
    if (!name) throw Object.assign(new Error("Dê um nome para a etiqueta."), { status: 400 });
    if (await labelNameTaken(accountId, name, id)) throw Object.assign(new Error("Já existe uma etiqueta com esse nome."), { status: 400 });
    patch.title = name;
  }
  if (color !== undefined) patch.color = color;
  const { data, error } = await supabase.from("labels").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

export async function deleteLabel(accountId, id) {
  const { error } = await supabase.from("labels").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}

// Substitui todas as etiquetas de uma conversa pela lista enviada.
export async function setConversationLabels(accountId, conversationId, labelIds) {
  invalidateConversations(accountId);
  const { error: delError } = await supabase
    .from("conversation_labels")
    .delete()
    .eq("account_id", accountId)
    .eq("conversation_id", conversationId);
  if (delError) throw delError;

  if (labelIds.length > 0) {
    const rows = labelIds.map((labelId) => ({
      account_id: accountId,
      conversation_id: conversationId,
      label_id: labelId
    }));
    const { error: insError } = await supabase.from("conversation_labels").insert(rows);
    if (insError) throw insError;
  }

  return getConversation(accountId, conversationId);
}

// ---------- Respostas prontas do atendente (canned responses) ----------

const mapCanned = (r) => {
  const scope = r.owner_id ? "personal" : r.department_id ? "department" : "team";
  return { id: r.id, shortCode: r.short_code, content: r.content, scope, personal: scope === "personal", ownerId: r.owner_id || null, departmentId: r.department_id || null, createdBy: r.created_by || r.owner_id || null, createdAt: r.created_at || null };
};

/**
 * Respostas que a pessoa vê: as da equipe, as dos setores dela e as pessoais dela.
 * all = gestor na página de Configurações: vê tudo (inclusive as pessoais de cada um, para compartilhar).
 * isManager no chat: vê também as de todos os setores (atende qualquer um).
 */
export async function listCannedResponses(accountId, userId = null, all = false, { isManager = false } = {}) {
  const { data, error } = await supabase.from("canned_responses").select("*").eq("account_id", accountId).order("short_code");
  if (error) throw error;
  if (all) return data.map(mapCanned);
  const myDeps = isManager ? null : new Set(userId ? await getProfileDepartmentIds(userId).catch(() => []) : []);
  return data
    .filter((r) => (r.owner_id ? r.owner_id === userId : r.department_id ? (myDeps === null || myDeps.has(r.department_id)) : true))
    .map(mapCanned);
}

/** scope: "team" | "department" | "personal". */
const scopeRow = (scope, departmentId, ownerId) => ({
  owner_id: scope === "personal" ? ownerId : null,
  department_id: scope === "department" ? departmentId || null : null
});

export async function updateCannedResponse(accountId, id, { shortCode, content, scope, departmentId }, ownerId) {
  const patch = {};
  if (shortCode !== undefined) patch.short_code = String(shortCode).trim().replace(/^\//, "").toLowerCase();
  if (content !== undefined) patch.content = content;
  if (scope) Object.assign(patch, scopeRow(scope, departmentId, ownerId));
  const { data, error } = await supabase.from("canned_responses").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return mapCanned(data);
}

/** Importa contatos de planilha sem duplicar: mesmo DDD + últimos 8 dígitos = mesmo número (com ou sem o 9). */
export async function importContactRows(accountId, rows) {
  const key = (d) => d.slice(2, 4) + d.slice(-8);
  const existing = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("contacts").select("id, phone, name").eq("account_id", accountId).range(from, from + 999);
    if (error) throw error;
    for (const c of data || []) { const d = onlyDigits(c.phone); if (d.length >= 10) existing.set(key(d), c); }
    if (!data || data.length < 1000) break;
  }
  const out = { total: rows.length, novos: 0, jaExistiam: 0, nomesPreenchidos: 0, ignorados: 0, repetidosNaPlanilha: 0 };
  const seen = new Set(); const toInsert = [];
  for (const r of rows) {
    let d = onlyDigits(r.phone);
    if ((d.length === 10 || d.length === 11) && /^[1-9]{2}/.test(d)) d = "55" + d;
    if (r.isGroup || !/^55\d{10,11}$/.test(d)) { out.ignorados++; continue; }
    const k = key(d);
    if (seen.has(k)) { out.repetidosNaPlanilha++; continue; }
    seen.add(k);
    let name = String(r.name || "").replace(/\s+/g, " ").trim();
    if (onlyDigits(name) === d || onlyDigits(name) === d.slice(2)) name = "";
    const ex = existing.get(k);
    if (ex) {
      out.jaExistiam++;
      if (!ex.name && name) { await supabase.from("contacts").update({ name, updated_at: new Date().toISOString() }).eq("id", ex.id); out.nomesPreenchidos++; }
      continue;
    }
    toInsert.push({ account_id: accountId, phone: d, name: name || null, email: String(r.email || "").trim() || null, source: "manual" });
  }
  for (let i = 0; i < toInsert.length; i += 500) {
    const { error } = await supabase.from("contacts").insert(toInsert.slice(i, i + 500));
    if (error) throw error;
    out.novos += Math.min(500, toInsert.length - i);
  }
  if (out.novos) invalidateConversations(accountId);
  return out;
}

export async function createCannedResponse({ accountId, shortCode, content, ownerId = null, scope, departmentId = null, createdBy = null }) {
  const sc = scope || (ownerId ? "personal" : "team");
  const row = { account_id: accountId, short_code: shortCode.toLowerCase(), content, ...scopeRow(sc, departmentId, ownerId || createdBy) };
  if (createdBy) row.created_by = createdBy;
  let { data, error } = await supabase.from("canned_responses").insert(row).select().single();
  if (error && /created_by|department_id/.test(error.message) && sc !== "department") {
    // banco ainda sem a migration 045: grava sem as colunas novas
    delete row.created_by; delete row.department_id;
    ({ data, error } = await supabase.from("canned_responses").insert(row).select().single());
  }
  if (error) throw error;
  return mapCanned(data);
}

export async function getCannedResponse(accountId, id) {
  const { data } = await supabase.from("canned_responses").select("*").eq("account_id", accountId).eq("id", id).maybeSingle();
  return data ? mapCanned(data) : null;
}

export async function deleteCannedResponse(accountId, id) {
  const { error } = await supabase
    .from("canned_responses")
    .delete()
    .eq("account_id", accountId)
    .eq("id", id);
  if (error) throw error;
}

// ---------- Notas internas ----------

export async function listNotes(accountId, conversationId) {
  const { data, error } = await supabase
    .from("notes")
    .select("*")
    .eq("account_id", accountId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map((n) => ({
    id: n.id,
    conversationId: n.conversation_id,
    content: n.content,
    createdAt: n.created_at
  }));
}

export async function addNote({ accountId, conversationId, content }) {
  const { data, error } = await supabase
    .from("notes")
    .insert({ account_id: accountId, conversation_id: conversationId, content })
    .select()
    .single();
  if (error) throw error;
  return { id: data.id, conversationId: data.conversation_id, content: data.content, createdAt: data.created_at };
}

// ---------- Pesquisa de satisfação (CSAT) ----------

export async function addCsatResponse({ accountId, conversationId, rating }) {
  const { data, error } = await supabase
    .from("csat_responses")
    .insert({ account_id: accountId, conversation_id: conversationId, rating })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------- Negócios (funil de vendas / kanban) ----------

function mapDeal(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    conversationId: row.conversation_id,
    title: row.title,
    value: row.value,
    stage: row.stage,
    ownerId: row.owner_id,
    ownerName: row.owner?.name,
    stageChangedAt: row.stage_changed_at,
    lostReason: row.lost_reason,
    createdAt: row.created_at,
    closedAt: row.closed_at,
    conversationName: row.conversations?.name,
    conversationPlatform: row.conversations?.platform,
    contactName: row.contact_name || row.conversations?.name || null,
    contactPhone: row.contact_phone || null,
    contactEmail: row.contact_email || null,
    source: row.source || null,
    notes: row.notes || null
  };
}

const DEAL_SELECT = "*, conversations(name, platform), owner:profiles!deals_owner_id_fkey(name)";

export async function listDeals(accountId) {
  const { data, error } = await supabase
    .from("deals")
    .select(DEAL_SELECT)
    .eq("account_id", accountId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map(mapDeal);
}

export async function createDeal({ accountId, conversationId, title, value, stage, ownerId, contactName, contactPhone, contactEmail, source, notes }) {
  const row = {
    account_id: accountId,
    conversation_id: conversationId || null,
    owner_id: ownerId || null,
    title,
    value: value || null,
    stage: stage || "novo_lead"
  };
  // Campos da migration 015 (lead vindo de site/API); só envia se preenchidos.
  if (contactName) row.contact_name = contactName;
  if (contactPhone) row.contact_phone = String(contactPhone).replace(/\D/g, "");
  if (contactEmail) row.contact_email = contactEmail;
  if (source) row.source = source;
  if (notes) row.notes = notes;
  const { data, error } = await supabase
    .from("deals")
    .insert(row)
    .select(DEAL_SELECT)
    .single();
  if (error) throw error;

  await addDealActivity({
    accountId,
    dealId: data.id,
    type: "system",
    description: "Negócio criado"
  });

  return mapDeal(data);
}

const DEAL_PATCH_MAP = {
  ownerId: "owner_id",
  lostReason: "lost_reason",
  conversationId: "conversation_id",
  contactName: "contact_name",
  contactPhone: "contact_phone",
  contactEmail: "contact_email"
};

export async function updateDeal(accountId, id, patch) {
  const dbPatch = {};
  for (const [key, value] of Object.entries(patch)) {
    dbPatch[DEAL_PATCH_MAP[key] || key] = value;
  }

  let stageChangeNote = null;
  if (patch.stage) {
    const { data: current } = await supabase
      .from("deals")
      .select("stage")
      .eq("account_id", accountId)
      .eq("id", id)
      .maybeSingle();

    if (current && current.stage !== patch.stage) {
      dbPatch.stage_changed_at = new Date().toISOString();
      stageChangeNote = `Etapa alterada de "${STAGE_LABELS[current.stage] || current.stage}" para "${STAGE_LABELS[patch.stage] || patch.stage}"`;
    }

    if (["fechado", "perdido"].includes(patch.stage)) {
      dbPatch.closed_at = new Date().toISOString();
    } else {
      dbPatch.closed_at = null;
      dbPatch.lost_reason = null;
    }
  }

  const { data, error } = await supabase
    .from("deals")
    .update(dbPatch)
    .eq("account_id", accountId)
    .eq("id", id)
    .select(DEAL_SELECT)
    .maybeSingle();
  if (error) throw error;

  if (stageChangeNote) {
    await addDealActivity({ accountId, dealId: id, type: "stage_change", description: stageChangeNote });
  }

  return mapDeal(data);
}

export async function deleteDeal(accountId, id) {
  const { error } = await supabase.from("deals").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}

const STAGE_LABELS = {
  novo_lead: "Novo Lead",
  contato: "Primeiro Contato",
  negociacao: "Em Negociação",
  proposta: "Proposta Enviada",
  fechado: "Ganho",
  perdido: "Perdido"
};

// ---------- Histórico do negócio (painel lateral do Kanban) ----------

function mapDealActivity(row) {
  return {
    id: row.id,
    dealId: row.deal_id,
    type: row.type,
    description: row.description,
    createdBy: row.created_by,
    createdAt: row.created_at
  };
}

export async function listDealActivities(accountId, dealId) {
  const { data, error } = await supabase
    .from("deal_activities")
    .select("*")
    .eq("account_id", accountId)
    .eq("deal_id", dealId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map(mapDealActivity);
}

export async function addDealActivity({ accountId, dealId, type, description, createdBy }) {
  const { data, error } = await supabase
    .from("deal_activities")
    .insert({
      account_id: accountId,
      deal_id: dealId,
      type: type || "note",
      description,
      created_by: createdBy || null
    })
    .select()
    .single();
  if (error) throw error;
  return mapDealActivity(data);
}

// ---------- Estatísticas (painel / funil) ----------

// ---------- Estatísticas (painel / funil) ----------

// Todo o cálculo pesado roda dentro do Postgres (função overview_stats,
// ver supabase/migration_010) — o Node só repassa os filtros e devolve o
// jsonb pronto. Todos os filtros são opcionais.
export async function getOverviewStats(accountId, filters = {}) {
  const { dateFrom, dateTo, departmentId, agentId, channelId } = filters;
  const { data, error } = await supabase.rpc("overview_stats", {
    p_account_id: accountId,
    p_date_from: dateFrom || null,
    p_date_to: dateTo || null,
    p_department_id: departmentId || null,
    p_agent_id: agentId || null,
    p_channel_id: channelId || null
  });
  if (error) throw error;
  return data;
}


// ============================================================
// Gestão de usuários (criar / editar / remover) e contas
// ============================================================

/** Cria o login no Supabase Auth (com senha) ou manda convite por e-mail. */
export async function createAuthUser({ email, password, redirectTo }) {
  if (password) {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true
    });
    if (error) throw error;
    return data.user;
  }
  // O convite abre no endereço da empresa (app1, app2…), não no padrão do Supabase
  const { data, error } = await supabase.auth.admin.inviteUserByEmail(email, redirectTo ? { redirectTo } : undefined);
  if (error) throw error;
  return data.user;
}

export async function getProfileInAccount(accountId, profileId) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, account_id, role, is_super_admin, name")
    .eq("id", profileId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function updateProfileInAccount(accountId, profileId, { name, role }) {
  const patch = {};
  if (typeof name === "string") patch.name = name.trim();
  if (role === "owner" || role === "agent") patch.role = role;
  const { data, error } = await supabase
    .from("profiles")
    .update(patch)
    .eq("id", profileId)
    .eq("account_id", accountId)
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function countOwners(accountId) {
  const { count, error } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .eq("role", "owner");
  if (error) throw error;
  return count || 0;
}

export async function getAuthEmails(userIds) {
  const emails = {};
  await Promise.all(
    userIds.map(async (id) => {
      const { data } = await supabase.auth.admin.getUserById(id);
      if (data?.user) emails[id] = data.user.email;
    })
  );
  return emails;
}

export async function setUserPassword(userId, password) {
  // Confirma o e-mail junto: quem foi convidado e nunca clicou no link
  // passa a conseguir entrar com a senha definida pelo gestor.
  const { error } = await supabase.auth.admin.updateUserById(userId, { password, email_confirm: true });
  if (error) throw error;
}

export async function deleteAuthUser(userId) {
  // Apagar o usuário do Auth apaga o perfil junto (on delete cascade).
  const { error } = await supabase.auth.admin.deleteUser(userId);
  if (error) throw error;
}

export async function setAccountStatus(accountId, status) {
  const { data, error } = await supabase
    .from("accounts")
    .update({ status })
    .eq("id", accountId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function renameAccount(accountId, name) {
  const { data, error } = await supabase
    .from("accounts")
    .update({ name: name.trim() })
    .eq("id", accountId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function listAccountsWithStats() {
  const { data, error } = await supabase
    .from("accounts")
    .select("*, profiles(count), channels(count)")
    .order("created_at");
  if (error) throw error;
  return data.map((a) => ({
    ...a,
    usersCount: a.profiles?.[0]?.count ?? 0,
    channelsCount: a.channels?.[0]?.count ?? 0
  }));
}

// ============================================================
// Gestão Helora: dados comerciais + cobranças (só super admin)
// ============================================================

const ACCOUNT_COMMERCIAL_FIELDS = {
  planName: "plan_name",
  monthlyPrice: "monthly_price",
  dueDay: "due_day",
  document: "document",
  contactName: "contact_name",
  contactPhone: "contact_phone",
  contactEmail: "contact_email",
  notes: "notes",
  soldAt: "sold_at",
  maxWhatsappChannels: "max_whatsapp_channels",
  maxUsers: "max_users",
  allowCloudApi: "allow_cloud_api",
  enabledTabs: "enabled_tabs",
  billingMethod: "billing_method",
  serverId: "server_id"
};

export async function updateAccountCommercial(accountId, body) {
  const patch = {};
  for (const [key, col] of Object.entries(ACCOUNT_COMMERCIAL_FIELDS)) {
    if (body[key] === undefined) continue;
    let v = body[key];
    if (key === "monthlyPrice") v = Number(String(v).replace(",", ".")) || 0;
    if (key === "dueDay") v = Math.min(28, Math.max(1, parseInt(v, 10) || 10));
    if (key === "maxWhatsappChannels") v = Math.min(50, Math.max(0, parseInt(v, 10) || 0));
    if (key === "maxUsers") v = Math.min(500, Math.max(1, parseInt(v, 10) || 1));
    if (key === "allowCloudApi") v = v === true || v === "true" || v === 1;
    if (key === "enabledTabs") v = Array.isArray(v) ? v.map(String) : null;
    if (key === "billingMethod") v = v === "asaas" ? "asaas" : "manual";
    if (key === "serverId") v = String(parseInt(String(v).replace(/\D/g, ""), 10) || 1);
    if (typeof v === "string") v = v.trim() || null;
    patch[col] = v;
  }
  if (!Object.keys(patch).length) return getAccount(accountId);
  const { data, error } = await supabase.from("accounts").update(patch).eq("id", accountId).select().single();
  if (error) throw error;
  return data;
}

const todayISO = () => new Date().toISOString().slice(0, 10);

export async function listInvoices({ status, reference } = {}) {
  let q = supabase
    .from("invoices")
    .select("*, accounts(id, name, status)")
    .order("due_date", { ascending: false })
    .limit(500);
  if (reference) q = q.eq("reference", reference);
  if (status === "overdue") q = q.eq("status", "pending").lt("due_date", todayISO());
  else if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) throw error;
  return data.map((i) => ({
    ...i,
    accountName: i.accounts?.name,
    overdue: i.status === "pending" && i.due_date < todayISO()
  }));
}

/** Gera as cobranças do mês para todas as empresas ativas com valor > 0 (não duplica). */
export async function generateMonthlyInvoices(reference) {
  const [y, m] = reference.split("-").map(Number);
  const { data: accounts, error } = await supabase
    .from("accounts")
    .select("id, monthly_price, due_day, status")
    .eq("status", "active")
    .gt("monthly_price", 0);
  if (error) throw error;
  const rows = accounts.map((a) => ({
    account_id: a.id,
    reference,
    amount: a.monthly_price,
    due_date: `${y}-${String(m).padStart(2, "0")}-${String(a.due_day || 10).padStart(2, "0")}`
  }));
  if (!rows.length) return { created: 0 };
  const { data, error: insErr } = await supabase
    .from("invoices")
    .upsert(rows, { onConflict: "account_id,reference", ignoreDuplicates: true })
    .select("id");
  if (insErr) throw insErr;
  return { created: data?.length || 0, eligible: rows.length };
}

export async function createInvoice({ accountId, reference, amount, dueDate, notes }) {
  const { data, error } = await supabase
    .from("invoices")
    .insert({
      account_id: accountId,
      reference,
      amount: Number(String(amount).replace(",", ".")),
      due_date: dueDate,
      notes: notes || null
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateInvoice(id, { status, paymentMethod, notes, amount, dueDate }) {
  const patch = {};
  if (status) {
    patch.status = status;
    patch.paid_at = status === "paid" ? new Date().toISOString() : null;
  }
  if (paymentMethod !== undefined) patch.payment_method = paymentMethod || null;
  if (notes !== undefined) patch.notes = notes || null;
  if (amount !== undefined) patch.amount = Number(String(amount).replace(",", "."));
  if (dueDate) patch.due_date = dueDate;
  const { data, error } = await supabase.from("invoices").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

export async function getManagementDashboard() {
  const today = todayISO();
  const monthStart = today.slice(0, 7) + "-01";
  const [{ data: accounts, error: e1 }, { data: invoices, error: e2 }] = await Promise.all([
    supabase.from("accounts").select("id, status, monthly_price, created_at"),
    supabase.from("invoices").select("amount, status, due_date, paid_at")
  ]);
  if (e1) throw e1;
  if (e2) throw e2;
  const sum = (arr) => Math.round(arr.reduce((s, x) => s + Number(x.amount ?? x.monthly_price ?? 0), 0) * 100) / 100;
  const active = accounts.filter((a) => a.status === "active");
  const pending = invoices.filter((i) => i.status === "pending");
  const overdue = pending.filter((i) => i.due_date < today);
  const paidThisMonth = invoices.filter((i) => i.status === "paid" && i.paid_at && i.paid_at.slice(0, 10) >= monthStart);
  return {
    accounts: {
      total: accounts.length,
      active: active.length,
      trial: accounts.filter((a) => a.status === "trial").length,
      suspended: accounts.filter((a) => a.status === "suspended").length,
      newThisMonth: accounts.filter((a) => a.created_at.slice(0, 10) >= monthStart).length
    },
    mrr: sum(active.map((a) => ({ amount: a.monthly_price }))),
    receivable: { count: pending.length, amount: sum(pending) },
    overdue: { count: overdue.length, amount: sum(overdue) },
    receivedThisMonth: { count: paidThisMonth.length, amount: sum(paidThisMonth) }
  };
}


// ============================================================
// Contatos
// ============================================================

export const onlyDigits = (v) => String(v || "").replace(/\D/g, "");

function mapContact(r) {
  return {
    id: r.id,
    phone: r.phone,
    name: r.name,
    pushName: r.push_name,
    email: r.email,
    notes: r.notes,
    source: r.source,
    channelId: r.channel_id,
    createdAt: r.created_at
  };
}

export async function listContacts(accountId, search = "", page = null, pageSize = 30) {
  let q = supabase.from("contacts").select("*", page ? { count: "exact" } : undefined).eq("account_id", accountId).order("name", { nullsFirst: false });
  q = page ? q.range((page - 1) * pageSize, page * pageSize - 1) : q.limit(2000);
  const term = String(search || "").trim();
  if (term) {
    const digits = onlyDigits(term);
    const safe = term.replace(/[%,()]/g, " ");
    q = digits.length >= 3
      ? q.or(`name.ilike.%${safe}%,push_name.ilike.%${safe}%,phone.ilike.%${digits}%`)
      : q.or(`name.ilike.%${safe}%,push_name.ilike.%${safe}%`);
  }
  const { data, error, count } = await q;
  if (error) throw error;
  if (page) {
    const items = data.map(mapContact);
    const phones = items.map((c) => c.phone).filter(Boolean);
    if (phones.length) {
      // empresa e tipo (cliente/lead) vêm do CRM; última conversa e etiquetas vêm das conversas
      const [{ data: leads }, { data: convs }] = await Promise.all([
        supabase.from("crm_leads").select("phone, company, outcome").eq("account_id", accountId).in("phone", phones),
        supabase.from("conversations").select("phone, external_id, last_message_at, conversation_labels(labels(*))").eq("account_id", accountId).in("phone", phones)
      ]);
      for (const c of items) {
        const ls = (leads || []).filter((l) => l.phone === c.phone);
        c.company = ls.find((l) => l.company)?.company || null;
        c.kind = ls.some((l) => l.outcome === "won") ? "cliente" : ls.length ? "lead" : null;
        const cs = (convs || []).filter((v) => v.phone === c.phone);
        c.lastContactAt = cs.map((v) => v.last_message_at).filter(Boolean).sort().pop() || null;
        const seen = new Map();
        for (const v of cs) for (const cl of v.conversation_labels || []) if (cl.labels) seen.set(cl.labels.id, { id: cl.labels.id, title: cl.labels.title, color: cl.labels.color });
        c.labels = [...seen.values()];
      }
    }
    return { items, total: count || 0, page, pageSize };
  }
  return data.map(mapContact);
}

export async function createContact(accountId, { phone, name, email, notes }) {
  const { data, error } = await supabase
    .from("contacts")
    .insert({ account_id: accountId, phone: onlyDigits(phone), name: name?.trim() || null, email: email || null, notes: notes || null, source: "manual" })
    .select()
    .single();
  if (error) throw error;
  return mapContact(data);
}

export async function updateContact(accountId, id, { phone, name, email, notes }) {
  invalidateConversations(accountId);
  const patch = { updated_at: new Date().toISOString() };
  if (phone !== undefined) patch.phone = onlyDigits(phone);
  if (name !== undefined) patch.name = name?.trim() || null;
  if (email !== undefined) patch.email = email || null;
  if (notes !== undefined) patch.notes = notes || null;
  const { data, error } = await supabase.from("contacts").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return mapContact(data);
}

export async function deleteContact(accountId, id) {
  const { error } = await supabase.from("contacts").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}

/**
 * Grava/atualiza vários contatos de uma vez sem sobrescrever o nome que a
 * empresa editou no painel. list: [{ phone, name, pushName }]
 */
// Mesmo número escrito de jeitos diferentes: com/sem 55 e com/sem o nono dígito.
const brNine = (d) => (/^55\d{2}[6-9]\d{7}$/.test(d) ? d.slice(0, 4) + "9" + d.slice(4) : d);
export const contactKey = (p) => {
  let d = onlyDigits(p);
  if ((d.length === 10 || d.length === 11) && /^[1-9]{2}/.test(d)) d = "55" + d;
  return brNine(d);
};
const phoneVariants = (p) => {
  const d = onlyDigits(p);
  const out = new Set([d]);
  if ((d.length === 10 || d.length === 11) && /^[1-9]{2}/.test(d)) out.add("55" + d);
  for (const v of [...out]) {
    if (/^55\d{2}9\d{8}$/.test(v)) out.add(v.slice(0, 4) + v.slice(5));
    if (/^55\d{2}[6-9]\d{7}$/.test(v)) out.add(v.slice(0, 4) + "9" + v.slice(4));
    if (v.startsWith("55") && v.length >= 12) out.add(v.slice(2));
  }
  return [...out];
};
const contactLocks = new Map();

/** Salva contatos sem duplicar: um contato por número, mesmo que chegue escrito diferente. */
export function upsertContacts(accountId, channelId, list, source = "whatsapp") {
  // Um lote por vez por empresa: dois lotes ao mesmo tempo criavam o mesmo contato duas vezes.
  const prev = contactLocks.get(accountId) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => upsertContactsOnce(accountId, channelId, list, source));
  contactLocks.set(accountId, run);
  run.finally(() => { if (contactLocks.get(accountId) === run) contactLocks.delete(accountId); }).catch(() => {});
  return run;
}

async function upsertContactsOnce(accountId, channelId, list, source) {
  const clean = new Map(); // chave canônica -> contato
  for (const c of list || []) {
    const phone = onlyDigits(c.phone);
    if (phone.length < 10 || phone.length > 15) continue;
    const key = contactKey(phone);
    const prev = clean.get(key) || {};
    clean.set(key, {
      phone: prev.phone && prev.phone.length >= phone.length ? prev.phone : phone,
      name: c.name || prev.name || null,
      pushName: c.pushName || prev.pushName || null
    });
  }
  if (!clean.size) return { created: 0, updated: 0 };

  const phones = [...new Set([...clean.values()].flatMap((c) => phoneVariants(c.phone)))];
  const existing = new Map(); // chave canônica -> linha
  for (let i = 0; i < phones.length; i += 400) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id, phone, name, push_name")
      .eq("account_id", accountId)
      .in("phone", phones.slice(i, i + 400));
    if (error) throw error;
    (data || []).forEach((r) => { const k = contactKey(r.phone); if (!existing.has(k)) existing.set(k, r); });
  }

  const inserts = [];
  let updated = 0;
  for (const [key, c] of clean) {
    const ex = existing.get(key);
    if (!ex) {
      inserts.push({ account_id: accountId, channel_id: channelId || null, phone: c.phone, name: c.name, push_name: c.pushName, source });
    } else if ((!ex.name && c.name) || (c.pushName && c.pushName !== ex.push_name)) {
      const patch = { updated_at: new Date().toISOString() };
      if (!ex.name && c.name) patch.name = c.name;
      if (c.pushName) patch.push_name = c.pushName;
      await supabase.from("contacts").update(patch).eq("id", ex.id);
      updated++;
    }
  }
  for (let i = 0; i < inserts.length; i += 500) {
    const { error } = await supabase
      .from("contacts")
      .upsert(inserts.slice(i, i + 500), { onConflict: "account_id,phone", ignoreDuplicates: true });
    if (error) throw error;
  }
  return { created: inserts.length, updated };
}

/**
 * Junta contatos repetidos da agenda (mesmo número com/sem 55 ou nono dígito).
 * Fica o contato manual ou com nome (o mais antigo no empate); os dados que faltam vêm dos outros.
 */
export async function dedupeContacts(accountId) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("contacts")
      .select("id, phone, name, push_name, email, notes, source, created_at")
      .eq("account_id", accountId).order("created_at", { ascending: true }).range(from, from + 999);
    if (error) return 0;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const groups = new Map();
  for (const r of rows) {
    const k = contactKey(r.phone);
    if (!/^\d{10,15}$/.test(k)) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  let removed = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const score = (r) => (r.source === "manual" ? 4 : 0) + (r.name ? 2 : 0) + (r.email || r.notes ? 1 : 0);
    const keep = [...list].sort((a, b) => score(b) - score(a) || new Date(a.created_at) - new Date(b.created_at))[0];
    const others = list.filter((r) => r.id !== keep.id);
    const patch = {};
    for (const f of ["name", "push_name", "email", "notes"]) {
      if (!keep[f]) { const v = others.find((o) => o[f])?.[f]; if (v) patch[f] = v; }
    }
    const { error } = await supabase.from("contacts").delete().in("id", others.map((o) => o.id));
    if (error) { console.error("[Contatos] juntar:", error.message); continue; }
    removed += others.length;
    // Guarda o número no formato completo (com 55 e o nono dígito, quando é celular do Brasil)
    const best = list.map((r) => onlyDigits(r.phone)).sort((a, b) => b.length - a.length)[0];
    if (best && best !== keep.phone && contactKey(best) === best) patch.phone = best;
    if (Object.keys(patch).length) {
      patch.updated_at = new Date().toISOString();
      await supabase.from("contacts").update(patch).eq("id", keep.id).then(() => {}, () => {});
    }
  }
  if (removed) console.log(`[Contatos] ${accountId}: ${removed} contato(s) repetido(s) juntados`);
  return removed;
}

export async function setConversationAvatar(conversationId, avatarUrl) {
  invalidateConversations();
  await supabase.from("conversations").update({ avatar_url: avatarUrl }).eq("id", conversationId);
}

// ============================================================
// Suporte (empresa ↔ Helora)
// ============================================================

function mapSupportMessage(m) {
  return { id: m.id, text: m.text, fromAdmin: m.from_admin, isBot: !!m.is_bot, authorName: m.author_name, createdAt: m.created_at };
}

const SUPPORT_TOPICS = {
  "1": { subject: "Dúvida de uso", tip: "Muitas dúvidas se resolvem em Configurações (equipe, setores, respostas prontas) e em Fluxos (bot). Já pode ir contando o que precisa que o time lê assim que entrar." },
  "2": { subject: "WhatsApp / conexão", tip: "Dica rápida: em Canais, clique em Conectar e veja se o status está “Conectado”. Se caiu, use “Gerar novo QR Code” e escaneie de novo pelo celular (Aparelhos conectados)." },
  "3": { subject: "Financeiro", tip: "Para boletos, créditos de campanha e plano, nossa equipe financeira vai te responder por aqui mesmo." },
  "4": { subject: "Sugestão", tip: "Adoramos sugestões! Escreva com detalhes o que você gostaria de ver no Helora. 💡" }
};
const SUPPORT_MENU = "Para agilizar, me diga o assunto (responda com o número):\n1️⃣ Dúvida de uso\n2️⃣ WhatsApp / conexão\n3️⃣ Financeiro\n4️⃣ Sugestão";

async function insertSupportBot(threadId, accountId, text) {
  const row = { thread_id: threadId, account_id: accountId, author_name: "Helora Bot", from_admin: true, text, is_bot: true };
  let { error } = await supabase.from("support_messages").insert(row);
  if (error && /is_bot/.test(error.message)) {
    delete row.is_bot;
    ({ error } = await supabase.from("support_messages").insert(row));
  }
}

/** Posição na fila de quem está aguardando (1 = próximo). */
export async function supportQueuePosition(threadId) {
  const { data } = await supabase.from("support_threads").select("id, created_at").eq("status", "waiting").order("created_at");
  const i = (data || []).findIndex((t) => t.id === threadId);
  return i >= 0 ? i + 1 : null;
}

export async function acceptSupportThread(threadId, adminName) {
  let { error } = await supabase
    .from("support_threads")
    .update({ status: "open", accepted_by: adminName, accepted_at: new Date().toISOString() })
    .eq("id", threadId);
  if (error) throw error;
  const { data: t } = await supabase.from("support_threads").select("account_id").eq("id", threadId).single();
  await insertSupportBot(threadId, t.account_id, `${adminName} da equipe Helora entrou no atendimento. Pode falar! 😊`);
}

export async function getOpenSupportThread(accountId) {
  const { data, error } = await supabase
    .from("support_threads")
    .select("*")
    .eq("account_id", accountId)
    .in("status", ["waiting", "open"])
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function listSupportMessages(threadId) {
  const { data, error } = await supabase
    .from("support_messages")
    .select("*")
    .eq("thread_id", threadId)
    .order("created_at");
  if (error) throw error;
  return data.map(mapSupportMessage);
}

export async function addSupportMessage({ accountId, threadId, userId, authorName, fromAdmin, text }) {
  let thread = threadId ? { id: threadId } : await getOpenSupportThread(accountId);
  let isNewThread = false;
  if (!thread) {
    let { data, error } = await supabase
      .from("support_threads")
      .insert({ account_id: accountId, user_id: userId, subject: text.slice(0, 80), status: "waiting" })
      .select()
      .single();
    if (error && /check|status/i.test(error.message)) {
      ({ data, error } = await supabase
        .from("support_threads")
        .insert({ account_id: accountId, user_id: userId, subject: text.slice(0, 80) })
        .select()
        .single());
    }
    if (error) throw error;
    thread = data;
    isNewThread = true;
  }
  const { data: msg, error } = await supabase
    .from("support_messages")
    .insert({ thread_id: thread.id, account_id: accountId, author_id: userId, author_name: authorName, from_admin: !!fromAdmin, text })
    .select()
    .single();
  if (error) throw error;

  const { data: t } = await supabase.from("support_threads").select("unread_admin, unread_user").eq("id", thread.id).single();
  await supabase
    .from("support_threads")
    .update({
      last_message_at: msg.created_at,
      unread_admin: fromAdmin ? 0 : (t?.unread_admin || 0) + 1,
      unread_user: fromAdmin ? (t?.unread_user || 0) + 1 : 0
    })
    .eq("id", thread.id);

  // Chatbot do suporte: recebe, pergunta o assunto e dá uma dica enquanto ninguém aceita.
  if (!fromAdmin) {
    const first = String(authorName || "").split(" ")[0];
    const { data: th } = await supabase.from("support_threads").select("status, subject").eq("id", thread.id).single();
    if (isNewThread) {
      await insertSupportBot(thread.id, accountId, `Olá${first ? `, ${first}` : ""}! 👋 Sou a assistente da Helora. Recebi sua mensagem e já avisei nossa equipe.\n\n${SUPPORT_MENU}`);
    } else if (th?.status === "waiting" && SUPPORT_TOPICS[text.trim().replace(/\D/g, "")]) {
      const topic = SUPPORT_TOPICS[text.trim().replace(/\D/g, "")];
      await supabase.from("support_threads").update({ subject: topic.subject }).eq("id", thread.id);
      await insertSupportBot(thread.id, accountId, `Anotado: *${topic.subject}*. ${topic.tip}\n\nUm atendente vai aceitar seu chamado em instantes.`);
    }
  }
  return { threadId: thread.id, message: mapSupportMessage(msg) };
}

export async function markSupportRead(threadId, side) {
  await supabase.from("support_threads").update({ [side === "admin" ? "unread_admin" : "unread_user"]: 0 }).eq("id", threadId);
}

export async function listSupportThreads() {
  const { data, error } = await supabase
    .from("support_threads")
    .select("*, accounts(name), profiles:user_id(name)")
    .order("last_message_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  return data.map((t) => ({
    id: t.id,
    accountId: t.account_id,
    accountName: t.accounts?.name,
    userName: t.profiles?.name,
    subject: t.subject,
    status: t.status,
    acceptedBy: t.accepted_by || null,
    unread: t.unread_admin,
    lastMessageAt: t.last_message_at
  }));
}

export async function setSupportThreadStatus(threadId, status) {
  const { error } = await supabase.from("support_threads").update({ status }).eq("id", threadId);
  if (error) throw error;
}


// ============================================================
// Fluxos (construtor em canvas)
// ============================================================

function mapFlow(r) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    active: r.active,
    graph: r.graph || { nodes: [], edges: [] },
    version: r.version,
    updatedAt: r.updated_at,
    createdAt: r.created_at
  };
}

export async function listFlows(accountId) {
  const { data, error } = await supabase.from("flows").select("*").eq("account_id", accountId).order("created_at");
  if (error) throw error;
  return data.map(mapFlow);
}

export async function getFlow(accountId, id) {
  const { data, error } = await supabase.from("flows").select("*").eq("account_id", accountId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? mapFlow(data) : null;
}

/**
 * Fluxo que responde num canal. O fluxo é por canal:
 * - canal com fluxo escolhido: usa esse fluxo, se ele estiver ativo (inativo = robô parado nesse canal);
 * - canal sem fluxo escolhido: usa um fluxo ativo que não está em nenhum outro canal (o "padrão").
 *   Se a empresa só tem um fluxo ativo, ele vale para todos (comportamento de antes).
 */
export async function getActiveFlow(accountId, channelId = null) {
  if (channelId) {
    const { data: ch, error: chErr } = await supabase.from("channels").select("flow_id").eq("id", channelId).maybeSingle();
    if (!chErr && ch?.flow_id) {
      const { data: f } = await supabase.from("flows").select("*").eq("account_id", accountId).eq("id", ch.flow_id).maybeSingle();
      if (f) return f.active ? mapFlow(f) : null;
    }
  }
  const { data, error } = await supabase
    .from("flows")
    .select("*")
    .eq("account_id", accountId)
    .eq("active", true)
    .order("updated_at", { ascending: false });
  if (error) {
    if (/relation .*flows/i.test(error.message)) return null; // migration 014 ainda não rodou
    throw error;
  }
  if (!data?.length) return null;
  if (data.length === 1) return mapFlow(data[0]);
  const { data: used } = await supabase.from("channels").select("flow_id").eq("account_id", accountId).not("flow_id", "is", null);
  const taken = new Set((used || []).map((c) => c.flow_id));
  const free = data.find((f) => !taken.has(f.id));
  return free ? mapFlow(free) : null;
}

export async function createFlow(accountId, { name, description, graph }) {
  const { data, error } = await supabase
    .from("flows")
    .insert({ account_id: accountId, name, description: description || null, graph: graph || { nodes: [], edges: [] } })
    .select()
    .single();
  if (error) throw error;
  return mapFlow(data);
}

export async function updateFlow(accountId, id, { name, description, graph }) {
  const current = await getFlow(accountId, id);
  if (!current) return null;
  const patch = { updated_at: new Date().toISOString() };
  if (name !== undefined) patch.name = name;
  if (description !== undefined) patch.description = description;
  if (graph !== undefined) {
    patch.graph = graph;
    patch.version = (current.version || 1) + 1;
  }
  const { data, error } = await supabase.from("flows").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return mapFlow(data);
}

/** Liga ou desliga um fluxo. Vários podem ficar ativos: cada canal usa o seu. */
export async function setFlowActive(accountId, id, active) {
  const { data, error } = await supabase.from("flows").update({ active }).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return mapFlow(data);
}

export async function deleteFlow(accountId, id) {
  const { error } = await supabase.from("flows").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}

export async function recordFlowEvent(accountId, flowId, nodeId, kind, port = null) {
  const { error } = await supabase.from("flow_events").insert({ account_id: accountId, flow_id: flowId, node_id: nodeId, kind, port });
  if (error) console.error("[Fluxo] Falha ao registrar evento:", error.message);
}

/** Números por bloco: { nodeId: { sent, reply, invalid, ports: { porta: n } } } */
export async function getFlowStats(accountId, flowId, days = 7) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const out = {};
  let from = 0;
  for (;;) {
    const { data, error } = await supabase
      .from("flow_events")
      .select("node_id, kind, port")
      .eq("account_id", accountId)
      .eq("flow_id", flowId)
      .gte("created_at", since)
      .range(from, from + 999);
    if (error) throw error;
    for (const e of data) {
      const n = (out[e.node_id] = out[e.node_id] || { sent: 0, reply: 0, invalid: 0, ports: {} });
      n[e.kind] = (n[e.kind] || 0) + 1;
      if (e.port) n.ports[e.port] = (n.ports[e.port] || 0) + 1;
    }
    if (data.length < 1000) break;
    from += 1000;
  }
  return out;
}

export async function addLabelToConversation(accountId, conversationId, labelId) {
  invalidateConversations(accountId);
  const { error } = await supabase
    .from("conversation_labels")
    .upsert({ account_id: accountId, conversation_id: conversationId, label_id: labelId }, { onConflict: "conversation_id,label_id", ignoreDuplicates: true });
  if (error) console.error("[Fluxo] Falha ao etiquetar:", error.message);
}

// ============================================================
// Migration 015 — permissões, grupos, painel do cliente
// ============================================================

/** Permissões de um usuário: canais, setores e grupos que ele vê. */
export async function getProfilePermissions(accountId, profileId) {
  const [ch, dp, gp] = await Promise.all([
    supabase.from("profile_channels").select("channel_id").eq("profile_id", profileId),
    supabase.from("profile_departments").select("department_id").eq("profile_id", profileId),
    supabase.from("group_permissions").select("conversation_id").eq("profile_id", profileId)
  ]);
  return {
    channelIds: (ch.data || []).map((r) => r.channel_id),
    departmentIds: (dp.data || []).map((r) => r.department_id),
    groupIds: (gp.data || []).map((r) => r.conversation_id)
  };
}

export async function setProfilePermissions(accountId, profileId, { channelIds, departmentIds, groupIds }) {
  invalidateMyChannels(profileId);
  if (Array.isArray(channelIds)) {
    await supabase.from("profile_channels").delete().eq("profile_id", profileId);
    if (channelIds.length) {
      const { error } = await supabase
        .from("profile_channels")
        .insert(channelIds.map((channel_id) => ({ profile_id: profileId, channel_id, account_id: accountId })));
      if (error) throw error;
    }
  }
  if (Array.isArray(departmentIds)) await setProfileDepartments(profileId, departmentIds);
  if (Array.isArray(groupIds)) {
    await supabase.from("group_permissions").delete().eq("profile_id", profileId);
    if (groupIds.length) {
      const { error } = await supabase
        .from("group_permissions")
        .insert(groupIds.map((conversation_id) => ({ conversation_id, profile_id: profileId, account_id: accountId })));
      if (error) throw error;
    }
  }
}

export async function listGroups(accountId) {
  const { data, error } = await supabase
    .from("conversations")
    .select("id, name, external_id, last_message_at")
    .eq("account_id", accountId)
    .eq("is_group", true)
    .order("name");
  if (error) return [];
  return data.map((g) => ({ id: g.id, name: g.name, externalId: g.external_id }));
}

export async function markConversationAsGroup(conversationId, name) {
  invalidateConversations();
  const patch = { is_group: true, mode: "human" };
  if (name) patch.name = name;
  await supabase.from("conversations").update(patch).eq("id", conversationId);
}

export async function markConversationUnread(accountId, id) {
  invalidateConversations(accountId);
  const { data } = await supabase.from("conversations").select("unread").eq("id", id).eq("account_id", accountId).maybeSingle();
  await supabase.from("conversations").update({ unread: Math.max(1, data?.unread || 0) }).eq("id", id).eq("account_id", accountId);
}

const BR_TWIN = (p) =>
  /^55\d{2}9\d{8}$/.test(p) ? p.slice(0, 4) + p.slice(5) : /^55\d{2}\d{8}$/.test(p) ? p.slice(0, 4) + "9" + p.slice(4) : null;

function mapContactFull(r) {
  return {
    id: r.id,
    phone: r.phone,
    name: r.name,
    pushName: r.push_name,
    email: r.email,
    notes: r.notes,
    source: r.source,
    leadOrigin: r.lead_origin || null,
    leadStatus: r.lead_status || null,
    defaultAgentId: r.default_agent_id || null,
    defaultDepartmentId: r.default_department_id || null,
    createdAt: r.created_at
  };
}

/** Contato ligado a uma conversa (pelo número). Cria se não existir. */
export async function getOrCreateContactForConversation(accountId, conversation) {
  // @lid é um ID interno do WhatsApp, não é telefone: usa o número real guardado na conversa.
  const phone = conversation.phone || (String(conversation.externalId || "").includes("@lid") ? "" : String(conversation.externalId || "").split("@")[0]);
  if (!/^\d{10,15}$/.test(phone) || conversation.isGroup) return null;
  const phones = [phone, BR_TWIN(phone)].filter(Boolean);
  const { data } = await supabase.from("contacts").select("*").eq("account_id", accountId).in("phone", phones).limit(1);
  if (data?.length) return mapContactFull(data[0]);
  const { data: created, error } = await supabase
    .from("contacts")
    .insert({ account_id: accountId, phone, push_name: conversation.name, source: "conversa", channel_id: conversation.channelId || null })
    .select()
    .single();
  if (error) throw error;
  return mapContactFull(created);
}

export async function updateContactLead(accountId, id, body) {
  const map = {
    name: "name", email: "email", notes: "notes", phone: "phone",
    leadOrigin: "lead_origin", leadStatus: "lead_status",
    defaultAgentId: "default_agent_id", defaultDepartmentId: "default_department_id"
  };
  const patch = { updated_at: new Date().toISOString() };
  for (const [k, col] of Object.entries(map)) if (body[k] !== undefined) patch[col] = body[k] === "" ? null : body[k];
  const { data, error } = await supabase.from("contacts").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return mapContactFull(data);
}

export async function listDealsForConversation(accountId, conversationId, phone) {
  const ors = [`conversation_id.eq.${conversationId}`];
  if (phone) ors.push(`contact_phone.eq.${phone}`);
  const { data, error } = await supabase
    .from("deals")
    .select(DEAL_SELECT)
    .eq("account_id", accountId)
    .or(ors.join(","))
    .order("created_at", { ascending: false });
  if (error) {
    // sem a migration 015 (coluna contact_phone): busca só pela conversa
    const r = await supabase.from("deals").select(DEAL_SELECT).eq("account_id", accountId).eq("conversation_id", conversationId);
    return (r.data || []).map(mapDeal);
  }
  return data.map(mapDeal);
}

// ============================================================
// Créditos (1 crédito = 1 mensagem de campanha / API)
// ============================================================

const monthRef = (d = new Date()) => d.toISOString().slice(0, 7);

/** Libera o crédito do mês (uma vez por mês) quando a empresa tem cota mensal. */
export async function ensureMonthlyGrant(accountId) {
  const { data: acc } = await supabase.from("accounts").select("credits_monthly, status").eq("id", accountId).maybeSingle();
  if (!acc?.credits_monthly || acc.status === "suspended") return;
  await supabase
    .from("credit_ledger")
    .upsert(
      { account_id: accountId, delta: acc.credits_monthly, kind: "monthly", reference: monthRef(), note: "Crédito mensal" },
      { onConflict: "account_id,reference", ignoreDuplicates: true }
    );
}

export async function getCreditBalance(accountId) {
  await ensureMonthlyGrant(accountId).catch(() => {});
  let total = 0;
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("credit_ledger").select("delta").eq("account_id", accountId).range(from, from + 999);
    if (error) return 0;
    total += data.reduce((s, r) => s + r.delta, 0);
    if (data.length < 1000) break;
    from += 1000;
  }
  return total;
}

export async function addCreditEntry(accountId, delta, kind, { reference = null, note = null } = {}) {
  const { error } = await supabase.from("credit_ledger").insert({ account_id: accountId, delta, kind, reference, note });
  if (error) throw error;
}

export async function listCreditLedger(accountId, limit = 100) {
  const { data, error } = await supabase
    .from("credit_ledger")
    .select("*")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return data.map((r) => ({ id: r.id, delta: r.delta, kind: r.kind, reference: r.reference, note: r.note, createdAt: r.created_at }));
}

/** Resumo de créditos de todas as empresas (Gestão). */
export async function listCreditsOverview() {
  const { data: accounts } = await supabase.from("accounts").select("id, name, status, credits_monthly").order("name");
  const out = [];
  for (const a of accounts || []) {
    const balance = await getCreditBalance(a.id);
    const { data: used } = await supabase
      .from("credit_ledger")
      .select("delta")
      .eq("account_id", a.id)
      .lt("delta", 0)
      .gte("created_at", monthRef() + "-01");
    out.push({
      id: a.id,
      name: a.name,
      status: a.status,
      creditsMonthly: a.credits_monthly || 0,
      balance,
      usedThisMonth: -(used || []).reduce((s, r) => s + r.delta, 0)
    });
  }
  return out;
}

export async function setMonthlyCredits(accountId, credits) {
  const { error } = await supabase.from("accounts").update({ credits_monthly: Math.max(0, parseInt(credits, 10) || 0) }).eq("id", accountId);
  if (error) throw error;
}

// ============================================================
// Campanhas
// ============================================================

function mapCampaign(r) {
  return {
    id: r.id, name: r.name, message: r.message, mediaUrl: r.media_url, mediaType: r.media_type,
    status: r.status, scheduledAt: r.scheduled_at, minDelay: r.min_delay, maxDelay: r.max_delay,
    hourlyLimit: r.hourly_limit, total: r.total, sent: r.sent, failed: r.failed, pauseReason: r.pause_reason,
    variants: Array.isArray(r.variants) ? r.variants : [], labelIds: r.label_ids || [], channelId: r.channel_id || null,
    createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at
  };
}

export async function listCampaigns(accountId) {
  const { data, error } = await supabase.from("campaigns").select("*").eq("account_id", accountId).order("created_at", { ascending: false });
  if (error) throw error;
  return data.map(mapCampaign);
}

export async function getCampaign(accountId, id) {
  const { data, error } = await supabase.from("campaigns").select("*").eq("account_id", accountId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? mapCampaign(data) : null;
}

function variantsOf(body) {
  return (Array.isArray(body.variants) ? body.variants : []).map((v) => String(v || "").trim()).filter(Boolean).slice(0, 2);
}

export async function createCampaign(accountId, userId, body, recipients) {
  const clean = new Map();
  for (const r of recipients || []) {
    const phone = String(r.phone || "").replace(/\D/g, "");
    if (phone.length >= 10 && phone.length <= 15 && !clean.has(phone)) clean.set(phone, { phone, name: r.name || null });
  }
  if (!clean.size) throw new Error("Nenhum número válido na lista.");
  const minDelay = Math.max(5, parseInt(body.minDelay, 10) || 15);
  const maxDelay = Math.max(minDelay, parseInt(body.maxDelay, 10) || 45);
  const { data, error } = await supabase
    .from("campaigns")
    .insert({
      account_id: accountId,
      name: body.name || "Campanha",
      message: body.message,
      ...(variantsOf(body).length ? { variants: variantsOf(body) } : {}),
      ...(Array.isArray(body.labelIds) && body.labelIds.length ? { label_ids: body.labelIds } : {}),
      ...(body.channelId ? { channel_id: body.channelId } : {}),
      media_url: body.mediaUrl || null,
      media_type: body.mediaType || null,
      status: body.scheduledAt ? "scheduled" : "draft",
      scheduled_at: body.scheduledAt || null,
      min_delay: minDelay,
      max_delay: maxDelay,
      hourly_limit: Math.min(300, Math.max(10, parseInt(body.hourlyLimit, 10) || 120)),
      total: clean.size,
      created_by: userId || null
    })
    .select()
    .single();
  if (error) throw error;
  const rows = [...clean.values()].map((r) => ({ campaign_id: data.id, account_id: accountId, phone: r.phone, name: r.name }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e2 } = await supabase.from("campaign_recipients").insert(rows.slice(i, i + 500));
    if (e2) throw e2;
  }
  return mapCampaign(data);
}

export async function updateCampaign(accountId, id, patch) {
  const { data, error } = await supabase.from("campaigns").update(patch).eq("account_id", accountId).eq("id", id).select().single();
  if (error) throw error;
  return mapCampaign(data);
}

export async function deleteCampaign(accountId, id) {
  const { error } = await supabase.from("campaigns").delete().eq("account_id", accountId).eq("id", id).in("status", ["draft", "done", "canceled", "paused", "scheduled"]);
  if (error) throw error;
}

export async function listCampaignRecipients(accountId, campaignId, limit = 500) {
  const { data, error } = await supabase
    .from("campaign_recipients")
    .select("*")
    .eq("account_id", accountId)
    .eq("campaign_id", campaignId)
    .order("id")
    .limit(limit);
  if (error) throw error;
  return data.map((r) => ({ id: r.id, phone: r.phone, name: r.name, status: r.status, error: r.error, sentAt: r.sent_at }));
}

/** Campanhas que precisam rodar agora (todas as empresas). */
export async function listRunnableCampaigns() {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("campaigns")
    .select("*")
    .or(`status.eq.running,and(status.eq.scheduled,scheduled_at.lte.${now})`);
  if (error) return [];
  return data.map((r) => ({ ...mapCampaign(r), accountId: r.account_id }));
}

export async function nextPendingRecipient(campaignId) {
  const { data } = await supabase
    .from("campaign_recipients")
    .select("*")
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .order("id")
    .limit(1)
    .maybeSingle();
  return data;
}

export async function markRecipient(id, status, errorText = null) {
  await supabase
    .from("campaign_recipients")
    .update({ status, error: errorText, sent_at: status === "sent" ? new Date().toISOString() : null })
    .eq("id", id);
}

export async function countCampaign(campaignId) {
  const count = async (status) => {
    const { count: n } = await supabase.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", status);
    return n || 0;
  };
  const [sent, failed, pending] = await Promise.all([count("sent"), count("failed"), count("pending")]);
  return { sent, failed, pending };
}

export async function sentInLastHour(campaignId) {
  const since = new Date(Date.now() - 3600000).toISOString();
  const { count } = await supabase
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "sent")
    .gte("sent_at", since);
  return count || 0;
}

// ============================================================
// API aberta (chaves por empresa)
// ============================================================
import crypto from "crypto";

const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");

export async function createApiKey(accountId, userId, name) {
  const key = "hl_" + crypto.randomBytes(24).toString("hex");
  const { data, error } = await supabase
    .from("api_keys")
    .insert({ account_id: accountId, name: name || "Chave", prefix: key.slice(0, 10), key_hash: sha256(key), created_by: userId })
    .select()
    .single();
  if (error) throw error;
  return { id: data.id, name: data.name, prefix: data.prefix, createdAt: data.created_at, key };
}

export async function listApiKeys(accountId) {
  const { data, error } = await supabase
    .from("api_keys")
    .select("id, name, prefix, created_at, last_used_at, revoked_at")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: k.created_at, lastUsedAt: k.last_used_at, revoked: !!k.revoked_at }));
}

export async function revokeApiKey(accountId, id) {
  const { error } = await supabase.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}

export async function findApiKey(rawKey) {
  if (!rawKey || !rawKey.startsWith("hl_")) return null;
  const { data } = await supabase.from("api_keys").select("id, account_id, name, revoked_at").eq("key_hash", sha256(rawKey)).maybeSingle();
  if (!data || data.revoked_at) return null;
  supabase.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", data.id).then(() => {});
  return { keyId: data.id, accountId: data.account_id, name: data.name || null };
}

/** E-mails de todos os usuários (comunicados por e-mail). */
export async function listUserEmails({ accountId = null, onlyOwners = false } = {}) {
  let q = supabase.from("profiles").select("id, name, role, account_id");
  if (accountId) q = q.eq("account_id", accountId);
  if (onlyOwners) q = q.eq("role", "owner");
  const { data } = await q;
  const out = [];
  for (const p of data || []) {
    const { data: u } = await supabase.auth.admin.getUserById(p.id);
    if (u?.user?.email) out.push({ name: p.name, email: u.user.email });
  }
  return out;
}


// ---------- Mensagens: tiques, apagar ----------
const STATUS_RANK = { pending: 0, failed: 0, sent: 1, delivered: 2, read: 3 };
export async function updateMessageStatusByWaId(whatsappMessageId, status) {
  if (!whatsappMessageId || !status) return;
  const { data } = await supabase.from("messages").select("id, status").eq("whatsapp_message_id", whatsappMessageId).limit(5);
  for (const m of data || []) {
    if ((STATUS_RANK[m.status] ?? -1) >= STATUS_RANK[status]) continue;
    await supabase.from("messages").update({ status }).eq("id", m.id);
  }
}

export async function updateMessageFields(accountId, id, patch) {
  const { data, error } = await supabase.from("messages").update(patch).eq("account_id", accountId).eq("id", id).select().maybeSingle();
  if (error) throw error;
  return mapMessage(data);
}

/** Apaga uma nota interna da conversa (some para todos; nunca foi para o cliente). */
export async function removeChatNote(accountId, id, by) {
  const { error } = await supabase.from("messages").update({ deleted_at: new Date().toISOString(), deleted_by: by || null, text: "" })
    .eq("account_id", accountId).eq("id", id).eq("author", "system");
  if (error) throw error;
}

export async function markDeletedByWaId(accountId, whatsappMessageId, by) {
  if (!whatsappMessageId) return;
  await supabase
    .from("messages")
    .update({ deleted_at: new Date().toISOString(), deleted_by: by || null })
    .eq("account_id", accountId)
    .eq("whatsapp_message_id", whatsappMessageId);
}

/** Mensagem editada pelo cliente: troca o texto e guarda o original (só a 1ª versão). */
export async function markEditedByWaId(accountId, whatsappMessageId, newText) {
  if (!whatsappMessageId) return;
  const { data } = await supabase.from("messages").select("id, text, extra").eq("account_id", accountId).eq("whatsapp_message_id", whatsappMessageId).limit(3);
  for (const m of data || []) {
    if (m.text === newText) continue;
    const extra = { ...(m.extra || {}), edited: true, editedAt: new Date().toISOString() };
    if (extra.originalText === undefined) extra.originalText = m.text || "";
    await supabase.from("messages").update({ text: newText, extra }).eq("id", m.id).then(() => {}, () => {});
  }
}

/** Conversas (com telefone) que têm alguma das etiquetas — usado em campanhas. */
export async function listPhonesByLabels(accountId, labelIds) {
  if (!labelIds?.length) return [];
  const { data, error } = await supabase
    .from("conversation_labels")
    .select("conversations!inner(id, name, external_id, platform, account_id, is_group)")
    .in("label_id", labelIds)
    .eq("conversations.account_id", accountId);
  if (error) throw error;
  const out = [];
  for (const r of data || []) {
    const c = r.conversations;
    if (!c || c.platform !== "whatsapp" || c.is_group) continue;
    const phone = String(c.external_id || "").split("@")[0].split(":")[0];
    if (/^\d{10,15}$/.test(phone)) out.push({ phone, name: c.name });
  }
  return out;
}


// ---------- Configurações da empresa: pesquisa de satisfação, horário ----------
export async function getAccountSettings(accountId) {
  const acc = await getAccount(accountId);
  return {
    csatEnabled: acc?.csat_enabled !== false,
    requireCloseReason: acc?.require_close_reason !== false,
    businessHours: acc?.business_hours || null,
    maxWhatsappChannels: acc?.max_whatsapp_channels ?? 1
  };
}

export async function updateAccountSettings(accountId, body) {
  const patch = {};
  if (body.csatEnabled !== undefined) patch.csat_enabled = !!body.csatEnabled;
  if (body.requireCloseReason !== undefined) patch.require_close_reason = !!body.requireCloseReason;
  if (body.businessHours !== undefined) patch.business_hours = body.businessHours || null;
  if (!Object.keys(patch).length) return getAccountSettings(accountId);
  const { error } = await supabase.from("accounts").update(patch).eq("id", accountId);
  if (error) throw error;
  return getAccountSettings(accountId);
}

export async function updateMyName(userId, name) {
  const { error } = await supabase.from("profiles").update({ name }).eq("id", userId);
  if (error) throw error;
}

export async function getChannelForAccountById(accountId, channelId) {
  if (!channelId) return null;
  const { data } = await supabase.from("channels").select("id, platform").eq("account_id", accountId).eq("id", channelId).maybeSingle();
  return data;
}

export async function listStickerUrls(accountId) {
  const { data } = await supabase
    .from("messages")
    .select("media_url")
    .eq("account_id", accountId)
    .eq("media_type", "sticker")
    .not("media_url", "is", null)
    .order("timestamp", { ascending: false })
    .limit(400);
  return [...new Set((data || []).map((r) => r.media_url))].slice(0, 120);
}

/** Atendente/setor padrão do contato desta conversa (null se não houver). */
export async function getContactRouting(accountId, conversation) {
  if (conversation.isGroup) return null;
  // @lid é ID interno do WhatsApp, não telefone: usa o número real guardado na conversa.
  const ext = String(conversation.externalId || "");
  const phone = String(conversation.phone || (ext.includes("@lid") ? "" : ext.split("@")[0].split(":")[0])).replace(/\D/g, "");
  if (!/^\d{10,15}$/.test(phone)) return null;
  const phones = [phone, BR_TWIN(phone)].filter(Boolean);
  const { data, error } = await supabase
    .from("contacts")
    .select("default_agent_id, default_department_id")
    .eq("account_id", accountId)
    .in("phone", phones)
    .limit(1);
  if (error || !data?.length) return null;
  const c = data[0];
  if (!c.default_agent_id && !c.default_department_id) return null;
  return { agentId: c.default_agent_id, departmentId: c.default_department_id };
}

// ---------- WhatsApp API oficial (Cloud API) ----------
const cloudCache = new Map();
/** Dados do canal se ele usar a API oficial (cache de 60s); null se for QR Code. */
export async function getCloudChannel(channelId) {
  const hit = cloudCache.get(channelId);
  if (hit && Date.now() - hit.at < 60000) return hit.value;
  const { data } = await supabase.from("channels").select("id, account_id, provider, phone_number_id, access_token").eq("id", channelId).maybeSingle();
  const value = data?.provider === "cloud" ? { id: data.id, accountId: data.account_id, phoneNumberId: data.phone_number_id, accessToken: data.access_token } : null;
  cloudCache.set(channelId, { at: Date.now(), value });
  return value;
}

export async function findCloudChannelByPhoneId(phoneNumberId) {
  const { data } = await supabase.from("channels").select("*").eq("provider", "cloud").eq("phone_number_id", phoneNumberId).maybeSingle();
  return data ? { id: data.id, accountId: data.account_id, accessToken: data.access_token, phoneNumberId: data.phone_number_id } : null;
}


// ============================================================
// v4: Planos, Financeiro, Termos, Relatórios
// ============================================================
const mapPlan = (p) => ({
  id: p.id, name: p.name, price: Number(p.price), maxWhatsapp: p.max_whatsapp, maxUsers: p.max_users,
  monthlyCredits: p.monthly_credits, features: (p.features || "").split("|").filter(Boolean),
  highlight: p.highlight, active: p.active, sort: p.sort
});

export async function listPlans({ onlyActive = false } = {}) {
  let q = supabase.from("plans").select("*").order("sort").order("price");
  if (onlyActive) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw error;
  return data.map(mapPlan);
}

export async function savePlan(id, b) {
  const row = {};
  if (b.name !== undefined) row.name = b.name;
  if (b.price !== undefined) row.price = Number(String(b.price).replace(",", ".")) || 0;
  if (b.maxWhatsapp !== undefined) row.max_whatsapp = parseInt(b.maxWhatsapp, 10) || 1;
  if (b.maxUsers !== undefined) row.max_users = parseInt(b.maxUsers, 10) || 1;
  if (b.monthlyCredits !== undefined) row.monthly_credits = parseInt(b.monthlyCredits, 10) || 0;
  if (b.features !== undefined) row.features = Array.isArray(b.features) ? b.features.join("|") : b.features;
  if (b.highlight !== undefined) row.highlight = !!b.highlight;
  if (b.active !== undefined) row.active = !!b.active;
  if (b.sort !== undefined) row.sort = parseInt(b.sort, 10) || 0;
  const q = id ? supabase.from("plans").update(row).eq("id", id) : supabase.from("plans").insert(row);
  const { data, error } = await q.select().single();
  if (error) throw error;
  return mapPlan(data);
}

export async function deletePlan(id) {
  const { error } = await supabase.from("plans").update({ active: false }).eq("id", id);
  if (error) throw error;
}

/** Vincula a empresa a um plano e aplica os limites dele. */
export async function setAccountPlan(accountId, planId) {
  if (!planId) {
    const { error } = await supabase.from("accounts").update({ plan_id: null }).eq("id", accountId);
    if (error) throw error;
    return;
  }
  const { data: p, error: pe } = await supabase.from("plans").select("*").eq("id", planId).single();
  if (pe) throw pe;
  const { error } = await supabase
    .from("accounts")
    .update({
      plan_id: p.id, plan_name: p.name, monthly_price: p.price,
      max_whatsapp_channels: p.max_whatsapp, max_users: p.max_users, credits_monthly: p.monthly_credits
    })
    .eq("id", accountId);
  if (error) throw error;
}

export async function getBilling(accountId) {
  const acc = await getAccount(accountId);
  let plan = null;
  if (acc?.plan_id) {
    const { data } = await supabase.from("plans").select("*").eq("id", acc.plan_id).maybeSingle();
    plan = data ? mapPlan(data) : null;
  }
  const { data: invoices } = await supabase
    .from("invoices")
    .select("*")
    .eq("account_id", accountId)
    .order("due_date", { ascending: false })
    .limit(36);
  const balance = await getCreditBalance(accountId).catch(() => 0);
  const ledger = await listCreditLedger(accountId, 30).catch(() => []);
  const { count: users } = await supabase.from("profiles").select("id", { count: "exact", head: true }).eq("account_id", accountId);
  const { count: numbers } = await supabase.from("channels").select("id", { count: "exact", head: true }).eq("account_id", accountId).eq("platform", "whatsapp");
  return {
    account: {
      name: acc?.name, status: acc?.status, planName: plan?.name || acc?.plan_name || null,
      monthlyPrice: Number(acc?.monthly_price || 0), dueDay: acc?.due_day, creditsMonthly: acc?.credits_monthly || 0,
      maxWhatsapp: acc?.max_whatsapp_channels ?? 1, maxUsers: acc?.max_users ?? null,
      blocked: acc?.status === "suspended" && acc?.blocked_reason === "billing",
      billingMethod: acc?.billing_method || "manual"
    },
    plan,
    usage: { users: users || 0, numbers: numbers || 0 },
    invoices: (invoices || []).map((i) => ({
      id: i.id, reference: i.reference, amount: Number(i.amount || 0), dueDate: i.due_date, status: i.status,
      paidAt: i.paid_at, paymentLink: i.payment_link || i.link || i.invoice_url || null, notes: i.notes || null, boletoUrl: i.boleto_url || null
    })),
    credits: { balance, ledger }
  };
}

export async function getLegalStatus(userId, accountId) {
  const { data: p } = await supabase.from("profiles").select("terms_accepted_at, role, is_super_admin").eq("id", userId).maybeSingle();
  const acc = await getAccount(accountId);
  return {
    termsAccepted: !!p?.terms_accepted_at || !!p?.is_super_admin,
    contractRequired: p?.role === "owner" && !p?.is_super_admin && !acc?.contract_accepted_at,
    contractAcceptedAt: acc?.contract_accepted_at || null
  };
}

export async function acceptLegal(userId, accountId, { contract }) {
  await supabase.from("profiles").update({ terms_accepted_at: new Date().toISOString() }).eq("id", userId);
  if (contract) {
    await supabase.from("accounts").update({ contract_accepted_at: new Date().toISOString(), contract_accepted_by: userId }).eq("id", accountId);
  }
}

/** Relatório de atendimento (por atendente, setor, canal e dia) no período. */
export async function buildAttendanceReport(accountId, { from, to, departmentId, agentId, channelId }) {
  const start = from ? new Date(`${from}T00:00:00-03:00`) : new Date(Date.now() - 30 * 86400000);
  const end = to ? new Date(`${to}T23:59:59-03:00`) : new Date();
  let cq = supabase
    .from("conversations")
    .select("id, name, status, department_id, assigned_agent_id, channel_id, created_at, is_group, departments(name), channels(name), assigned_profile:profiles!conversations_assigned_agent_id_fkey(name)")
    .eq("account_id", accountId)
    .gte("last_message_at", start.toISOString())
    .lte("created_at", end.toISOString())
    .limit(5000);
  if (departmentId) cq = cq.eq("department_id", departmentId);
  if (agentId) cq = cq.eq("assigned_agent_id", agentId);
  if (channelId) cq = cq.eq("channel_id", channelId);
  const { data: convs, error } = await cq;
  if (error) throw error;
  const list = (convs || []).filter((c) => !c.is_group);
  const ids = list.map((c) => c.id);
  const msgs = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase
      .from("messages")
      .select("conversation_id, direction, author, sender_name, timestamp")
      .in("conversation_id", ids.slice(i, i + 200))
      .gte("timestamp", start.toISOString())
      .lte("timestamp", end.toISOString())
      .order("timestamp")
      .limit(20000);
    msgs.push(...(data || []));
  }
  const { data: csat } = await supabase
    .from("csat_responses")
    .select("conversation_id, rating, created_at")
    .eq("account_id", accountId)
    .gte("created_at", start.toISOString())
    .lte("created_at", end.toISOString());

  const byConv = {};
  for (const m of msgs) (byConv[m.conversation_id] ||= []).push(m);
  const csatByConv = Object.fromEntries((csat || []).map((r) => [r.conversation_id, r.rating]));

  const blank = () => ({ conversations: 0, resolved: 0, open: 0, inMsgs: 0, outMsgs: 0, frtSum: 0, frtN: 0, ahtSum: 0, ahtN: 0, csatSum: 0, csatN: 0 });
  const groups = { agent: {}, department: {}, channel: {} };
  const total = blank();
  const days = {};
  for (const c of list) {
    const ms = byConv[c.id] || [];
    const firstIn = ms.find((m) => m.direction === "in");
    const firstHumanOut = firstIn && ms.find((m) => m.direction === "out" && m.author === "operator" && m.timestamp >= firstIn.timestamp);
    const frt = firstIn && firstHumanOut ? (new Date(firstHumanOut.timestamp) - new Date(firstIn.timestamp)) / 1000 : null;
    const aht = c.status === "resolved" && ms.length > 1 ? (new Date(ms[ms.length - 1].timestamp) - new Date(ms[0].timestamp)) / 1000 : null;
    const rating = csatByConv[c.id];
    const keys = {
      agent: c.assigned_profile?.name || "Sem atendente",
      department: c.departments?.name || "Sem setor",
      channel: c.channels?.name || "Sem canal"
    };
    const add = (g) => {
      g.conversations++;
      c.status === "resolved" ? g.resolved++ : g.open++;
      g.inMsgs += ms.filter((m) => m.direction === "in").length;
      g.outMsgs += ms.filter((m) => m.direction === "out").length;
      if (frt != null) { g.frtSum += frt; g.frtN++; }
      if (aht != null) { g.ahtSum += aht; g.ahtN++; }
      if (rating) { g.csatSum += rating; g.csatN++; }
    };
    add(total);
    for (const k of Object.keys(groups)) add((groups[k][keys[k]] ||= blank()));
    const day = (firstIn?.timestamp || c.created_at).slice(0, 10);
    days[day] = (days[day] || 0) + 1;
  }
  const fin = (g) => ({
    conversations: g.conversations, resolved: g.resolved, open: g.open, inMsgs: g.inMsgs, outMsgs: g.outMsgs,
    frt: g.frtN ? Math.round(g.frtSum / g.frtN) : null,
    aht: g.ahtN ? Math.round(g.ahtSum / g.ahtN) : null,
    csat: g.csatN ? Math.round((g.csatSum / g.csatN) * 10) / 10 : null,
    csatCount: g.csatN
  });
  const rows = (o) => Object.entries(o).map(([name, g]) => ({ name, ...fin(g) })).sort((a, b) => b.conversations - a.conversations);
  return {
    period: { from: start.toISOString(), to: end.toISOString() },
    total: fin(total),
    byAgent: rows(groups.agent),
    byDepartment: rows(groups.department),
    byChannel: rows(groups.channel),
    byDay: Object.entries(days).sort().map(([day, count]) => ({ day, count }))
  };
}


// ---------- Atendimentos (cada abertura e encerramento da conversa, com código próprio) ----------
// A tabela é preenchida pelo banco (migration 049). Sem ela, tudo volta a funcionar por conversa, como antes.
const ATT_SELECT = "*, agent:profiles!attendances_agent_id_fkey(name), closer:profiles!attendances_closed_by_fkey(name), departments(name), channels(name), conversations(name, phone, external_id, avatar_url, platform, status, is_group, channel_id, department_id, assigned_agent_id)";
const attMissing = (e) => !!e && (missingTable(e) || /attendances/.test(e.message || "") && /schema cache|relationship/i.test(e.message || ""));
function mapAttendance(r) {
  const c = r.conversations || {};
  return {
    id: r.id, code: r.code, conversationId: r.conversation_id, openedAt: r.opened_at, closedAt: r.closed_at,
    closedById: r.closed_by, closedByName: r.closer?.name || r.closed_by_name || null,
    agentId: r.agent_id, agentName: r.agent?.name || null,
    departmentId: r.department_id, departmentName: r.departments?.name || null,
    channelId: r.channel_id, channelName: r.channels?.name || null,
    reason: r.reason || null, note: r.note || null, preview: r.last_preview || null,
    name: c.name || "Contato", phone: c.phone || (/@s\.whatsapp\.net$/.test(c.external_id || "") ? c.external_id.split("@")[0] : null),
    avatarUrl: c.avatar_url || null, platform: c.platform, conversationStatus: c.status,
    conversationAgentId: c.assigned_agent_id, conversationDepartmentId: c.department_id
  };
}
/** Quem pode ver um atendimento encerrado: quem encerrou (ou estava com ele); gestor vê todos. Canais bloqueados valem para todos. */
async function attendanceGate(accountId, viewer) {
  if (viewer.superAdmin) return () => true;
  if (viewer.role !== "agent") {
    const mine = await getMyChannels(viewer.userId);
    return (a) => ownerCanSee({ channelId: a.channelId }, mine);
  }
  const access = await getAgentAccess(accountId, viewer.userId, viewer.departmentIds);
  return (a) => (a.closedById || a.agentId) === viewer.userId && canAgentSee({ channelId: a.channelId, assignedAgentId: viewer.userId }, access);
}
const uuidList = (v) => String(v || "").split(",").map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100);

export async function listClosedAttendances(accountId, viewer, f = {}) {
  if (!isPilot(accountId)) return { ready: false, items: [], hasMore: false };
  const limit = 40;
  const can = await attendanceGate(accountId, viewer);
  const asc = f.sort === "old";
  let ids = null, code = null;
  const term = String(f.q || "").trim().toLowerCase();
  const labels = uuidList(f.labels);
  if (/^#?\d{4,9}$/.test(term)) code = Number(term.replace("#", ""));
  if (term || labels.length) {
    const digits = term.replace(/\D/g, "");
    ids = (await loadAllConversations(accountId))
      .filter((c) => !c.isGroup && (!labels.length || (c.labels || []).some((l) => labels.includes(l.id))))
      .filter((c) => !term || (c.name || "").toLowerCase().includes(term) || (digits.length >= 4 && (c.phone || c.externalId || "").includes(digits)))
      .slice(0, 150).map((c) => c.id);
    if (!ids.length && !code) return { ready: true, items: [], hasMore: false };
  }
  const own = viewer.role === "agent" || f.all !== "1";
  const items = [];
  let cursor = f.before || null, hasMore = true;
  // Canal bloqueado é filtrado depois da busca: continua até encher a página
  for (let i = 0; i < 5 && hasMore && items.length < limit; i++) {
    let q = supabase.from("attendances").select(ATT_SELECT).eq("account_id", accountId).not("closed_at", "is", null);
    if (own) q = q.or(`closed_by.eq.${viewer.userId},and(closed_by.is.null,agent_id.eq.${viewer.userId})`);
    if (code && ids?.length) q = q.or(`code.eq.${code},conversation_id.in.(${ids.join(",")})`);
    else if (code) q = q.eq("code", code);
    else if (ids) q = q.in("conversation_id", ids);
    const agents = uuidList(f.agents), depts = uuidList(f.depts);
    if (agents.length) q = q.or(`closed_by.in.(${agents.join(",")}),and(closed_by.is.null,agent_id.in.(${agents.join(",")}))`);
    if (depts.length) q = q.in("department_id", depts);
    if (cursor) q = asc ? q.gt("closed_at", cursor) : q.lt("closed_at", cursor);
    const { data, error } = await q.order("closed_at", { ascending: asc }).limit(limit);
    if (attMissing(error)) return { ready: false, items: [], hasMore: false };
    if (error) throw error;
    hasMore = data.length === limit;
    if (data.length) cursor = data[data.length - 1].closed_at;
    items.push(...data.map(mapAttendance).filter(can));
  }
  return { ready: true, items: await applySavedNames(accountId, items), hasMore, cursor };
}

/** Um atendimento encerrado com as mensagens só daquele período. */
export async function getAttendance(accountId, viewer, id) {
  if (!isPilot(accountId)) return null;
  const { data: row, error } = await supabase.from("attendances").select(ATT_SELECT).eq("account_id", accountId).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const a = mapAttendance(row);
  if (!(await attendanceGate(accountId, viewer))(a)) return { denied: true };
  await applySavedNames(accountId, [a]);
  const { data: next } = await supabase.from("attendances").select("opened_at").eq("conversation_id", a.conversationId)
    .gt("opened_at", a.openedAt).order("opened_at", { ascending: true }).limit(1).maybeSingle();
  const from = new Date(new Date(a.openedAt).getTime() - 1000).toISOString();
  const to = next ? new Date(new Date(next.opened_at).getTime() - 1000).toISOString() : null;
  const messages = [];
  for (let p = 0; p < 4; p++) {
    let q = supabase.from("messages").select("*").eq("account_id", accountId).eq("conversation_id", a.conversationId).gte("timestamp", from);
    if (to) q = q.lt("timestamp", to);
    const { data, error: e } = await q.order("timestamp", { ascending: true }).order("id", { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (e) throw e;
    messages.push(...data.map(mapMessage));
    if (data.length < 1000) break;
  }
  return { attendance: a, messages };
}

/** Motivo e observação do encerramento, no atendimento que acabou de fechar. */
export async function setAttendanceReason(conversationId, reason, note) {
  if (!reason && !note) return;
  const { data } = await supabase.from("attendances").select("id").eq("conversation_id", conversationId).not("closed_at", "is", null)
    .order("closed_at", { ascending: false }).limit(1).maybeSingle();
  if (data) await supabase.from("attendances").update({ reason: reason || null, note: note ? String(note).slice(0, 1000) : null }).eq("id", data.id);
}

/** Código do atendimento em aberto de cada conversa (para o topo do chat, a busca e {{protocolo}}). */
const openCodesCache = new Map(); // accountId -> { at, promise }
export function openAttendanceCodes(accountId) {
  if (!isPilot(accountId)) return Promise.resolve(new Map());
  const hit = openCodesCache.get(accountId);
  if (hit && Date.now() - hit.at < 8000) return hit.promise;
  const promise = (async () => {
    const m = new Map();
    for (let p = 0; p < 6; p++) {
      const { data, error } = await supabase.from("attendances").select("conversation_id, code").eq("account_id", accountId).is("closed_at", null).order("code").range(p * 1000, p * 1000 + 999);
      if (error) break;
      for (const r of data) m.set(r.conversation_id, r.code);
      if (data.length < 1000) break;
    }
    return m;
  })();
  openCodesCache.set(accountId, { at: Date.now(), promise });
  return promise;
}

async function attendanceReport(accountId, f) {
  if (!isPilot(accountId)) return null;
  const col = f.by === "closed" ? "closed_at" : "opened_at";
  const rows = [];
  for (let p = 0; p < 5; p++) {
    let q = supabase.from("attendances").select(ATT_SELECT).eq("account_id", accountId);
    const code = String(f.code || "").replace(/\D/g, "").slice(0, 15);
    if (code) q = q.eq("code", Number(code));
    else {
      if (f.from) q = q.gte(col, `${f.from}T00:00:00-03:00`);
      if (f.to) q = q.lte(col, `${f.to}T23:59:59-03:00`);
    }
    if (f.status === "resolved") q = q.not("closed_at", "is", null);
    else if (f.status) q = q.is("closed_at", null);
    if (f.channelId) q = q.eq("channel_id", f.channelId);
    const { data, error } = await q.order(col, { ascending: false }).range(p * 1000, p * 1000 + 999);
    if (attMissing(error)) return null;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const deptName = new Map(), agentName = new Map(), labels = new Map();
  for (const c of await loadAllConversations(accountId)) {
    labels.set(c.id, c.labels || []);
    if (c.departmentId) deptName.set(c.departmentId, c.departmentName);
    if (c.assignedAgentId) agentName.set(c.assignedAgentId, c.assignedAgentName);
  }
  let list = await applySavedNames(accountId, rows.map(mapAttendance));
  // Em aberto: vale o atendente e o setor em que a conversa está agora
  list = list.map((a) => a.closedAt
    ? { ...a, who: a.closedById || a.agentId, whoName: a.closedByName || a.agentName }
    : { ...a, who: a.conversationAgentId, whoName: agentName.get(a.conversationAgentId) || null, departmentId: a.conversationDepartmentId, departmentName: deptName.get(a.conversationDepartmentId) || null });
  if (f.agentId) list = list.filter((a) => a.who === f.agentId);
  if (f.departmentId) list = list.filter((a) => a.departmentId === f.departmentId);
  if (f.name) list = list.filter((a) => (a.name || "").toLowerCase().includes(String(f.name).toLowerCase()));
  if (f.contact) list = list.filter((a) => (a.phone || "").includes(String(f.contact).replace(/\D/g, "")));
  if (f.labelId) list = list.filter((a) => (labels.get(a.conversationId) || []).some((l) => l.id === f.labelId));
  return list.map((a) => ({
    id: a.id, ticket: `#${a.code}`, status: a.closedAt ? "resolved" : "open", name: a.name, phone: a.phone,
    channel: a.channelName || a.platform, agent: a.whoName, department: a.departmentName, reason: a.reason,
    labels: (labels.get(a.conversationId) || []).map((l) => l.name || l.title), createdAt: a.openedAt, resolvedAt: a.closedAt
  }));
}

/** Relatório "Consultar atendimentos" (estilo ClickMassa): lista com filtros. */
export async function listAttendances(accountId, f = {}) {
  const byAttendance = await attendanceReport(accountId, f);
  if (byAttendance) return byAttendance;
  const dateCol = f.by === "closed" ? "resolved_at" : "created_at";
  let q = supabase.from("conversations").select(CONVERSATION_SELECT).eq("account_id", accountId).eq("is_group", false);
  if (f.from) q = q.gte(dateCol, `${f.from}T00:00:00-03:00`);
  if (f.to) q = q.lte(dateCol, `${f.to}T23:59:59-03:00`);
  if (f.status) q = q.eq("status", f.status);
  if (f.channelId) q = q.eq("channel_id", f.channelId);
  if (f.agentId) q = q.eq("assigned_agent_id", f.agentId);
  if (f.departmentId) q = q.eq("department_id", f.departmentId);
  if (f.name) q = q.ilike("name", `%${String(f.name).replace(/[%,()]/g, "")}%`);
  if (f.contact) q = q.ilike("phone", `%${String(f.contact).replace(/\D/g, "")}%`);
  const { data, error } = await q.order(dateCol, { ascending: false }).limit(2000);
  if (error) throw error;
  let list = await applySavedNames(accountId, data.map(mapConversation));
  if (f.labelId) list = list.filter((c) => (c.labels || []).some((l) => l.id === f.labelId));
  if (f.name) {
    const n = String(f.name).toLowerCase();
    list = list.filter((c) => (c.name || "").toLowerCase().includes(n));
  }
  return list.map((c) => ({
    id: c.id, ticket: c.id.slice(0, 8).toUpperCase(), status: c.status, name: c.name, phone: c.phone,
    channel: c.channelName || c.platform, agent: c.assignedAgentName || null, department: c.departmentName || null,
    labels: (c.labels || []).map((l) => l.name), mode: c.mode, createdAt: c.createdAt, resolvedAt: c.resolvedAt
  }));
}


// ---------- Pipeline: colunas personalizadas ----------
export async function getPipelineStages(accountId) {
  const { data } = await supabase.from("accounts").select("pipeline_stages").eq("id", accountId).maybeSingle();
  return Array.isArray(data?.pipeline_stages) && data.pipeline_stages.length ? data.pipeline_stages : null;
}

export async function savePipelineStages(accountId, stages) {
  const clean = (stages || [])
    .filter((s) => s && s.id && s.name)
    .map((s) => ({ id: String(s.id).slice(0, 40), name: String(s.name).slice(0, 40), color: s.color || "#0a84ff" }));
  for (const fixed of [{ id: "fechado", name: "Fechado", color: "#30d158" }, { id: "perdido", name: "Perdido", color: "#ff453a" }]) {
    if (!clean.some((s) => s.id === fixed.id)) clean.push(fixed);
  }
  const { error } = await supabase.from("accounts").update({ pipeline_stages: clean }).eq("id", accountId);
  if (error) throw error;
  return clean;
}


// ---------- Abas liberadas (Gestora → empresa; Gestor → atendentes) ----------
export const DEFAULT_AGENT_TABS = ["home", "conversations", "deals", "contacts", "reports", "tasks"];
export async function getAccountTabs(accountId) {
  const { data } = await supabase.from("accounts").select("enabled_tabs, agent_tabs").eq("id", accountId).maybeSingle();
  return {
    enabledTabs: Array.isArray(data?.enabled_tabs) ? data.enabled_tabs : null,
    agentTabs: Array.isArray(data?.agent_tabs) ? data.agent_tabs : DEFAULT_AGENT_TABS
  };
}
export async function setAgentTabs(accountId, tabs) {
  const clean = (Array.isArray(tabs) ? tabs : []).map(String).filter((t) => !["settings", "agents", "channels", "finance"].includes(t));
  const { error } = await supabase.from("accounts").update({ agent_tabs: clean }).eq("id", accountId);
  if (error) throw error;
  return clean;
}


// ---------- Agendadas: recorrência e anexo variável ----------
export async function getScheduledMessage(accountId, id) {
  const { data } = await supabase.from("scheduled_messages").select("*, conversations(name, platform)").eq("account_id", accountId).eq("id", id).maybeSingle();
  return data;
}
export async function updateScheduledRaw(id, patch) {
  const { error } = await supabase.from("scheduled_messages").update(patch).eq("id", id);
  if (error) throw error;
}
export async function insertScheduledRaw(row) {
  const { data, error } = await supabase.from("scheduled_messages").insert(row).select().single();
  if (error) throw error;
  return data;
}

// ---------- Tarefas ----------
function mapTask(t) {
  return {
    id: t.id, title: t.title, description: t.description || "", assigneeId: t.assignee_id, assigneeName: t.assignee?.name || null,
    createdById: t.created_by, createdByName: t.creator?.name || null, dueAt: t.due_at, status: t.status, kind: t.kind,
    scheduledMessageId: t.scheduled_message_id, conversationId: t.conversation_id, conversationName: t.conversations?.name || null,
    createdAt: t.created_at, doneAt: t.done_at, leadId: t.lead_id || null,
    stage: t.stage || (t.status === "done" ? "done" : "todo"), priority: t.priority || "normal",
    checklist: t.checklist || [], attachments: t.attachments || [], comments: t.comments || [], labels: t.labels || [],
    position: t.position ?? null,
    // Estilo Trello (coluna extra, migration 041)
    assigneeIds: Array.isArray(t.extra?.assigneeIds) && t.extra.assigneeIds.length ? t.extra.assigneeIds : t.assignee_id ? [t.assignee_id] : [],
    recurrence: t.extra?.recurrence || null,
    cover: t.extra?.cover || null,
    archivedAt: t.extra?.archivedAt || null,
    recurredFrom: t.extra?.recurredFrom || null
  };
}
const TASK_FREQ = ["daily", "weekly", "monthly", "yearly"];
/** Próxima data de uma tarefa recorrente (a partir do prazo atual ou de agora). */
export function nextRecurrence(rec, fromIso) {
  if (!rec || !TASK_FREQ.includes(rec.freq)) return null;
  const n = Math.max(1, Math.min(52, Number(rec.interval) || 1));
  const step = (base) => {
    const d = new Date(base);
    if (rec.freq === "daily") d.setDate(d.getDate() + n);
    else if (rec.freq === "weekly") {
      const days = (rec.weekdays || []).map(Number).filter((x) => x >= 0 && x <= 6).sort((x, y) => x - y);
      if (!days.length) d.setDate(d.getDate() + 7 * n);
      else {
        // Próximo dia marcado na mesma semana; se passou do último, vai para o primeiro dia "n" semanas depois
        const cur = d.getDay();
        const later = days.find((x) => x > cur);
        d.setDate(d.getDate() + (later !== undefined ? later - cur : 7 * n - cur + days[0]));
      }
    } else if (rec.freq === "monthly") {
      const day = Math.max(1, Math.min(31, Number(rec.day) || new Date(base).getDate()));
      d.setDate(1); d.setMonth(d.getMonth() + n);
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    } else d.setFullYear(d.getFullYear() + n);
    return d;
  };
  let d = step(new Date(fromIso || Date.now()));
  // Concluída com atraso: avança até a próxima data no futuro
  for (let i = 0; d < new Date() && i < 1000; i++) d = step(d);
  return d.toISOString();
}
function cleanRecurrence(r) {
  if (!r || !TASK_FREQ.includes(r.freq)) return null;
  return {
    freq: r.freq,
    interval: Math.max(1, Math.min(52, Number(r.interval) || 1)),
    weekdays: r.freq === "weekly" ? [...new Set((r.weekdays || []).map(Number).filter((x) => x >= 0 && x <= 6))] : [],
    day: r.freq === "monthly" ? Math.max(1, Math.min(31, Number(r.day) || 1)) : null
  };
}
const TASK_STAGES = ["todo", "doing", "review", "done"];
const TASK_SELECT = "*, assignee:profiles!tasks_assignee_id_fkey(name), creator:profiles!tasks_created_by_fkey(name), conversations(name)";
export async function listTasks(accountId, { userId, all, archived = false } = {}) {
  const q = supabase.from("tasks").select(TASK_SELECT).eq("account_id", accountId).order("status").order("due_at", { ascending: true, nullsFirst: false }).limit(1000);
  const { data, error } = await q;
  if (error) throw error;
  let list = data.map(mapTask);
  // "Minhas": as que eu criei ou em que sou um dos responsáveis
  if (!all) list = list.filter((t) => t.createdById === userId || t.assigneeId === userId || t.assigneeIds.includes(userId));
  return archived ? list.filter((t) => t.archivedAt) : list.filter((t) => !t.archivedAt);
}
export async function createTask(accountId, t) {
  const row = {
    account_id: accountId, title: String(t.title || "").slice(0, 200), description: t.description || null,
    assignee_id: t.assigneeId || null, created_by: t.createdById || null, due_at: t.dueAt || null,
    kind: t.kind || "manual", scheduled_message_id: t.scheduledMessageId || null, conversation_id: t.conversationId || null
  };
  if (t.leadId) row.lead_id = t.leadId;
  if (t.extra) row.extra = t.extra;
  for (const k of ["stage", "priority", "checklist", "labels", "description"]) if (t[k] !== undefined && k !== "description") row[k] = t[k];
  let { data, error } = await supabase.from("tasks").insert(row).select(TASK_SELECT).single();
  if (error && row.extra && /extra/.test(error.message)) { delete row.extra; ({ data, error } = await supabase.from("tasks").insert(row).select(TASK_SELECT).single()); }
  // Sem a migration 040 ainda: cria a tarefa sem o vínculo com o card
  if (error && row.lead_id && /lead_id/.test(error.message)) {
    delete row.lead_id;
    ({ data, error } = await supabase.from("tasks").insert(row).select(TASK_SELECT).single());
  }
  if (error) throw error;
  return mapTask(data);
}
export async function updateTask(accountId, id, b) {
  const patch = {};
  if (b.title !== undefined) patch.title = String(b.title).slice(0, 200);
  if (b.description !== undefined) patch.description = b.description;
  if (b.assigneeId !== undefined) patch.assignee_id = b.assigneeId || null;
  if (b.dueAt !== undefined) patch.due_at = b.dueAt || null;
  if (b.status !== undefined) {
    patch.status = b.status === "done" ? "done" : "open";
    patch.done_at = b.status === "done" ? new Date().toISOString() : null;
    if (b.stage === undefined) patch.stage = b.status === "done" ? "done" : "todo";
  }
  if (b.stage !== undefined && (TASK_STAGES.includes(b.stage) || /^c_[a-z0-9]{3,16}$/.test(b.stage))) {
    patch.stage = b.stage;
    patch.status = b.stage === "done" ? "done" : "open";
    patch.done_at = b.stage === "done" ? new Date().toISOString() : null;
  }
  if (b.priority !== undefined) patch.priority = ["low", "normal", "high", "urgent"].includes(b.priority) ? b.priority : "normal";
  if (b.position !== undefined) patch.position = Number(b.position) || null;
  if (Array.isArray(b.checklist)) patch.checklist = b.checklist.slice(0, 100).map((i) => ({ id: String(i.id || randomId()), text: String(i.text || "").slice(0, 300), done: !!i.done }));
  if (Array.isArray(b.labels)) patch.labels = b.labels.slice(0, 10).map((l) => ({ ...(l.id ? { id: String(l.id).slice(0, 40) } : {}), text: String(l.text || "").slice(0, 30), color: String(l.color || "#0071e3").slice(0, 9) }));
  if (b.conversationId !== undefined) patch.conversation_id = b.conversationId || null;
  // Campos do estilo Trello: ficam juntos na coluna "extra"
  const wantsExtra = ["assigneeIds", "recurrence", "cover", "archived"].some((k) => b[k] !== undefined);
  if (wantsExtra) {
    const { data: cur, error: ce } = await supabase.from("tasks").select("extra").eq("account_id", accountId).eq("id", id).maybeSingle();
    if (ce) throw new Error(/extra/.test(ce.message) ? "Rode a migration 041 no Supabase (tarefas estilo Trello)." : ce.message);
    const extra = { ...(cur?.extra || {}) };
    if (Array.isArray(b.assigneeIds)) {
      extra.assigneeIds = [...new Set(b.assigneeIds.map(String))].slice(0, 10);
      patch.assignee_id = extra.assigneeIds[0] || null;
    }
    if (b.recurrence !== undefined) extra.recurrence = cleanRecurrence(b.recurrence);
    if (b.cover !== undefined) extra.cover = /^#[0-9a-f]{6}$/i.test(b.cover || "") ? b.cover : null;
    if (b.archived !== undefined) extra.archivedAt = b.archived ? new Date().toISOString() : null;
    patch.extra = extra;
  }
  if (Array.isArray(b.assigneeIds) && !wantsExtra) patch.assignee_id = b.assigneeIds[0] || null;
  const { data, error } = await supabase.from("tasks").update(patch).eq("account_id", accountId).eq("id", id).select(TASK_SELECT).single();
  if (error) throw error;
  return mapTask(data);
}
const randomId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
/** Tarefa recorrente concluída: cria a próxima (mesmo conteúdo, checklist zerada, novo prazo). */
export async function createNextRecurring(accountId, t) {
  if (!t?.recurrence) return null;
  // Já criou a próxima desta? (concluir, reabrir e concluir de novo não duplica)
  const { data: dup } = await supabase.from("tasks").select("id").eq("account_id", accountId).contains("extra", { recurredFrom: t.id }).limit(1);
  if (dup?.length) return null;
  const due = nextRecurrence(t.recurrence, t.dueAt || new Date().toISOString());
  return createTask(accountId, {
    title: t.title, description: t.description, assigneeId: t.assigneeIds?.[0] || t.assigneeId || null, createdById: t.createdById,
    dueAt: due, kind: "manual", conversationId: t.conversationId, leadId: t.leadId,
    priority: t.priority, labels: t.labels, stage: "todo",
    checklist: (t.checklist || []).map((i) => ({ ...i, id: randomId(), done: false })),
    extra: { assigneeIds: t.assigneeIds || [], recurrence: t.recurrence, cover: t.cover || null, recurredFrom: t.id }
  });
}
export async function getTask(accountId, id) {
  const { data, error } = await supabase.from("tasks").select(TASK_SELECT).eq("account_id", accountId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? mapTask(data) : null;
}
/** Anexos e comentários: lista jsonb na própria tarefa. */
export async function pushTaskItem(accountId, id, field, item) {
  const { data: t, error } = await supabase.from("tasks").select(`id, ${field}`).eq("account_id", accountId).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!t) return null;
  const list = [...(t[field] || []), { id: randomId(), at: new Date().toISOString(), ...item }].slice(-200);
  const { data, error: e2 } = await supabase.from("tasks").update({ [field]: list }).eq("id", id).select(TASK_SELECT).single();
  if (e2) throw e2;
  return mapTask(data);
}
export async function removeTaskItem(accountId, id, field, itemId) {
  const { data: t, error } = await supabase.from("tasks").select(`id, ${field}`).eq("account_id", accountId).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!t) return { task: null, removed: null };
  const removed = (t[field] || []).find((x) => x.id === itemId) || null;
  const { data, error: e2 } = await supabase.from("tasks").update({ [field]: (t[field] || []).filter((x) => x.id !== itemId) }).eq("id", id).select(TASK_SELECT).single();
  if (e2) throw e2;
  return { task: mapTask(data), removed };
}
export async function deleteTask(accountId, id) {
  const { error } = await supabase.from("tasks").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}
export async function closeTasksForScheduled(scheduledId) {
  await supabase.from("tasks").update({ status: "done", done_at: new Date().toISOString() }).eq("scheduled_message_id", scheduledId).eq("status", "open");
}


/** Registra um evento no histórico da conversa (aparece como etiqueta centralizada no chat). */
export async function logConversationEvent(accountId, conversationId, kind, text, by = null) {
  try {
    const EV = { closed: "atendimento.finalizado", reopened: "atendimento.reaberto", transferred: "atendimento.transferido", assigned: "atendimento.atribuido" };
    if (EV[kind]) import("../webhooks.js").then((m) => m.emitEvent(accountId, EV[kind], { atendimentoId: conversationId, descricao: text, por: by })).catch(() => {});
    return await addMessage({ accountId, conversationId, direction: "out", author: "system", text, senderName: by, extra: { type: "event", kind } });
  } catch (err) {
    console.warn("[Evento] não registrado:", err.message);
    return null;
  }
}

// ---------- Mesclar conversas duplicadas do mesmo contato ----------
// Acontece quando a mesma pessoa veio uma vez pelo número e outra pelo ID interno "@lid"
// (ou com/sem o nono dígito). Junta tudo na conversa mais recente e apaga a cópia vazia.
const MERGE_TABLES = ["messages", "notes", "csat_responses", "deals", "scheduled_messages", "tasks", "crm_leads", "attendances"]; // message_audit é registro fixo: fica como está
const canonPhone = (p) => {
  const d = onlyDigits(p);
  if (/^55\d{2}\d{8}$/.test(d) && /^[6-9]/.test(d.slice(4))) return d.slice(0, 4) + "9" + d.slice(4); // celular sem o 9
  return d;
};
const isAutoName = (n) => !n || String(n).includes("@") || /^\+?[\d\s().-]+$/.test(String(n)) || n === "Contato do WhatsApp";
const missingTable = (e) => e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|Could not find the table/i.test(e.message || ""));

export async function mergeDuplicateConversations(accountId, channelId = null) {
  let q = supabase.from("conversations")
    .select("id, external_id, phone, name, channel_id, last_message_at, assigned_agent_id, department_id, created_at")
    .eq("account_id", accountId).eq("platform", "whatsapp").eq("is_group", false).limit(5000);
  if (channelId) q = q.eq("channel_id", channelId);
  const { data: convs, error } = await q;
  if (error || !convs?.length) return 0;

  const groups = new Map();
  for (const c of convs) {
    const raw = c.phone || (/@s\.whatsapp\.net$/.test(c.external_id || "") ? String(c.external_id).split("@")[0].split(":")[0] : "");
    const phone = canonPhone(raw);
    if (!/^\d{10,15}$/.test(phone)) continue;
    const key = `${c.channel_id || "-"}|${phone}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...c, _phone: phone });
  }

  let merged = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => new Date(b.last_message_at || b.created_at || 0) - new Date(a.last_message_at || a.created_at || 0));
    const keep = list[0];
    for (const dup of list.slice(1)) {
      try {
        // 1) Etiquetas: copia as que faltam
        const { data: labs } = await supabase.from("conversation_labels").select("label_id").eq("conversation_id", dup.id);
        if (labs?.length) {
          await supabase.from("conversation_labels")
            .upsert(labs.map((l) => ({ account_id: accountId, conversation_id: keep.id, label_id: l.label_id })), { onConflict: "conversation_id,label_id", ignoreDuplicates: true });
        }
        // 2) Mensagens, notas, negócios, tarefas… passam para a conversa que fica
        let ok = true;
        await supabase.from("attendances").delete().eq("conversation_id", dup.id).is("closed_at", null); // só um em aberto por conversa: fica o da que permanece
        for (const t of MERGE_TABLES) {
          const { error: e } = await supabase.from(t).update({ conversation_id: keep.id }).eq("conversation_id", dup.id);
          if (e && !missingTable(e)) { ok = false; console.error(`[Mesclar] ${t}:`, e.message); break; }
        }
        if (!ok) continue; // não apaga nada se algo falhou
        // 3) Completa a conversa que fica com o que só a cópia tinha
        const patch = {};
        if (!keep.phone) patch.phone = keep._phone;
        if (isAutoName(keep.name) && !isAutoName(dup.name)) patch.name = dup.name;
        if (!keep.assigned_agent_id && dup.assigned_agent_id) patch.assigned_agent_id = dup.assigned_agent_id;
        if (!keep.department_id && dup.department_id) patch.department_id = dup.department_id;
        if (Object.keys(patch).length) {
          await supabase.from("conversations").update(patch).eq("id", keep.id);
          Object.assign(keep, patch);
        }
        // 4) Confere que a cópia ficou sem mensagens antes de apagar
        const { count } = await supabase.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", dup.id);
        if (count) continue;
        await supabase.from("conversations").delete().eq("id", dup.id);
        merged++;
      } catch (e) {
        console.error("[Mesclar] erro:", e?.message);
      }
    }
  }
  if (merged) {
    invalidateConversations(accountId);
    console.log(`[Mesclar] ${accountId}: ${merged} conversa(s) duplicada(s) juntadas`);
  }
  return merged;
}


// ---------- Motivos de fechamento ----------
const mapCloseReason = (r) => ({
  id: r.id, name: r.name, active: r.active !== false, sendCsat: r.send_csat !== false,
  departmentIds: r.department_ids || [], closingMessage: r.closing_message || "", createdAt: r.created_at
});
export async function listCloseReasons(accountId) {
  const { data, error } = await supabase.from("close_reasons").select("*").eq("account_id", accountId).order("name");
  if (error) { if (/close_reasons/.test(error.message)) return []; throw error; }
  return (data || []).map(mapCloseReason);
}
function closeReasonRow(b) {
  const row = {};
  if (b.name !== undefined) row.name = String(b.name || "").trim().slice(0, 80);
  if (b.active !== undefined) row.active = !!b.active;
  if (b.sendCsat !== undefined) row.send_csat = !!b.sendCsat;
  if (b.departmentIds !== undefined) row.department_ids = Array.isArray(b.departmentIds) ? b.departmentIds.filter(Boolean) : [];
  if (b.closingMessage !== undefined) row.closing_message = String(b.closingMessage || "").trim().slice(0, 2000) || null;
  return row;
}
export async function createCloseReason(accountId, body) {
  const row = { ...closeReasonRow(body), account_id: accountId };
  if (!row.name) throw Object.assign(new Error("Dê um nome para o motivo."), { status: 400 });
  const { data, error } = await supabase.from("close_reasons").insert(row).select("*").single();
  if (error) throw error;
  return mapCloseReason(data);
}
export async function updateCloseReason(accountId, id, body) {
  const row = closeReasonRow(body);
  if (row.name === "") throw Object.assign(new Error("Dê um nome para o motivo."), { status: 400 });
  const { data, error } = await supabase.from("close_reasons").update(row).eq("account_id", accountId).eq("id", id).select("*").single();
  if (error) throw error;
  return mapCloseReason(data);
}
export async function deleteCloseReason(accountId, id) {
  const { error } = await supabase.from("close_reasons").delete().eq("account_id", accountId).eq("id", id);
  if (error) throw error;
}
export async function setConversationCloseInfo(accountId, id, reasonId, note) {
  const { error } = await supabase.from("conversations")
    .update({ close_reason_id: reasonId || null, close_note: note ? String(note).slice(0, 1000) : null })
    .eq("account_id", accountId).eq("id", id);
  if (error && !/close_reason_id|close_note/.test(error.message)) throw error;
}

/** A equipe (pelo Helora ou pelo celular) mandou mensagem nesta conversa depois de "desde"? (últimas 48 h) */
export async function lastTeamMessageAfter(conversationId, since) {
  if (!since) return false;
  const from = new Date(Math.max(new Date(since).getTime() + 5000, Date.now() - 48 * 3600e3)).toISOString();
  const { data } = await supabase.from("messages").select("id").eq("conversation_id", conversationId).eq("direction", "out")
    .eq("author", "operator").gt("timestamp", from).limit(1);
  return !!data?.length;
}

/** Nome de quem falou num grupo, pelos dígitos do id (número ou @lid), a partir das mensagens já salvas. */
export async function findGroupSender(conversationId, digits) {
  if (!digits) return null;
  const { data } = await supabase.from("messages").select("extra").eq("conversation_id", conversationId)
    .or(`extra->sender->>id.like.${digits}@%,extra->sender->>phone.eq.${digits}`)
    .order("timestamp", { ascending: false }).limit(1);
  const sd = data?.[0]?.extra?.sender;
  return sd?.name || sd?.phone ? { name: sd.name || null, phone: sd.phone || null } : null;
}
