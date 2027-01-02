import { kickScheduled } from "../scheduler.js";
import { Router } from "express";
import { WEBHOOK_EVENTS, emitEvent, invalidateWebhooks } from "../webhooks.js";
import { supabase as whDb, mergeDuplicateConversations, dedupeContacts } from "../config/db.js";
import multer from "multer";
import {
  listConversations,
  getConversationForList,
  getConversation,
  markConversationSeen,
  listMessages,
  addMessage,
  updateConversation,
  listAutoReplies,
  addAutoReply,
  deleteAutoReply,
  getOverviewStats,
  listLabels,
  createLabel,
  deleteLabel,
  setConversationLabels,
  listCannedResponses,
  updateCannedResponse,
  importContactRows,
  createCannedResponse,
  deleteCannedResponse,
  listNotes,
  addNote,
  removeChatNote,
  getChannelForAccount,
  listDeals,
  createDeal,
  updateDeal,
  deleteDeal,
  listDealActivities,
  addDealActivity,
  listDepartments,
  createDepartment,
  deleteDepartment,
  listTeam,
  setProfileDepartments,
  getMyProfile,
  updateProfileAvatar,
  getBotFlow,
  saveBotFlow,
  listAnnouncementsFor,
  listScheduledMessages,
  createScheduledMessage,
  cancelScheduledMessage,
  listChannels,
  getChannel,
  createChannel,
  updateChannel,
  deleteChannel,
  getChannelPermissions,
  setChannelPermissions,
  getPrimaryWhatsAppChannel,
  getMessage,
  addReaction,
  getAccount,
  updateAccountFooterNote,
  createAuthUser,
  createProfile,
  getProfileInAccount,
  updateProfileInAccount,
  countOwners,
  getAuthEmails,
  setUserPassword,
  deleteAuthUser,
  listContacts,
  createContact,
  updateContact,
  deleteContact,
  upsertContacts,
  onlyDigits,
  findOrCreateConversation,
  setConversationAvatar,
  getOpenSupportThread,
  listSupportMessages,
  addSupportMessage,
  markSupportRead,
  listFlows,
  getFlow,
  createFlow,
  updateFlow,
  setFlowActive,
  deleteFlow,
  getFlowStats,
  getAgentAccess,
  canAgentSee,
  createNextRecurring,
  getMyChannels,
  ownerCanSee,
  getProfilePermissions,
  setProfilePermissions,
  listGroups,
  markConversationUnread,
  getOrCreateContactForConversation,
  updateContactLead,
  listDealsForConversation,
  getCreditBalance,
  listCreditLedger,
  listCampaigns,
  getCampaign,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  listCampaignRecipients,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  updateMessageFields,
  listPhonesByLabels,
  getMessage as getMessageById,
  supportQueuePosition,
  getCannedResponse,
  checkChannelLimit,
  getAccountSettings,
  listCloseReasons, createCloseReason, updateCloseReason, deleteCloseReason, setConversationCloseInfo,
  updateAccountSettings,
  updateMyName,
  updateMyPrefs,
  listStickerUrls,
  getBilling,
  getLegalStatus,
  acceptLegal,
  buildAttendanceReport,
  listAttendances,
  listClosedAttendances,
  getAttendance,
  setAttendanceReason,
  openAttendanceCodes,
  updateDepartment,
  updateLabel,
  getPipelineStages,
  savePipelineStages,
  getAccountTabs,
  setAgentTabs,
  getScheduledMessage,
  updateScheduledRaw,
  listTasks,
  createTask,
  getTask,
  pushTaskItem,
  removeTaskItem,
  updateTask,
  deleteTask,
  closeTasksForScheduled,
  logConversationEvent
} from "../config/db.js";
import { runGraph } from "../bot/flowRunner.js";
import {
  getWhatsAppStatus,
  sendWhatsAppMessage,
  getGroupMembers,
  sendWhatsAppMedia,
  sendWhatsAppReaction,
  startWhatsAppForChannel,
  stopWhatsAppForChannel,
  connectWhatsAppChannel,
  resetWhatsAppChannel,
  requestWhatsAppPairingCode,
  importWhatsAppContacts,
  applyContactNames,
  resolveWhatsAppNumber,
  fetchWhatsAppAvatar,
  deleteWhatsAppMessage,
  editWhatsAppMessage,
  clearCallCache,
  sendWhatsAppMediaUrl,
  getWhatsAppStatus as waStatus,
  sendPresence,
  watchPresence,
  sendWhatsAppPayload,
  downloadPendingMedia,
  getOnlineJids,
  markWhatsAppRead,
  requestHistoryImport,
  getHistoryImport,
  requestOlderMessages,
  recoverRecentMessages
} from "../whatsapp/baileysClient.js";
import { toJpeg, toWebp } from "../imageTools.js";
import { uploadCrmFile, removeCrmFile } from "../storage.js";
import { getInvoicePix } from "../billing.js";
import { mailWelcomeUser } from "../emails.js";
import { sendMetaMessage } from "../meta/metaClient.js";
import { CSAT_PROMPT_TEXT, csatTexts } from "../bot/engine.js";
import { sendTextToConversation, sendSpecialToConversation, baileysQuoted } from "../messaging.js";
import { requireAuth, requireOwner } from "../middleware/auth.js";
import { enforceTabs, logAccess, listConversationAudit, notifySupport, emailContract, invalidateTabs, listAccessLogs } from "../governance.js";
import { uploadMedia, uploadAvatar } from "../storage.js";
import { getIntegration, saveIntegration } from "../integrations/store.js";
import { convertToOggOpusDetailed } from "../audio.js";
import { exportConversation } from "../conversationExport.js";
import { syncTaskToLead } from "./crm.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// Todas as rotas abaixo exigem login — cada uma só enxerga/edita dados
// da própria conta (req.accountId, preenchido pelo middleware).
router.use(requireAuth);
router.use(enforceTabs);

// Um atendente (role 'agent') só pode agir numa conversa do próprio setor
// ou atribuída a ele — a "visão de túnel" do PRD. Gestor/owner e super
// admin não têm essa restrição.
async function assertConversationAccess(req, res, conversation) {
  if (!conversation) {
    res.status(404).json({ error: "Conversa não encontrada" });
    return false;
  }
  if (req.role === "agent" && !req.isSuperAdmin) {
    const access = await getAgentAccess(req.accountId, req.userId, req.departmentIds);
    if (!canAgentSee(conversation, access)) {
      res.status(403).json({ error: "Você não tem acesso a esta conversa." });
      return false;
    }
  } else if (!req.isSuperAdmin && !ownerCanSee(conversation, await getMyChannels(req.userId))) {
    // Gestor que escolheu não ver este canal
    res.status(403).json({ error: "Você não tem acesso a esta conversa." });
    return false;
  }
  return true;
}

// ---------- WhatsApp (compatibilidade: dispositivo principal da conta) ----------

router.get("/whatsapp/status", async (req, res) => {
  const channelId = await getPrimaryWhatsAppChannel(req.accountId);
  if (!channelId) return res.json({ status: "disconnected", qr: null, channelId: null });
  res.json({ ...getWhatsAppStatus(channelId), channelId });
});

// ---------- Conta (rodapé editável) ----------

router.get("/account", async (req, res) => {
  const account = await getAccount(req.accountId);
  res.json(account);
});

// Perfil do próprio usuário logado (usado pra recarregar depois de trocar a foto)
router.get("/profile", async (req, res) => {
  const profile = await getMyProfile(req.userId);
  if (!profile) return res.status(404).json({ error: "Perfil não encontrado." });
  res.json(profile);
});

