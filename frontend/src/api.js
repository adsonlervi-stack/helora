import axios from "axios";
import { supabase } from "./supabaseClient.js";

export const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

export const api = axios.create({
  baseURL: `${API_BASE}/api`
});

// Toda chamada leva o token de sessão do Supabase Auth — é assim que o
// backend sabe quem está logado e de qual conta (multi-tenant).
// Contador de chamadas em andamento (para o "Carregando" ao trocar de aba)
export const netBusy = { n: 0, emit() { window.dispatchEvent(new CustomEvent("helora:net", { detail: this.n })); } };
// Aviso discreto "Salvando…" no canto inferior direito enquanto algo é gravado (POST/PUT/PATCH/DELETE).
const saving = (() => {
// Ações que já mostram o próprio andamento na tela (enviar mensagem, reagir, baixar…) ou rodam sozinhas em segundo plano.
  const QUIET = /\/(presence|read|typing|seen|mark-read|pins|unread|send|send-media|send-audio|send-special|send-sticker|react|download|load-older|forward|avatar|login|subscribe|unsubscribe|sync|history|spell|correct|suggest)(\/|$|\?)/;
  // Só mostra o aviso quando a pessoa acabou de clicar ou teclar Enter: gravação automática não aparece.
  let lastAct = 0;
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", () => { lastAct = Date.now(); }, true);
    window.addEventListener("keydown", (e) => { if (e.key === "Enter") lastAct = Date.now(); }, true);
  }
  let n = 0, el = null, showT = null, hideT = null, lastDone = "Salvo";
  const node = () => {
    if (el || typeof document === "undefined") return el;
    el = document.createElement("div");
    el.className = "saving-pill";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
    return el;
  };
  const set = (txt, cls) => { const e = node(); if (!e) return; e.innerHTML = cls === "done" ? '<i class="sv-ok"></i>' + txt : '<i class="sv-spin"></i>' + txt; e.className = "saving-pill show " + (cls || ""); };
  const hide = () => { if (el) el.className = "saving-pill"; };
  const counts = (c) => c && !c.quietSave && c.method && c.method !== "get" && Date.now() - lastAct < 1500 && !QUIET.test(c.url || "");
  return {
    start(c) { if (!counts(c)) return; c.__saving = true; n++; clearTimeout(hideT); if (n === 1) { clearTimeout(showT); showT = setTimeout(() => n && set(c.savingLabel || "Salvando…"), 250); } lastDone = c.doneLabel || "Salvo"; },
    end(c, ok) {
      if (!c?.__saving) return; n = Math.max(0, n - 1); if (n) return;
      const shown = el && el.classList.contains("show");
      clearTimeout(showT);
      if (ok && shown) { set(lastDone, "done"); hideT = setTimeout(hide, 1200); } else hide();
    }
  };
})();
api.interceptors.request.use((config) => { netBusy.n++; netBusy.emit(); config.__counted = true; saving.start(config); return config; });
api.interceptors.response.use((r) => { if (r.config?.__counted) { netBusy.n = Math.max(0, netBusy.n - 1); netBusy.emit(); } saving.end(r.config, true); return r; },
  async (e) => {
    if (e.config?.__counted) { netBusy.n = Math.max(0, netBusy.n - 1); netBusy.emit(); }
    saving.end(e.config, false);
    // Servidor reiniciando (atualização) ou fora do ar por instantes: tenta de novo sozinho antes de mostrar erro.
    const c = e.config, st = e.response?.status;
    const retryable = c && (!c.method || c.method === "get") && (!e.response || [500, 502, 503, 504].includes(st));
    if (retryable && (c.__retry || 0) < 4) {
      c.__retry = (c.__retry || 0) + 1;
      window.dispatchEvent(new CustomEvent("helora:reconnecting", { detail: true }));
      await new Promise((r) => setTimeout(r, 1500 * c.__retry));
      try { const r = await api(c); window.dispatchEvent(new CustomEvent("helora:reconnecting", { detail: false })); return r; } catch (err) { return Promise.reject(err); }
    }
    window.dispatchEvent(new CustomEvent("helora:reconnecting", { detail: false }));
    return Promise.reject(friendlyError(e));
  });

// Erros técnicos (em inglês, 500, sem conexão) viram uma mensagem clara em português.
const EN = /\b(error|failed|fail|invalid|server|unauthori[sz]ed|forbidden|cannot|can't|undefined|null|timeout|not found|network|exception|unexpected|violates|duplicate key|column|relation|syntax|ECONN|fetch)\b/i;
function friendlyError(e) {
  try {
    const st = e.response?.status;
    const raw = e.response?.data?.error || e.response?.data?.message || "";
    const looksTech = !raw || (EN.test(raw) && !/[áéíóúãõçâêô]/i.test(raw));
    let msg = null;
    if (!e.response) msg = e.code === "ECONNABORTED" ? "O servidor demorou para responder. Tente de novo em instantes." : "Sem conexão com a Helora agora. Confira sua internet e tente de novo.";
    else if (st >= 500 && looksTech) msg = "Ops, algo deu errado do nosso lado. Já fomos avisados. Tente de novo em instantes.";
    else if ((st === 401) && looksTech) msg = "Sua sessão expirou. Entre de novo para continuar.";
    else if ((st === 403) && looksTech) msg = "Você não tem permissão para fazer isso. Fale com o gestor da sua empresa.";
    else if ((st === 404) && looksTech) msg = "Não encontramos o que você procurou. Ele pode ter sido apagado.";
    else if (looksTech && raw) msg = "Não deu para concluir agora. Confira os dados e tente de novo.";
    if (msg) {
      if (e.response) e.response.data = { ...(typeof e.response.data === "object" ? e.response.data : {}), error: msg, technical: raw };
      e.message = msg;
    }
  } catch {}
  return e;
}
api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession();
  if (data.session) {
    config.headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  // Super admin "dentro" de uma empresa: o backend só aceita isso de super admin.
  const acting = getActingAccount();
  if (acting?.id) config.headers["X-Account-Id"] = acting.id;
  return config;
});

// Empresa bloqueada por falta de pagamento: o backend responde 402 e o app mostra o Financeiro.
// Sessão expirada (401): renova o token uma vez e repete a chamada. Se não
// der, volta para o login com um aviso amigável — nunca mostra "sessão inválida".
let refreshing = null;
let expiredShown = false;
api.interceptors.response.use(
  (r) => r,
  async (err) => {
    if (err.response?.status === 402 && err.response.data?.billingBlocked) {
      window.dispatchEvent(new CustomEvent("helora:billing-blocked"));
    }
    const cfg = err.config;
    if (err.response?.status === 503 && err.response.data?.transient && cfg && !cfg.__retry503) {
      cfg.__retry503 = true;
      await new Promise((r) => setTimeout(r, 1200));
      return api.request(cfg);
    }
    if (err.response?.status === 401 && cfg && !cfg.__retried) {
      cfg.__retried = true;
      try {
        refreshing = refreshing || supabase.auth.refreshSession().finally(() => setTimeout(() => (refreshing = null), 2000));
        const { data, error } = await refreshing;
        if (!error && data?.session) {
          cfg.headers = { ...(cfg.headers || {}), Authorization: `Bearer ${data.session.access_token}` };
          return api.request(cfg);
        }
        // Sem internet / Supabase fora: não desloga, só devolve o erro
        if (error && (!error.status || error.status >= 500)) return Promise.reject(err);
      } catch { return Promise.reject(err); }
      if (!expiredShown) {
        expiredShown = true;
        try { sessionStorage.setItem("helora_session_expired", "1"); } catch {}
        await supabase.auth.signOut().catch(() => {});
        window.location.reload();
      }
      return new Promise(() => {}); // segura a tela até recarregar (não mostra erro)
    }
    return Promise.reject(err);
  }
);

// ---- Super admin: entrar numa empresa (DESLIGADO) ----
// O administrador não entra mais nas empresas: só administra pelo admin.heloracrm.com.br.
// Quem precisa ver algo dentro de uma empresa usa um usuário criado nela.
const ACTING_KEY = "helora_acting_account";
try { localStorage.removeItem(ACTING_KEY); } catch {}
export function getActingAccount() {
  return null;
}
export function enterAccount(account) {
  try {
    localStorage.setItem(ACTING_KEY, JSON.stringify({ id: account.id, name: account.name }));
  } catch {}
  window.location.reload();
}
export function leaveAccount() {
  try {
    localStorage.removeItem(ACTING_KEY);
  } catch {}
  window.location.reload();
}

// ---- Conversas ----
export const getConversations = () => api.get("/conversations").then((r) => r.data);
// Uma conversa só, no formato da lista (usado quando chega mensagem nova)
export const getConversationSummary = (id) => api.get(`/conversations/${id}/summary`).then((r) => r.data);
// Cache das últimas mensagens de cada conversa: ao clicar, a conversa aparece na hora com o que
// já temos e é atualizada logo em seguida. Passar o mouse na lista já busca (sem marcar como lida).
const msgCache = new Map();
const msgInflight = new Map();
export const PAGE = 30; // mensagens por vez; as mais antigas vêm ao rolar para cima
export const cachedMessages = (id) => msgCache.get(id) || null;
export const getConversationMessages = (id, params = { limit: PAGE }) =>
  api.get(`/conversations/${id}/messages`, { params }).then((r) => {
    if (!params.before) { msgCache.set(id, { ...r.data, at: Date.now() }); if (msgCache.size > 80) msgCache.delete(msgCache.keys().next().value); }
    return r.data;
  });
// Espera o mouse parar um instante na conversa: passar por cima da lista não dispara uma busca por linha.
let prefetchTimer = null;
export const prefetchMessages = (id) => {
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    const c = msgCache.get(id);
    if ((c && Date.now() - c.at < 15000) || msgInflight.has(id)) return;
    const p = api.get(`/conversations/${id}/messages`, { params: { limit: PAGE, peek: 1 } })
      .then((r) => { if (!msgCache.get(id) || msgCache.get(id).at < Date.now() - 1000) msgCache.set(id, { ...r.data, at: Date.now() }); })
      .catch(() => {}).finally(() => msgInflight.delete(id));
    msgInflight.set(id, p);
  }, 150);
};
export const sendMessage = (id, text, sign = true, quotedId = null, opts = null) =>
  api.post(`/conversations/${id}/send`, { text, sign, quotedId, ...(opts || {}) }).then((r) => r.data);
export const getGroupMembersApi = (id) => api.get(`/conversations/${id}/group-members`).then((r) => r.data);
export const sendSpecialApi = (id, payload) => api.post(`/conversations/${id}/send-special`, payload).then((r) => r.data);
export const getConversationChannelStatus = (id) => api.get(`/conversations/${id}/channel-status`).then((r) => r.data);
export const downloadMediaApi = (messageId) => api.post(`/messages/${messageId}/download`).then((r) => r.data);
export const editMessageApi = (messageId, text) => api.post(`/messages/${messageId}/edit`, { text }).then((r) => r.data);
export const deleteMessageApi = (messageId) => api.post(`/messages/${messageId}/delete`).then((r) => r.data);
export const forwardMessageApi = (messageId, conversationIds) =>
  api.post(`/messages/${messageId}/forward`, { conversationIds }).then((r) => r.data);
export const setConversationMode = (id, mode) =>
  api.post(`/conversations/${id}/mode`, { mode }).then((r) => r.data);
export const setConversationStatus = (id, status, csat, close = {}) =>
  api.post(`/conversations/${id}/status`, { status, ...(csat === false ? { csat: false } : {}), ...(close.reasonId ? { closeReasonId: close.reasonId } : {}), ...(close.note ? { closeNote: close.note } : {}) }, status === "resolved" ? { savingLabel: "Encerrando…", doneLabel: "Encerrado" } : { savingLabel: "Reabrindo…", doneLabel: "Reaberto" }).then((r) => r.data);
export const getCloseReasons = () => api.get("/close-reasons").then((r) => r.data);
export const createCloseReasonApi = (b) => api.post("/close-reasons", b).then((r) => r.data);
export const updateCloseReasonApi = (id, b) => api.patch(`/close-reasons/${id}`, b).then((r) => r.data);
export const deleteCloseReasonApi = (id) => api.delete(`/close-reasons/${id}`).then((r) => r.data);
export const setConversationPriority = (id, priority) =>
  api.post(`/conversations/${id}/priority`, { priority }).then((r) => r.data);