// Meu perfil: qualquer usuário altera o próprio nome e senha (o e-mail não muda).
router.patch("/profile", async (req, res) => {
  const b = req.body || {};
  try {
    if (b.name !== undefined) {
      const name = String(b.name || "").trim();
      if (name.length < 2) return res.status(400).json({ error: "Informe seu nome." });
      await updateMyName(req.userId, name.slice(0, 80));
    }
    if (b.phone !== undefined || b.notifyPrefs !== undefined) await updateMyPrefs(req.userId, { phone: b.phone, notifyPrefs: b.notifyPrefs });
    res.json(await getMyProfile(req.userId));
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.post("/profile/password", async (req, res) => {
  const password = String(req.body?.password || "");
  if (password.length < 6) return res.status(400).json({ error: "A senha precisa ter pelo menos 6 caracteres." });
  try {
    await setUserPassword(req.userId, password);
    res.sendStatus(204);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Financeiro da empresa: plano, faturas e créditos
router.get("/billing", async (req, res) => {
  try {
    res.json(await getBilling(req.accountId));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PIX da fatura (QR Code + copia e cola), gerado no Asaas na hora se ainda não existir
router.get("/billing/invoices/:id/pix", async (req, res) => {
  try {
    res.json(await getInvoicePix(req.accountId, req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Relatórios de atendimento
router.get("/reports/attendances", async (req, res) => {
  try {
    const scope = req.role === "owner" || req.isSuperAdmin ? {} : { agentId: req.userId };
    res.json(await listAttendances(req.accountId, { ...req.query, ...scope }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/reports", async (req, res) => {
  try {
    const scope = req.role === "owner" || req.isSuperAdmin ? {} : { agentId: req.userId };
    res.json(await buildAttendanceReport(req.accountId, { ...req.query, ...scope }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Termos de Uso (todo usuário) e Contrato (gestor da empresa)
router.get("/legal/status", async (req, res) => {
  try {
    res.json(await getLegalStatus(req.userId, req.accountId));
  } catch {
    res.json({ termsAccepted: true, contractRequired: false });
  }
});
router.post("/session/login", async (req, res) => {
  await logAccess(req, "login");
  res.sendStatus(204);
});

router.get("/access-logs", requireOwner, async (req, res) => {
  try {
    res.json(await listAccessLogs({ accountId: req.accountId, limit: 300 }));
  } catch (err) {
    res.status(500).json({ error: /access_logs/.test(err.message) ? "Rode a migration 024 no Supabase." : err.message });
  }
});

router.get("/conversations/:id/audit", requireOwner, async (req, res) => {
  try {
    if (!(await assertConversationAccess(req, res, await getConversation(req.accountId, req.params.id)))) return;
    res.json(await listConversationAudit(req.accountId, req.params.id));
  } catch (err) {
    res.status(500).json({ error: /message_audit/.test(err.message) ? "Rode a migration 024 no Supabase." : err.message });
  }
});

router.post("/legal/accept", async (req, res) => {
  try {
    await acceptLegal(req.userId, req.accountId, { contract: !!req.body?.contract && req.role === "owner" });
    if (req.body?.contract && req.role === "owner") emailContract({ userId: req.userId, accountId: req.accountId });
    res.sendStatus(204);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Configurações da empresa (pesquisa de satisfação e horário de atendimento)
router.get("/account-settings", async (req, res) => {
  res.json(await getAccountSettings(req.accountId));
});

router.get("/csat-config", async (req, res) => {
  res.json({ ...(await csatTexts(req.accountId)), defaults: { question: CSAT_PROMPT_TEXT } });
});
router.put("/csat-config", requireOwner, async (req, res) => {
  try {
    const { saveIntegration } = await import("../integrations/store.js");
    const b = req.body || {};
    const clean = (v) => (String(v || "").trim() ? String(v).trim().slice(0, 1000) : null);
    await saveIntegration(req.accountId, "csat_config", { question: clean(b.question), thanks: clean(b.thanks), lowThanks: clean(b.lowThanks) });
    res.json(await csatTexts(req.accountId));
  } catch (err) { res.status(400).json({ error: err.message }); }
});
router.patch("/account-settings", requireOwner, async (req, res) => {
  try {
    res.json(await updateAccountSettings(req.accountId, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: /column/.test(err.message) ? "Rode a migration 017 no Supabase." : err.message });
  }
});

// Comunicados relevantes pro usuário logado (mostrados no Início)
router.get("/announcements", async (req, res) => {
  res.json(await listAnnouncementsFor({ accountId: req.accountId, userId: req.userId }));
});

// Foto de perfil (avatar) do usuário logado
router.post("/profile/avatar", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Nenhuma imagem enviada." });
  if (!req.file.mimetype.startsWith("image/")) {
    return res.status(400).json({ error: "O arquivo precisa ser uma imagem." });
  }
  if (req.file.size > 5 * 1024 * 1024) {
    return res.status(400).json({ error: "Imagem muito grande (máximo 5MB)." });
  }

  const extension = (req.file.originalname.split(".").pop() || "jpg").toLowerCase();

  try {
    const avatarUrl = await uploadAvatar({
      accountId: req.accountId,
      userId: req.userId,
      buffer: req.file.buffer,
      extension,
      contentType: req.file.mimetype
    });
    await updateProfileAvatar(req.userId, avatarUrl);
    res.json({ avatarUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/account/footer-note", requireOwner, async (req, res) => {
  const { footerNote } = req.body;
  res.json(await updateAccountFooterNote(req.accountId, footerNote || null));
});

// ---------- Setores (departamentos) ----------

router.get("/departments", async (req, res) => {
  res.json(await listDepartments(req.accountId));
});

router.post("/departments", requireOwner, async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: "name é obrigatório" });
  res.json(await createDepartment({ accountId: req.accountId, name }));
});

router.patch("/departments/:id", requireOwner, async (req, res) => {
  try {
    res.json(await updateDepartment(req.accountId, req.params.id, req.body || {}));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/departments/:id", requireOwner, async (req, res) => {
  await deleteDepartment(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Equipe (atendentes + setores de cada um) ----------

// Presença (online/ausente) e mensagens de ausência
router.post("/presence", async (req, res) => {
  const { ping, goOffline } = await import("../presence.js");
  if (req.body?.offline) goOffline(req.userId); else ping(req.accountId, req.userId, req.body?.idleMs);
  res.json({ ok: true });
});
router.get("/presence", async (req, res) => {
  const { onlineIds } = await import("../presence.js");
  res.json({ online: await onlineIds(req.accountId) });
});
router.get("/channels/:id/guard", async (req, res) => {
  try {
    const ch = await getChannel(req.accountId, req.params.id);
    if (!ch) return res.status(404).json({ error: "Canal não encontrado" });
    const { guardStatus } = await import("../whatsapp/sendGuard.js");
    res.json(await guardStatus(ch.id));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post("/channels/:id/guard/resume", requireOwner, async (req, res) => {
  try {
    const ch = await getChannel(req.accountId, req.params.id);
    if (!ch) return res.status(404).json({ error: "Canal não encontrado" });
    const { resume, guardStatus } = await import("../whatsapp/sendGuard.js");
    resume(ch.id);
    res.json(await guardStatus(ch.id));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.get("/keyword-routes", async (req, res) => {
  try { const { getKeywordRoutes } = await import("../keywordRoutes.js"); res.json(await getKeywordRoutes(req.accountId)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.put("/keyword-routes", requireOwner, async (req, res) => {
  try { const { saveKeywordRoutes } = await import("../keywordRoutes.js"); res.json(await saveKeywordRoutes(req.accountId, req.body?.rules)); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
router.get("/away-messages", async (req, res) => {
  try { const { getAwayConfig } = await import("../presence.js"); res.json(await getAwayConfig(req.accountId)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.put("/away-messages", async (req, res) => {
  try {
    const { getAwayConfig, saveAwayConfig } = await import("../presence.js");
    const isMgr = req.role === "owner" || req.isSuperAdmin;
    const cur = await getAwayConfig(req.accountId), b = req.body || {};
    // Atendente comum só mexe na própria mensagem.
    const next = isMgr ? { users: { ...cur.users, ...(b.users || {}) }, departments: { ...cur.departments, ...(b.departments || {}) }, channels: { ...cur.channels, ...(b.channels || {}) }, specials: Array.isArray(b.specials) ? b.specials : cur.specials }
      : { ...cur, users: { ...cur.users, ...(b.users?.[req.userId] ? { [req.userId]: b.users[req.userId] } : {}) } };
    res.json(await saveAwayConfig(req.accountId, next));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get("/team", async (req, res) => {
  const team = await listTeam(req.accountId);
  // Gestor vê o e-mail de login de cada um (pra saber com qual entrar).
  if (req.role === "owner" || req.isSuperAdmin) {
    const emails = await getAuthEmails(team.map((m) => m.id)).catch(() => ({}));
    team.forEach((m) => (m.email = emails[m.id] || null));
  }
  res.json(team);
});

// ---------- Usuários da empresa (gestor ou super admin) ----------

const isValidEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || ""));

// Cria um usuário na empresa. Com senha: já entra direto. Sem senha: convite por e-mail.
router.post("/team", requireOwner, async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name?.trim()) return res.status(400).json({ error: "Informe o nome." });
  if (!isValidEmail(email)) return res.status(400).json({ error: "E-mail inválido." });
  if (password && String(password).length < 6) {
    return res.status(400).json({ error: "A senha precisa ter pelo menos 6 caracteres." });
  }
  // Limite de usuários do plano (só quando a empresa tem um plano vinculado)
  const billing = await getBilling(req.accountId).catch(() => null);
  if (billing?.plan && billing.account.maxUsers && billing.usage.users >= billing.account.maxUsers) {
    return res.status(403).json({ error: `Seu plano permite ${billing.account.maxUsers} usuário(s). Fale com a Helora para aumentar.` });
  }
  try {
    const user = await createAuthUser({ email: email.trim().toLowerCase(), password, redirectTo: `https://app${String(process.env.SERVER_ID || "1").replace(/^main$/, "1")}.heloracrm.com.br` });
    await createProfile({
      userId: user.id,
      accountId: req.accountId,
      role: role === "owner" ? "owner" : "agent",
      name: name.trim(),
      isSuperAdmin: false
    });
    const { channelIds, departmentIds, groupIds } = req.body || {};
    await setProfilePermissions(req.accountId, user.id, { channelIds, departmentIds, groupIds }).catch((e) =>
      console.error("[Equipe] permissões:", e.message)
    );
    mailWelcomeUser({ to: email.trim().toLowerCase(), name: name.trim(), company: (await getAccount(req.accountId).catch(() => null))?.name || "sua empresa", invitedBy: req.userName });
    res.status(201).json({ id: user.id, invited: !password });
  } catch (err) {
    const msg = /already|registered|exists/i.test(err.message)
      ? "Já existe um usuário com esse e-mail."
      : err.message;
    res.status(400).json({ error: msg });
  }
});

// Edita nome e/ou papel (Gestor/Atendente).
router.patch("/team/:profileId", requireOwner, async (req, res) => {
  const member = await getProfileInAccount(req.accountId, req.params.profileId);
  if (!member) return res.status(404).json({ error: "Usuário não encontrado nesta empresa." });
  if (member.is_super_admin && req.userId !== member.id) {
    return res.status(403).json({ error: "Não é possível editar o administrador do sistema." });
  }
  const { name, role } = req.body || {};
  if (member.role === "owner" && role === "agent" && (await countOwners(req.accountId)) <= 1) {
    return res.status(400).json({ error: "A empresa precisa ter pelo menos um Gestor." });
  }
  const updated = await updateProfileInAccount(req.accountId, member.id, { name, role });
  const { channelIds, departmentIds, groupIds } = req.body || {};
  if (channelIds || departmentIds || groupIds) {
    await setProfilePermissions(req.accountId, member.id, { channelIds, departmentIds, groupIds });
  }
  res.json(updated);
});

router.get("/team/:profileId/permissions", requireOwner, async (req, res) => {
  const member = await getProfileInAccount(req.accountId, req.params.profileId);
  if (!member) return res.status(404).json({ error: "Usuário não encontrado nesta empresa." });
  res.json(await getProfilePermissions(req.accountId, member.id));
});

router.get("/groups", async (req, res) => {
  res.json(await listGroups(req.accountId));
});

// Define uma nova senha para o usuário.
router.post("/team/:profileId/password", requireOwner, async (req, res) => {
  const member = await getProfileInAccount(req.accountId, req.params.profileId);
  if (!member) return res.status(404).json({ error: "Usuário não encontrado nesta empresa." });
  if (member.is_super_admin && req.userId !== member.id) {
    return res.status(403).json({ error: "Não é possível alterar a senha do administrador do sistema." });
  }
  const { password } = req.body || {};
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: "A senha precisa ter pelo menos 6 caracteres." });
  }
  try {
    await setUserPassword(member.id, String(password));
    res.sendStatus(204);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Remove o usuário (perde o acesso; as conversas dele continuam na empresa).
router.delete("/team/:profileId", requireOwner, async (req, res) => {
  const member = await getProfileInAccount(req.accountId, req.params.profileId);
  if (!member) return res.status(404).json({ error: "Usuário não encontrado nesta empresa." });
  if (member.id === req.userId) return res.status(400).json({ error: "Você não pode remover a si mesmo." });
  if (member.is_super_admin) return res.status(403).json({ error: "Não é possível remover o administrador do sistema." });
  if (member.role === "owner" && (await countOwners(req.accountId)) <= 1) {
    return res.status(400).json({ error: "A empresa precisa ter pelo menos um Gestor." });
  }
  try {
    await deleteAuthUser(member.id);
    res.sendStatus(204);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/team/:profileId/departments", requireOwner, async (req, res) => {
  const { departmentIds } = req.body;
  if (!Array.isArray(departmentIds)) {
    return res.status(400).json({ error: "departmentIds deve ser um array" });
  }
  // Só pessoas e setores desta empresa
  const member = await getProfileInAccount(req.accountId, req.params.profileId);
  if (!member) return res.status(404).json({ error: "Usuário não encontrado nesta empresa." });
  const own = new Set((await listDepartments(req.accountId)).map((d) => d.id));
  if (departmentIds.some((id) => !own.has(id))) return res.status(400).json({ error: "Setor não encontrado nesta empresa." });
  await setProfileDepartments(member.id, [...new Set(departmentIds)]);
  res.sendStatus(204);
});

// ---------- Canais (dispositivos de WhatsApp + Messenger/Instagram) ----------

// Ligações do canal de WhatsApp: aceitar ou recusar (e mensagem automática ao recusar)
router.get("/channels/:id/calls", async (req, res) => {
  const { data } = await whDb.from("account_integrations").select("config").eq("account_id", req.accountId).eq("provider", "channel_calls").maybeSingle();
  res.json(data?.config?.[req.params.id] || { accept: true, message: "" });
});
router.put("/channels/:id/calls", requireOwner, async (req, res) => {
  const { data } = await whDb.from("account_integrations").select("config").eq("account_id", req.accountId).eq("provider", "channel_calls").maybeSingle();
  const item = { accept: req.body?.accept !== false, message: String(req.body?.message || "").slice(0, 1000) };
  const config = { ...(data?.config || {}), [req.params.id]: item };
  const { error } = await whDb.from("account_integrations").upsert({ account_id: req.accountId, provider: "channel_calls", status: "connected", config, updated_at: new Date().toISOString() }, { onConflict: "account_id,provider" });
  if (error) return res.status(500).json({ error: error.message });
  clearCallCache(req.accountId);
  res.json(item);
});

// Cor do canal na lista de conversas (guardada à parte, sem mexer no banco).
const COLOR_RE = /^#[0-9a-f]{6}$/i;
async function channelColors(accountId) { return (await getIntegration(accountId, "channel_colors").catch(() => null))?.config || {}; }
async function setChannelColor(accountId, id, color) {
  if (color === undefined || !id) return;
  const all = await channelColors(accountId);
  if (color && COLOR_RE.test(color)) all[id] = color; else delete all[id];
  await saveIntegration(accountId, "channel_colors", all);
}
router.get("/channel-colors", async (req, res) => { try { res.json(await channelColors(req.accountId)); } catch (e) { res.status(500).json({ error: e.message }); } });

router.get("/channels", async (req, res) => {
  const channels = await listChannels(req.accountId);
  const colors = await channelColors(req.accountId).catch(() => ({}));
  channels.forEach((c) => { c.color = colors[c.id] || null; });
  const withStatus = await Promise.all(
    channels.map(async (c) => ({
      ...c,
      ...(c.platform === "whatsapp"
        ? c.provider === "cloud"
          ? { status: c.hasToken && c.phoneNumberId ? "connected" : "disconnected" }
          : getWhatsAppStatus(c.id)
        : { status: c.hasToken && c.externalPageId ? "connected" : "disconnected" })
    }))
  );
  res.json(withStatus);
});

router.post("/channels", requireOwner, async (req, res) => {
  const { platform, name, departmentId, flowId, provider, externalPageId, accessToken, phoneNumberId, wabaId } = req.body;
  if (!platform || !["whatsapp", "messenger", "instagram"].includes(platform)) {
    return res.status(400).json({ error: "platform inválida" });
  }
  try {
    await checkChannelLimit(req.accountId, platform);
  } catch (err) {
    return res.status(403).json({ error: err.message });
  }
  if (platform !== "whatsapp" && (!externalPageId || !accessToken))
    return res.status(400).json({ error: "Informe o ID da página/conta e o token de acesso." });
  if (platform === "whatsapp" && provider === "cloud" && !req.isSuperAdmin) {
    const acc = await getAccount(req.accountId).catch(() => null);
    if (acc && acc.allow_cloud_api === false)
      return res.status(403).json({ error: "Sua empresa não tem acesso à API oficial do WhatsApp. Fale com o suporte da Helora." });
  }
  if (platform === "whatsapp" && provider === "cloud" && (!phoneNumberId || !accessToken))
    return res.status(400).json({ error: "Informe o Phone Number ID e o token de acesso da API oficial." });
  let channel;
  try {
    channel = await createChannel({
      accountId: req.accountId, platform, name, departmentId,
      provider: platform === "whatsapp" && provider === "cloud" ? "cloud" : null,
      externalPageId, accessToken, phoneNumberId, wabaId
    });
  } catch (err) {
    return res.status(400).json({ error: /provider|phone_number_id/.test(err.message) ? "Rode a migration 018 (9-rodar-v4.sql) no Supabase." : err.message });
  }
  if (flowId) channel = (await updateChannel(req.accountId, channel.id, { flowId }).catch(() => null)) || channel;

  if (platform === "whatsapp" && channel.provider !== "cloud") {
    startWhatsAppForChannel(channel.id, req.accountId).catch((err) => {
      console.error(`[WhatsApp] Erro ao iniciar dispositivo ${channel.id}:`, err);
    });
  }

  await setChannelColor(req.accountId, channel?.id, req.body.color).catch(() => {});
  res.status(201).json(channel);
});

router.post("/channels/:id", requireOwner, async (req, res) => {
  const { name, departmentId, flowId, externalPageId, accessToken, phoneNumberId, wabaId } = req.body;
  try {
    const out = await updateChannel(req.accountId, req.params.id, { name, departmentId, flowId, externalPageId, accessToken, phoneNumberId, wabaId });
    await setChannelColor(req.accountId, req.params.id, req.body.color);
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: /flow_id/.test(err.message) ? "Rode a migration 016 no Supabase para escolher o fluxo do canal." : err.message });
  }
});

router.delete("/channels/:id", requireOwner, async (req, res) => {
  const channel = await getChannel(req.accountId, req.params.id);
  if (channel?.platform === "whatsapp") {
    // Desliga e desvincula o número antes de apagar o canal.
    await stopWhatsAppForChannel(req.params.id, { logout: true, wipe: true }).catch(() => {});
  }
  await deleteChannel(req.accountId, req.params.id);
  res.sendStatus(204);
});

router.get("/channels/:id/status", async (req, res) => {
  const channel = await getChannel(req.accountId, req.params.id);
  if (!channel) return res.status(404).json({ error: "Canal não encontrado" });
  if (channel.platform !== "whatsapp" || channel.provider === "cloud")
    return res.json({ status: channel.hasToken ? "connected" : "disconnected", qr: null });
  res.json(getWhatsAppStatus(req.params.id));
});

// ---------- Conexão do WhatsApp (botões do modal "Conectar") ----------
async function loadWhatsAppChannel(req, res) {
  const channel = await getChannel(req.accountId, req.params.id);
  if (!channel) {
    res.status(404).json({ error: "Canal não encontrado" });
    return null;
  }
  if (channel.platform !== "whatsapp") {
    res.status(400).json({ error: "Este canal não é de WhatsApp." });
    return null;
  }
  return channel;
}

// Abre a conexão (reconecta com a sessão salva ou gera QR Code).
router.post("/channels/:id/whatsapp/connect", requireOwner, async (req, res) => {
  if (!(await loadWhatsAppChannel(req, res))) return;
  try {
    res.json(await connectWhatsAppChannel(req.params.id, req.accountId));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Descarta a sessão e gera um QR Code novo.
router.post("/channels/:id/whatsapp/reset", requireOwner, async (req, res) => {
  if (!(await loadWhatsAppChannel(req, res))) return;
  try {
    res.json(await resetWhatsAppChannel(req.params.id, req.accountId));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Importar histórico de conversas (últimos 15 dias). Com o número conectado começa na hora, sem desconectar.
router.get("/channels/:id/whatsapp/history", async (req, res) => {
  try { res.json((await getHistoryImport(req.accountId, req.params.id)) || null); } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post("/channels/:id/whatsapp/history", requireOwner, async (req, res) => {
  if (!(await loadWhatsAppChannel(req, res))) return;
  try {
    // Empresa nova (sem conversas no Helora): o histórico só vem lendo o QR de novo.
    // Desconecta primeiro, para a importação ficar "aguardando" e pegar o histórico da nova conexão.
    const status = req.body?.reconnect ? await resetWhatsAppChannel(req.params.id, req.accountId) : null;
    const cfg = await requestHistoryImport(req.accountId, req.params.id);
    res.json({ ...cfg, status });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Recuperar mensagens que ficaram de fora numa queda (pede ao celular, sem desconectar).
router.post("/channels/:id/whatsapp/recover", requireOwner, async (req, res) => {
  if (!(await loadWhatsAppChannel(req, res))) return;
  const hours = Math.min(168, Math.max(1, Number(req.body?.hours) || 48));
  recoverRecentMessages(req.params.id, req.accountId, hours, req.body?.conversationId || null).catch((e) => console.warn("[Recuperar]", e.message));
  res.json({ ok: true, hours });
});

// Conecta digitando um código no celular, sem escanear QR.
router.post("/channels/:id/whatsapp/pairing-code", requireOwner, async (req, res) => {
  if (!(await loadWhatsAppChannel(req, res))) return;
  try {
    res.json(await requestWhatsAppPairingCode(req.params.id, req.accountId, req.body?.phone));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Desconecta o número (some de "Aparelhos conectados" no celular).
router.post("/channels/:id/whatsapp/logout", requireOwner, async (req, res) => {
  if (!(await loadWhatsAppChannel(req, res))) return;
  await stopWhatsAppForChannel(req.params.id, { logout: true, wipe: true });
  const { data: chn } = await whDb.from("channels").select("name").eq("id", req.params.id).maybeSingle().then((r) => r, () => ({ data: null }));
  await logAccess(req, `whatsapp_desconectado_no_helora: ${chn?.name || "canal"}`);
  res.json({ status: "disconnected", qr: null, pairingCode: null, phone: null });
});

router.get("/channels/:id/permissions", requireOwner, async (req, res) => {
  if (!(await getChannel(req.accountId, req.params.id))) return res.status(404).json({ error: "Canal não encontrado." });
  res.json(await getChannelPermissions(req.params.id));
});

router.post("/channels/:id/permissions", requireOwner, async (req, res) => {
  const { profileIds } = req.body;
  if (!Array.isArray(profileIds)) {
    return res.status(400).json({ error: "profileIds deve ser um array" });
  }
  // Só canal e pessoas desta empresa
  if (!(await getChannel(req.accountId, req.params.id))) return res.status(404).json({ error: "Canal não encontrado." });
  const own = new Set((await listTeam(req.accountId)).map((p) => p.id));
  if (profileIds.some((id) => !own.has(id))) return res.status(400).json({ error: "Usuário não encontrado nesta empresa." });
  await setChannelPermissions(req.params.id, [...new Set(profileIds)]);
  res.sendStatus(204);
});

// ---------- Conversas ----------

router.get("/conversations", async (req, res) => {
  const scope = { role: req.isSuperAdmin ? "owner" : req.role, departmentIds: req.departmentIds, userId: req.userId, superAdmin: !!req.isSuperAdmin };
  const conversations = await listConversations(req.accountId, scope);
  // Bolinha verde só para quem está online de verdade (presença do WhatsApp)
  const onlineByChannel = new Map();
  for (const c of conversations) {
    if (c.platform !== "whatsapp" || c.isGroup || !c.channelId) continue;
    if (!onlineByChannel.has(c.channelId)) onlineByChannel.set(c.channelId, getOnlineJids(c.channelId));
    c.online = onlineByChannel.get(c.channelId).has(c.externalId);
  }
  const codes = await openAttendanceCodes(req.accountId).catch(() => new Map());
  for (const c of conversations) if (codes.has(c.id)) c.code = codes.get(c.id);
  res.json(conversations);
});

// Atendimentos encerrados (aba Fechados): um registro por atendimento, com código
const viewerOf = (req) => ({ role: req.isSuperAdmin ? "owner" : req.role, userId: req.userId, departmentIds: req.departmentIds, superAdmin: !!req.isSuperAdmin });
router.get("/attendances", async (req, res) => {
  try { res.json(await listClosedAttendances(req.accountId, viewerOf(req), req.query)); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.get("/attendances/:id", async (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: "Atendimento não encontrado." });
    const r = await getAttendance(req.accountId, viewerOf(req), req.params.id);
    if (!r) return res.status(404).json({ error: "Atendimento não encontrado." });
    if (r.denied) return res.status(403).json({ error: "Você não tem acesso a este atendimento." });
    // Pode abrir a conversa de agora? (ela pode ter ido para outro setor ou atendente)
    const c = await getConversationForList(req.accountId, r.attendance.conversationId, { role: viewerOf(req).role, departmentIds: req.departmentIds, userId: req.userId, superAdmin: !!req.isSuperAdmin });
    res.json({ ...r, canOpen: !!c, conversationStatus: c?.status || r.attendance.conversationStatus });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Uma conversa só, no mesmo formato da lista: o painel usa quando chega mensagem nova,
// em vez de baixar a lista inteira de novo.
router.get("/conversations/:id/summary", async (req, res) => {
  try {
    const scope = { role: req.isSuperAdmin ? "owner" : req.role, departmentIds: req.departmentIds, userId: req.userId, superAdmin: !!req.isSuperAdmin };
    const c = await getConversationForList(req.accountId, req.params.id, scope);
    if (!c) return res.status(404).json({ error: "Conversa não encontrada." });
    if (c.platform === "whatsapp" && !c.isGroup && c.channelId) c.online = getOnlineJids(c.channelId).has(c.externalId);
    const code = c.status === "open" ? (await openAttendanceCodes(req.accountId).catch(() => new Map())).get(c.id) : null;
    if (code) c.code = code;
    res.json(c);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Contatos ----------

router.get("/contacts", async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || null;
    res.json(await listContacts(req.accountId, req.query.search, page, 30));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Exporta a agenda de contatos (planilha CSV que abre no Excel / Google Planilhas)
router.post("/contacts/import-sheet", async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 20000) : [];
  if (!rows.length) return res.status(400).json({ error: "Planilha vazia." });
  try { res.json(await importContactRows(req.accountId, rows)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.get("/contacts/export", async (req, res) => {
  try {
    const rows = [];
    for (let from = 0; from < 200000; from += 1000) {
      const { data, error } = await whDb.from("contacts").select("name, push_name, phone, email, notes, source, created_at")
        .eq("account_id", req.accountId).order("name", { nullsFirst: false }).range(from, from + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const cell = (v) => { const t = String(v ?? "").replace(/\r?\n/g, " ").trim(); return /[";]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const fmtPhone = (p) => { const d = String(p || ""); return d.startsWith("55") && d.length >= 12 ? `+55 (${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}` : d ? `+${d}` : ""; };
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "");
    const head = ["Nome", "Telefone", "Telefone (só números)", "Nome no WhatsApp", "E-mail", "Observações", "Origem", "Cadastrado em"];
    const lines = [head.join(";"), ...rows.map((r) => [r.name || r.push_name || "", fmtPhone(r.phone), r.phone || "", r.push_name || "", r.email || "", r.notes || "", r.source || "", fmtDate(r.created_at)].map(cell).join(";"))];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="contatos-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send("\ufeff" + lines.join("\r\n"));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/contacts", async (req, res) => {
  const phone = onlyDigits(req.body?.phone);
  if (phone.length < 10) return res.status(400).json({ error: "Telefone inválido. Use DDI + DDD + número." });
  try {
    res.status(201).json(await createContact(req.accountId, { ...req.body, phone }));
  } catch (err) {
    res.status(400).json({ error: /duplicate|unique/i.test(err.message) ? "Já existe um contato com esse número." : err.message });
  }
});

router.patch("/contacts/:id", async (req, res) => {
  try {
    res.json(await updateContact(req.accountId, req.params.id, req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/contacts/:id", requireOwner, async (req, res) => {
  await deleteContact(req.accountId, req.params.id);
  res.sendStatus(204);
});

// Importa a agenda do WhatsApp conectado + todo mundo que já conversou.
router.post("/contacts/import", async (req, res) => {
  const channelId = await getPrimaryWhatsAppChannel(req.accountId);
  if (!channelId) return res.status(400).json({ error: "Nenhum WhatsApp cadastrado nesta empresa." });
  try {
    const { received } = await importWhatsAppContacts(channelId);
    const convs = await listConversations(req.accountId, { role: "owner" });
    const fromConvs = convs
      .filter((c) => c.platform === "whatsapp" && !c.isGroup && (c.phone || /@s\.whatsapp\.net$/.test(c.externalId)))
      .map((c) => ({ phone: c.phone || c.externalId.split("@")[0], pushName: /^\+?[\d\s().-]+$/.test(c.name || "") || String(c.name || "").includes("@") ? null : c.name }));
    const r = await upsertContacts(req.accountId, channelId, fromConvs, "conversa");
    // Conversas passam a mostrar o nome salvo na agenda do celular
    const merged = await mergeDuplicateConversations(req.accountId).catch(() => 0);
    await dedupeContacts(req.accountId).catch(() => 0);
    const named = await applyContactNames(req.accountId).catch(() => 0);
    res.json({ fromWhatsApp: received, fromConversations: r.created, named, merged });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Inicia (ou reabre) uma conversa de WhatsApp pelo número e já manda a 1ª mensagem.
router.post("/conversations/start", async (req, res) => {
  const phone = onlyDigits(req.body?.phone);
  const text = String(req.body?.text || "").trim();
  if (phone.length < 10) return res.status(400).json({ error: "Telefone inválido. Use DDI + DDD + número." });
  let channelId = req.body?.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
  if (!channelId) return res.status(400).json({ error: "Nenhum WhatsApp cadastrado nesta empresa." });
  const tplReq = req.body?.template;
  const cloudRow = await whDb.from("channels").select("id, provider, waba_id, phone_number_id, access_token").eq("account_id", req.accountId).eq("id", channelId).maybeSingle().then((r) => r.data);
  if (!cloudRow) return res.status(404).json({ error: "Canal não encontrado." });
  const isCloudCh = cloudRow.provider === "cloud";
  if (isCloudCh && !tplReq?.name) return res.status(400).json({ error: "No WhatsApp oficial, a conversa começa com um template aprovado." });

  try {
    // Já existe conversa com este número neste canal: não precisa perguntar de novo ao WhatsApp se ele existe.
    const direct = `${phone}@s.whatsapp.net`;
    const known = await whDb.from("conversations").select("id").eq("account_id", req.accountId).eq("channel_id", channelId).eq("external_id", direct).limit(1).then((r) => !!r.data?.length, () => false);
    const jid = known ? direct : await resolveWhatsAppNumber(channelId, phone);
    const name = req.body?.name?.trim() || phone;
    let conversation = await findOrCreateConversation({
      accountId: req.accountId,
      platform: "whatsapp",
      externalId: jid,
      phone: jid.split("@")[0],
      name,
      channelId
    });
    // Já está em atendimento com outra pessoa: pergunta antes de tomar a conversa
    if (conversation.status !== "resolved" && conversation.assignedAgentId && conversation.assignedAgentId !== req.userId) {
      if (req.body?.viewOnly) return res.json(conversation);
      const who = await getProfileInAccount(req.accountId, conversation.assignedAgentId).catch(() => null);
      if (!req.body?.takeOver) {
        return res.status(409).json({ code: "assigned", agentName: who?.name || conversation.assignedAgentName || "outro atendente", conversationId: conversation.id, error: `Este atendimento está com ${who?.name || "outro atendente"}.` });
      }
      await logConversationEvent(req.accountId, conversation.id, "assign", `${req.userName || "Atendente"} assumiu o atendimento de ${who?.name || "outro atendente"}`, req.userName).catch(() => {});
    }
    conversation = await updateConversation(req.accountId, conversation.id, {
      status: "open",
      mode: "human",
      assignedAgentId: req.userId,
      isNew: false,
      ...(req.body?.departmentId ? { departmentId: req.body.departmentId } : {})
    });
    // Grava com o número oficial do WhatsApp (no Brasil às vezes sem o 9 extra).
    upsertContacts(req.accountId, channelId, [{ phone: jid.split("@")[0], name: req.body?.name?.trim() || null }], "manual").catch((e) => console.warn("[Nova conversa] contato:", e.message));
    fetchWhatsAppAvatar(channelId, jid).then((url) => url && setConversationAvatar(conversation.id, url)).catch(() => {});
    if (isCloudCh) {
      const { fetchTemplate, sendTemplateTo, renderText } = await import("../meta/waTemplates.js");
      const tpl = await fetchTemplate(cloudRow, tplReq.name, tplReq.language);
      if (!tpl) throw new Error("Template não encontrado.");
      const waId = await sendTemplateTo(cloudRow, phone, tpl, tplReq.vars || {});
      const hm = tplReq.vars?.headerMedia;
      await addMessage({ accountId: req.accountId, conversationId: conversation.id, direction: "out", author: "operator", text: renderText(tpl, tplReq.vars || {}), whatsappMessageId: waId, senderName: req.userName || null, status: "sent", ...(hm?.url ? { mediaUrl: hm.url, mediaType: hm.kind || "document" } : {}) });
    } else if (text) await sendTextToConversation(req.accountId, conversation, text, { senderName: req.userName, sign: req.body?.sign !== false });
    res.status(201).json(conversation);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- Suporte (fala com a Helora) ----------

router.get("/support", async (req, res) => {
  try {
    const thread = await getOpenSupportThread(req.accountId);
    if (!thread) return res.json({ thread: null, messages: [] });
    await markSupportRead(thread.id, "user");
    res.json({
      thread: {
        id: thread.id,
        status: thread.status,
        acceptedBy: thread.accepted_by || null,
        queuePosition: thread.status === "waiting" ? await supportQueuePosition(thread.id) : null
      },
      messages: await listSupportMessages(thread.id)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/support/messages", async (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ error: "Escreva uma mensagem." });
  try {
    res.status(201).json(
      await addSupportMessage({
        accountId: req.accountId,
        userId: req.userId,
        authorName: req.userName,
        fromAdmin: false,
        text
      })
    );
    notifySupport({ accountId: req.accountId, userName: req.userName, text });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Atendimento: não lido, transferência, painel do cliente ----------

// Conversas fixadas: cada usuário tem as suas (não aparecem fixadas para o resto da equipe).
router.get("/me/pins", async (req, res) => {
  try {
    const { data } = await whDb.from("account_integrations").select("config").eq("account_id", req.accountId).eq("provider", `pins_${req.userId}`).maybeSingle();
    res.json(Array.isArray(data?.config?.ids) ? data.config.ids : []);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put("/me/pins", async (req, res) => {
  try {
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].slice(0, 50);
    const { error } = await whDb.from("account_integrations").upsert(
      { account_id: req.accountId, provider: `pins_${req.userId}`, config: { ids }, status: "connected", updated_at: new Date().toISOString() },
      { onConflict: "account_id,provider" });
    if (error) throw error;
    res.json(ids);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post("/conversations/:id/unread", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  await markConversationUnread(req.accountId, req.params.id);
  res.sendStatus(204);
});

router.post("/conversations/:id/transfer", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  const { departmentId, agentId, note } = req.body || {};
  if (!departmentId && !agentId) return res.status(400).json({ error: "Escolha um setor ou um atendente." });
  const patch = { mode: "human" };
  if (departmentId !== undefined) patch.departmentId = departmentId || null;
  patch.assignedAgentId = agentId || null; // sem atendente = vai para Pendentes do setor
  // Responde assim que a conversa muda de dono; nota e registro do evento seguem em segundo plano.
  const updated = await updateConversation(req.accountId, req.params.id, patch);
  res.json(updated);
  const [team, deps] = await Promise.all([
    agentId ? listTeam(req.accountId).catch(() => []) : [],
    departmentId ? listDepartments(req.accountId).catch(() => []) : []
  ]);
  const to = [deps.find((d) => d.id === departmentId)?.name, team.find((t) => t.id === agentId)?.name].filter(Boolean).join(" / ");
  Promise.all([
    addNote({ accountId: req.accountId, conversationId: req.params.id, content: `Transferido por ${req.userName || "atendente"} para ${to || "a fila"}${note ? `\nObservação: ${note}` : ""}` }),
    logConversationEvent(req.accountId, req.params.id, "transferred", `Conversa transferida para ${to || "a fila"} por ${req.userName || "atendente"}${note ? ` · "${note}"` : ""}`, req.userName)
  ]).catch((e) => console.warn("[Transferir] registro:", e.message));
});

router.get("/conversations/:id/contact", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  try {
    const contact = await getOrCreateContactForConversation(req.accountId, conversation);
    const deals = await listDealsForConversation(req.accountId, conversation.id, contact?.phone);
    res.json({ contact, deals });
  } catch (err) {
    res.json({ contact: null, deals: [], error: err.message });
  }
});

router.patch("/contacts/:id/lead", async (req, res) => {
  try {
    const body = req.body || {};
    const contact = await updateContactLead(req.accountId, req.params.id, body);
    // Status do lead = etapa no Pipeline (cria ou move o card do contato)
    const STAGE_BY_STATUS = { Novo: "novo_lead", Qualificado: "contato", "Em negociação": "negociacao", Cliente: "fechado", Perdido: "perdido" };
    const stage = STAGE_BY_STATUS[body.leadStatus];
    if (stage && body.conversationId) {
      const conversation = await getConversation(req.accountId, body.conversationId);
      if (conversation) {
        const [deal] = await listDealsForConversation(req.accountId, conversation.id, contact.phone);
        if (deal) {
          if (deal.stage !== stage) await updateDeal(req.accountId, deal.id, { stage }).catch(() => {});
        } else {
          await createDeal({
            accountId: req.accountId,
            conversationId: conversation.id,
            title: contact.name || contact.pushName || conversation.name,
            stage,
            ownerId: conversation.assignedAgentId || req.userId,
            contactName: contact.name || contact.pushName || conversation.name,
            contactPhone: contact.phone,
            contactEmail: contact.email,
            source: contact.leadOrigin || "whatsapp"
          }).catch(() => {});
        }
      }
    }
    res.json(contact);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/conversations/:id/deals", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  const { title, value, stage } = req.body || {};
  const phone = String(conversation.externalId || "").split("@")[0];
  try {
    res.status(201).json(
      await createDeal({
        accountId: req.accountId,
        conversationId: conversation.id,
        title: title || conversation.name,
        value,
        stage,
        ownerId: req.userId,
        contactName: conversation.name,
        contactPhone: /^\d{10,15}$/.test(phone) ? phone : null,
        source: "conversa"
      })
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- Créditos ----------

router.get("/credits", async (req, res) => {
  res.json({ balance: await getCreditBalance(req.accountId), ledger: await listCreditLedger(req.accountId, 50) });
});

// ---------- Campanhas (disparo em massa) ----------

router.get("/campaigns", async (req, res) => {
  try {
    res.json(await listCampaigns(req.accountId));
  } catch (err) {
    res.status(500).json({ error: /campaigns/.test(err.message) ? "Rode o arquivo migration_015 no Supabase." : err.message });
  }
});

router.get("/campaigns/:id", async (req, res) => {
  const c = await getCampaign(req.accountId, req.params.id);
  if (!c) return res.status(404).json({ error: "Campanha não encontrada." });
  res.json({ ...c, recipients: await listCampaignRecipients(req.accountId, c.id) });
});

router.post("/campaigns", requireOwner, async (req, res) => {
  const b = req.body || {};
  if (!String(b.message || "").trim()) return res.status(400).json({ error: "Escreva a mensagem." });
  try {
    let recipients = Array.isArray(b.recipients) ? b.recipients : [];
    if (b.allContacts || (Array.isArray(b.contactIds) && b.contactIds.length)) {
      const all = await listContacts(req.accountId, "");
      const ids = new Set(b.contactIds || []);
      recipients = recipients.concat(
        all.filter((c) => b.allContacts || ids.has(c.id)).map((c) => ({ phone: c.phone, name: c.name || c.pushName }))
      );
    }
    if (Array.isArray(b.labelIds) && b.labelIds.length) {
      recipients = recipients.concat(await listPhonesByLabels(req.accountId, b.labelIds));
    }
    if (recipients.length > 5000) return res.status(400).json({ error: "Máximo de 5000 destinatários por campanha." });
    res.status(201).json(await createCampaign(req.accountId, req.userId, b, recipients));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/campaigns/:id/:action(start|pause|cancel)", requireOwner, async (req, res) => {
  const c = await getCampaign(req.accountId, req.params.id);
  if (!c) return res.status(404).json({ error: "Campanha não encontrada." });
  const action = req.params.action;
  if (action === "start") {
    if (["done", "canceled"].includes(c.status)) return res.status(400).json({ error: "Campanha já encerrada." });
    const balance = await getCreditBalance(req.accountId);
    const pending = c.total - c.sent - c.failed;
    if (balance <= 0) return res.status(402).json({ error: "Sem créditos. Fale com a Helora para liberar mais." });
    const patch = { status: "running", pause_reason: balance < pending ? `Saldo (${balance}) menor que o restante (${pending}); vai pausar quando acabar.` : null };
    if (!c.startedAt) patch.started_at = new Date().toISOString();
    return res.json(await updateCampaign(req.accountId, c.id, patch));
  }
  if (action === "pause") return res.json(await updateCampaign(req.accountId, c.id, { status: "paused", pause_reason: "Pausada manualmente." }));
  return res.json(await updateCampaign(req.accountId, c.id, { status: "canceled", finished_at: new Date().toISOString() }));
});

router.delete("/campaigns/:id", requireOwner, async (req, res) => {
  await deleteCampaign(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Chaves da API aberta ----------

router.get("/api-keys", requireOwner, async (req, res) => {
  try {
    res.json(await listApiKeys(req.accountId));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/api-keys", requireOwner, async (req, res) => {
  try {
    res.status(201).json(await createApiKey(req.accountId, req.userId, String(req.body?.name || "Chave").slice(0, 60)));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/api-keys/:id", requireOwner, async (req, res) => {
  await revokeApiKey(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Webhooks ----------
const whMap = (w) => ({ id: w.id, url: w.url, secret: w.secret, events: w.events || [], active: w.active, lastStatus: w.last_status, lastError: w.last_error, lastAt: w.last_at });
// Integrações: tudo que está ligado na empresa, numa tela só
router.get("/integrations-overview", requireOwner, async (req, res) => {
  try {
    const { getApiFlows, apiCallsOf } = await import("../apiFlows.js");
    const { getIntegration: gi } = await import("../integrations/store.js");
    const [keys, hooks, flows, forms, mail] = await Promise.all([
      listApiKeys(req.accountId).catch(() => []),
      whDb.from("webhooks").select("*").eq("account_id", req.accountId).then(({ data }) => (data || []).map(whMap)),
      getApiFlows(req.accountId),
      gi(req.accountId, "forms").catch(() => null),
      gi(req.accountId, "email").catch(() => null)
    ]);
    const { data: pipes } = await whDb.from("crm_pipelines").select("id, name, stages").eq("account_id", req.accountId);
    const pipeName = (id) => pipes?.find((p) => p.id === id)?.name || null;
    const stageName = (pid, sid) => pipes?.find((p) => p.id === pid)?.stages?.find((s) => s.id === sid)?.name || null;
    res.json({
      apiKeys: keys.filter((k) => !k.revoked).map((k) => {
        const f = flows[k.id];
        return { ...k, calls: apiCallsOf(k.id), flow: f ? { ...f, pipelineName: pipeName(f.pipelineId), stageName: stageName(f.pipelineId, f.stage) } : null };
      }),
      webhooks: hooks,
      forms: (forms?.config?.forms || []).map((f) => ({ id: f.id, name: f.name, count: f.count || 0, pipelineName: pipeName(f.pipelineId), createdAt: f.createdAt })),
      email: mail ? { user: mail.config?.user || mail.config?.email || null } : null
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.put("/api-keys/:id/flow", requireOwner, async (req, res) => {
  try {
    const { saveApiFlow, getApiFlows } = await import("../apiFlows.js");
    const b = req.body || {};
    const prev = (await getApiFlows(req.accountId))[req.params.id] || {};
    await saveApiFlow(req.accountId, req.params.id, b.remove ? null : {
      ...prev, active: b.active !== false, pipelineId: b.pipelineId || null, stage: b.stage || null, ownerId: b.ownerId || null, origem: b.origem || null
    });
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

router.get("/webhooks", requireOwner, async (req, res) => {
  const { data, error } = await whDb.from("webhooks").select("*").eq("account_id", req.accountId).order("created_at");
  if (error) return res.status(500).json({ error: /webhooks/.test(error.message) ? "Rode a migration 029 no Supabase." : error.message });
  res.json({ events: WEBHOOK_EVENTS, items: data.map(whMap) });
});
router.post("/webhooks", requireOwner, async (req, res) => {
  const url = String(req.body?.url || "").trim();
  if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: "Informe uma URL http(s) válida." });
  const { data, error } = await whDb.from("webhooks").insert({ account_id: req.accountId, url, events: req.body?.events || [], active: true }).select().single();
  if (error) return res.status(400).json({ error: error.message });
  invalidateWebhooks(req.accountId);
  res.status(201).json(whMap(data));
});
router.patch("/webhooks/:id", requireOwner, async (req, res) => {
  const b = req.body || {}; const patch = {};
  if (b.url !== undefined) patch.url = String(b.url).trim();
  if (b.events !== undefined) patch.events = b.events;
  if (b.active !== undefined) patch.active = !!b.active;
  const { data, error } = await whDb.from("webhooks").update(patch).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
  if (error) return res.status(400).json({ error: error.message });
  invalidateWebhooks(req.accountId);
  res.json(whMap(data));
});
router.delete("/webhooks/:id", requireOwner, async (req, res) => {
  await whDb.from("webhooks").delete().eq("account_id", req.accountId).eq("id", req.params.id);
  invalidateWebhooks(req.accountId);
  res.sendStatus(204);
});
router.post("/webhooks/:id/test", requireOwner, async (req, res) => {
  invalidateWebhooks(req.accountId);
  await emitEvent(req.accountId, "teste", { mensagem: "Evento de teste da Helora", webhookId: req.params.id, em: new Date().toISOString() });
  res.json({ ok: true });
});

// Bonequinho escolhido para o contato sem foto ("avatar:f:3"); null volta ao automático
router.post("/conversations/:id/avatar", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  const v = req.body?.avatar;
  if (v !== null && !/^avatar:[mf]:\d{1,2}$/.test(String(v || ""))) return res.status(400).json({ error: "Avatar inválido." });
  if (conversation.avatarUrl && !/^avatar:/.test(conversation.avatarUrl) && !req.body?.force) return res.status(400).json({ error: "Este contato já tem foto do WhatsApp." });
  // A foto real sempre ganha do bonequinho: quando chegar, substitui sozinha
  await setConversationAvatar(conversation.id, v || null);
  res.json({ ok: true, avatarUrl: v || null });
});

router.get("/conversations/:id/messages", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;

  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 0, 0), 500);
  const before = req.query.before ? String(req.query.before) : undefined;
  if (before && limit) {
    const older = await listMessages(req.accountId, req.params.id, { limit, before });
    return res.json({ messages: older, hasMore: older.hasMore });
  }
  // peek=1: busca antecipada (mouse passando na lista) — não marca como lida
  const peek = req.query.peek === "1";
  // marcar como vista e buscar as mensagens ao mesmo tempo (antes era um depois do outro)
  const [, messages] = await Promise.all([
    // só grava se havia algo para limpar: gravar à toa gera evento em tempo real para todas as telas
    peek || !(conversation.unread > 0 || conversation.isNew) ? null : markConversationSeen(req.accountId, req.params.id).catch(() => {}),
    listMessages(req.accountId, req.params.id, limit ? { limit } : {})
  ]);
  if (!peek && conversation.unread > 0 && conversation.platform === "whatsapp") {
    const ids = messages.filter((m) => m.direction === "in" && m.whatsappMessageId).slice(-Math.min(conversation.unread + 2, 50)).map((m) => m.whatsappMessageId);
    markWhatsAppRead(conversation.channelId, conversation.externalId, ids).catch(() => {});
  }
  res.json({ conversation, messages, hasMore: !!messages.hasMore });
});

// Exportação para fins judiciais: ZIP com relatório, transcrição, JSON, mídias e hashes SHA-256
router.get("/conversations/:id/export", requireOwner, async (req, res) => {
  try {
    const conversation = await getConversation(req.accountId, req.params.id);
    if (!(await assertConversationAccess(req, res, conversation))) return;
    const toIso = (v, end) => (v ? new Date(`${v}T${end ? "23:59:59" : "00:00:00"}-03:00`).toISOString() : undefined);
    const r = await exportConversation(res, req.accountId, req.params.id, {
      from: toIso(req.query.from), to: toIso(req.query.to, true), media: req.query.media !== "0", exportedBy: req.userName || "gestor"
    });
    logConversationEvent(req.accountId, req.params.id, "exported",
      `Conversa exportada (relatório com hashes) por ${req.userName || "gestor"} · ${r.messages} mensagens · hash do pacote ${r.finalHash.slice(0, 16)}…`, req.userName).catch(() => {});
  } catch (err) {
    if (!res.headersSent) res.status(err.status || 500).json({ error: err.message }); else try { res.end(); } catch {}
  }
});

router.post("/conversations/:id/mode", async (req, res) => {
  const { mode } = req.body; // 'bot' | 'human'
  if (!["bot", "human"].includes(mode)) {
    return res.status(400).json({ error: "mode deve ser 'bot' ou 'human'" });
  }
  const existing = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, existing))) return;
  const conversation = await updateConversation(req.accountId, req.params.id, { mode });
  res.json(conversation);
});

router.post("/conversations/:id/status", async (req, res) => {
  const { status } = req.body; // 'open' | 'resolved'
  if (!["open", "resolved"].includes(status)) {
    return res.status(400).json({ error: "status deve ser 'open' ou 'resolved'" });
  }

  const before = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, before))) return;

  // Motivo de fechamento: obrigatório quando a empresa tem motivos ativos e a opção está ligada
  let reason = null;
  if (status === "resolved" && before.status !== "resolved" && !before.isGroup) {
    const settings = await getAccountSettings(req.accountId).catch(() => ({}));
    const active = (await listCloseReasons(req.accountId).catch(() => [])).filter((r) => r.active);
    if (req.body?.closeReasonId) reason = active.find((r) => r.id === req.body.closeReasonId) || null;
    if (!reason && active.length && settings.requireCloseReason !== false) {
      return res.status(400).json({ error: "Escolha o motivo de fechamento para encerrar." });
    }
  }

  // Guarda quem encerrou: em Fechados cada um vê só as que ele mesmo fechou.
  const closing = status === "resolved" && before.status !== "resolved";
  const conversation = await updateConversation(req.accountId, req.params.id, { status, ...(closing ? { flowVars: { ...(before.flowVars || {}), __closedBy: req.userId } } : {}) });
  if (before.status !== status) {
    if (status === "resolved") await setConversationCloseInfo(req.accountId, req.params.id, reason?.id, req.body?.closeNote).catch(() => {});
    if (status === "resolved") await setAttendanceReason(req.params.id, reason?.name, String(req.body?.closeNote || "").trim()).catch(() => {});
    const note = String(req.body?.closeNote || "").trim();
    await logConversationEvent(req.accountId, req.params.id, status === "resolved" ? "closed" : "reopened",
      status === "resolved"
        ? `Conversa encerrada por ${req.userName || "atendente"}${reason ? ` · Motivo: ${reason.name}` : ""}${note ? ` · ${note.slice(0, 200)}` : ""}`
        : `Conversa reaberta por ${req.userName || "atendente"}`, req.userName);
  }
  // Mensagem de fechamento do motivo (antes da pesquisa)
  if (reason?.closingMessage && status === "resolved" && before.status !== "resolved") {
    try { await sendTextToConversation(req.accountId, conversation, reason.closingMessage, { senderName: req.userName, sign: false }); }
    catch (err) { console.error("[Fechamento] Falha ao enviar mensagem do motivo:", err.message); }
  }

  // Dispara a pesquisa de satisfação só quando a conversa vira "resolvida"
  // agora (evita reenviar toda vez que reabre/resolve de novo).
  const csatOn = (await getAccountSettings(req.accountId).catch(() => ({ csatEnabled: true }))).csatEnabled;
  if (status === "resolved" && before.status !== "resolved" && csatOn && req.body?.csat !== false && !conversation.isGroup) {
    try {
      const CSAT_Q = (await csatTexts(req.accountId)).question;
      let csatWaId = null;
      if (conversation.platform === "whatsapp") {
        const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
        if (channelId) csatWaId = await sendWhatsAppMessage(channelId, conversation.externalId, CSAT_Q);
      } else {
        const channel = await getChannelForAccount(req.accountId, conversation.platform);
        if (channel) {
          await sendMetaMessage(channel.accessToken, conversation.externalId, CSAT_Q, channel.externalPageId);
        }
      }
      await addMessage({
        accountId: req.accountId,
        conversationId: conversation.id,
        direction: "out",
        author: "bot",
        text: CSAT_Q,
        // Com o ID do WhatsApp, a cópia que volta do celular não vira uma segunda mensagem no painel
        ...(csatWaId ? { whatsappMessageId: csatWaId, status: "sent" } : {})
      });
      await updateConversation(req.accountId, conversation.id, {
        awaitingCsat: true,
        flowVars: { ...(conversation.flowVars || {}), __csatAt: new Date().toISOString() }
      });
    } catch (err) {
      console.error("[CSAT] Falha ao enviar pesquisa de satisfação:", err.message);
    }
  }

  res.json(conversation);
});

// ---------- Motivos de fechamento ----------
router.get("/close-reasons", async (req, res) => {
  try { res.json(await listCloseReasons(req.accountId)); } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post("/close-reasons", async (req, res) => {
  if (!isMgr(req)) return res.status(403).json({ error: "Só o gestor cadastra motivos." });
  try { res.json(await createCloseReason(req.accountId, req.body || {})); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.patch("/close-reasons/:id", async (req, res) => {
  if (!isMgr(req)) return res.status(403).json({ error: "Só o gestor altera motivos." });
  try { res.json(await updateCloseReason(req.accountId, req.params.id, req.body || {})); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});
router.delete("/close-reasons/:id", async (req, res) => {
  if (!isMgr(req)) return res.status(403).json({ error: "Só o gestor apaga motivos." });
  try { await deleteCloseReason(req.accountId, req.params.id); res.json({ ok: true }); } catch (err) { res.status(err.status || 500).json({ error: err.message }); }
});

router.post("/conversations/:id/priority", async (req, res) => {
  const { priority } = req.body; // null | 'urgent' | 'high' | 'medium' | 'low'
  if (priority !== null && !["urgent", "high", "medium", "low"].includes(priority)) {
    return res.status(400).json({ error: "priority inválida" });
  }
  const existing = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, existing))) return;
  const conversation = await updateConversation(req.accountId, req.params.id, { priority });
  res.json(conversation);
});

// Setor da conversa (roteamento/triagem)
router.post("/conversations/:id/department", async (req, res) => {
  const { departmentId } = req.body;
  const existing = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, existing))) return;
  const conversation = await updateConversation(req.accountId, req.params.id, { departmentId });
  res.json(conversation);
});

// Atribuir a conversa a um atendente específico ("Transferir")
router.post("/conversations/:id/assign", async (req, res) => {
  const { agentId } = req.body;
  const existing = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, existing))) return;
  const conversation = await updateConversation(req.accountId, req.params.id, { assignedAgentId: agentId || null });
  if ((existing.assignedAgentId || null) !== (agentId || null)) {
    const who = agentId ? (await listTeam(req.accountId)).find((t) => t.id === agentId)?.name : null;
    await logConversationEvent(req.accountId, req.params.id, "assigned",
      agentId === req.userId ? `${req.userName || "Atendente"} assumiu a conversa` : agentId ? `Conversa atribuída a ${who || "atendente"} por ${req.userName || "atendente"}` : `Conversa devolvida para a fila por ${req.userName || "atendente"}`, req.userName);
  }
  res.json(conversation);
});

// Etiquetas de uma conversa específica
router.post("/conversations/:id/labels", async (req, res) => {
  const { labelIds } = req.body; // array de ids
  if (!Array.isArray(labelIds)) {
    return res.status(400).json({ error: "labelIds deve ser um array" });
  }
  const existing = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, existing))) return;
  const conversation = await setConversationLabels(req.accountId, req.params.id, labelIds);
  res.json(conversation);
});

// Notas internas de uma conversa
router.get("/conversations/:id/notes", async (req, res) => {
  if (!(await assertConversationAccess(req, res, await getConversation(req.accountId, req.params.id)))) return;
  res.json(await listNotes(req.accountId, req.params.id));
});

router.post("/conversations/:id/notes", async (req, res) => {
  if (!(await assertConversationAccess(req, res, await getConversation(req.accountId, req.params.id)))) return;
  const { content } = req.body;
  if (!content) return res.status(400).json({ error: "content é obrigatório" });
  res.json(await addNote({ accountId: req.accountId, conversationId: req.params.id, content }));
});

// Nota interna no meio da conversa (post-it): só a equipe vê. Fica como mensagem do sistema, que nunca vai para o WhatsApp.
router.post("/conversations/:id/chat-notes", async (req, res) => {
  if (!(await assertConversationAccess(req, res, await getConversation(req.accountId, req.params.id)))) return;
  const content = String(req.body?.content || "").trim().slice(0, 4000);
  if (!content) return res.status(400).json({ error: "Escreva a nota." });
  res.json(await addMessage({
    accountId: req.accountId, conversationId: req.params.id, direction: "out", author: "system", text: content,
    senderName: req.userName, extra: { type: "event", kind: "note", byId: req.userId }
  }));
});

router.delete("/conversations/:id/chat-notes/:messageId", async (req, res) => {
  if (!(await assertConversationAccess(req, res, await getConversation(req.accountId, req.params.id)))) return;
  const m = await getMessage(req.accountId, req.params.messageId);
  const cid = m?.conversationId || m?.conversation_id;
  if (!m || cid !== req.params.id || m.extra?.kind !== "note") return res.status(404).json({ error: "Nota não encontrada." });
  if (m.extra.byId !== req.userId && !isMgr(req)) return res.status(403).json({ error: "Só quem escreveu ou o gestor pode apagar a nota." });
  await removeChatNote(req.accountId, m.id, req.userName);
  res.json({ ok: true });
});

// Assinatura é livre: cada um liga e desliga (o painel religa sozinho às 8h e às 13h). Rota mantida para quem está com a tela antiga aberta.
router.get("/sign-policy", (_req, res) => res.json({ canToggle: true }));

// Envio manual de mensagem pelo painel (atendente humano assume a conversa)
router.post("/conversations/:id/send", async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: "text é obrigatório" });

  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;

  let message;
  try {
    message = await sendTextToConversation(req.accountId, conversation, text, {
      senderName: req.userName,
      sign: req.body?.sign !== false,
      quotedId: req.body?.quotedId || null,
      mentions: Array.isArray(req.body?.mentions) ? req.body.mentions.slice(0, 300).map(String) : null,
      mentionNames: Array.isArray(req.body?.mentionNames) ? req.body.mentionNames.slice(0, 50) : null
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  // Respondeu = assumiu o atendimento (menos em grupos)
  // Também reabre: falar com o cliente numa conversa encerrada (ex.: retomar no dia seguinte) é continuar o atendimento,
  // para a resposta dele não cair no robô como se fosse um contato novo.
  if (!conversation.isGroup && (conversation.assignedAgentId !== req.userId || conversation.status === "resolved" || conversation.mode !== "human")) {
    updateConversation(req.accountId, conversation.id, { assignedAgentId: req.userId, mode: "human", status: "open", isNew: false, botNodeId: null }).catch(() => {});
  }

  res.json(message);
});

// Participantes do grupo (para marcar com @)
router.get("/conversations/:id/group-members", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  if (!conversation.isGroup || conversation.platform !== "whatsapp") return res.json([]);
  try {
    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    res.json(await getGroupMembers(channelId, conversation.externalId, conversation.id));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// "Digitando…": o atendente avisa o cliente (WhatsApp) e o painel vê quando o cliente digita.
router.post("/conversations/:id/typing", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!conversation || conversation.platform !== "whatsapp" || conversation.isGroup) return res.sendStatus(204);
  const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
  sendPresence(channelId, conversation.externalId, req.body?.typing ? "composing" : "paused").catch(() => {});
  res.sendStatus(204);
});

router.get("/conversations/:id/presence", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!conversation || conversation.platform !== "whatsapp") return res.json({ typing: false });
  const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
  res.json(await watchPresence(channelId, conversation.externalId));
});

// Figurinhas: lista as recebidas (as do WhatsApp da empresa) e envia uma delas
router.get("/stickers", async (req, res) => {
  res.json(await listStickerUrls(req.accountId));
});

router.post("/conversations/:id/send-sticker", upload.single("file"), async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  if (conversation.platform !== "whatsapp") return res.status(400).json({ error: "Figurinhas só no WhatsApp." });
  try {
    let buffer;
    if (req.file) buffer = (await toWebp(req.file.buffer, { maxSize: 512, quality: 80 })) || req.file.buffer;
    else if (req.body?.url) buffer = Buffer.from(await (await fetch(req.body.url)).arrayBuffer());
    else return res.status(400).json({ error: "Escolha uma figurinha." });
    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    const waId = await sendWhatsAppPayload(channelId, conversation.externalId, { sticker: buffer });
    const mediaUrl = req.body?.url || (await uploadMedia({ accountId: req.accountId, buffer, extension: "webp", contentType: "image/webp" }));
    const message = await addMessage({
      accountId: req.accountId, conversationId: conversation.id, direction: "out", author: "operator",
      text: "", mediaUrl, mediaType: "sticker", whatsappMessageId: waId, senderName: req.userName, status: "sent"
    });
    await updateConversation(req.accountId, conversation.id, conversation.isGroup ? { mode: "human" } : { mode: "human", status: "open", isNew: false, botNodeId: null, ...(conversation.assignedAgentId ? {} : { assignedAgentId: req.userId }) });
    res.json(message);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Contato (vCard) e localização
router.post("/conversations/:id/send-special", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  try {
    res.json(await sendSpecialToConversation(req.accountId, conversation, req.body || {}, { senderName: req.userName }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Status do WhatsApp do canal desta conversa (bloqueia o campo de mensagem quando cai)
router.get("/conversations/:id/channel-status", async (req, res) => {
  const conversation = await getConversation(req.accountId, req.params.id);
  if (!conversation) return res.status(404).json({ error: "Conversa não encontrada" });
  if (conversation.platform !== "whatsapp") return res.json({ status: "connected" });
  const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
  if (!channelId) return res.json({ status: "disconnected", channelId: null });
  const ch = await getChannel(req.accountId, channelId);
  if (ch?.provider === "cloud") return res.json({ status: ch.hasToken ? "connected" : "disconnected", channelId });
  res.json({ status: waStatus(channelId).status, channelId });
});

// Baixar sob demanda uma foto/vídeo/documento recebido
router.post("/messages/:id/download", async (req, res) => {
  const message = await getMessageById(req.accountId, req.params.id);
  if (!message) return res.status(404).json({ error: "Mensagem não encontrada." });
  if (message.mediaUrl) return res.json(message);
  const pending = message.extra?.pendingMedia;
  if (!pending) return res.status(400).json({ error: "Esta mensagem não tem arquivo para baixar." });
  const conversation = await getConversation(req.accountId, message.conversationId);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  try {
    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    let buffer = await downloadPendingMedia(channelId, pending);
    let ext = (pending.fileName || "").split(".").pop() || { image: "jpg", video: "mp4", document: "pdf" }[message.mediaType] || "bin";
    let contentType = pending.mimetype || "application/octet-stream";
    if (message.mediaType === "image") {
      const webp = await toWebp(buffer);
      if (webp) { buffer = webp; ext = "webp"; contentType = "image/webp"; }
    }
    const mediaUrl = await uploadMedia({ accountId: req.accountId, buffer, extension: ext.toLowerCase().slice(0, 8), contentType });
    const { pendingMedia, ...rest } = message.extra || {};
    res.json(await updateMessageFields(req.accountId, message.id, {
      media_url: mediaUrl,
      extra: Object.keys(rest).length ? { ...rest, file: { name: pending.fileName, size: pending.size } } : { file: { name: pending.fileName, size: pending.size } }
    }));
  } catch (err) {
    res.status(400).json({ error: "Não foi possível baixar (o arquivo pode ter expirado no WhatsApp). " + err.message });
  }
});

// Apagar mensagem enviada (para todos no WhatsApp)
router.post("/messages/:id/delete", async (req, res) => {
  const message = await getMessageById(req.accountId, req.params.id);
  if (!message) return res.status(404).json({ error: "Mensagem não encontrada." });
  const conversation = await getConversation(req.accountId, message.conversationId);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  if (message.direction !== "out") return res.status(400).json({ error: "Só dá para apagar mensagens enviadas pela empresa." });
  if (message.deletedAt) return res.json(message);
  if (Date.now() - new Date(message.timestamp).getTime() > 2 * 24 * 3600 * 1000) {
    return res.status(400).json({ error: "O WhatsApp só deixa apagar para todos até 2 dias depois do envio." });
  }
  try {
    if (conversation.platform === "whatsapp" && message.whatsappMessageId) {
      const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
      await deleteWhatsAppMessage(channelId, conversation.externalId, { id: message.whatsappMessageId, fromMe: true });
    }
    res.json(await updateMessageFields(req.accountId, message.id, { deleted_at: new Date().toISOString(), deleted_by: req.userName || "atendente" }));
  } catch (err) {
    res.status(400).json({ error: /deleted_at/.test(err.message) ? "Rode a migration 016 no Supabase." : err.message });
  }
});

// Link do Google Maps (inclusive o curto, maps.app.goo.gl) -> coordenadas
router.get("/maps/resolve", async (req, res) => {
  let url = String(req.query.url || "").trim();
  const pick = (u) => {
    const d = decodeURIComponent(u);
    const m = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(d) || /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(d) ||
      /[?&](?:q|ll|query|destination|center)=(-?\d+\.\d+),\s*\+?(-?\d+\.\d+)/.exec(d);
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
  };
  try {
    for (let i = 0; i < 5; i++) {
      const host = new URL(url).hostname;
      if (!/(^|\.)(google\.[a-z.]+|goo\.gl|app\.goo\.gl)$/.test(host)) return res.status(400).json({ error: "Use um link do Google Maps." });
      const hit = pick(url);
      if (hit) {
        const name = /\/place\/([^/@]+)/.exec(decodeURIComponent(url))?.[1]?.replace(/\+/g, " ") || null;
        return res.json({ ...hit, name });
      }
      const r = await fetch(url, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0" } });
      const next = r.headers.get("location");
      if (next) { url = new URL(next, url).toString(); continue; }
      const body = await r.text();
      const inBody = pick(body.slice(0, 200000)) || (/\[null,null,(-?\d+\.\d+),(-?\d+\.\d+)\]/.exec(body) && { lat: Number(RegExp.$1), lng: Number(RegExp.$2) });
      if (inBody) return res.json(inBody);
      break;
    }
    res.status(404).json({ error: "Não achei as coordenadas nesse link." });
  } catch {
    res.status(400).json({ error: "Link inválido." });
  }
});

// Editar mensagem enviada (WhatsApp: até 15 minutos depois do envio)
router.post("/messages/:id/edit", async (req, res) => {
  const message = await getMessageById(req.accountId, req.params.id);
  if (!message) return res.status(404).json({ error: "Mensagem não encontrada." });
  const conversation = await getConversation(req.accountId, message.conversationId);
  if (!(await assertConversationAccess(req, res, conversation))) return;
  const body = String(req.body?.text || "").trim();
  if (!body) return res.status(400).json({ error: "Escreva a mensagem." });
  if (message.direction !== "out" || message.deletedAt) return res.status(400).json({ error: "Só dá para editar mensagens enviadas pela empresa." });
  if (message.mediaUrl || message.extra?.type) return res.status(400).json({ error: "Só dá para editar mensagens de texto." });
  if (Date.now() - new Date(message.timestamp).getTime() > 15 * 60 * 1000) {
    return res.status(400).json({ error: "O WhatsApp só deixa editar até 15 minutos depois do envio." });
  }
  // Mantém a assinatura ("*Nome:*") se a mensagem tinha
  const sig = /^\*[^*\n]{1,60}:\*\n/.exec(message.text || "")?.[0] || "";
  const text = sig + body;
  if (text === message.text) return res.json(message);
  try {
    if (conversation.platform !== "whatsapp" || !message.whatsappMessageId) throw new Error("Este canal não permite editar mensagens.");
    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    await editWhatsAppMessage(channelId, conversation.externalId, message.whatsappMessageId, text);
    res.json(await updateMessageFields(req.accountId, message.id, {
      text,
      extra: { ...(message.extra || {}), edited: true, originalText: message.extra?.originalText || (message.text || "").slice(sig.length), editedBy: req.userName || null }
    }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Encaminhar para outras conversas
router.post("/messages/:id/forward", async (req, res) => {
  const message = await getMessageById(req.accountId, req.params.id);
  if (!message) return res.status(404).json({ error: "Mensagem não encontrada." });
  const source = await getConversation(req.accountId, message.conversationId);
  if (!(await assertConversationAccess(req, res, source))) return;
  const ids = (Array.isArray(req.body?.conversationIds) ? req.body.conversationIds : []).slice(0, 20);
  if (!ids.length) return res.status(400).json({ error: "Escolha pelo menos uma conversa." });
  const results = [];
  for (const id of ids) {
    try {
      const target = await getConversation(req.accountId, id);
      if (!target) throw new Error("Conversa não encontrada");
      if (message.extra?.type) {
        await sendSpecialToConversation(req.accountId, target, message.extra, { senderName: req.userName, forwarded: true });
      } else if (message.mediaUrl) {
        const channelId = target.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
        let waId;
        if (message.mediaType === "audio") {
          // áudio encaminhado vai como nota de voz, nunca como documento
          const raw = Buffer.from(await (await fetch(message.mediaUrl)).arrayBuffer());
          const { buffer: ogg, seconds } = await convertToOggOpusDetailed(raw);
          waId = await sendWhatsAppMedia(channelId, target.externalId, { buffer: ogg, mediaType: "audio", seconds, forwarded: true });
        } else {
          waId = await sendWhatsAppMediaUrl(channelId, target.externalId, {
            url: message.mediaUrl, mediaType: message.mediaType, caption: message.text || undefined, forwarded: true
          });
        }
        await addMessage({
          accountId: req.accountId, conversationId: target.id, direction: "out", author: "operator",
          text: message.text || "", mediaUrl: message.mediaUrl, mediaType: message.mediaType,
          whatsappMessageId: waId, senderName: req.userName, status: "sent", forwarded: true
        });
      } else {
        await sendTextToConversation(req.accountId, target, message.text, { senderName: req.userName, sign: false, forwarded: true });
      }
      results.push({ id, ok: true });
    } catch (err) {
      results.push({ id, ok: false, error: err.message });
    }
  }
  res.json({ results });
});

// Envio de anexo (imagem, vídeo ou documento) — só WhatsApp por enquanto.
router.post("/conversations/:id/send-media", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Nenhum arquivo enviado." });

  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;

  if (conversation.platform !== "whatsapp") {
    return res.status(400).json({ error: "Envio de anexos hoje só é suportado no WhatsApp." });
  }

  const mediaType = req.file.mimetype.startsWith("image/")
    ? "image"
    : req.file.mimetype.startsWith("video/")
      ? "video"
      : "document";

  const extension = (req.file.originalname.split(".").pop() || "bin").toLowerCase();

  try {
    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    if (!channelId) return res.status(400).json({ error: "Nenhum dispositivo de WhatsApp conectado." });

    // Imagem: JPEG comprimido para o WhatsApp e WebP leve para o painel.
    let waBuffer = req.file.buffer;
    let store = { buffer: req.file.buffer, extension, contentType: req.file.mimetype };
    if (mediaType === "image" && !/gif/.test(req.file.mimetype)) {
      waBuffer = (await toJpeg(req.file.buffer)) || req.file.buffer;
      const webp = await toWebp(req.file.buffer);
      if (webp) store = { buffer: webp, extension: "webp", contentType: "image/webp" };
    }
    let quoted = null;
    if (req.body.quotedId) {
      const q = await getMessageById(req.accountId, req.body.quotedId).catch(() => null);
      if (q?.conversationId === conversation.id) quoted = baileysQuoted(conversation, q);
    }

    const whatsappMessageId = await sendWhatsAppMedia(channelId, conversation.externalId, {
      buffer: waBuffer,
      mediaType,
      mimetype: req.file.mimetype,
      fileName: req.file.originalname,
      caption: req.body.caption || undefined,
      quoted
    });

    const mediaUrl = await uploadMedia({ accountId: req.accountId, ...store });

    const message = await addMessage({
      accountId: req.accountId,
      conversationId: conversation.id,
      direction: "out",
      author: "operator",
      text: req.body.caption || "",
      mediaUrl,
      mediaType,
      whatsappMessageId,
      senderName: req.userName,
      status: "sent",
      extra: mediaType === "document" ? { file: { name: Buffer.from(req.file.originalname || "arquivo", "latin1").toString("utf8").slice(0, 160), size: req.file.size } } : undefined
    });

    await updateConversation(req.accountId, conversation.id, conversation.isGroup ? { mode: "human" } : { mode: "human", status: "open", isNew: false, botNodeId: null, ...(conversation.assignedAgentId ? {} : { assignedAgentId: req.userId }) });
    res.json(message);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Pede ao WhatsApp mensagens mais antigas desta conversa (até 50 por vez)
router.post("/conversations/:id/load-older", async (req, res) => {
  try {
    const conversation = await getConversation(req.accountId, req.params.id);
    if (!(await assertConversationAccess(req, res, conversation))) return;
    if (conversation.platform !== "whatsapp") return res.status(400).json({ error: "Só funciona em conversas do WhatsApp." });
    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    const { data: oldest } = await whDb.from("messages").select("whatsapp_message_id, timestamp, direction")
      .eq("account_id", req.accountId).eq("conversation_id", conversation.id).not("whatsapp_message_id", "is", null)
      .order("timestamp", { ascending: true }).limit(1).maybeSingle();
    if (oldest && Date.now() - new Date(oldest.timestamp).getTime() > 90 * 86400000) return res.json({ ok: false, reason: "limit", message: "Já está carregado até 90 dias atrás." });
    await requestOlderMessages(channelId, conversation.externalId, oldest ? { whatsappMessageId: oldest.whatsapp_message_id, timestamp: oldest.timestamp, direction: oldest.direction } : null);
    res.json({ ok: true });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Envio de nota de voz gravada no navegador (webm/opus -> ogg/opus)
router.post("/conversations/:id/send-audio", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Nenhum áudio enviado." });

  const conversation = await getConversation(req.accountId, req.params.id);
  if (!(await assertConversationAccess(req, res, conversation))) return;

  if (conversation.platform !== "whatsapp") {
    return res.status(400).json({ error: "Nota de voz hoje só é suportada no WhatsApp." });
  }

  try {
    const { buffer: oggBuffer, seconds } = await convertToOggOpusDetailed(req.file.buffer);

    const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
    if (!channelId) return res.status(400).json({ error: "Nenhum dispositivo de WhatsApp conectado." });

    const whatsappMessageId = await sendWhatsAppMedia(channelId, conversation.externalId, {
      buffer: oggBuffer,
      mediaType: "audio",
      seconds
    });

    const mediaUrl = await uploadMedia({
      accountId: req.accountId,
      buffer: oggBuffer,
      extension: "ogg",
      contentType: "audio/ogg"
    });

    const message = await addMessage({
      accountId: req.accountId,
      conversationId: conversation.id,
      direction: "out",
      author: "operator",
      text: "",
      mediaUrl,
      mediaType: "audio",
      whatsappMessageId,
      senderName: req.userName
    });

    await updateConversation(req.accountId, conversation.id, conversation.isGroup ? { mode: "human" } : { mode: "human", status: "open", isNew: false, botNodeId: null, ...(conversation.assignedAgentId ? {} : { assignedAgentId: req.userId }) });
    res.json(message);
  } catch (err) {
    console.error("[Áudio] Falha ao converter/enviar nota de voz:", err);
    res.status(500).json({ error: "Falha ao processar o áudio: " + err.message });
  }
});

// ---------- Reações em mensagens ----------

router.post("/messages/:id/react", async (req, res) => {
  const { emoji } = req.body; // emoji (string) ou null/"" pra remover
  const message = await getMessage(req.accountId, req.params.id);
  if (!message) return res.status(404).json({ error: "Mensagem não encontrada" });

  const conversation = await getConversation(req.accountId, message.conversationId);
  if (!(await assertConversationAccess(req, res, conversation))) return;

  if (conversation.platform === "whatsapp" && message.whatsappMessageId) {
    try {
      const channelId = conversation.channelId || (await getPrimaryWhatsAppChannel(req.accountId));
      if (channelId) {
        await sendWhatsAppReaction(
          channelId,
          conversation.externalId,
          { id: message.whatsappMessageId, fromMe: message.direction === "out" },
          emoji
        );
      }
    } catch (err) {
      console.error("[Reação] Falha ao enviar pro WhatsApp:", err.message);
    }
  }

  const updated = await addReaction(req.accountId, message.id, emoji, "operator");
  res.json(updated);
});

// ---------- Respostas automáticas (palavra-chave -> resposta) ----------

router.get("/autoreplies", async (req, res) => {
  res.json(await listAutoReplies(req.accountId));
});

router.post("/autoreplies", requireOwner, async (req, res) => {
  const { keyword, response } = req.body;
  if (!keyword || !response) {
    return res.status(400).json({ error: "keyword e response são obrigatórios" });
  }
  res.json(await addAutoReply({ accountId: req.accountId, keyword, response }));
});

router.delete("/autoreplies/:id", requireOwner, async (req, res) => {
  await deleteAutoReply(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Mensagens agendadas ----------

router.get("/scheduled-messages", async (req, res) => {
  res.json(await listScheduledMessages(req.accountId));
});

async function saveUpload(req) {
  if (!req.file) return null;
  const name = req.file.originalname || "arquivo";
  const ext = (name.split(".").pop() || "bin").toLowerCase().slice(0, 8);
  const contentType = req.file.mimetype || "application/octet-stream";
  const url = await uploadMedia({ accountId: req.accountId, buffer: req.file.buffer, extension: ext, contentType });
  const mediaType = contentType.startsWith("image/") ? "image" : contentType.startsWith("video/") ? "video" : "document";
  return { url, mediaType, fileName: name };
}

router.post("/scheduled-messages", upload.single("file"), async (req, res) => {
  try {
    const b = req.body || {};
    const { conversationId, text, sendAt } = b;
    const recurrence = ["monthly", "interval"].includes(b.recurrence) ? b.recurrence : "none";
    const needsAttachment = b.needsAttachment === true || b.needsAttachment === "true";
    if (!conversationId || !sendAt || (!String(text || "").trim() && !req.file && !needsAttachment)) {
      return res.status(400).json({ error: "Escolha a conversa, a data/hora e escreva a mensagem (ou anexe um arquivo)." });
    }
    if (new Date(sendAt).getTime() <= Date.now()) {
      return res.status(400).json({ error: "A data/hora precisa ser no futuro." });
    }
    const conversation = await getConversation(req.accountId, conversationId);
    if (!(await assertConversationAccess(req, res, conversation))) return;
    const media = await saveUpload(req);
    const scheduled = await createScheduledMessage({
      accountId: req.accountId,
      conversationId,
      text: String(text || "").trim(),
      sendAt,
      createdBy: req.userName,
      createdById: req.userId,
      sign: b.sign === true || b.sign === "true",
      recurrence,
      recurDay: b.recurDay,
      recurEveryDays: b.recurEveryDays,
      needsAttachment: recurrence !== "none" && needsAttachment,
      mediaUrl: media?.url,
      mediaType: media?.mediaType,
      fileName: media?.fileName
    });
    res.status(201).json(scheduled);
  } catch (err) {
    res.status(500).json({ error: /column|recurrence|sign|needs_attachment/.test(err.message) ? "Rode a migration 021 no Supabase." : err.message });
  }
});

// "Enviar agora" numa mensagem que falhou
router.post("/scheduled-messages/:id/retry", async (req, res) => {
  const row = await getScheduledMessage(req.accountId, req.params.id);
  if (!row) return res.status(404).json({ error: "Agendamento não encontrado." });
  if (!(await assertConversationAccess(req, res, await getConversation(req.accountId, row.conversation_id)))) return;
  if (row.status !== "failed") return res.status(409).json({ error: "Esta mensagem não está com falha." });
  await updateScheduledRaw(row.id, { status: "pending", error: null, send_at: new Date().toISOString(), recurrence: "none" });
  kickScheduled();
  res.json({ ok: true });
});

// Anexa o arquivo do ciclo numa recorrente que estava esperando (ex.: boleto do mês) → libera o envio
router.post("/scheduled-messages/:id/attachment", upload.single("file"), async (req, res) => {
  try {
    const row = await getScheduledMessage(req.accountId, req.params.id);
    if (!row) return res.status(404).json({ error: "Agendamento não encontrado." });
    if (!req.file) return res.status(400).json({ error: "Envie o arquivo." });
    const media = await saveUpload(req);
    const sendAt = new Date(Math.max(Date.now(), new Date(row.send_at).getTime())).toISOString();
    await updateScheduledRaw(row.id, { media_url: media.url, media_type: media.mediaType, file_name: media.fileName, status: "pending", send_at: sendAt });
    await closeTasksForScheduled(row.id);
    res.json({ ok: true, sendAt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Tarefas ----------
// Colunas extras do quadro de tarefas (por empresa)
// Conversas/grupos silenciados pelo usuário (sem som, notificação nem push).
router.get("/muted", async (req, res) => {
  try { const { getIntegration } = await import("../integrations/store.js"); res.json((await getIntegration(req.accountId, `muted_${req.userId}`))?.config?.ids || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.put("/muted/:conversationId", async (req, res) => {
  try {
    const { getIntegration, saveIntegration } = await import("../integrations/store.js");
    const key = `muted_${req.userId}`;
    const ids = new Set((await getIntegration(req.accountId, key))?.config?.ids || []);
    if (req.body?.muted) ids.add(req.params.conversationId); else ids.delete(req.params.conversationId);
    await saveIntegration(req.accountId, key, { ids: [...ids].slice(-2000) });
    res.json([...ids]);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.get("/task-columns", async (req, res) => {
  try { const { getIntegration } = await import("../integrations/store.js"); res.json((await getIntegration(req.accountId, "task_columns"))?.config?.columns || []); }
  catch (err) { res.status(500).json({ error: err.message }); }
});
router.put("/task-columns", requireOwner, async (req, res) => {
  try {
    const { saveIntegration } = await import("../integrations/store.js");
    const cols = (Array.isArray(req.body?.columns) ? req.body.columns : []).slice(0, 12).map((c) => ({
      id: /^c_[a-z0-9]{3,16}$/.test(c.id) ? c.id : `c_${Math.random().toString(36).slice(2, 10)}`,
      name: String(c.name || "").trim().slice(0, 40), color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#5856d6"
    })).filter((c) => c.name);
    await saveIntegration(req.accountId, "task_columns", { columns: cols });
    res.json(cols);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.get("/tasks", async (req, res) => {
  try {
    const all = (req.role === "owner" || req.isSuperAdmin) && req.query.scope !== "mine";
    res.json(await listTasks(req.accountId, { userId: req.userId, all, archived: req.query.archived === "1" }));
  } catch (err) {
    res.status(500).json({ error: /tasks/.test(err.message) ? "Rode a migration 021 no Supabase." : err.message });
  }
});
router.post("/tasks", async (req, res) => {
  try {
    const b = req.body || {};
    if (!String(b.title || "").trim()) return res.status(400).json({ error: "Dê um título para a tarefa." });
    res.status(201).json(await createTask(req.accountId, { ...b, assigneeId: b.assigneeId || req.userId, createdById: req.userId, kind: "manual" }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
router.patch("/tasks/:id", async (req, res) => {
  try {
    const before = await getTask(req.accountId, req.params.id).catch(() => null);
    const t = await updateTask(req.accountId, req.params.id, req.body || {});
    // Concluiu (ou reabriu) a tarefa → atualiza o card do CRM ligado a ela
    if (before && (before.status === "done") !== (t.status === "done")) syncTaskToLead(req.accountId, t, t.status === "done", req.userName).catch(() => {});
    // Recorrente concluída: já nasce a próxima
    let next = null;
    if (before && before.status !== "done" && t.status === "done" && t.recurrence) next = await createNextRecurring(req.accountId, t).catch((e) => { console.error("[Tarefas] recorrência:", e.message); return null; });
    // Registro de atividade (quem moveu/concluiu)
    if (before && before.stage !== t.stage) {
      await pushTaskItem(req.accountId, t.id, "comments", { kind: "activity", by: req.userName, byId: req.userId, text: t.stage === "done" ? "concluiu a tarefa" : before.stage === "done" ? "reabriu a tarefa" : `moveu para outra coluna` }).catch(() => {});
    }
    const fresh = before && before.stage !== t.stage ? (await getTask(req.accountId, t.id).catch(() => null)) || t : t;
    res.json(next ? { ...fresh, nextTask: next } : fresh);
  } catch (err) {
    taskMigErr(res, err);
  }
});
const taskMigErr = (res, err) => res.status(500).json({ error: /migration 041/.test(err.message) ? err.message : /checklist|attachments|comments|stage|priority|labels|position/.test(err.message) ? "Rode a migration 034 no Supabase (tarefas em quadro)." : err.message });
// Etiquetas das tarefas: catálogo da empresa (nome + cor), reaproveitado em todas as tarefas
router.get("/task-labels", async (req, res) => {
  const { data } = await whDb.from("account_integrations").select("config").eq("account_id", req.accountId).eq("provider", "task_labels").maybeSingle();
  res.json(Array.isArray(data?.config?.labels) ? data.config.labels : []);
});
router.put("/task-labels", async (req, res) => {
  try {
    const labels = (Array.isArray(req.body?.labels) ? req.body.labels : []).slice(0, 60)
      .map((l) => ({ id: String(l.id || `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`).slice(0, 40), text: String(l.text || "").trim().slice(0, 30), color: /^#[0-9a-f]{6}$/i.test(l.color || "") ? l.color : "#0071e3" }))
      .filter((l) => l.text);
    const { error } = await whDb.from("account_integrations").upsert({ account_id: req.accountId, provider: "task_labels", config: { labels }, status: "connected", updated_at: new Date().toISOString() }, { onConflict: "account_id,provider" });
    if (error) throw error;
    res.json(labels);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post("/tasks/:id/comments", async (req, res) => {
  try {
    const text = String(req.body?.text || "").trim().slice(0, 2000);
    if (!text) return res.status(400).json({ error: "Escreva o comentário." });
    const t = await pushTaskItem(req.accountId, req.params.id, "comments", { text, by: req.userName || null, byId: req.userId });
    if (!t) return res.status(404).json({ error: "Tarefa não encontrada." });
    res.status(201).json(t);
  } catch (err) { taskMigErr(res, err); }
});
router.delete("/tasks/:id/comments/:itemId", async (req, res) => {
  try {
    const { task } = await removeTaskItem(req.accountId, req.params.id, "comments", req.params.itemId);
    if (!task) return res.status(404).json({ error: "Tarefa não encontrada." });
    res.json(task);
  } catch (err) { taskMigErr(res, err); }
});
router.post("/tasks/:id/files", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Envie um arquivo." });
    const cur = await getTask(req.accountId, req.params.id);
    if (!cur) return res.status(404).json({ error: "Tarefa não encontrada." });
    if ((cur.attachments || []).length >= 30) return res.status(400).json({ error: "Máximo de 30 anexos por tarefa." });
    const name = Buffer.from(req.file.originalname || "arquivo", "latin1").toString("utf8").slice(0, 120);
    const ext = (name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
    const url = await uploadCrmFile({ accountId: req.accountId, buffer: req.file.buffer, extension: ext, contentType: req.file.mimetype || "application/octet-stream" });
    res.status(201).json(await pushTaskItem(req.accountId, req.params.id, "attachments", { name, url, size: req.file.size, type: req.file.mimetype || null, by: req.userName || null }));
  } catch (err) { taskMigErr(res, err); }
});
router.delete("/tasks/:id/files/:itemId", async (req, res) => {
  try {
    const { task, removed } = await removeTaskItem(req.accountId, req.params.id, "attachments", req.params.itemId);
    if (!task) return res.status(404).json({ error: "Tarefa não encontrada." });
    if (removed?.url) removeCrmFile(removed.url).catch(() => {});
    res.json(task);
  } catch (err) { taskMigErr(res, err); }
});
router.delete("/tasks/:id", async (req, res) => {
  try {
    await deleteTask(req.accountId, req.params.id);
    res.sendStatus(204);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/scheduled-messages/:id", async (req, res) => {
  await cancelScheduledMessage(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Fluxo do bot (construtor de árvore de decisão, em JSON) ----------

// ---------- Fluxos (construtor em canvas) ----------

const STARTER_GRAPH = () => ({
  nodes: [
    { id: "start", type: "trigger", x: 80, y: 220, data: {} },
    {
      id: "boas-vindas",
      type: "options",
      x: 380,
      y: 160,
      data: {
        text: "Olá! 👋 Seja bem-vindo(a). Como podemos ajudar?",
        options: [
          { id: "op1", label: "Comercial" },
          { id: "op2", label: "Financeiro" },
          { id: "op3", label: "Falar com atendente" }
        ],
        invalidText: "Não entendi. Responda com o número da opção:",
        maxRetries: 2
      }
    },
    { id: "transferir", type: "action", x: 760, y: 220, data: { action: "transfer", text: "Só um momento, já vou te passar para nossa equipe! 😊" } }
  ],
  edges: [
    { id: "e1", from: "start", port: "out", to: "boas-vindas" },
    { id: "e2", from: "boas-vindas", port: "op1", to: "transferir" },
    { id: "e3", from: "boas-vindas", port: "op2", to: "transferir" },
    { id: "e4", from: "boas-vindas", port: "op3", to: "transferir" }
  ]
});

function validateGraph(graph) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return "Fluxo inválido.";
  if (graph.nodes.filter((n) => n.type === "trigger").length !== 1) return "O fluxo precisa ter exatamente 1 bloco de início.";
  if (graph.nodes.length > 300) return "Fluxo grande demais (máx. 300 blocos).";
  return null;
}

router.get("/flows", async (req, res) => {
  try {
    res.json(await listFlows(req.accountId));
  } catch (err) {
    res.status(500).json({ error: /flows/.test(err.message) ? "Rode o arquivo migration_014_fluxos.sql no Supabase." : err.message });
  }
});

router.post("/flows", requireOwner, async (req, res) => {
  const name = String(req.body?.name || "").trim() || "Novo fluxo";
  try {
    const source = req.body?.duplicateFrom ? await getFlow(req.accountId, req.body.duplicateFrom) : null;
    res.status(201).json(
      await createFlow(req.accountId, { name, description: req.body?.description, graph: source ? source.graph : STARTER_GRAPH() })
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/flows/:id", async (req, res) => {
  const flow = await getFlow(req.accountId, req.params.id);
  if (!flow) return res.status(404).json({ error: "Fluxo não encontrado." });
  const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
  const stats = await getFlowStats(req.accountId, flow.id, days).catch(() => ({}));
  res.json({ ...flow, stats });
});

router.put("/flows/:id", requireOwner, async (req, res) => {
  const { name, description, graph } = req.body || {};
  if (graph) {
    const problem = validateGraph(graph);
    if (problem) return res.status(400).json({ error: problem });
  }
  const flow = await updateFlow(req.accountId, req.params.id, { name, description, graph });
  if (!flow) return res.status(404).json({ error: "Fluxo não encontrado." });
  res.json(flow);
});

router.post("/flows/:id/active", requireOwner, async (req, res) => {
  try {
    res.json(await setFlowActive(req.accountId, req.params.id, !!req.body?.active));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/flows/:id", requireOwner, async (req, res) => {
  await deleteFlow(req.accountId, req.params.id);
  res.sendStatus(204);
});

// Testar o fluxo: simula uma conversa sem enviar nada para ninguém.
router.post("/flows/:id/simulate", async (req, res) => {
  const saved = await getFlow(req.accountId, req.params.id);
  if (!saved) return res.status(404).json({ error: "Fluxo não encontrado." });
  const graph = req.body?.graph || saved.graph;
  const problem = validateGraph(graph);
  if (problem) return res.status(400).json({ error: problem });
  const state = req.body?.state || {};
  const fake = {
    id: "simulacao",
    name: "Cliente teste",
    externalId: "5584999990000@s.whatsapp.net",
    botNodeId: state.botNodeId || null,
    flowVars: state.flowVars || {}
  };
  try {
    const r = await runGraph({ accountId: req.accountId, conversation: fake, flow: { ...saved, graph }, text: req.body?.text || "", dryRun: true });
    res.json({ messages: r.log, state: { botNodeId: r.state.botNodeId || null, flowVars: r.state.flowVars || {} }, ended: !r.state.botNodeId });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/bot-flow", async (req, res) => {
  const flow = await getBotFlow(req.accountId);
  res.json({ flow });
});

router.post("/bot-flow", requireOwner, async (req, res) => {
  const { flow } = req.body;
  if (!flow || typeof flow !== "object" || !flow.startNodeId || !flow.nodes || typeof flow.nodes !== "object") {
    return res.status(400).json({ error: "Fluxo inválido: faltam 'startNodeId' e/ou 'nodes'." });
  }
  if (!flow.nodes[flow.startNodeId]) {
    return res.status(400).json({ error: "O nó inicial escolhido não existe no fluxo." });
  }
  const saved = await saveBotFlow(req.accountId, flow);
  res.json({ flow: saved });
});

// ---------- Etiquetas (cadastro) ----------

router.get("/labels", async (req, res) => {
  res.json(await listLabels(req.accountId));
});

router.post("/labels", async (req, res) => {
  const { title, color } = req.body;
  if (!title) return res.status(400).json({ error: "Dê um nome para a etiqueta." });
  try {
    res.json(await createLabel({ accountId: req.accountId, title, color }));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.patch("/labels/:id", requireOwner, async (req, res) => {
  try {
    res.json(await updateLabel(req.accountId, req.params.id, req.body || {}));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get("/account/tabs", async (req, res) => {
  try {
    res.json(await getAccountTabs(req.accountId));
  } catch {
    res.json({ enabledTabs: null, agentTabs: null });
  }
});

router.put("/account/agent-tabs", requireOwner, async (req, res) => {
  try {
    invalidateTabs(req.accountId);
    res.json({ agentTabs: await setAgentTabs(req.accountId, req.body?.tabs) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/pipeline/stages", async (req, res) => {
  try {
    res.json({ stages: await getPipelineStages(req.accountId) });
  } catch {
    res.json({ stages: null });
  }
});

router.put("/pipeline/stages", requireOwner, async (req, res) => {
  try {
    res.json({ stages: await savePipelineStages(req.accountId, req.body?.stages) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete("/labels/:id", requireOwner, async (req, res) => {
  await deleteLabel(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Respostas prontas do atendente (canned responses) ----------

const isMgr = (req) => req.role === "owner" || req.isSuperAdmin;
const scopeFromBody = (b) => (b.scope ? String(b.scope) : b.personal === undefined ? null : b.personal ? "personal" : "team");

// Anexo de mensagem rápida: guardado à parte (integração "canned_attachments"), sem mexer no banco.
const cannedAtt = async (accountId) => (await getIntegration(accountId, "canned_attachments").catch(() => null))?.config || {};
router.post("/canned-responses/:id/attachment", upload.single("file"), async (req, res) => {
  try {
    const c = await getCannedResponse(req.accountId, req.params.id);
    if (!c) return res.status(404).json({ error: "Mensagem não encontrada" });
    const att = await saveUpload(req);
    if (!att) return res.status(400).json({ error: "Nenhum arquivo enviado." });
    const all = await cannedAtt(req.accountId);
    all[c.id] = { ...att, contentType: req.file.mimetype || "application/octet-stream" };
    await saveIntegration(req.accountId, "canned_attachments", all);
    res.json(all[c.id]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete("/canned-responses/:id/attachment", async (req, res) => {
  try { const all = await cannedAtt(req.accountId); delete all[req.params.id]; await saveIntegration(req.accountId, "canned_attachments", all); res.sendStatus(204); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get("/canned-responses", async (req, res) => {
  try { const list = await listCannedResponses(req.accountId, req.userId, isMgr(req) && req.query.all === "1", { isManager: isMgr(req) }); const att = await cannedAtt(req.accountId); res.json(list.map((c) => (att[c.id] ? { ...c, attachment: att[c.id] } : c))); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

router.post("/canned-responses", async (req, res) => {
  const { shortCode, content } = req.body;
  if (!shortCode || !content) return res.status(400).json({ error: "Preencha o atalho e a mensagem." });
  const scope = scopeFromBody(req.body) || "team";
  if (scope === "department" && !req.body.departmentId) return res.status(400).json({ error: "Escolha o setor." });
  try {
    res.json(await createCannedResponse({ accountId: req.accountId, shortCode, content, scope, departmentId: req.body.departmentId, ownerId: scope === "personal" ? req.userId : null, createdBy: req.userId }));
  } catch (err) {
    res.status(400).json({ error: /department_id|created_by/.test(err.message) ? "Falta atualizar o banco (migration 045)." : /duplicate|unique/i.test(err.message) ? "Já existe uma mensagem com esse atalho." : err.message });
  }
});

router.patch("/canned-responses/:id", async (req, res) => {
  const c = await getCannedResponse(req.accountId, req.params.id);
  if (!c) return res.status(404).json({ error: "Mensagem não encontrada" });
  // Pessoal de outra pessoa: só o gestor mexe. Equipe/setor: qualquer um edita o texto.
  if (c.personal && c.ownerId !== req.userId && !isMgr(req)) return res.status(403).json({ error: "Esta mensagem é de outra pessoa." });
  const scope = scopeFromBody(req.body);
  if (scope === "department" && !req.body.departmentId) return res.status(400).json({ error: "Escolha o setor." });
  // Tirar da equipe/setor e tornar pessoal de alguém: só o gestor ou quem criou
  if (scope === "personal" && !c.personal && !isMgr(req) && c.createdBy !== req.userId) return res.status(403).json({ error: "Só o gestor pode tirar esta mensagem da equipe." });
  try {
    res.json(await updateCannedResponse(req.accountId, req.params.id, { shortCode: req.body.shortCode, content: req.body.content, scope: scope || undefined, departmentId: req.body.departmentId }, c.ownerId || req.userId));
  } catch (err) { res.status(400).json({ error: /department_id/.test(err.message) ? "Falta atualizar o banco (migration 045)." : err.message }); }
});

router.delete("/canned-responses/:id", async (req, res) => {
  const c = await getCannedResponse(req.accountId, req.params.id);
  if (!c) return res.sendStatus(204);
  const ok = c.personal ? c.ownerId === req.userId || isMgr(req) : isMgr(req) || c.createdBy === req.userId;
  if (!ok) return res.status(403).json({ error: "Você não pode apagar esta mensagem." });
  await deleteCannedResponse(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Negócios (funil de vendas / kanban) ----------

router.get("/deals", async (req, res) => {
  res.json(await listDeals(req.accountId));
});

router.post("/deals", async (req, res) => {
  const { conversationId, title, value, stage, ownerId } = req.body;
  if (!title) return res.status(400).json({ error: "title é obrigatório" });
  res.json(
    await createDeal({ accountId: req.accountId, conversationId, title, value, stage, ownerId })
  );
});

router.post("/deals/:id", async (req, res) => {
  const { title, value, stage, ownerId, lostReason } = req.body;
  const patch = {};
  if (title !== undefined) patch.title = title;
  if (value !== undefined) patch.value = value;
  if (stage !== undefined) patch.stage = stage;
  if (ownerId !== undefined) patch.ownerId = ownerId;
  if (lostReason !== undefined) patch.lostReason = lostReason;
  res.json(await updateDeal(req.accountId, req.params.id, patch));
});

router.delete("/deals/:id", async (req, res) => {
  await deleteDeal(req.accountId, req.params.id);
  res.sendStatus(204);
});

// ---------- Histórico de um negócio (painel lateral do Kanban) ----------

router.get("/deals/:id/activities", async (req, res) => {
  res.json(await listDealActivities(req.accountId, req.params.id));
});

router.post("/deals/:id/activities", async (req, res) => {
  const { description } = req.body;
  if (!description || !description.trim()) {
    return res.status(400).json({ error: "description é obrigatório" });
  }
  const activity = await addDealActivity({
    accountId: req.accountId,
    dealId: req.params.id,
    type: "note",
    description: description.trim(),
    createdBy: req.userName
  });
  res.status(201).json(activity);
});

// ---------- Estatísticas ----------

router.get("/stats/overview", async (req, res) => {
  const { dateFrom, dateTo, departmentId, agentId, channelId } = req.query;
  const stats = await getOverviewStats(req.accountId, {
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    departmentId: departmentId || undefined,
    agentId: agentId || undefined,
    channelId: channelId || undefined
  });
  res.json(stats);
});

export default router;