export const setConversationLabels = (id, labelIds) =>
  api.post(`/conversations/${id}/labels`, { labelIds }).then((r) => r.data);
export const setConversationDepartment = (id, departmentId) =>
  api.post(`/conversations/${id}/department`, { departmentId }).then((r) => r.data);
export const assignConversation = (id, agentId) =>
  api.post(`/conversations/${id}/assign`, { agentId }).then((r) => r.data);
export const sendMediaMessage = (id, file, caption, quotedId) => {
  const form = new FormData();
  form.append("file", file);
  if (caption) form.append("caption", caption);
  if (quotedId) form.append("quotedId", quotedId);
  return api.post(`/conversations/${id}/send-media`, form).then((r) => r.data);
};
export const sendAudioMessage = (id, blob) => {
  const form = new FormData();
  form.append("file", blob, "audio.webm");
  return api.post(`/conversations/${id}/send-audio`, form).then((r) => r.data);
};

// ---- Reações ----
export const reactToMessage = (messageId, emoji) =>
  api.post(`/messages/${messageId}/react`, { emoji }).then((r) => r.data);

// ---- Setores (departamentos) ----
export const getAllDepartments = () => api.get("/departments").then((r) => r.data);
export const getDepartments = () => getAllDepartments().then((l) => l.filter((d) => d.active !== false));
export const createDepartmentApi = (name) => api.post("/departments", { name }).then((r) => r.data);
export const updateDepartmentApi = (id, data) => api.patch(`/departments/${id}`, data).then((r) => r.data);
export const removeDepartment = (id) => api.delete(`/departments/${id}`);

// ---- Equipe ----
export const getTeam = () => api.get("/team").then((r) => r.data);
export const createTeamMemberApi = (data) => api.post("/team", data).then((r) => r.data);
export const updateTeamMemberApi = (id, patch) => api.patch(`/team/${id}`, patch).then((r) => r.data);
export const setTeamMemberPasswordApi = (id, password) => api.post(`/team/${id}/password`, { password });
export const removeTeamMemberApi = (id) => api.delete(`/team/${id}`);
export const setProfileDepartmentsApi = (profileId, departmentIds) =>
  api.post(`/team/${profileId}/departments`, { departmentIds }).then((r) => r.data);

// ---- Canais (dispositivos WhatsApp / Messenger / Instagram) ----
export const setConversationAvatarApi = (id, avatar) => api.post(`/conversations/${id}/avatar`, { avatar }).then((r) => r.data);
export const getChannelColors = () => api.get("/channel-colors").then((r) => r.data);
export const getChannels = () => api.get("/channels").then((r) => r.data);
export const createChannelApi = (platform, name, departmentId, flowId, extra = {}) =>
  api.post("/channels", { platform, name, departmentId, flowId, ...extra }).then((r) => r.data);
export const updateChannelApi = (id, patch) => api.post(`/channels/${id}`, patch).then((r) => r.data);
export const removeChannel = (id) => api.delete(`/channels/${id}`);
export const getChannelStatusApi = (id) => api.get(`/channels/${id}/status`).then((r) => r.data);
export const connectWhatsAppApi = (id) => api.post(`/channels/${id}/whatsapp/connect`).then((r) => r.data);
export const historyImportApi = (id, body) => api.post(`/channels/${id}/whatsapp/history`, body).then((r) => r.data);
export const historyStatusApi = (id) => api.get(`/channels/${id}/whatsapp/history`).then((r) => r.data);
export const loadOlderFromWhatsApp = (id) => api.post(`/conversations/${id}/load-older`).then((r) => r.data);
export const resetWhatsAppApi = (id) => api.post(`/channels/${id}/whatsapp/reset`).then((r) => r.data);
export const requestPairingCodeApi = (id, phone) =>
  api.post(`/channels/${id}/whatsapp/pairing-code`, { phone }).then((r) => r.data);
export const logoutWhatsAppApi = (id) => api.post(`/channels/${id}/whatsapp/logout`).then((r) => r.data);
export const getChannelPermissionsApi = (id) => api.get(`/channels/${id}/permissions`).then((r) => r.data);
export const setChannelPermissionsApi = (id, profileIds) =>
  api.post(`/channels/${id}/permissions`, { profileIds }).then((r) => r.data);

// ---- Notas internas ----
export const getNotes = (conversationId) =>
  api.get(`/conversations/${conversationId}/notes`).then((r) => r.data);
export const createNote = (conversationId, content) =>
  api.post(`/conversations/${conversationId}/notes`, { content }).then((r) => r.data);

// ---- Etiquetas ----
export const getLabels = () => api.get("/labels").then((r) => r.data);
export const createLabelApi = (title, color) =>
  api.post("/labels", { title, color }).then((r) => r.data);
export const updateLabelApi = (id, data) => api.patch(`/labels/${id}`, data).then((r) => r.data);
export const getPipelineStagesApi = () => api.get("/pipeline/stages").then((r) => r.data.stages);
export const savePipelineStagesApi = (stages) => api.put("/pipeline/stages", { stages }).then((r) => r.data.stages);
export const removeLabel = (id) => api.delete(`/labels/${id}`);

// ---- Respostas prontas do atendente ----
export const uploadCannedAttachment = (id, file) => { const f = new FormData(); f.append("file", file); return api.post(`/canned-responses/${id}/attachment`, f).then((r) => r.data); };
export const removeCannedAttachment = (id) => api.delete(`/canned-responses/${id}/attachment`);
export const getCannedResponses = () => api.get("/canned-responses").then((r) => r.data);
export const createCannedResponseApi = (shortCode, content, personal = false) =>
  api.post("/canned-responses", { shortCode, content, personal }).then((r) => r.data);
export const removeCannedResponse = (id) => api.delete(`/canned-responses/${id}`);
export const saveCannedResponseApi = (id, body) => (id ? api.patch(`/canned-responses/${id}`, body) : api.post("/canned-responses", body)).then((r) => r.data);
export const getAllCannedResponses = () => api.get("/canned-responses?all=1").then((r) => r.data);
export const updateCannedResponseApi = (id, patch) => api.patch(`/canned-responses/${id}`, patch).then((r) => r.data);
export const importContactsSheetApi = (rows) => api.post("/contacts/import-sheet", { rows }).then((r) => r.data);

// ---- Estatísticas ----
export const getOverviewStats = (filters = {}) => {
  const params = new URLSearchParams();
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.departmentId) params.set("departmentId", filters.departmentId);
  if (filters.agentId) params.set("agentId", filters.agentId);
  if (filters.channelId) params.set("channelId", filters.channelId);
  const qs = params.toString();
  return api.get(`/stats/overview${qs ? `?${qs}` : ""}`).then((r) => r.data);
};

// ---- WhatsApp ----
export const getWhatsAppStatus = () => api.get("/whatsapp/status").then((r) => r.data);

// ---- Respostas automáticas ----
export const getAutoReplies = () => api.get("/autoreplies").then((r) => r.data);
export const createAutoReply = (keyword, response) =>
  api.post("/autoreplies", { keyword, response }).then((r) => r.data);
export const removeAutoReply = (id) => api.delete(`/autoreplies/${id}`);

// ---- Fluxo do bot (construtor de árvore de decisão) ----
export const getBotFlow = () => api.get("/bot-flow").then((r) => r.data.flow);
export const saveBotFlow = (flow) => api.post("/bot-flow", { flow }).then((r) => r.data.flow);

// ---- Admin (só super admin) ----
export const getAdminAccounts = () => api.get("/admin/accounts").then((r) => r.data);
export const createAdminAccount = (data) => api.post("/admin/accounts", data).then((r) => r.data);
export const updateAdminAccountApi = (id, patch) => api.patch(`/admin/accounts/${id}`, patch).then((r) => r.data);
export const createAdminAccountOwner = (id, data) => api.post(`/admin/accounts/${id}/owner`, data).then((r) => r.data);
export const archiveAdminAccountApi = (id, archived) => api.post(`/admin/accounts/${id}/archive`, { archived }).then((r) => r.data);
export const deleteAdminAccountApi = (id, confirm) => api.delete(`/admin/accounts/${id}`, { data: { confirm } }).then((r) => r.data);
export const getAdminUsers = () => api.get("/admin/users").then((r) => r.data);

// ---- Comunicados ----
export const getAnnouncements = () => api.get("/announcements").then((r) => r.data);
export const getAdminAnnouncements = () => api.get("/admin/announcements").then((r) => r.data);
export const createAdminAnnouncement = (data) => api.post("/admin/announcements", data).then((r) => r.data);
export const removeAdminAnnouncement = (id) => api.delete(`/admin/announcements/${id}`);

// ---- Mensagens agendadas ----
export const getScheduledMessages = () => api.get("/scheduled-messages").then((r) => r.data);
export const createScheduledMessageApi = (data, file) => {
  if (!file) return api.post("/scheduled-messages", data).then((r) => r.data);
  const fd = new FormData();
  Object.entries(data).forEach(([k, v]) => v !== undefined && v !== null && fd.append(k, String(v)));
  fd.append("file", file);
  return api.post("/scheduled-messages", fd).then((r) => r.data);
};
export const attachScheduledFileApi = (id, file) => {
  const fd = new FormData();
  fd.append("file", file);
  return api.post(`/scheduled-messages/${id}/attachment`, fd).then((r) => r.data);
};
export const getTaskColumnsApi = () => api.get("/task-columns").then((r) => r.data).catch(() => []);
export const saveTaskColumnsApi = (columns) => api.put("/task-columns", { columns }).then((r) => r.data);
export const getTasksApi = (scope, extra = {}) => api.get("/tasks", { params: { ...(scope ? { scope } : {}), ...extra } }).then((r) => r.data);
export const getTaskLabelsApi = () => api.get("/task-labels").then((r) => r.data || []).catch(() => []);
export const saveTaskLabelsApi = (labels) => api.put("/task-labels", { labels }).then((r) => r.data || []);
export const createTaskApi = (data) => api.post("/tasks", data).then((r) => r.data);
export const updateTaskApi = (id, data) => api.patch(`/tasks/${id}`, data).then((r) => r.data);
export const deleteTaskApi = (id) => api.delete(`/tasks/${id}`);
export const addTaskCommentApi = (id, text) => api.post(`/tasks/${id}/comments`, { text }).then((r) => r.data);
export const deleteTaskCommentApi = (id, cid) => api.delete(`/tasks/${id}/comments/${cid}`).then((r) => r.data);
export const uploadTaskFileApi = (id, file) => { const fd = new FormData(); fd.append("file", file); return api.post(`/tasks/${id}/files`, fd).then((r) => r.data); };
export const deleteTaskFileApi = (id, fid) => api.delete(`/tasks/${id}/files/${fid}`).then((r) => r.data);
export const cancelScheduledMessageApi = (id) => api.delete(`/scheduled-messages/${id}`);

// ---- Conta (rodapé editável) ----
export const getAccount = () => api.get("/account").then((r) => r.data);
export const updateFooterNote = (footerNote) =>
  api.post("/account/footer-note", { footerNote }).then((r) => r.data);

// ---- Perfil do usuário logado (avatar) ----
export const getMyProfile = () => api.get("/profile").then((r) => r.data);
export const uploadAvatar = (file) => {
  const form = new FormData();
  form.append("file", file);
  return api.post("/profile/avatar", form).then((r) => r.data);
};

// ---- Negócios (funil de vendas) ----
export const getDeals = () => api.get("/deals").then((r) => r.data);
export const createDealApi = (data) => api.post("/deals", data).then((r) => r.data);
export const updateDealApi = (id, patch) => api.post(`/deals/${id}`, patch).then((r) => r.data);
export const removeDeal = (id) => api.delete(`/deals/${id}`);
export const getDealActivities = (id) => api.get(`/deals/${id}/activities`).then((r) => r.data);
export const addDealActivityApi = (id, description) =>
  api.post(`/deals/${id}/activities`, { description }).then((r) => r.data);

// ---- Gestão Helora (super admin) ----
export const getManagementDashboard = () => api.get("/admin/dashboard").then((r) => r.data);
export const getInvoices = (params = {}) => api.get("/admin/invoices", { params }).then((r) => r.data);
export const generateInvoicesApi = (reference) => api.post("/admin/invoices/generate", { reference }).then((r) => r.data);
export const createInvoiceApi = (data) => api.post("/admin/invoices", data).then((r) => r.data);
export const updateInvoiceApi = (id, patch) => api.patch(`/admin/invoices/${id}`, patch).then((r) => r.data);

// ---- Contatos e nova conversa ----
export const getContacts = (search = "") => api.get("/contacts", { params: { search } }).then((r) => r.data);
export const getContactsPage = (search = "", page = 1) => api.get("/contacts", { params: { search, page } }).then((r) => r.data);
export const createContactApi = (data) => api.post("/contacts", data).then((r) => r.data);
export const updateContactApi = (id, data) => api.patch(`/contacts/${id}`, data).then((r) => r.data);
export const removeContactApi = (id) => api.delete(`/contacts/${id}`);
export const importContactsApi = () => api.post("/contacts/import").then((r) => r.data);
export const startConversationApi = (data) => api.post("/conversations/start", data, { savingLabel: "Abrindo conversa…", doneLabel: "Conversa aberta" }).then((r) => r.data);

// ---- Suporte ----
export const getSupportChat = () => api.get("/support").then((r) => r.data);
export const sendSupportMessage = (text) => api.post("/support/messages", { text }).then((r) => r.data);
export const getSupportThreadsAdmin = () => api.get("/admin/support").then((r) => r.data);
export const getSupportMessagesAdmin = (id) => api.get(`/admin/support/${id}`).then((r) => r.data);
export const replySupportAdmin = (id, text) => api.post(`/admin/support/${id}/messages`, { text }).then((r) => r.data);
export const setSupportStatusAdmin = (id, status) => api.patch(`/admin/support/${id}`, { status });

// ---- Fluxos (construtor em canvas) ----
export const getFlows = () => api.get("/flows").then((r) => r.data);
export const createFlowApi = (data) => api.post("/flows", data).then((r) => r.data);
export const getFlowApi = (id, days = 7) => api.get(`/flows/${id}`, { params: { days } }).then((r) => r.data);
export const saveFlowApi = (id, data) => api.put(`/flows/${id}`, data).then((r) => r.data);
export const setFlowActiveApi = (id, active) => api.post(`/flows/${id}/active`, { active }).then((r) => r.data);
export const deleteFlowApi = (id) => api.delete(`/flows/${id}`);
export const simulateFlowApi = (id, data) => api.post(`/flows/${id}/simulate`, data).then((r) => r.data);

// ---- Atendimento: transferir, não lido, painel do cliente ----
export const transferConversationApi = (id, data) => api.post(`/conversations/${id}/transfer`, data, { quietSave: true }).then((r) => r.data);
export const markUnreadApi = (id) => api.post(`/conversations/${id}/unread`);
export const getPinsApi = () => api.get("/me/pins").then((r) => r.data || []);
export const savePinsApi = (ids) => api.put("/me/pins", { ids }).then((r) => r.data || []);
export const getConversationContact = (id) => api.get(`/conversations/${id}/contact`).then((r) => r.data);
export const updateContactLeadApi = (id, data) => api.patch(`/contacts/${id}/lead`, data).then((r) => r.data);
export const createConversationDealApi = (id, data) => api.post(`/conversations/${id}/deals`, data).then((r) => r.data);

// ---- Permissões e grupos ----
export const getGroups = () => api.get("/groups").then((r) => r.data);
export const getMemberPermissions = (id) => api.get(`/team/${id}/permissions`).then((r) => r.data);

// ---- Créditos, campanhas e API ----
export const getCredits = () => api.get("/credits").then((r) => r.data);
export const getCampaigns = () => api.get("/campaigns").then((r) => r.data);
export const getCampaignApi = (id) => api.get(`/campaigns/${id}`).then((r) => r.data);
export const createCampaignApi = (data) => api.post("/campaigns", data).then((r) => r.data);
export const campaignActionApi = (id, action) => api.post(`/campaigns/${id}/${action}`).then((r) => r.data);
export const deleteCampaignApi = (id) => api.delete(`/campaigns/${id}`);
export const getApiKeys = () => api.get("/api-keys").then((r) => r.data);
export const createApiKeyApi = (name) => api.post("/api-keys", { name }).then((r) => r.data);
export const revokeApiKeyApi = (id) => api.delete(`/api-keys/${id}`);

// ---- Gestão: créditos ----
export const getAdminCredits = () => api.get("/admin/credits").then((r) => r.data);
export const getAdminCreditLedger = (accountId) => api.get(`/admin/credits/${accountId}`).then((r) => r.data);
export const setAdminMonthlyCredits = (accountId, monthly) => api.patch(`/admin/credits/${accountId}`, { monthly }).then((r) => r.data);
export const addAdminCredits = (accountId, amount, note) => api.post(`/admin/credits/${accountId}`, { amount, note }).then((r) => r.data);

// ---- Recuperar senha (público) ----
export const forgotPasswordApi = (email) => axios.post(`${API_BASE}/auth/forgot`, { email }).then((r) => r.data);

// ---- v3 ----
export const updateMyProfileApi = (name) => api.patch("/profile", { name }).then((r) => r.data);
export const changeMyPasswordApi = (password) => api.post("/profile/password", { password });
export const getAccountSettingsApi = () => api.get("/account-settings").then((r) => r.data);
export const updateAccountSettingsApi = (patch) => api.patch("/account-settings", patch).then((r) => r.data);
export const sendTypingApi = (id, typing) => api.post(`/conversations/${id}/typing`, { typing }).catch(() => {});
export const getPresenceApi = (id) => api.get(`/conversations/${id}/presence`).then((r) => r.data);
export const getStickersApi = () => api.get("/stickers").then((r) => r.data);
export const sendStickerApi = (id, { url, file }) => {
  if (file) {
    const form = new FormData();
    form.append("file", file);
    return api.post(`/conversations/${id}/send-sticker`, form).then((r) => r.data);
  }
  return api.post(`/conversations/${id}/send-sticker`, { url }).then((r) => r.data);
};
export const acceptSupportApi = (id) => api.post(`/admin/support/${id}/accept`);

// ---- v5: cobrança ----
export const getInvoicePixApi = (id) => api.get(`/billing/invoices/${id}/pix`).then((r) => r.data);
export const adminBillingStatus = () => api.get("/admin/billing/status").then((r) => r.data);
export const adminRunBilling = () => api.post("/admin/billing/run").then((r) => r.data);
export const adminChargeInvoice = (id) => api.post(`/admin/invoices/${id}/charge`).then((r) => r.data);
export const adminTestEmail = (to) => api.post("/admin/email/test", { to }).then((r) => r.data);

// ---- v4 ----
export const getBillingApi = () => api.get("/billing").then((r) => r.data);
export const getAttendancesApi = (params) => api.get("/reports/attendances", { params }).then((r) => r.data);
export const getReportsApi = (params) => api.get("/reports", { params }).then((r) => r.data);
export const getLegalStatusApi = () => api.get("/legal/status").then((r) => r.data);
export const acceptLegalApi = (contract) => api.post("/legal/accept", { contract });
export const getPlansAdmin = () => api.get("/admin/plans").then((r) => r.data);
export const savePlanAdmin = (id, data) => (id ? api.patch(`/admin/plans/${id}`, data) : api.post("/admin/plans", data)).then((r) => r.data);
export const deletePlanAdmin = (id) => api.delete(`/admin/plans/${id}`);
export const getAccountAIPlanAdmin = (id) => api.get(`/admin/accounts/${id}/ai-plan`).then((r) => r.data);
export const setAccountAIPlanAdmin = (id, body) => api.put(`/admin/accounts/${id}/ai-plan`, body).then((r) => r.data);
export const setAccountPlanAdmin = (accountId, planId) => api.post(`/admin/accounts/${accountId}/plan`, { planId });

// ---- V6: abas liberadas ----
export const getSignPolicy = () => api.get("/sign-policy").then((r) => r.data);
export const saveSignPolicy = (unlocked) => api.put("/sign-policy", { unlocked }).then((r) => r.data);
export const getAccountTabsApi = () => api.get("/account/tabs").then((r) => r.data);
export const setAgentTabsApi = (tabs) => api.put("/account/agent-tabs", { tabs }).then((r) => r.data);

// ---- V6: CRM ----
/** Avisa as telas do CRM que algo mudou, para atualizarem sozinhas. */
export const crmChanged = () => { try { window.dispatchEvent(new Event("helora:crm-changed")); } catch {} };
export const crm = {
  pipelines: () => api.get("/crm/pipelines").then((r) => r.data),
  createPipeline: (d) => api.post("/crm/pipelines", d).then((r) => r.data),
  updatePipeline: (id, d) => api.patch(`/crm/pipelines/${id}`, d).then((r) => r.data),
  deletePipeline: (id) => api.delete(`/crm/pipelines/${id}`),
  leads: (params) => api.get("/crm/leads", { params }).then((r) => r.data),
  agendas: () => api.get("/crm/agendas").then((r) => r.data),
  saveAgenda: (id, d) => api.put(`/crm/agendas/${id}`, d).then((r) => r.data),
  agendaSlots: (id, params) => api.get(`/crm/agendas/${id}/slots`, { params }).then((r) => r.data),
  notifyEvent: (id, d) => api.post(`/crm/events/${id}/notify`, d).then((r) => r.data),
  createAppointment: (d) => api.post("/crm/appointments", d).then((r) => r.data),
  carteira: (params) => api.get("/crm/carteira", { params }).then((r) => r.data),
  report: (params) => api.get("/crm/report", { params, timeout: 0 }).then((r) => r.data),
  companies: () => api.get("/crm/companies", { timeout: 0 }).then((r) => r.data),
  createCompany: (d) => api.post("/crm/companies", d).then((r) => r.data),
  createCompanies: (items) => api.post("/crm/companies", { items }, { timeout: 0 }).then((r) => r.data),
  updateCompany: (id, d) => api.patch(`/crm/companies/${id}`, d).then((r) => r.data),
  deleteCompany: (id) => api.delete(`/crm/companies/${id}`),
  policies: (params) => api.get("/crm/policies", { params }).then((r) => r.data),
  createPolicy: (d) => api.post("/crm/policies", d).then((r) => r.data),
  updatePolicy: (id, d) => api.patch(`/crm/policies/${id}`, d).then((r) => r.data),
  deletePolicy: (id) => api.delete(`/crm/policies/${id}`),
  setInstallmentPaid: (id, paid) => api.patch(`/crm/installments/${id}`, { paid }).then((r) => r.data),
  client: (leadId) => api.get(`/crm/client/${leadId}`).then((r) => r.data),
  createLead: (d) => api.post("/crm/leads", d).then((r) => { crmChanged(); return r.data; }),
  updateLead: (id, d) => api.patch(`/crm/leads/${id}`, d).then((r) => r.data),
  deleteLead: (id) => api.delete(`/crm/leads/${id}`),
  importLeads: (d) => api.post("/crm/leads/import", d).then((r) => r.data),
  setLeadProducts: (id, items) => api.put(`/crm/leads/${id}/products`, { items }).then((r) => r.data),
  tags: () => api.get("/crm/tags").then((r) => r.data),
  goals: () => api.get("/crm/goals").then((r) => r.data),
  goalsProgress: () => api.get("/crm/goals/progress").then((r) => r.data),
  createGoal: (d) => api.post("/crm/goals", d).then((r) => r.data),
  updateGoal: (id, d) => api.patch(`/crm/goals/${id}`, d).then((r) => r.data),
  deleteGoal: (id) => api.delete(`/crm/goals/${id}`),
  addGoalEntry: (id, d) => api.post(`/crm/goals/${id}/entries`, d).then((r) => r.data),
  deleteGoalEntry: (id, eid) => api.delete(`/crm/goals/${id}/entries/${eid}`),
  createTag: (d) => api.post("/crm/tags", d).then((r) => r.data),
  updateTag: (id, d) => api.patch(`/crm/tags/${id}`, d).then((r) => r.data),
  deleteTag: (id) => api.delete(`/crm/tags/${id}`),
  products: () => api.get("/crm/products").then((r) => r.data),
  createProduct: (d) => api.post("/crm/products", d).then((r) => r.data),
  updateProduct: (id, d) => api.patch(`/crm/products/${id}`, d).then((r) => r.data),
  deleteProduct: (id) => api.delete(`/crm/products/${id}`),
  exportZip: (params) => api.get("/crm/export", { params, responseType: "blob", timeout: 0 }),
  cnpj: (n) => api.get(`/crm/cnpj/${String(n).replace(/\D/g, "")}`).then((r) => r.data),
  activityKinds: () => api.get("/crm/activity-kinds").then((r) => r.data),
  importRamos: () => api.post("/crm/products/import-ramos").then((r) => r.data),
  events: (params) => api.get("/crm/events", { params }).then((r) => r.data),
  createEvent: (d) => api.post("/crm/events", d).then((r) => r.data),
  updateEvent: (id, d) => api.patch(`/crm/events/${id}`, d).then((r) => r.data),
  deleteEvent: (id) => api.delete(`/crm/events/${id}`),
  templates: () => api.get("/crm/templates").then((r) => r.data),
  openLeadConversation: (id, d = {}) => api.post(`/crm/leads/${id}/conversation`, d).then((r) => r.data),
  uploadLeadFile: (id, file) => { const fd = new FormData(); fd.append("file", file); return api.post(`/crm/leads/${id}/files`, fd).then((r) => r.data); },
  lead: (id) => api.get(`/crm/leads/${id}`).then((r) => r.data),
  leadByConversation: (convId) => api.get(`/crm/by-conversation/${convId}`).then((r) => r.data),
  setConversationLead: (convId, d) => api.post(`/crm/by-conversation/${convId}`, d).then((r) => r.data),
  sendLeadMessage: (id, text, files, extra = {}) => api.post(`/crm/leads/${id}/message`, { text, files, ...extra }).then((r) => r.data),
  addLeadNote: (id, text) => api.post(`/crm/leads/${id}/notes`, { text }).then((r) => r.data),
  editLeadNote: (id, noteId, text) => api.patch(`/crm/leads/${id}/notes/${noteId}`, { text }).then((r) => r.data),
  uploadMessageFile: (file) => { const fd = new FormData(); fd.append("file", file); return api.post(`/crm/message-files`, fd).then((r) => r.data); },
  deleteLeadNote: (id, noteId) => api.delete(`/crm/leads/${id}/notes/${noteId}`).then((r) => r.data),
  deleteLeadFile: (id, fileId) => api.delete(`/crm/leads/${id}/files/${fileId}`).then((r) => r.data)
};

// ---- V6: governança ----
export const logSessionApi = () => api.post("/session/login").catch(() => {});
export const getAccessLogsApi = () => api.get("/access-logs").then((r) => r.data);
export const getConversationAuditApi = (id) => api.get(`/conversations/${id}/audit`).then((r) => r.data);
export const adminAccessLogs = (accountId) => api.get("/admin/logs/access", { params: accountId ? { accountId } : {} }).then((r) => r.data);
export const adminMasters = () => api.get("/admin/masters").then((r) => r.data);
export const adminCreateMaster = (d) => api.post("/admin/masters", d).then((r) => r.data);
export const adminUpdateMaster = (id, d) => api.patch(`/admin/masters/${id}`, d);
export const adminDeleteMaster = (id) => api.delete(`/admin/masters/${id}`);
export const adminSetPayLink = (id, url) => api.post(`/admin/invoices/${id}/link`, { url }).then((r) => r.data);
export const adminUploadBoleto = (id, file) => { const fd = new FormData(); fd.append("file", file); return api.post(`/admin/invoices/${id}/boleto`, fd).then((r) => r.data); };

// ---- V6: IA (só nos fluxos) ----
export const aiStatusApi = () => api.get("/ai/status").then((r) => r.data).catch(() => ({ enabled: false }));
export const googleStatusApi = () => api.get("/google/status").then((r) => r.data).catch(() => ({ configured: false, connected: false }));
export const googleAuthUrlApi = (params) => api.get("/google/auth-url", { params }).then((r) => r.data.url);
export const googleDrive = {
  status: () => api.get("/google/status", { params: { scopes: 1 } }).then((r) => r.data).catch(() => ({ configured: false, connected: false })),
  files: (params) => api.get("/google/drive/files", { params }).then((r) => r.data),
  importFile: (d) => api.post("/google/drive/import", d, { timeout: 0 }).then((r) => r.data)
};
export const googleDisconnectApi = () => api.delete("/google");
export const aiPrompts = {
  list: () => api.get("/ai/prompts").then((r) => r.data),
  create: (d) => api.post("/ai/prompts", d).then((r) => r.data),
  update: (id, d) => api.patch(`/ai/prompts/${id}`, d).then((r) => r.data),
  remove: (id) => api.delete(`/ai/prompts/${id}`),
  voice: (id) => api.get(`/ai/prompts/${id}/voice`).then((r) => r.data),
  saveVoice: (id, d) => api.put(`/ai/prompts/${id}/voice`, d).then((r) => r.data),
  previewVoice: (d) => api.post("/ai/voice-preview", d, { responseType: "blob" }).then((r) => r.data)
};
export const getWebhooks = () => api.get("/webhooks").then((r) => r.data);
export const createWebhook = (b) => api.post("/webhooks", b).then((r) => r.data);
export const updateWebhook = (id, b) => api.patch(`/webhooks/${id}`, b).then((r) => r.data);
export const deleteWebhook = (id) => api.delete(`/webhooks/${id}`);
export const testWebhook = (id) => api.post(`/webhooks/${id}/test`).then((r) => r.data);

// ---------- Conexões, Cérebro, Atendentes IA e Helora IA ----------
export const integrations = {
  list: () => api.get("/integrations").then((r) => r.data),
  saveAI: (provider, d) => api.put(`/integrations/ai/${provider}`, d).then((r) => r.data),
  setDefaultAI: (provider) => api.put("/integrations/ai-default", { provider }).then((r) => r.data),
  remove: (provider) => api.delete(`/integrations/${provider}`),
  myEmail: () => api.get("/integrations/me/email").then((r) => r.data),
  saveMyEmail: (d) => api.put("/integrations/me/email", d, { timeout: 60000 }).then((r) => r.data),
  removeMyEmail: () => api.delete("/integrations/me/email"),
  myMessages: (params) => api.get("/integrations/me/email/messages", { params, timeout: 60000 }).then((r) => r.data),
  myMessage: (uid, folder) => api.get(`/integrations/me/email/messages/${uid}`, { params: { folder }, timeout: 60000 }).then((r) => r.data),
  sendMyEmail: (fd) => api.post("/integrations/me/email/send", fd, { timeout: 0 }).then((r) => r.data),
  emailPreset: (email) => api.get("/integrations/email/preset", { params: { email } }).then((r) => r.data),
  saveEmail: (d) => api.put("/integrations/email", d, { timeout: 60000 }).then((r) => r.data),
  syncEmail: () => api.post("/integrations/email/sync", {}, { timeout: 0 }).then((r) => r.data),
  addForm: (d) => api.post("/integrations/forms", d).then((r) => r.data),
  updateForm: (id, d) => api.patch(`/integrations/forms/${id}`, d).then((r) => r.data),
  removeForm: (id) => api.delete(`/integrations/forms/${id}`),
  canvaAuthUrl: () => api.get("/integrations/canva/auth-url").then((r) => r.data.url),
  canvaDesigns: (q) => api.get("/integrations/canva/designs", { params: { q } }).then((r) => r.data),
  canvaExport: (id, format) => api.post(`/integrations/canva/designs/${id}/export`, { format }, { timeout: 0 }).then((r) => r.data),
  brainDocs: (agent) => api.get("/integrations/brain/docs", { params: agent ? { agent } : {} }).then((r) => r.data),
  aiUsage: () => api.get("/integrations/ai-usage").then((r) => r.data),
  aiUsageList: () => api.get("/integrations/ai-usage/list").then((r) => r.data),
  brainGraph: () => api.get("/integrations/brain/graph").then((r) => r.data),
  brainDoc: (id) => api.get(`/integrations/brain/docs/${id}`).then((r) => r.data),
  brainAdd: (d) => api.post("/integrations/brain/docs", d, { timeout: 120000 }).then((r) => r.data),
  brainUpload: (file, extra = {}) => {
    const fd = new FormData();
    fd.append("file", file);
    for (const [k, v] of Object.entries(extra)) if (v != null) fd.append(k, Array.isArray(v) ? v.join(",") : v);
    return api.post("/integrations/brain/docs", fd, { timeout: 120000 }).then((r) => r.data);
  },
  brainUpdate: (id, d) => api.patch(`/integrations/brain/docs/${id}`, d).then((r) => r.data),
  brainRefresh: (id) => api.post(`/integrations/brain/docs/${id}/refresh`, {}, { timeout: 120000 }).then((r) => r.data),
  brainRemove: (id) => api.delete(`/integrations/brain/docs/${id}`),
  brainLearn: () => api.get("/integrations/brain/learn").then((r) => r.data),
  setBrainLearn: (off) => api.put("/integrations/brain/learn", { off }).then((r) => r.data),
  brainLearnNow: () => api.post("/integrations/brain/learn/now", {}, { timeout: 180000 }).then((r) => r.data),
  brainAsk: (question, deep) => api.post("/integrations/brain/ask", { question, deep: !!deep }, { timeout: 180000 }).then((r) => r.data),
  attendantChannels: () => api.get("/integrations/attendants/channels").then((r) => r.data),
  setChannelAttendant: (channelId, attendantId) => api.put(`/integrations/attendants/channels/${channelId}`, { attendantId }).then((r) => r.data),
  testAttendant: (id, messages) => api.post(`/integrations/attendants/${id}/test`, { messages }, { timeout: 120000 }).then((r) => r.data),
  studioChats: () => api.get("/integrations/studio/chats").then((r) => r.data),
  studioChat: (id) => api.get(`/integrations/studio/chats/${id}`).then((r) => r.data),
  studioRemoveChat: (id) => api.delete(`/integrations/studio/chats/${id}`),
  studioSend: (d) => api.post("/integrations/studio/chat", d, { timeout: 180000 }).then((r) => r.data),
  studioImage: (prompt, size) => api.post("/integrations/studio/image", { prompt, size }, { timeout: 180000 }).then((r) => r.data),
  studioCanva: (d) => api.post("/integrations/studio/canva", d, { timeout: 120000 }).then((r) => r.data),
  studioFlow: (description) => api.post("/integrations/studio/flow", { description }, { timeout: 180000 }).then((r) => r.data)
};

export const meta = {
  status: () => api.get("/meta/status").then((r) => r.data).catch(() => ({ configured: false })),
  authUrl: () => api.get("/meta/auth-url").then((r) => r.data.url),
  pages: () => api.get("/meta/pages").then((r) => r.data),
  connect: (d) => api.post("/meta/connect", d).then((r) => r.data),
  waSignupUrl: () => api.get("/meta/wa-signup-url").then((r) => r.data.url)
};

export const instagramApi = {
  status: () => api.get("/instagram/status").then((r) => r.data).catch(() => ({ configured: false })),
  authUrl: () => api.get("/instagram/auth-url").then((r) => r.data.url)
};

export const waTemplates = {
  list: (channelId) => api.get(`/wa/channels/${channelId}/templates`).then((r) => r.data),
  create: (channelId, d) => api.post(`/wa/channels/${channelId}/templates`, d).then((r) => r.data),
  update: (channelId, tplId, d) => api.put(`/wa/channels/${channelId}/templates/${tplId}`, d).then((r) => r.data),
  maps: () => api.get("/wa/templates/maps").then((r) => r.data).catch(() => ({})),
  saveMap: (key, d) => api.put(`/wa/templates/maps/${encodeURIComponent(key)}`, d).then((r) => r.data),
  upload: (file) => { const fd = new FormData(); fd.append("file", file); return api.post("/crm/message-files", fd).then((r) => r.data); },
  remove: (channelId, name) => api.delete(`/wa/channels/${channelId}/templates/${encodeURIComponent(name)}`).then((r) => r.data),
  convChannel: (convId) => api.get(`/wa/conversations/${convId}/cloud`).then((r) => r.data).catch(() => ({ channelId: null })),
  send: (convId, d) => api.post(`/wa/conversations/${convId}/template`, d).then((r) => r.data)
};
