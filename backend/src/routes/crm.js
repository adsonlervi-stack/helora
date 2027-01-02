import { isPilot } from "../pilot.js";
import { Router } from "express";
import { supabase } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";
import { enforceTabs } from "../governance.js";
import { createGoogleEvent, deleteGoogleEvent, googleBusy } from "../google.js";
import { emitEvent } from "../webhooks.js";
import multer from "multer";
import { randomUUID } from "crypto";
import { uploadCrmFile, removeCrmFile, uploadMedia } from "../storage.js";
import { TEMPLATES, cleanFields, cleanCustom } from "../crmTemplates.js";
import { RAMOS } from "../insuranceLists.js";
import { createZip } from "../zip.js";
import { getPrimaryWhatsAppChannel, findOrCreateConversation, updateConversation, addMessage } from "../config/db.js";
import { sendTextToConversation, sendMediaUrlToConversation } from "../messaging.js";
import { getIntegration, saveIntegration } from "../integrations/store.js";
import { resolveWhatsAppNumber } from "../whatsapp/baileysClient.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

/**
 * CRM (prospecção e qualificação), separado do Pipeline de atendimento.
 * Funis com colunas próprias, leads, tags, produtos/serviços e agenda.
 */
const router = Router();
router.use(requireAuth);
router.use(enforceTabs);

const isManager = (req) => req.role === "owner" || req.isSuperAdmin;
const fail = (res, err) => {
  const msg = err?.message || String(err);
  res.status(500).json({ error: /history|outcome|lost_reason|expected_close/.test(msg) ? "Rode a migration 035 no Supabase." : /crm_/.test(msg) && /does not exist|schema cache/.test(msg) ? (/custom|fields|template/.test(msg) ? "Rode a migration 031 no Supabase." : /attachments|checklist/.test(msg) ? "Rode a migration 030 no Supabase." : "Rode a migration 022 (CRM) no Supabase.") : msg });
};
const DEFAULT_STAGES = [
  { id: "novos", name: "Leads novos", color: "#0a84ff" },
  { id: "qualificacao", name: "Qualificação", color: "#bf5af2" },
  { id: "reuniao", name: "Reunião agendada", color: "#ff9f0a" },
  { id: "proposta", name: "Proposta", color: "#ffcc00" },
  { id: "ganho", name: "Ganho", color: "#30d158" },
  { id: "perdido", name: "Perdido", color: "#ff453a" }
];
const onlyDigits = (v) => String(v || "").replace(/\D/g, "");
// Telefone sempre com +55: quem digita só DDD + número ganha o 55 na frente
const br55 = (v) => { const d = onlyDigits(v); return d.length === 10 || d.length === 11 ? `55${d}` : d; };
// "1.500,00", "1500.5", 1500 → número
const money = (v) => { if (typeof v === "number") return v; const t = String(v ?? "").replace(/[^\d,.-]/g, ""); return Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t) || 0; };

// ---------------------------------------------------------------- Automações por coluna
// Rodam quando um lead ENTRA na coluna: mensagem no WhatsApp, tarefa, follow-up na agenda, trocar responsável.
const AUTO_TYPES = ["message", "task", "followup", "owner"];
function cleanAutomations(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((a) => AUTO_TYPES.includes(a?.type)).slice(0, 10).map((a) => ({
    id: String(a.id || randomUUID()).slice(0, 40), type: a.type, active: a.active !== false,
    text: a.text ? String(a.text).slice(0, 2000) : undefined, title: a.title ? String(a.title).slice(0, 160) : undefined,
    days: a.days != null ? Math.min(365, Math.max(0, parseInt(a.days, 10) || 0)) : undefined,
    departmentId: a.departmentId || undefined, ownerId: a.ownerId || undefined
  }));
}
const CAD_KINDS = ["call", "whats", "email", "task", "meeting"];
function cleanCadence(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 30).map((c) => ({
    id: String(c.id || randomUUID()).slice(0, 40),
    kind: CAD_KINDS.includes(c.kind) ? c.kind : "task",
    after: Math.min(60 * 24 * 365, Math.max(0, parseInt(c.after, 10) || 0)),
    title: String(c.title || "").slice(0, 120),
    text: String(c.text || "").slice(0, 4000)
  })).filter((c) => c.title).sort((a, b) => a.after - b.after);
}
const fmtVal = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v).split("-").reverse().join("/") : String(v ?? ""));
const fill = (t, lead) => String(t || "")
  .replace(/\{nome\}/g, String(lead.name || "").split(" ")[0]).replace(/\{nome_completo\}/g, lead.name || "").replace(/\{empresa\}/g, lead.company || "")
  .replace(/\{telefone\}/g, lead.phone ? `+${lead.phone}` : "").replace(/\{email\}/g, lead.email || "").replace(/\{origem\}/g, lead.source || "")
  .replace(/\{([a-z0-9_]+)\}/g, (m, k) => (lead.custom && lead.custom[k] != null ? fmtVal(lead.custom[k]) : m));

/** Abre (ou reaproveita) a conversa de WhatsApp do lead e devolve a conversa. */
export async function leadConversation(accountId, lead, { departmentId, agentId, channelId: chosen } = {}) {
  // Card já ligado a uma conversa (ex.: veio da API pelo número da Benvir): usa ela, no mesmo número
  if (lead.conversation_id && !chosen) {
    const { getConversation } = await import("../config/db.js");
    const linked = await getConversation(accountId, lead.conversation_id).catch(() => null);
    if (linked) return updateConversation(accountId, linked.id, { status: "open", mode: "human", isNew: false, ...(agentId ? { assignedAgentId: agentId } : {}), ...(departmentId ? { departmentId } : {}) });
  }
  const phone = onlyDigits(lead.phone);
  if (phone.length < 10) throw new Error("O lead não tem WhatsApp válido.");
  const channelId = chosen || (await getPrimaryWhatsAppChannel(accountId));
  if (!channelId) throw new Error("Nenhum WhatsApp conectado nesta empresa.");
  const jid = await resolveWhatsAppNumber(channelId, phone);
  let conv = await findOrCreateConversation({ accountId, platform: "whatsapp", externalId: jid, phone: jid.split("@")[0], name: lead.name || phone, channelId });
  conv = await updateConversation(accountId, conv.id, { status: "open", mode: "human", isNew: false, ...(agentId ? { assignedAgentId: agentId } : {}), ...(departmentId ? { departmentId } : {}) });
  if (lead.conversation_id !== conv.id) await supabase.from("crm_leads").update({ conversation_id: conv.id }).eq("id", lead.id);
  return conv;
}

/** Etapa em que o card deve ficar pela data de agendamento do funil (null = não muda). Datas "AAAA-MM-DD" comparam como texto. */
export function scheduledStage(pipe, lead, today, { fresh = false } = {}) {
  const f = (pipe?.fields || []).find((x) => x.type === "date" && x.schedule);
  const has = (id) => (pipe?.stages || []).some((s) => s.id === id);
  if (!f || !has(f.schedule.wait) || !has(f.schedule.ready) || lead.outcome) return null;
  const when = String((lead.custom || {})[f.id] || "").slice(0, 10);
  const valid = /^20\d{2}-\d{2}-\d{2}$/.test(when); // ano ainda sendo digitado (0202-…) não conta
  if (fresh && valid && when > today && lead.stage !== f.schedule.wait) return f.schedule.wait;
  if (lead.stage === f.schedule.wait && (valid ? when <= today : fresh && !when)) return f.schedule.ready;
  return null;
}
const todayBR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
/** Aplica o agendamento no card (muda a etapa e registra no histórico). Devolve true se mudou. */
export async function applySchedule(pipe, lead, { fresh = false, by = "Agendamento" } = {}) {
  if (!pipe && lead.pipeline_id) ({ data: pipe } = await supabase.from("crm_pipelines").select("id, stages, fields").eq("id", lead.pipeline_id).maybeSingle());
  const to = scheduledStage(pipe, lead, todayBR(), { fresh });
  if (!to) return false;
  const from = lead.stage, now = new Date().toISOString();
  // só muda se o card ainda estiver onde estava (ninguém mexeu nele nesse meio-tempo)
  const { data } = await supabase.from("crm_leads").update({ stage: to, stage_changed_at: now }).eq("id", lead.id).eq("stage", from).select("id");
  if (!data?.length) return false;
  lead.stage = to; lead.stage_changed_at = now;
  await pushHistory(lead.id, [{ type: "stage", from, to, fromPipeline: lead.pipeline_id, toPipeline: lead.pipeline_id, by }]);
  return true;
}

export async function runStageAutomations(accountId, lead, byName, opts = {}) {
  if (opts.created) await applySchedule(null, lead, { fresh: true }).catch((e) => console.warn("[CRM] agendamento:", e.message));
  // Automações de processo do funil (quando → se → então)
  if ((opts.depth || 0) <= 3) runPipelineAutomations(accountId, lead, { type: opts.created ? "created" : "moved", stageId: lead.stage }, byName, opts.depth || 0).catch((e) => console.warn("[CRM] regras:", e.message));
  try {
    const { data: pipe } = await supabase.from("crm_pipelines").select("stages").eq("id", lead.pipeline_id).maybeSingle();
    const stage = (pipe?.stages || []).find((s) => s.id === lead.stage);
    // Cadência da etapa: cria as atividades com prazo (5º minuto, 1º dia…)
    if (stage?.cadence?.length) {
      const now = Date.now();
      const { data: open } = await supabase.from("crm_events").select("title").eq("lead_id", lead.id).eq("done", false).like("kind", "cad_%");
      const have = new Set((open || []).map((e) => e.title));
      const rows = stage.cadence.filter((c) => !have.has(fill(c.title, lead))).map((c) => ({
        account_id: accountId, lead_id: lead.id, title: fill(c.title, lead), kind: `cad_${c.kind}`,
        starts_at: new Date(now + c.after * 60000).toISOString(), notes: c.text || null, owner_id: lead.owner_id || null
      }));
      if (rows.length) await supabase.from("crm_events").insert(rows);
    }
    for (const a of (stage?.automations || []).filter((x) => x.active !== false)) {
      try {
        if (a.type === "owner" && a.ownerId) {
          await supabase.from("crm_leads").update({ owner_id: a.ownerId }).eq("id", lead.id);
          lead.owner_id = a.ownerId;
        } else if (a.type === "message" && a.text) {
          const conv = await leadConversation(accountId, lead, { departmentId: a.departmentId, agentId: lead.owner_id });
          await sendTextToConversation(accountId, conv, fill(a.text, lead), { senderName: byName || null, sign: false });
        } else if (a.type === "task") {
          await supabase.from("crm_events").insert({ account_id: accountId, lead_id: lead.id, kind: "tarefa", title: fill(a.title || `Falar com {nome_completo}`, lead).slice(0, 120),
            starts_at: new Date(Date.now() + (a.days ?? 1) * 86400000).toISOString(), owner_id: lead.owner_id || null });
        } else if (a.type === "followup") {
          const at = new Date(Date.now() + (a.days ?? 2) * 86400000);
          at.setHours(10, 0, 0, 0);
          await supabase.from("crm_events").insert({ account_id: accountId, lead_id: lead.id, title: fill(a.title || "Follow-up {nome}", lead), kind: "followup", starts_at: at.toISOString(), owner_id: lead.owner_id || null });
        }
      } catch (e) {
        console.warn("[CRM] automação falhou:", a.type, e.message);
      }
    }
  } catch (e) {
    console.warn("[CRM] automações:", e.message);
  }
}


// ---------------------------------------------------------------- Automações de processo (estilo Pipefy)
// Regra: { id, name, active, trigger:{ type, stageId?, fieldId?, value?, days? }, conditions:[{ fieldId, op, value }], actions:[...] }
const RULE_TRIGGERS = ["created", "moved", "won", "lost", "field", "idle", "date", "client"];
const RULE_ACTIONS = ["move", "message", "task", "followup", "owner", "tag", "field", "archive", "snooze", "copy", "email", "notify"];
export function cleanRules(list) {
  if (!Array.isArray(list)) return [];
  const str = (v, n = 200) => (v == null || v === "" ? undefined : String(v).slice(0, n));
  const num = (v, min = 0, max = 365) => (v == null || v === "" ? undefined : Math.min(max, Math.max(min, parseInt(v, 10) || 0)));
  return list.slice(0, 40).filter((r) => RULE_TRIGGERS.includes(r?.trigger?.type)).map((r) => ({
    id: String(r.id || randomUUID()).slice(0, 40), name: str(r.name, 80) || "Automação", active: r.active !== false,
    trigger: { type: r.trigger.type, stageId: str(r.trigger.stageId, 40), fieldId: str(r.trigger.fieldId, 40), value: str(r.trigger.value, 200), days: num(r.trigger.days, -365, 365) },
    conditions: (Array.isArray(r.conditions) ? r.conditions : []).slice(0, 6).filter((c) => c?.fieldId).map((c) => ({ fieldId: str(c.fieldId, 40), op: ["eq", "neq", "filled", "empty"].includes(c.op) ? c.op : "eq", value: str(c.value, 200) })),
    actions: (Array.isArray(r.actions) ? r.actions : []).slice(0, 8).filter((a) => RULE_ACTIONS.includes(a?.type)).map((a) => ({
      type: a.type, stageId: str(a.stageId, 40), text: str(a.text, 2000), title: str(a.title, 160), days: num(a.days, 0, 730),
      ownerId: str(a.ownerId, 40), tagId: str(a.tagId, 40), fieldId: str(a.fieldId, 40), value: str(a.value, 500),
      departmentId: str(a.departmentId, 40), pipelineId: str(a.pipelineId, 40), kind: str(a.kind, 20),
      conversationId: str(a.conversationId, 40), phone: str(a.phone, 200)
    }))
  }));
}
const leadFieldValue = (lead, fieldId) => {
  if (fieldId === "__owner") return lead.owner_id || "";
  if (fieldId === "__outcome") return lead.outcome || "";
  return (lead.custom || {})[fieldId] ?? "";
};
function ruleConditionsOk(rule, lead) {
  return (rule.conditions || []).every((c) => {
    const v = String(leadFieldValue(lead, c.fieldId) ?? "").trim();
    if (c.op === "filled") return !!v;
    if (c.op === "empty") return !v;
    if (c.op === "neq") return v.toLowerCase() !== String(c.value || "").trim().toLowerCase();
    return v.toLowerCase() === String(c.value || "").trim().toLowerCase();
  });
}
// Resumo do card para avisar a equipe: funil, etapa, contato, campos e link para chamar
async function leadSummary(accountId, pipe, lead, rule) {
  const stage = (pipe.stages || []).find((x) => x.id === lead.stage)?.name;
  const phone = String(lead.phone || "").replace(/\D/g, "");
  const fields = Object.entries(lead.custom || {}).filter(([, v]) => v !== "" && v != null)
    .map(([k, v]) => `*${(pipe.fields || []).find((x) => x.id === k)?.label || k}:* ${Array.isArray(v) ? v.join(", ") : v}`).slice(0, 12);
  let owner = null;
  if (lead.owner_id) { const { data } = await supabase.from("profiles").select("name").eq("id", lead.owner_id).maybeSingle(); owner = data?.name || null; }
  return [
    `*Novo card no CRM* · ${pipe.name}${stage ? ` › ${stage}` : ""}`, "",
    `*Nome:* ${lead.name || "—"}`,
    phone && `*WhatsApp:* +${phone}`, lead.email && `*E-mail:* ${lead.email}`, lead.company && `*Empresa:* ${lead.company}`,
    lead.value && `*Valor:* R$ ${Number(lead.value).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
    lead.source && `*Origem:* ${lead.source}`, owner && `*Responsável:* ${owner}`,
    ...fields, lead.notes && `*Observações:* ${String(lead.notes).slice(0, 500)}`,
    phone && "", phone && `Chamar: https://wa.me/${phone}`
  ].filter((x) => x !== null && x !== undefined && x !== false && x !== 0).join("\n").slice(0, 3500);
}
async function runRuleActions(accountId, pipe, rule, lead, byName, depth) {
  for (const a of rule.actions || []) {
    try {
      if (a.type === "move" && a.stageId && a.stageId !== lead.stage && (pipe.stages || []).some((s) => s.id === a.stageId)) {
        const prev = lead.stage;
        const now = new Date().toISOString();
        const st = (pipe.stages || []).find((s) => s.id === a.stageId);
        const outcome = WON_RE.test(st?.name || "") ? "won" : LOST_RE.test(st?.name || "") ? "lost" : null;
        const patch = { stage: a.stageId, stage_changed_at: now, ...(outcome !== (lead.outcome || null) ? { outcome, outcome_at: outcome ? now : null } : {}) };
        await supabase.from("crm_leads").update(patch).eq("id", lead.id);
        Object.assign(lead, patch);
        await pushHistory(lead.id, [{ type: "stage", from: prev, to: a.stageId, fromPipeline: lead.pipeline_id, toPipeline: lead.pipeline_id, by: `Automação: ${rule.name}` }]);
        if (depth < 3) {
          await runStageAutomations(accountId, lead, byName, { depth: depth + 1 }).catch(() => {});
          if (outcome) await runPipelineAutomations(accountId, lead, { type: outcome }, byName, depth + 1);
        }
      } else if (a.type === "message" && a.text) {
        const conv = await leadConversation(accountId, lead, { departmentId: a.departmentId, agentId: lead.owner_id });
        await sendTextToConversation(accountId, conv, fill(a.text, lead), { senderName: null, sign: false });
        await pushHistory(lead.id, [{ type: "whats", text: fill(a.text, lead), by: `Automação: ${rule.name}` }]);
      } else if (a.type === "notify" && (a.conversationId || a.phone)) {
        // "Avisar a equipe": manda o resumo do card num grupo e/ou números da empresa (não vai para o cliente)
        const text = a.text ? fill(a.text, lead) : await leadSummary(accountId, pipe, lead, rule);
        if (a.conversationId) {
          const { getConversation } = await import("../config/db.js");
          const conv = await getConversation(accountId, a.conversationId);
          if (conv) await sendTextToConversation(accountId, conv, text, { senderName: null, sign: false });
        }
        for (const raw of String(a.phone || "").split(/[,;\s]+/)) {
          let n = raw.replace(/\D/g, ""); if (!n) continue; if (n.length === 10 || n.length === 11) n = `55${n}`;
          const { getPrimaryWhatsAppChannel } = await import("../config/db.js");
          const { sendWhatsAppMessage } = await import("../whatsapp/baileysClient.js");
          const ch = await getPrimaryWhatsAppChannel(accountId);
          if (ch) await sendWhatsAppMessage(ch, `${n}@s.whatsapp.net`, text).catch((e) => console.warn("[Automação] aviso:", e.message));
        }
        await pushHistory(lead.id, [{ type: "note", text: "Equipe avisada no WhatsApp", by: `Automação: ${rule.name}` }]);
      } else if (a.type === "task") {
        // "Agendar atividade": cai nas Atividades do CRM (Ligação, WhatsApp, Visita…)
        const at = new Date(Date.now() + (a.days ?? 1) * 86400000); if ((a.days ?? 1) > 0) at.setHours(9, 0, 0, 0);
        await supabase.from("crm_events").insert({ account_id: accountId, lead_id: lead.id, kind: a.kind || "tarefa", title: fill(a.title || "Falar com {nome_completo}", lead).slice(0, 120),
          starts_at: at.toISOString(), owner_id: (a.ownerId && a.ownerId !== "owner" ? a.ownerId : lead.owner_id) || null, notes: `Automação: ${rule.name}` });
      } else if (a.type === "email") {
        if (!lead.email) { await pushHistory(lead.id, [{ type: "note", text: `✉️ E-mail automático não enviado: o card não tem e-mail. (${rule.name})` }]); continue; }
        const { sendCompanyMail } = await import("../integrations/mail.js");
        await sendCompanyMail(accountId, { to: lead.email, subject: fill(a.title || "Olá, {nome}", lead), text: fill(a.text || "", lead) });
        await pushHistory(lead.id, [{ type: "note", text: `✉️ E-mail enviado para ${lead.email}: ${fill(a.title || "", lead)}`, by: `Automação: ${rule.name}` }]);
      } else if (a.type === "followup") {
        const at = new Date(Date.now() + (a.days ?? 2) * 86400000); at.setHours(10, 0, 0, 0);
        await supabase.from("crm_events").insert({ account_id: accountId, lead_id: lead.id, title: fill(a.title || "Follow-up {nome}", lead), kind: "followup", starts_at: at.toISOString(), owner_id: lead.owner_id || null });
      } else if (a.type === "owner" && a.ownerId) {
        await supabase.from("crm_leads").update({ owner_id: a.ownerId }).eq("id", lead.id);
        lead.owner_id = a.ownerId;
        await pushHistory(lead.id, [{ type: "owner", to: a.ownerId, by: `Automação: ${rule.name}` }]);
      } else if (a.type === "tag" && a.tagId) {
        const tags = [...new Set([...(lead.tag_ids || []), a.tagId])];
        await supabase.from("crm_leads").update({ tag_ids: tags }).eq("id", lead.id);
        lead.tag_ids = tags;
      } else if (a.type === "field" && a.fieldId) {
        const custom = { ...(lead.custom || {}), [a.fieldId]: fill(a.value || "", lead) };
        await supabase.from("crm_leads").update({ custom }).eq("id", lead.id);
        lead.custom = custom;
      } else if (a.type === "archive") {
        await supabase.from("crm_leads").update({ archived_at: new Date().toISOString() }).eq("id", lead.id);
        await pushHistory(lead.id, [{ type: "archived", by: `Automação: ${rule.name}` }]);
      } else if (a.type === "snooze") {
        const until = new Date(Date.now() + (a.days ?? 30) * 86400000); until.setHours(8, 0, 0, 0);
        await supabase.from("crm_leads").update({ snooze_until: until.toISOString() }).eq("id", lead.id);
        await pushHistory(lead.id, [{ type: "snoozed", to: until.toISOString(), by: `Automação: ${rule.name}` }]);
      } else if (a.type === "copy" && a.pipelineId) {
        const { data: target } = await supabase.from("crm_pipelines").select("id, stages").eq("account_id", accountId).eq("id", a.pipelineId).maybeSingle();
        if (!target) continue;
        const stageId = (target.stages || []).some((s) => s.id === a.stageId) ? a.stageId : target.stages?.[0]?.id;
        const { data: created } = await supabase.from("crm_leads").insert({
          account_id: accountId, pipeline_id: target.id, stage: stageId, name: lead.name, phone: lead.phone, email: lead.email, company: lead.company,
          owner_id: lead.owner_id, tag_ids: lead.tag_ids || [], custom: lead.custom || {}, conversation_id: lead.conversation_id || null,
          source: `Automação: ${rule.name}`, stage_changed_at: new Date().toISOString()
        }).select("*").single();
        if (created && depth < 3) await runStageAutomations(accountId, created, byName, { created: true, depth: depth + 1 }).catch(() => {});
      }
    } catch (e) {
      console.warn(`[CRM] regra "${rule.name}" ação ${a.type} falhou:`, e.message);
    }
  }
}
/** Empresa/pessoa adicionada: cada funil com a regra "client" cria o negócio e roda as ações nele. */
async function runClientAutomations(accountId, client, byName) {
  const { data: pipes } = await supabase.from("crm_pipelines").select("id, stages, automations").eq("account_id", accountId);
  for (const pipe of pipes || []) {
    for (const rule of (pipe.automations || []).filter((r) => r.active !== false && r.trigger?.type === "client")) {
      if (rule.trigger.value && rule.trigger.value !== client.kind) continue;
      const stageId = (pipe.stages || []).some((s) => s.id === rule.trigger.stageId) ? rule.trigger.stageId : pipe.stages?.[0]?.id;
      const { data: lead } = await supabase.from("crm_leads").insert({
        account_id: accountId, pipeline_id: pipe.id, stage: stageId, name: client.name, phone: client.phone, email: client.email, company: client.kind === "empresa" ? client.name : client.legal_name,
        owner_id: client.owner_id, source: client.source || `Automação: ${rule.name}`, stage_changed_at: new Date().toISOString()
      }).select("*").single();
      if (lead) await runRuleActions(accountId, pipe, rule, lead, byName, 1);
    }
  }
}
/** Roda as regras do funil para um evento: created | moved | won | lost | field | idle | date */
export async function runPipelineAutomations(accountId, lead, evt, byName, depth = 0) {
  if (!lead?.pipeline_id) return;
  const { data: pipe, error } = await supabase.from("crm_pipelines").select("id, stages, automations").eq("id", lead.pipeline_id).maybeSingle();
  if (error || !pipe) return;
  for (const rule of (pipe.automations || []).filter((r) => r.active !== false)) {
    const t = rule.trigger || {};
    if (t.type !== evt.type) continue;
    if (evt.type === "moved" && t.stageId && t.stageId !== evt.stageId) continue;
    if (evt.type === "field") {
      if (!t.fieldId || !(evt.fields || []).includes(t.fieldId)) continue;
      if (t.value && String(leadFieldValue(lead, t.fieldId)).trim().toLowerCase() !== String(t.value).trim().toLowerCase()) continue;
    }
    if (evt.ruleId && evt.ruleId !== rule.id) continue;
    if (!ruleConditionsOk(rule, lead)) continue;
    await runRuleActions(accountId, pipe, rule, lead, byName, depth);
  }
}

// ---------------------------------------------------------------- Funis
router.get("/pipelines", async (req, res) => {
  try {
    let { data, error } = await supabase.from("crm_pipelines").select("*").eq("account_id", req.accountId).order("created_at");
    if (error) throw error;
    if (!data.length) {
      const ins = await supabase.from("crm_pipelines").insert({ account_id: req.accountId, name: "Vendas", stages: DEFAULT_STAGES }).select();
      if (ins.error) throw ins.error;
      data = ins.data;
    }
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.post("/pipelines", async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Só o gestor cria funis." });
    const { data, error } = await supabase.from("crm_pipelines")
      .insert((() => {
        const t = TEMPLATES.find((x) => x.key === req.body?.template && (!x.pilot || isPilot(req.accountId)));
        return {
          account_id: req.accountId, name: String(req.body?.name || t?.name || "Novo funil").slice(0, 60),
          stages: req.body?.stages || t?.stages || DEFAULT_STAGES, fields: t ? t.fields : [], template: t?.key || null
        };
      })()).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { fail(res, err); }
});
router.patch("/pipelines/:id", async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Só o gestor edita funis." });
    const patch = {};
    if (req.body?.name !== undefined) patch.name = String(req.body.name).slice(0, 60);
    if (Array.isArray(req.body?.fields)) patch.fields = cleanFields(req.body.fields);
    if (Array.isArray(req.body?.automations)) patch.automations = cleanRules(req.body.automations);
    if (Array.isArray(req.body?.messages)) patch.messages = req.body.messages.slice(0, 30).map((m) => ({ id: String(m.id || randomUUID()).slice(0, 40), title: String(m.title || "").slice(0, 60), text: String(m.text || "").slice(0, 4000), files: cleanMsgFiles(m.files) })).filter((m) => m.title && (m.text || m.files.length));
    if (Array.isArray(req.body?.stages)) patch.stages = req.body.stages.filter((s) => s?.id && s?.name).map((s) => ({ id: String(s.id).slice(0, 40), name: String(s.name).slice(0, 40), color: s.color || "#0a84ff", automations: cleanAutomations(s.automations), cadence: cleanCadence(s.cadence) }));
    const { data, error } = await supabase.from("crm_pipelines").update(patch).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.delete("/pipelines/:id", async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Só o gestor exclui funis." });
    const { count } = await supabase.from("crm_leads").select("id", { count: "exact", head: true }).eq("pipeline_id", req.params.id).is("deleted_at", null);
    if (count) return res.status(400).json({ error: "Mova ou exclua os leads deste funil antes." });
    const { error } = await supabase.from("crm_pipelines").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});

router.get("/templates", (req, res) => {
  res.json(TEMPLATES.filter((t) => !t.pilot || isPilot(req.accountId)).map((t) => ({ key: t.key, name: t.name, group: t.group, description: t.description, stages: t.stages.map((s) => ({ name: s.name, color: s.color })), fields: t.fields.map((f) => f.label) })));
});

// ---------------------------------------------------------------- Leads
const LEAD_SELECT = "*, owner:profiles!crm_leads_owner_id_fkey(name, avatar_url), crm_lead_products(id, qty, price, product_id, crm_products(name))";
function mapLead(l) {
  return {
    id: l.id, pipelineId: l.pipeline_id, stage: l.stage, name: l.name, phone: l.phone, email: l.email, company: l.company,
    value: l.value != null ? Number(l.value) : null, ownerId: l.owner_id, ownerName: l.owner?.name || null, ownerAvatar: l.owner?.avatar_url || null,
    tagIds: l.tag_ids || [], source: l.source, notes: l.notes, stageChangedAt: l.stage_changed_at, lastInteractionAt: l.last_interaction_at,
    createdAt: l.created_at, conversationId: l.conversation_id,
    attachments: l.attachments || [], checklist: l.checklist || [], custom: l.custom || {},
    archivedAt: l.archived_at || null, snoozeUntil: l.snooze_until || null,
    history: l.history || [], outcome: l.outcome || null, outcomeAt: l.outcome_at || null, lostReason: l.lost_reason || null, expectedClose: l.expected_close || null,
    products: (l.crm_lead_products || []).map((p) => ({ id: p.id, productId: p.product_id, name: p.crm_products?.name || "Produto", qty: Number(p.qty), price: Number(p.price) }))
  };
}
function leadRow(b) {
  const row = {};
  for (const [k, col] of [["name", "name"], ["phone", "phone"], ["email", "email"], ["company", "company"], ["source", "source"], ["notes", "notes"], ["stage", "stage"], ["pipelineId", "pipeline_id"]]) {
    if (b[k] !== undefined) row[col] = b[k] === "" ? null : b[k];
  }
  if (row.phone) row.phone = br55(row.phone);
  if (b.value !== undefined) row.value = b.value === "" || b.value === null ? null : money(b.value);
  if (b.ownerId !== undefined) row.owner_id = b.ownerId || null;
  if (b.tagIds !== undefined) row.tag_ids = Array.isArray(b.tagIds) ? b.tagIds : [];
  if (b.conversationId !== undefined) row.conversation_id = b.conversationId || null;
  if (b.outcome !== undefined) { row.outcome = ["won", "lost"].includes(b.outcome) ? b.outcome : null; row.outcome_at = row.outcome ? new Date().toISOString() : null; }
  if (b.lostReason !== undefined) row.lost_reason = b.lostReason ? String(b.lostReason).slice(0, 300) : null;
  if (b.expectedClose !== undefined) row.expected_close = b.expectedClose || null;
  if (b.archived !== undefined) row.archived_at = b.archived ? new Date().toISOString() : null;
  if (b.snoozeUntil !== undefined) row.snooze_until = b.snoozeUntil || null;
  if (b.custom !== undefined) row.custom = cleanCustom(b.custom);
  if (Array.isArray(b.checklist)) row.checklist = b.checklist.slice(0, 50).map((c) => ({ id: String(c.id || randomUUID()).slice(0, 40), text: String(c.text || "").slice(0, 200), done: !!c.done })).filter((c) => c.text);
  return row;
}

// Etapa de ganho só quando o nome diz que a venda saiu. "Cotação concluída", "Proposta enviada",
// "Vistoria concluída", "Em fechamento" etc. são etapas do caminho, não venda ganha.
const WON_WORDS = /fechad|ganh|vendid|conclu|indeniz/i;
const NOT_WON = /cota|propost|vistori|aguard|an[aá]lis|pendent|document|envi|negocia|fechamento|^\s*em\s/i;
const WON_RE = { test: (n) => WON_WORDS.test(n || "") && !NOT_WON.test(n || "") };
const LOST_RE = /perdid|cancel|desist|negad|n[aã]o fechou/i;
let archiveColsOk = null;
async function hasArchiveCols() {
  if (archiveColsOk !== null) return archiveColsOk;
  const { error } = await supabase.from("crm_leads").select("archived_at, deleted_at, snooze_until").limit(1);
  archiveColsOk = !error;
  if (error) setTimeout(() => { archiveColsOk = null; }, 60000);
  return archiveColsOk;
}
/** Cards reagendados cuja data chegou voltam para a 1ª coluna do funil, como cliente novo. */
async function wakeSnoozed(accountId) {
  if (!(await hasArchiveCols())) return;
  const now = new Date().toISOString();
  const { data } = await supabase.from("crm_leads").select("id, pipeline_id, stage").eq("account_id", accountId).is("deleted_at", null).lte("snooze_until", now).limit(200);
  if (!data?.length) return;
  const pids = [...new Set(data.map((l) => l.pipeline_id).filter(Boolean))];
  const { data: pipes } = pids.length ? await supabase.from("crm_pipelines").select("id, stages").in("id", pids) : { data: [] };
  for (const l of data) {
    const first = (pipes || []).find((p) => p.id === l.pipeline_id)?.stages?.[0]?.id || l.stage;
    await supabase.from("crm_leads").update({ snooze_until: null, archived_at: null, outcome: null, outcome_at: null, stage: first, stage_changed_at: now, last_interaction_at: now }).eq("id", l.id);
    await pushHistory(l.id, [{ type: "snooze_wake", to: first, by: "Reagendamento" }]);
  }
}
/** Etapa de ganho/perda: mover para ela marca o resultado; sair dela reabre. */
async function outcomeForStage(pipelineId, stageId) {
  if (!pipelineId || !stageId) return undefined;
  const { data } = await supabase.from("crm_pipelines").select("stages").eq("id", pipelineId).maybeSingle();
  const st = (data?.stages || []).find((s) => s.id === stageId);
  if (!st) return undefined;
  if (WON_RE.test(st.name)) return "won";
  if (LOST_RE.test(st.name)) return "lost";
  return null;
}


// ---------------------------------------------------------------- Agendas (horários livres por pessoa: consultor, dentista…)
const DEF_AGENDA = { active: true, days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00", lunchStart: "12:00", lunchEnd: "13:00", step: 15, duration: 60 };
const hm = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
router.get("/agendas", async (req, res) => {
  try {
    const it = await getIntegration(req.accountId, "agendas");
    const { data: team } = await supabase.from("profiles").select("id, name, avatar_url").eq("account_id", req.accountId);
    const cfg = it?.config?.members || {};
    const { data: gt } = await supabase.from("google_tokens").select("user_id").in("user_id", (team || []).map((p) => p.id));
    const g = new Set((gt || []).map((x) => x.user_id));
    res.json((team || []).map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatar_url, google: g.has(p.id), ...DEF_AGENDA, ...(cfg[p.id] || {}) })));
  } catch (err) { fail(res, err); }
});
router.put("/agendas/:id", async (req, res) => {
  try {
    if (!isManager(req) && req.params.id !== req.userId) return res.status(403).json({ error: "Só o gestor edita a agenda dos outros." });
    const b = req.body || {};
    const clean = {
      active: b.active !== false, days: (Array.isArray(b.days) ? b.days : DEF_AGENDA.days).map(Number).filter((d) => d >= 0 && d <= 6),
      start: /^\d{2}:\d{2}$/.test(b.start) ? b.start : DEF_AGENDA.start, end: /^\d{2}:\d{2}$/.test(b.end) ? b.end : DEF_AGENDA.end,
      lunchStart: /^\d{2}:\d{2}$/.test(b.lunchStart) ? b.lunchStart : "", lunchEnd: /^\d{2}:\d{2}$/.test(b.lunchEnd) ? b.lunchEnd : "",
      step: [10, 15, 20, 30, 60].includes(Number(b.step)) ? Number(b.step) : 15,
      duration: Math.min(480, Math.max(10, parseInt(b.duration, 10) || 60))
    };
    const it = await getIntegration(req.accountId, "agendas");
    const members = { ...(it?.config?.members || {}), [req.params.id]: clean };
    await saveIntegration(req.accountId, "agendas", { members });
    res.json({ id: req.params.id, ...clean });
  } catch (err) { fail(res, err); }
});
/** Horários livres de uma pessoa num dia (horário de Brasília). */
router.get("/agendas/:id/slots", async (req, res) => {
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10);
    const it = await getIntegration(req.accountId, "agendas");
    const a = { ...DEF_AGENDA, ...(it?.config?.members?.[req.params.id] || {}) };
    const dur = Math.min(480, Math.max(10, parseInt(req.query.duration, 10) || a.duration));
    const dow = new Date(`${date}T12:00:00-03:00`).getUTCDay();
    if (!a.active || !a.days.includes(dow)) return res.json({ date, duration: dur, slots: [] });
    const dayStart = new Date(`${date}T00:00:00-03:00`).getTime();
    const { data: evs } = await supabase.from("crm_events").select("starts_at, ends_at, kind").eq("account_id", req.accountId).eq("owner_id", req.params.id)
      .gte("starts_at", new Date(dayStart - 86400000).toISOString()).lt("starts_at", new Date(dayStart + 86400000).toISOString()).not("kind", "like", "cad_%");
    const busy = (evs || []).map((e) => { const s = new Date(e.starts_at).getTime(); return [s, e.ends_at ? new Date(e.ends_at).getTime() : s + 60 * 60000]; });
    busy.push(...(await googleBusy(req.params.id, dayStart, dayStart + 86400000).catch(() => [])));
    const slots = [];
    const now = Date.now();
    for (let m = hm(a.start); m + dur <= hm(a.end); m += a.step) {
      if (a.lunchStart && a.lunchEnd && m < hm(a.lunchEnd) && m + dur > hm(a.lunchStart)) continue;
      const s = dayStart + m * 60000, e = s + dur * 60000;
      if (s < now) continue;
      if (busy.some(([bs, be]) => s < be && e > bs)) continue;
      slots.push({ time: `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, startsAt: new Date(s).toISOString(), endsAt: new Date(e).toISOString() });
    }
    res.json({ date, duration: dur, slots });
  } catch (err) { fail(res, err); }
});

// ---------------------------------------------------------------- Carteira de clientes (CPF/CNPJ)
// ---------------------------------------------------------------- Relatório e cliente
/** Busca todos os leads visíveis para o usuário (paginado). */
async function allLeadsFor(req, select, extra = (q) => q) {
  const rows = [];
  for (let from = 0; from < 50000; from += 1000) {
    let q = supabase.from("crm_leads").select(select).eq("account_id", req.accountId).order("created_at", { ascending: false }).range(from, from + 999);
    if (await hasArchiveCols()) q = q.is("deleted_at", null);
    if (!isManager(req)) q = q.eq("owner_id", req.userId);
    q = extra(q);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
const docOfLead = (l, fields) => {
  const c = l.custom || {};
  const ok = (x) => [11, 14].includes(onlyDigits(c[x.id]).length);
  const f = (fields || []).find((x) => x.type === "document" && ok(x)) || (fields || []).find((x) => /cpf|cnpj|documento/i.test(x.label || "") && ok(x));
  return f ? onlyDigits(c[f.id]) : "";
};
const clientKeyOf = (l, fields) => docOfLead(l, fields) || `n:${String(l.name || "").trim().toLowerCase()}|${onlyDigits(l.phone)}`;
const fmtField = (f, v) => {
  if (v == null || v === "") return "";
  if (f.type === "currency" || f.type === "number") return Number(v);
  if (f.type === "date") return String(v).slice(0, 10).split("-").reverse().join("/");
  if (f.type === "boolean") return v ? "Sim" : "Não";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
};

/** Relatório em planilha: uma linha por negócio, com todos os dados e campos do funil. Os filtros finos ficam na tela. */
router.get("/report", async (req, res) => {
  try {
    const [{ data: pipes }, { data: tags }] = await Promise.all([
      supabase.from("crm_pipelines").select("id, name, stages, fields").eq("account_id", req.accountId).order("created_at"),
      supabase.from("crm_tags").select("id, name").eq("account_id", req.accountId).then((r) => r, () => ({ data: [] }))
    ]);
    const pipeById = new Map((pipes || []).map((p) => [p.id, p]));
    const tagById = new Map((tags || []).map((t) => [t.id, t.name]));
    const { pipelineId } = req.query;
    const rows = await allLeadsFor(req, "id, name, phone, email, company, source, notes, custom, tag_ids, pipeline_id, stage, value, outcome, outcome_at, lost_reason, expected_close, owner_id, created_at, stage_changed_at, last_interaction_at, archived_at, history, owner:profiles!crm_leads_owner_id_fkey(name), crm_lead_products(qty, price, crm_products(name))", (q) => (pipelineId ? q.eq("pipeline_id", pipelineId) : q));
    const fmtDocTxt = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4"));
    const out = rows.map((l) => {
      const p = pipeById.get(l.pipeline_id) || {};
      const fields = p.fields || [];
      const c = l.custom || {};
      const doc = docOfLead(l, fields);
      const notes = (l.history || []).filter((h) => h.type === "note");
      const st = (p.stages || []).find((x) => x.id === l.stage);
      return {
        id: l.id, pipelineId: l.pipeline_id, pipeline: p.name || "", stageId: l.stage, stage: st?.name || "", stageOrder: (p.stages || []).indexOf(st),
        outcome: l.outcome || "open", situacao: l.outcome === "won" ? "Ganho" : l.outcome === "lost" ? "Perdido" : "Em andamento", motivoPerda: l.lost_reason || "",
        cliente: l.name || "", documento: doc ? fmtDocTxt(doc) : "", tipoDoc: doc.length === 14 ? "CNPJ" : doc ? "CPF" : "",
        empresa: l.company || "", telefone: l.phone || "", email: l.email || "", origem: l.source || "",
        ownerId: l.owner_id || "", responsavel: l.owner?.name || "", valor: l.value != null ? Number(l.value) : null,
        produtos: (l.crm_lead_products || []).map((x) => `${x.crm_products?.name || "Produto"}${Number(x.qty) > 1 ? ` x${Number(x.qty)}` : ""}`).join(", "),
        etiquetas: (l.tag_ids || []).map((id) => tagById.get(id)).filter(Boolean).join(", "), tagIds: l.tag_ids || [],
        observacoes: l.notes || "", anotacoes: notes.length, ultimaAnotacao: notes.sort((a, b) => new Date(b.at) - new Date(a.at))[0]?.text || "",
        criadoEm: l.created_at, fechadoEm: l.outcome_at || null, previsao: l.expected_close || null, mudouEtapaEm: l.stage_changed_at || null, ultimaInteracao: l.last_interaction_at || null,
        arquivado: !!l.archived_at,
        campos: Object.fromEntries(fields.filter((f) => f.type !== "document" || !doc).map((f) => [f.label, fmtField(f, c[f.id])])),
        datas: Object.fromEntries(fields.filter((f) => f.type === "date" && c[f.id]).map((f) => [f.label, String(c[f.id]).slice(0, 10)]))
      };
    });
    res.json({
      pipelines: (pipes || []).map((p) => ({ id: p.id, name: p.name, stages: (p.stages || []).map((x) => ({ id: x.id, name: x.name })), fields: (p.fields || []).map((f) => ({ label: f.label, type: f.type })) })),
      tags: (tags || []).map((t) => ({ id: t.id, name: t.name })), rows: out
    });
  } catch (err) { fail(res, err); }
});

/** Página do cliente: todos os negócios do mesmo cliente (CPF/CNPJ, ou nome+telefone), histórico unido e pessoas. */
/* ---------------------------------------------------------------- Empresas e Pessoas (cadastro de clientes) */
let clientsTableOk = null;
async function hasClientsTable() {
  if (clientsTableOk !== null) return clientsTableOk;
  const { error } = await supabase.from("crm_clients").select("id").limit(1);
  clientsTableOk = !error;
  if (error) setTimeout(() => { clientsTableOk = null; }, 60000);
  return clientsTableOk;
}
const keyOfClientRow = (c) => (onlyDigits(c.doc).length >= 11 ? onlyDigits(c.doc) : `n:${String(c.name || "").trim().toLowerCase()}|${onlyDigits(c.phone)}`);
const CLIENT_COLS = { kind: "kind", name: "name", doc: "doc", legalName: "legal_name", email: "email", phone: "phone", ownerId: "owner_id", source: "source", sector: "sector", category: "category", description: "description", address: "address" };
const clientRow = (b) => {
  const r = {};
  for (const [k, col] of Object.entries(CLIENT_COLS)) if (b[k] !== undefined) r[col] = b[k] === "" ? null : k === "doc" || k === "phone" ? onlyDigits(b[k]) || null : String(b[k]).slice(0, 500);
  if (r.kind && !["empresa", "pessoa"].includes(r.kind)) r.kind = "empresa";
  return r;
};

/** Lista de clientes: o cadastro (crm_clients) somado aos clientes que só existem nos negócios. */
router.get("/companies", async (req, res) => {
  try {
    const { data: pipes } = await supabase.from("crm_pipelines").select("id, fields").eq("account_id", req.accountId);
    const fieldsOf = new Map((pipes || []).map((p) => [p.id, p.fields || []]));
    const leads = await allLeadsFor(req, "id, name, phone, email, company, source, custom, pipeline_id, value, outcome, owner_id, created_at, archived_at, last_interaction_at, owner:profiles!crm_leads_owner_id_fkey(name)");
    const map = new Map();
    for (const l of leads) {
      const key = clientKeyOf(l, fieldsOf.get(l.pipeline_id));
      const doc = docOfLead(l, fieldsOf.get(l.pipeline_id));
      const cur = map.get(key) || { key, clientId: null, leadId: l.id, kind: doc.length === 14 || (!doc && l.company) ? "empresa" : "pessoa", name: l.company && doc.length === 14 ? l.company : l.name, doc, legalName: "", email: "", phone: "", ownerId: l.owner_id, ownerName: l.owner?.name || "", source: l.source || "", sector: "", category: "", deals: 0, open: 0, won: 0, value: 0, createdAt: l.created_at, lastAt: null };
      cur.deals++; if (!l.outcome && !l.archived_at) cur.open++; if (l.outcome === "won") { cur.won++; cur.value += Number(l.value) || 0; }
      if (!cur.email && l.email) cur.email = l.email;
      if (!cur.phone && l.phone) cur.phone = l.phone;
      if (!cur.ownerName && l.owner?.name) { cur.ownerName = l.owner.name; cur.ownerId = l.owner_id; }
      if (l.created_at < cur.createdAt) cur.createdAt = l.created_at;
      const la = l.last_interaction_at || l.created_at;
      if (!cur.lastAt || la > cur.lastAt) { cur.lastAt = la; cur.leadId = l.id; }
      map.set(key, cur);
    }
    let tableOk = await hasClientsTable();
    if (tableOk) {
      let q = supabase.from("crm_clients").select("*, owner:profiles!crm_clients_owner_id_fkey(name)").eq("account_id", req.accountId).limit(20000);
      if (!isManager(req)) q = q.eq("owner_id", req.userId);
      let { data, error } = await q;
      if (error) ({ data, error } = await supabase.from("crm_clients").select("*").eq("account_id", req.accountId).limit(20000));
      for (const c of data || []) {
        const key = keyOfClientRow(c);
        const cur = map.get(key) || { key, leadId: null, deals: 0, open: 0, won: 0, value: 0, lastAt: null, createdAt: c.created_at };
        map.set(key, { ...cur, clientId: c.id, kind: c.kind, name: c.name, doc: onlyDigits(c.doc) || cur.doc || "", legalName: c.legal_name || "", email: c.email || cur.email || "", phone: c.phone || cur.phone || "",
          ownerId: c.owner_id || cur.ownerId || null, ownerName: c.owner?.name || cur.ownerName || "", source: c.source || cur.source || "", sector: c.sector || "", category: c.category || "", description: c.description || "", address: c.address || "",
          createdAt: c.created_at < (cur.createdAt || c.created_at) ? c.created_at : cur.createdAt });
      }
    }
    res.json({ tableOk, rows: [...map.values()] });
  } catch (err) { fail(res, err); }
});
router.post("/companies", async (req, res) => {
  try {
    if (!(await hasClientsTable())) return res.status(500).json({ error: "Rode a migration 042 (clientes) no Supabase." });
    const list = Array.isArray(req.body?.items) ? req.body.items : [req.body || {}];
    const rows = list.map((b) => ({ ...clientRow(b), account_id: req.accountId, owner_id: b.ownerId || req.userId })).filter((r) => r.name);
    if (!rows.length) return res.status(400).json({ error: "Informe o nome." });
    const { data, error } = await supabase.from("crm_clients").insert(rows.slice(0, 2000)).select();
    if (error) throw error;
    if (data.length <= 20) for (const c of data) runClientAutomations(req.accountId, c, req.userName).catch((e) => console.warn("[CRM] cliente:", e.message));
    res.status(201).json(Array.isArray(req.body?.items) ? { created: data.length } : data[0]);
  } catch (err) { fail(res, err); }
});
router.patch("/companies/:id", async (req, res) => {
  try {
    const { data, error } = await supabase.from("crm_clients").update({ ...clientRow(req.body || {}), updated_at: new Date().toISOString() }).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.delete("/companies/:id", async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Só o gestor pode excluir clientes." });
    const { error } = await supabase.from("crm_clients").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});

router.get("/client/:leadId", async (req, res) => {
  try {
    const { data: pipes } = await supabase.from("crm_pipelines").select("id, name, stages, fields").eq("account_id", req.accountId);
    const pipeById = new Map((pipes || []).map((p) => [p.id, p]));
    let reg = null, base = null, key = null;
    if (req.params.leadId.startsWith("c:")) {
      const { data: c } = await supabase.from("crm_clients").select("*").eq("account_id", req.accountId).eq("id", req.params.leadId.slice(2)).maybeSingle();
      if (!c) return res.status(404).json({ error: "Cliente não encontrado." });
      reg = c; key = keyOfClientRow(c);
      base = { id: null, name: c.name, phone: c.phone, email: c.email, company: c.kind === "empresa" ? c.name : "", custom: {}, pipeline_id: null };
    } else {
      ({ data: base } = await supabase.from("crm_leads").select("id, name, phone, email, company, custom, pipeline_id").eq("account_id", req.accountId).eq("id", req.params.leadId).maybeSingle());
      if (!base) return res.status(404).json({ error: "Lead não encontrado." });
      key = clientKeyOf(base, pipeById.get(base.pipeline_id)?.fields);
    }
    if (!reg && await hasClientsTable()) {
      const d = key.startsWith("n:") ? null : key;
      const { data: rs } = await supabase.from("crm_clients").select("*").eq("account_id", req.accountId).or(d ? `doc.eq.${d}` : `name.ilike.${String(base.name || "").replace(/[,()*]/g, " ")}`).limit(5);
      reg = (rs || []).find((c) => keyOfClientRow(c) === key) || null;
    }
    const all = await allLeadsFor(req, "id, name, phone, email, company, source, custom, pipeline_id, stage, value, outcome, owner_id, created_at, archived_at, history, conversation_id, owner:profiles!crm_leads_owner_id_fkey(name)");
    const mine = all.filter((l) => l.id === base.id || clientKeyOf(l, pipeById.get(l.pipeline_id)?.fields) === key);
    const doc = (reg && onlyDigits(reg.doc)) || docOfLead(base, pipeById.get(base.pipeline_id)?.fields) || mine.map((l) => docOfLead(l, pipeById.get(l.pipeline_id)?.fields)).find(Boolean) || "";
    const deals = mine.map((l) => {
      const p = pipeById.get(l.pipeline_id) || {};
      return { id: l.id, name: l.name, pipelineId: l.pipeline_id, pipeline: p.name || "", stage: (p.stages || []).find((s) => s.id === l.stage)?.name || "", stageColor: (p.stages || []).find((s) => s.id === l.stage)?.color || null,
        value: l.value != null ? Number(l.value) : null, outcome: l.outcome || null, owner: l.owner?.name || "", createdAt: l.created_at, archived: !!l.archived_at };
    });
    const history = mine.flatMap((l) => (l.history || []).map((h) => ({ ...h, leadId: l.id, dealName: `${pipeById.get(l.pipeline_id)?.name || ""} · ${l.name}` })))
      .sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 300);
    const people = new Map();
    for (const l of mine) {
      const k = onlyDigits(l.phone) || (l.email || "").toLowerCase() || l.name;
      if (!k) continue;
      const cur = people.get(k) || { name: l.name, phone: l.phone || "", email: l.email || "", conversationId: l.conversation_id || null };
      if (!cur.email && l.email) cur.email = l.email;
      if (!cur.conversationId && l.conversation_id) cur.conversationId = l.conversation_id;
      people.set(k, cur);
    }
    res.json({
      register: reg ? { id: reg.id, kind: reg.kind, name: reg.name, legalName: reg.legal_name || "", sector: reg.sector || "", category: reg.category || "", description: reg.description || "", address: reg.address || "", source: reg.source || "", ownerId: reg.owner_id } : null,
      client: { name: reg?.name || base.name, company: base.company || mine.find((l) => l.company)?.company || "", phone: base.phone || "", email: base.email || mine.find((l) => l.email)?.email || "", doc, docType: doc.length === 14 ? "CNPJ" : doc ? "CPF" : null },
      deals, history, people: [...people.values()], origin: mine.find((l) => l.source)?.source || "",
      totals: { deals: deals.length, open: deals.filter((d) => !d.outcome).length, won: deals.filter((d) => d.outcome === "won").length, value: deals.filter((d) => d.outcome !== "lost").reduce((t, d) => t + (d.value || 0), 0) }
    });
  } catch (err) { fail(res, err); }
});

router.get("/carteira", async (req, res) => {
  try {
    const { data: pipes } = await supabase.from("crm_pipelines").select("id, name, stages, fields").eq("account_id", req.accountId);
    const pipeById = new Map((pipes || []).map((p) => [p.id, p]));
    const rows = [];
    for (let from = 0; from < 20000; from += 1000) {
      let q = supabase.from("crm_leads").select("id, name, phone, email, company, custom, pipeline_id, stage, value, outcome, owner_id, created_at, archived_at, conversation_id")
        .eq("account_id", req.accountId).order("created_at", { ascending: false }).range(from, from + 999);
      if (await hasArchiveCols()) q = q.is("deleted_at", null);
      if (!isManager(req)) q = q.eq("owner_id", req.userId);
      const { data, error } = await q;
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dayDiff = (v) => { const d = new Date(String(v).slice(0, 10) + "T00:00:00"); return isNaN(d) ? null : Math.round((d - today) / 86400000); };
    const clients = new Map();
    for (const l of rows) {
      const p = pipeById.get(l.pipeline_id) || {};
      const fields = p.fields || [];
      const c = l.custom || {};
      const docF = fields.find((f) => f.type === "document" && onlyDigits(c[f.id]).length >= 11);
      const doc = docF ? onlyDigits(c[docF.id]) : "";
      const dates = fields.filter((f) => f.type === "date" && c[f.id]);
      const vig = dates.find((f) => f.alert) || dates.find((f) => /vig|venc|fim|renov/i.test(f.label));
      const days = vig ? dayDiff(c[vig.id]) : null;
      const stageName = (p.stages || []).find((s) => s.id === l.stage)?.name || "";
      const lost = l.outcome === "lost" || /perd|cancel|recus/i.test(stageName);
      const status = lost ? "cancelado" : days == null ? "sem_vigencia" : days < 0 ? "vencida" : days <= 30 ? "a_vencer" : "ativa";
      const item = {
        id: l.id, pipeline: p.name || "", stage: stageName, value: l.value != null ? Number(l.value) : null, outcome: l.outcome || null,
        archived: !!l.archived_at, createdAt: l.created_at, conversationId: l.conversation_id,
        details: fields.filter((f) => ["select", "text", "currency", "number"].includes(f.type) && c[f.id] && f !== docF).slice(0, 6).map((f) => ({ label: f.label, value: f.type === "currency" ? Number(c[f.id]) : c[f.id], type: f.type })),
        vigencia: vig ? { label: vig.label, date: String(c[vig.id]).slice(0, 10), days } : null,
        status
      };
      const key = doc || `n:${String(l.name || "").trim().toLowerCase()}|${onlyDigits(l.phone)}`;
      if (!clients.has(key)) clients.set(key, { key, doc, docType: doc.length === 14 ? "CNPJ" : doc ? "CPF" : null, name: l.name, company: l.company || null, phone: l.phone || null, email: l.email || null, items: [] });
      const cl = clients.get(key);
      if (!cl.phone && l.phone) cl.phone = l.phone;
      if (!cl.email && l.email) cl.email = l.email;
      cl.items.push(item);
    }
    let list = [...clients.values()].map((cl) => {
      const ativos = cl.items.filter((i) => i.status === "ativa" || i.status === "a_vencer");
      return { ...cl, active: ativos.length, dueSoon: cl.items.filter((i) => i.status === "a_vencer").length, expired: cl.items.filter((i) => i.status === "vencida").length,
        activeValue: ativos.reduce((t, i) => t + (i.value || 0), 0),
        nextDue: ativos.map((i) => i.vigencia?.date).filter(Boolean).sort()[0] || null };
    });
    const totals = { clients: list.length, withDoc: list.filter((c) => c.doc).length, active: list.reduce((t, c) => t + c.active, 0), dueSoon: list.reduce((t, c) => t + c.dueSoon, 0), expired: list.reduce((t, c) => t + c.expired, 0), activeValue: list.reduce((t, c) => t + c.activeValue, 0) };
    const qRaw = String(req.query.q || "").trim();
    const qd = onlyDigits(qRaw);
    if (qRaw) {
      const qt = qRaw.toLowerCase();
      list = list.filter((c) => (qd.length >= 3 && (c.doc.includes(qd) || onlyDigits(c.phone).includes(qd))) || `${c.name} ${c.company || ""} ${c.email || ""}`.toLowerCase().includes(qt));
    }
    const filter = String(req.query.filter || "");
    if (filter === "ativos") list = list.filter((c) => c.active > 0);
    if (filter === "a_vencer") list = list.filter((c) => c.dueSoon > 0);
    if (filter === "vencidos") list = list.filter((c) => c.expired > 0 && !c.active);
    list.sort((a, b) => (a.nextDue && b.nextDue ? a.nextDue.localeCompare(b.nextDue) : a.nextDue ? -1 : b.nextDue ? 1 : String(a.name).localeCompare(String(b.name))));
    const page = Math.max(0, parseInt(req.query.page, 10) || 0);
    res.json({ totals, count: list.length, clients: list.slice(page * 50, page * 50 + 50) });
  } catch (err) { fail(res, err); }
});

router.get("/leads", async (req, res) => {
  try {
    await wakeSnoozed(req.accountId).catch(() => {});
    const lim = Math.min(Math.max(parseInt(req.query.limit, 10) || 3000, 1), 3000);
    const sortCol = req.query.sort === "recent" ? "last_interaction_at" : "created_at";
    let q = supabase.from("crm_leads").select(LEAD_SELECT).eq("account_id", req.accountId).order(sortCol, { ascending: false, nullsFirst: false }).limit(lim);
    if (req.query.pipelineId) q = q.eq("pipeline_id", req.query.pipelineId);
    // Dados do CRM nunca são apagados: "excluídos" só somem da tela
    if (await hasArchiveCols()) {
      q = q.is("deleted_at", null);
      if (req.query.archived === "1") q = q.not("archived_at", "is", null);
      else if (req.query.snoozed === "1") q = q.is("archived_at", null).not("snooze_until", "is", null);
      else if (req.query.include !== "all") q = q.is("archived_at", null).is("snooze_until", null);
    }
    if (!isManager(req)) q = q.eq("owner_id", req.userId);
    if (req.query.search) {
      const s = String(req.query.search).replace(/[%,()]/g, "");
      q = q.or(`name.ilike.%${s}%,company.ilike.%${s}%,email.ilike.%${s}%,phone.ilike.%${onlyDigits(s) || s}%`);
    }
    const { data, error } = await q;
    if (error) throw error;
    const out = data.map(mapLead);
    // Última mensagem e foto da conversa ligada ao card (para o quadro)
    const convIds = [...new Set(out.map((l) => l.conversationId).filter(Boolean))];
    const convMap = new Map();
    for (let i = 0; i < convIds.length; i += 300) {
      const { data: cs } = await supabase.from("conversations").select("id, last_message_preview, last_message_at, avatar_url").eq("account_id", req.accountId).in("id", convIds.slice(i, i + 300));
      for (const c of cs || []) convMap.set(c.id, c);
    }
    for (const l of out) {
      const c = convMap.get(l.conversationId);
      if (c) { l.lastMessage = c.last_message_preview || null; l.lastMessageAt = c.last_message_at || null; l.avatarUrl = c.avatar_url || null; }
      if (req.query.light === "1") { delete l.history; }
    }
    res.json(out);
  } catch (err) { fail(res, err); }
});
router.post("/leads", async (req, res) => {
  try {
    const b = req.body || {};
    if (!String(b.name || "").trim()) return res.status(400).json({ error: "Informe o nome do lead." });
    const row = { ...leadRow(b), account_id: req.accountId, owner_id: b.ownerId || req.userId, stage_changed_at: new Date().toISOString() };
    const { data, error } = await supabase.from("crm_leads").insert(row).select(LEAD_SELECT).single();
    if (error) throw error;
    await applySchedule(null, data, { fresh: true }).catch(() => {});
    emitEvent(req.accountId, "lead.criado", mapLead(data));
    runStageAutomations(req.accountId, data, req.userName, { created: true });
    res.status(201).json(mapLead(data));
  } catch (err) { fail(res, err); }
});
// Histórico do card (mudanças, anotações). Falha silenciosa se a migration 035 não rodou.
/**
 * Tarefa concluída/reaberta na aba Tarefas → registra no card do CRM.
 * Usa o vínculo lead_id; tarefas antigas são achadas pelo "Lead do CRM: Nome" da descrição.
 */
export async function syncTaskToLead(accountId, task, done, byName) {
  try {
    let leadId = task.leadId;
    if (!leadId) {
      const name = (String(task.description || "").match(/Lead do CRM:\s*(.+)/) || [])[1]?.trim();
      if (!name) return;
      const { data } = await supabase.from("crm_leads").select("id").eq("account_id", accountId).eq("name", name).is("deleted_at", null).limit(2);
      if (data?.length !== 1) return;
      leadId = data[0].id;
    }
    const { data: lead } = await supabase.from("crm_leads").select("id").eq("account_id", accountId).eq("id", leadId).maybeSingle();
    if (!lead) return;
    await pushHistory(leadId, [{ type: "task", to: done ? "done" : "open", text: task.title, taskId: task.id, by: byName || null }]);
    const upd = { last_interaction_at: new Date().toISOString() };
    await supabase.from("crm_leads").update(upd).eq("id", leadId).then(() => {}, () => {});
  } catch (err) {
    console.warn("[CRM] tarefa → card:", err.message);
  }
}

async function pushHistory(leadId, entries) {
  if (!entries.length) return;
  try {
    const { data } = await supabase.from("crm_leads").select("history").eq("id", leadId).maybeSingle();
    if (!data) return;
    const at = new Date().toISOString();
    const list = [...(data.history || []), ...entries.map((e) => ({ id: randomUUID(), at, ...e }))].slice(-300);
    await supabase.from("crm_leads").update({ history: list }).eq("id", leadId);
  } catch {}
}
router.patch("/leads/:id", async (req, res) => {
  try {
    const row = leadRow(req.body || {});
    const { data: before } = await supabase.from("crm_leads").select("stage, pipeline_id, owner_id, value, custom, outcome").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (row.stage) {
      if (before && before.stage === row.stage && (!row.pipeline_id || row.pipeline_id === before.pipeline_id)) delete row.stage;
      else row.stage_changed_at = new Date().toISOString();
    }
    if (row.stage && req.body?.outcome === undefined) {
      const o = await outcomeForStage(row.pipeline_id || before?.pipeline_id, row.stage).catch(() => undefined);
      if (o !== undefined) {
        const { data: cur } = await supabase.from("crm_leads").select("outcome").eq("id", req.params.id).maybeSingle();
        if ((cur?.outcome || null) !== o) { row.outcome = o; row.outcome_at = o ? new Date().toISOString() : null; }
      }
    }
    const hist = [];
    const by = req.userName || null;
    if (row.archived_at !== undefined) hist.push({ type: row.archived_at ? "archived" : "unarchived", by });
    if (row.snooze_until) hist.push({ type: "snoozed", to: row.snooze_until, by });
    if (before && row.stage) hist.push({ type: "stage", from: before.stage, to: row.stage, fromPipeline: before.pipeline_id, toPipeline: row.pipeline_id || before.pipeline_id, by });
    if (before && row.owner_id !== undefined && row.owner_id !== before.owner_id) hist.push({ type: "owner", to: row.owner_id, by });
    if (before && row.value !== undefined && Number(row.value || 0) !== Number(before.value || 0)) hist.push({ type: "value", from: before.value, to: row.value, by });
    if (row.outcome !== undefined) hist.push({ type: "outcome", to: row.outcome, reason: row.lost_reason || null, by });
    row.last_interaction_at = new Date().toISOString();
    let q = supabase.from("crm_leads").update(row).eq("account_id", req.accountId).eq("id", req.params.id);
    if (!isManager(req)) q = q.eq("owner_id", req.userId);
    const { data, error } = await q.select(LEAD_SELECT).single();
    if (error) throw error;
    emitEvent(req.accountId, "lead.atualizado", mapLead(data));
    if (row.stage) runStageAutomations(req.accountId, data, req.userName);
    if (before && row.outcome !== undefined && row.outcome && row.outcome !== before.outcome) runPipelineAutomations(req.accountId, data, { type: row.outcome }, req.userName).catch(() => {});
    if (before && row.custom !== undefined) {
      const changedF = [...new Set([...Object.keys(before.custom || {}), ...Object.keys(row.custom || {})])].filter((k) => String((before.custom || {})[k] ?? "") !== String((row.custom || {})[k] ?? ""));
      // Mudou a data de contato (sem mover o card à mão): vai para Agendados ou volta
      if (changedF.length && !row.stage) {
        const { data: pipe } = await supabase.from("crm_pipelines").select("id, stages, fields").eq("id", data.pipeline_id).maybeSingle();
        const sf = (pipe?.fields || []).find((x) => x.schedule);
        if (sf && changedF.includes(sf.id) && await applySchedule(pipe, data, { fresh: true, by: by || undefined }).catch(() => false)) runStageAutomations(req.accountId, data, req.userName);
      }
      if (changedF.length) runPipelineAutomations(req.accountId, data, { type: "field", fields: changedF }, req.userName).catch(() => {});
    }
    if (hist.length) { await pushHistory(data.id, hist); data.history = [...(data.history || []), ...hist.map((h) => ({ ...h, at: new Date().toISOString() }))]; }
    res.json(mapLead(data));
  } catch (err) { fail(res, err); }
});
router.delete("/leads/:id", async (req, res) => {
  try {
    // Nunca apaga de verdade: os dados do CRM ficam guardados enquanto a empresa for cliente
    const soft = await hasArchiveCols();
    let q = soft
      ? supabase.from("crm_leads").update({ deleted_at: new Date().toISOString() }).eq("account_id", req.accountId).eq("id", req.params.id)
      : supabase.from("crm_leads").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (!isManager(req)) q = q.eq("owner_id", req.userId);
    const { error } = await q;
    if (soft) await pushHistory(req.params.id, [{ type: "deleted", by: req.userName || null }]);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});

// Consulta CNPJ (dados públicos da Receita via BrasilAPI) para preencher o card
router.get("/cnpj/:cnpj", async (req, res) => {
  try {
    const n = onlyDigits(req.params.cnpj);
    if (n.length !== 14) return res.status(400).json({ error: "CNPJ precisa ter 14 números." });
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${n}`, { headers: { "User-Agent": "Helora/1.0" } });
    if (r.status === 404) return res.status(404).json({ error: "CNPJ não encontrado na Receita." });
    if (!r.ok) return res.status(502).json({ error: "Consulta de CNPJ indisponível agora. Tente de novo em instantes." });
    const d = await r.json();
    const addr = [d.descricao_tipo_de_logradouro, d.logradouro, d.numero, d.complemento, d.bairro, d.municipio && `${d.municipio}/${d.uf}`, d.cep].filter(Boolean).join(", ");
    res.json({
      cnpj: n, razaoSocial: d.razao_social || null, nomeFantasia: d.nome_fantasia || null, situacao: d.descricao_situacao_cadastral || null,
      abertura: d.data_inicio_atividade || null, atividade: d.cnae_fiscal_descricao || null, endereco: addr || null,
      telefone: onlyDigits(d.ddd_telefone_1 || "") || null, email: d.email ? String(d.email).toLowerCase() : null, municipio: d.municipio || null, uf: d.uf || null
    });
  } catch (err) { res.status(502).json({ error: "Consulta de CNPJ indisponível agora." }); }
});

// Abre a conversa do lead no WhatsApp (sem mandar mensagem)
router.post("/leads/:id/conversation", async (req, res) => {
  try {
    const { data: lead } = await supabase.from("crm_leads").select("*").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    // Já tem conversa vinculada e ela ainda existe: só abre, sem reatribuir
    if (lead.conversation_id && !req.body?.departmentId) {
      const { data: ex } = await supabase.from("conversations").select("id").eq("account_id", req.accountId).eq("id", lead.conversation_id).maybeSingle();
      if (ex) return res.json({ conversationId: ex.id });
    }
    const conv = await leadConversation(req.accountId, lead, { departmentId: req.body?.departmentId, agentId: req.userId });
    res.json({ conversationId: conv.id });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// ---- Card do CRM ligado a uma conversa (painel do cliente) ----
async function leadForConversation(accountId, convId) {
  const { data: conv } = await supabase.from("conversations").select("id, name, phone, external_id").eq("account_id", accountId).eq("id", convId).maybeSingle();
  if (!conv) return { conv: null, lead: null };
  let { data: lead } = await supabase.from("crm_leads").select(LEAD_SELECT).eq("account_id", accountId).eq("conversation_id", convId).is("deleted_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const isGroup = /@g\.us$/.test(String(conv.external_id || ""));
  const phone = isGroup ? "" : onlyDigits(conv.phone || String(conv.external_id || "").split("@")[0]);
  if (!lead && phone.length >= 10) {
    const tail = phone.slice(-8);
    ({ data: lead } = await supabase.from("crm_leads").select(LEAD_SELECT).eq("account_id", accountId).ilike("phone", `%${tail}`).is("deleted_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle());
  }
  return { conv, lead, phone };
}
router.get("/by-conversation/:convId", async (req, res) => {
  try {
    const { lead } = await leadForConversation(req.accountId, req.params.convId);
    res.json({ lead: lead ? mapLead(lead) : null });
  } catch (err) { fail(res, err); }
});
router.post("/by-conversation/:convId", async (req, res) => {
  try {
    const { pipelineId, stage } = req.body || {};
    if (!pipelineId || !stage) return res.status(400).json({ error: "Escolha o funil e a etapa." });
    const { conv, lead, phone } = await leadForConversation(req.accountId, req.params.convId);
    if (!conv) return res.status(404).json({ error: "Conversa não encontrada." });
    let data;
    if (lead) {
      const changedStage = lead.stage !== stage || lead.pipeline_id !== pipelineId;
      ({ data } = await supabase.from("crm_leads").update({ pipeline_id: pipelineId, stage, conversation_id: conv.id, ...(changedStage ? { stage_changed_at: new Date().toISOString() } : {}) }).eq("id", lead.id).select(LEAD_SELECT).single());
      if (changedStage) { await pushHistory(lead.id, [{ type: "stage", from: lead.stage, to: stage, fromPipeline: lead.pipeline_id, toPipeline: pipelineId, by: req.userName || null }]); runStageAutomations(req.accountId, data, req.userName); }
    } else {
      const { data: created, error } = await supabase.from("crm_leads").insert({
        account_id: req.accountId, pipeline_id: pipelineId, stage, name: conv.name || phone || "Contato", phone: phone || null,
        conversation_id: conv.id, owner_id: req.userId, source: "WhatsApp", stage_changed_at: new Date().toISOString()
      }).select(LEAD_SELECT).single();
      if (error) throw error;
      data = created;
      emitEvent(req.accountId, "lead.criado", mapLead(data));
      runStageAutomations(req.accountId, data, req.userName);
    }
    res.json({ lead: mapLead(data) });
  } catch (err) { fail(res, err); }
});

// Enviar mensagem (pronta ou livre) para o cliente do card pelo WhatsApp
const MEDIA_HOST = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
function cleanMsgFiles(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 5).filter((f) => f && typeof f.url === "string" && (!MEDIA_HOST || f.url.startsWith(MEDIA_HOST) || f.url.includes("/arquivos/media/"))).map((f) => ({
    url: f.url.slice(0, 600), name: String(f.name || "arquivo").slice(0, 120), type: String(f.type || "").slice(0, 80)
  }));
}
const mediaKind = (type) => (/^image\//.test(type) ? "image" : /^video\//.test(type) ? "video" : "document");
// Arquivo para mensagens prontas do funil
router.post("/message-files", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Envie um arquivo." });
    const name = Buffer.from(req.file.originalname || "arquivo", "latin1").toString("utf8").slice(0, 120);
    const ext = (name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
    const url = await uploadMedia({ accountId: req.accountId, buffer: req.file.buffer, extension: ext, contentType: req.file.mimetype || "application/octet-stream" });
    res.status(201).json({ url, name, type: req.file.mimetype || "" });
  } catch (err) { fail(res, err); }
});
router.post("/leads/:id/message", async (req, res) => {
  try {
    const text = String(req.body?.text || "").trim().slice(0, 4000);
    const files = cleanMsgFiles(req.body?.files);
    const tplReq = req.body?.template;
    if (!text && !files.length && !tplReq?.name) return res.status(400).json({ error: "Escreva a mensagem." });
    const { data: lead } = await supabase.from("crm_leads").select("*").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    const channelId = req.body?.channelId || null;
    const conv = await leadConversation(req.accountId, lead, { agentId: req.userId, channelId });
    if (tplReq?.name) {
      const { cloudChannelRow, fetchTemplate, sendTemplateTo, renderText } = await import("../meta/waTemplates.js");
      const ch = await cloudChannelRow(req.accountId, conv.channelId || channelId);
      const tpl = await fetchTemplate(ch, tplReq.name, tplReq.language);
      if (!tpl) throw new Error("Template não encontrado.");
      const waId = await sendTemplateTo(ch, onlyDigits(lead.phone), tpl, tplReq.vars || {});
      const body = renderText(tpl, tplReq.vars || {});
      const hm = tplReq.vars?.headerMedia;
      await addMessage({ accountId: req.accountId, conversationId: conv.id, direction: "out", author: "operator", text: body, whatsappMessageId: waId, senderName: req.userName || null, status: "sent", ...(hm?.url ? { mediaUrl: hm.url, mediaType: hm.kind || "document" } : {}) });
      await pushHistory(lead.id, [{ type: "whats", text: `📋 Template ${tpl.name}\n${body}`, by: req.userName || null }]);
      await supabase.from("crm_leads").update({ last_interaction_at: new Date().toISOString() }).eq("id", lead.id);
      const { data } = await supabase.from("crm_leads").select(LEAD_SELECT).eq("id", lead.id).single();
      return res.json({ conversationId: conv.id, lead: mapLead(data) });
    }
    if (text) await sendTextToConversation(req.accountId, conv, text, { senderName: req.userName || null });
    for (const f of files) await sendMediaUrlToConversation(req.accountId, conv, { url: f.url, mediaType: mediaKind(f.type), fileName: f.name, mimetype: f.type || undefined }, { senderName: req.userName || null });
    await pushHistory(lead.id, [{ type: "whats", text: [text, ...files.map((f) => `📎 ${f.name}`)].filter(Boolean).join("\n"), by: req.userName || null }]);
    await supabase.from("crm_leads").update({ last_interaction_at: new Date().toISOString() }).eq("id", lead.id);
    const { data } = await supabase.from("crm_leads").select(LEAD_SELECT).eq("id", lead.id).single();
    res.json({ conversationId: conv.id, lead: mapLead(data) });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

// Anotações do card (ficam no histórico)
router.post("/leads/:id/notes", async (req, res) => {
  try {
    const text = String(req.body?.text || "").trim().slice(0, 4000);
    if (!text) return res.status(400).json({ error: "Escreva a anotação." });
    const { data: lead } = await supabase.from("crm_leads").select("id").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    await pushHistory(lead.id, [{ type: "note", text, by: req.userName || null, byId: req.userId }]);
    const { data, error } = await supabase.from("crm_leads").update({ last_interaction_at: new Date().toISOString() }).eq("id", lead.id).select(LEAD_SELECT).single();
    if (error) throw error;
    if (!data.history) return res.status(500).json({ error: "Rode a migration 035 no Supabase." });
    res.status(201).json(mapLead(data));
  } catch (err) { fail(res, err); }
});
router.patch("/leads/:id/notes/:noteId", async (req, res) => {
  try {
    const text = String(req.body?.text || "").trim().slice(0, 4000);
    if (!text) return res.status(400).json({ error: "Escreva a anotação." });
    const { data: lead } = await supabase.from("crm_leads").select("id, history").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    const note = (lead.history || []).find((h) => h.id === req.params.noteId && h.type === "note");
    if (!note) return res.status(404).json({ error: "Anotação não encontrada." });
    if (note.byId && note.byId !== req.userId && !isManager(req)) return res.status(403).json({ error: "Só quem escreveu ou o gestor pode editar." });
    const history = (lead.history || []).map((h) => (h.id === note.id ? { ...h, text, editedBy: req.userName || null, editedAt: new Date().toISOString() } : h));
    const { data, error } = await supabase.from("crm_leads").update({ history }).eq("id", lead.id).select(LEAD_SELECT).single();
    if (error) throw error;
    res.json(mapLead(data));
  } catch (err) { fail(res, err); }
});
router.delete("/leads/:id/notes/:noteId", async (req, res) => {
  try {
    const { data: lead } = await supabase.from("crm_leads").select("id, history").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    const { data, error } = await supabase.from("crm_leads").update({ history: (lead.history || []).filter((h) => h.id !== req.params.noteId) }).eq("id", lead.id).select(LEAD_SELECT).single();
    if (error) throw error;
    res.json(mapLead(data));
  } catch (err) { fail(res, err); }
});
router.get("/leads/:id", async (req, res) => {
  try {
    const { data, error } = await supabase.from("crm_leads").select(LEAD_SELECT).eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Lead não encontrado." });
    res.json(mapLead(data));
  } catch (err) { fail(res, err); }
});

// Anexos do card
router.post("/leads/:id/files", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Envie um arquivo." });
    const { data: lead } = await supabase.from("crm_leads").select("id, attachments").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    if ((lead.attachments || []).length >= 30) return res.status(400).json({ error: "Máximo de 30 anexos por card." });
    const name = Buffer.from(req.file.originalname || "arquivo", "latin1").toString("utf8").slice(0, 120);
    const ext = (name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
    const url = await uploadCrmFile({ accountId: req.accountId, buffer: req.file.buffer, extension: ext, contentType: req.file.mimetype || "application/octet-stream" });
    const file = { id: randomUUID(), name, url, size: req.file.size, type: req.file.mimetype || null, at: new Date().toISOString(), by: req.userName || null };
    const { data, error } = await supabase.from("crm_leads").update({ attachments: [...(lead.attachments || []), file], last_interaction_at: file.at }).eq("id", lead.id).select(LEAD_SELECT).single();
    if (error) throw error;
    await pushHistory(lead.id, [{ type: "file", text: name, url, by: req.userName || null }]);
    if (data.history) data.history = [...data.history, { type: "file", text: name, url, by: req.userName || null, at: file.at }];
    res.status(201).json(mapLead(data));
  } catch (err) { fail(res, err); }
});
router.delete("/leads/:id/files/:fileId", async (req, res) => {
  try {
    const { data: lead } = await supabase.from("crm_leads").select("id, attachments").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
    const f = (lead.attachments || []).find((x) => x.id === req.params.fileId);
    if (f) await removeCrmFile(f.url);
    const { data, error } = await supabase.from("crm_leads").update({ attachments: (lead.attachments || []).filter((x) => x.id !== req.params.fileId) }).eq("id", lead.id).select(LEAD_SELECT).single();
    if (error) throw error;
    res.json(mapLead(data));
  } catch (err) { fail(res, err); }
});

// Datas vindas do Excel ("21/10/2026" ou "2026-10-21") viram AAAA-MM-DD
function normDate(v) {
  const s = String(v ?? "").trim();
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  return s;
}

// Importação em massa (planilha Excel já convertida em linhas no navegador)
router.post("/leads/import", async (req, res) => {
  try {
    const { pipelineId, stage, rows, ownerId, kind } = req.body || {};
    if (!pipelineId || !Array.isArray(rows) || !rows.length) return res.status(400).json({ error: "Nada para importar." });
    if (rows.length > 5000) return res.status(400).json({ error: "Máximo de 5.000 linhas por importação." });
    const { data: tags } = await supabase.from("crm_tags").select("id, name").eq("account_id", req.accountId);
    const tagMap = new Map((tags || []).map((t) => [t.name.toLowerCase(), t.id]));
    const { data: team } = await supabase.from("profiles").select("id, name").eq("account_id", req.accountId);
    const norm = (v) => String(v || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const findOwner = (v) => {
      const n = norm(v);
      if (!n) return null;
      const t = (team || []).find((u) => norm(u.email) === n || norm(u.name) === n) || (team || []).find((u) => norm(u.name).startsWith(n) || n.startsWith(norm(u.name).split(" ")[0] + " "));
      return t?.id || null;
    };
    const defaultOwner = ownerId && (team || []).some((u) => u.id === ownerId) ? ownerId : req.userId;
    const { data: pipeRow } = await supabase.from("crm_pipelines").select("fields").eq("account_id", req.accountId).eq("id", pipelineId).maybeSingle();
    const kindField = (pipeRow?.fields || []).find((f) => f.kind);
    if (kind) rows.forEach((r) => {
      if (kindField) { if (!r[`custom.${kindField.id}`]) r[`custom.${kindField.id}`] = kind; }
      else r.tags = [r.tags, kind].filter(Boolean).join(",");
    });
    const newTags = new Set();
    for (const r of rows) String(r.tags || "").split(/[,;|]/).map((t) => t.trim()).filter(Boolean).forEach((t) => !tagMap.has(t.toLowerCase()) && newTags.add(t));
    if (newTags.size) {
      const { data: created } = await supabase.from("crm_tags").insert([...newTags].map((name) => ({ account_id: req.accountId, name, color: "#0a84ff" }))).select("id, name");
      (created || []).forEach((t) => tagMap.set(t.name.toLowerCase(), t.id));
    }
    const now = new Date().toISOString();
    const inserts = rows
      .filter((r) => String(r.name || r.phone || "").trim())
      .map((r) => ({
        account_id: req.accountId, pipeline_id: pipelineId, stage: stage || "novos", owner_id: findOwner(r.owner) || defaultOwner,
        name: String(r.name || r.phone).trim().slice(0, 120), phone: br55(r.phone) || null, email: r.email || null,
        company: r.company || null, source: r.source || kind || "Importação",
        notes: [r.due ? `Vencimento: ${r.due}` : null, r.notes || null].filter(Boolean).join("\n") || null,
        value: r.value ? Number(String(r.value).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", ".")) || null : null,
        custom: cleanCustom(Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith("custom.")).map(([k, v]) => [k.slice(7), normDate(v)]))),
        tag_ids: String(r.tags || "").split(/[,;|]/).map((t) => tagMap.get(t.trim().toLowerCase())).filter(Boolean),
        stage_changed_at: now
      }));
    let done = 0;
    for (let i = 0; i < inserts.length; i += 500) {
      const { error } = await supabase.from("crm_leads").insert(inserts.slice(i, i + 500));
      if (error) throw error;
      done += Math.min(500, inserts.length - i);
    }
    res.json({ imported: done });
  } catch (err) { fail(res, err); }
});

// Produtos vinculados ao negócio (o valor do lead vira a soma)
router.put("/leads/:id/products", async (req, res) => {
  try {
    const items = (req.body?.items || []).filter((i) => i.productId);
    await supabase.from("crm_lead_products").delete().eq("lead_id", req.params.id).eq("account_id", req.accountId);
    if (items.length) {
      const { error } = await supabase.from("crm_lead_products").insert(items.map((i) => ({
        account_id: req.accountId, lead_id: req.params.id, product_id: i.productId, qty: Number(i.qty) || 1, price: money(i.price)
      })));
      if (error) throw error;
    }
    const total = items.reduce((s, i) => s + (Number(i.qty) || 1) * money(i.price), 0);
    const { data, error } = await supabase.from("crm_leads").update({ value: items.length ? total : null }).eq("account_id", req.accountId).eq("id", req.params.id).select(LEAD_SELECT).single();
    if (error) throw error;
    res.json(mapLead(data));
  } catch (err) { fail(res, err); }
});

// ---------------------------------------------------------------- Tags
router.get("/tags", async (req, res) => {
  try {
    const { data, error } = await supabase.from("crm_tags").select("*").eq("account_id", req.accountId).order("name");
    if (error) throw error;
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.post("/tags", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "Dê um nome para a tag." });
    const { data, error } = await supabase.from("crm_tags").insert({ account_id: req.accountId, name: name.slice(0, 40), color: req.body?.color || "#0a84ff" }).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { fail(res, err); }
});
router.patch("/tags/:id", async (req, res) => {
  try {
    const patch = {};
    if (req.body?.name !== undefined) patch.name = String(req.body.name).trim().slice(0, 40);
    if (req.body?.color !== undefined) patch.color = req.body.color;
    const { data, error } = await supabase.from("crm_tags").update(patch).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.delete("/tags/:id", async (req, res) => {
  try {
    const { error } = await supabase.from("crm_tags").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});


// ---------------------------------------------------------------- Exportar CRM (ZIP com pastas e anexos)
// ?pipelineId=&levels=mes,seguradora,produto&from=yyyy-mm-dd&to=yyyy-mm-dd&files=1&archived=1
router.get("/export", async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ error: "Só o gestor pode baixar o CRM." });
    const levels = String(req.query.levels || "mes,seguradora,produto").split(",").filter((x) => ["mes", "seguradora", "produto", "etapa", "responsavel"].includes(x)).slice(0, 4);
    const withFiles = req.query.files !== "0";
    let q = supabase.from("crm_leads").select(LEAD_SELECT).eq("account_id", req.accountId).order("created_at", { ascending: true }).limit(10000);
    if (req.query.pipelineId) q = q.eq("pipeline_id", req.query.pipelineId);
    if (req.query.from) q = q.gte("created_at", `${req.query.from}T00:00:00`);
    if (req.query.to) q = q.lte("created_at", `${req.query.to}T23:59:59`);
    if (await hasArchiveCols()) { q = q.is("deleted_at", null); if (req.query.archived === "0") q = q.is("archived_at", null); }
    const { data: leads, error } = await q;
    if (error) throw error;
    const { data: pipes } = await supabase.from("crm_pipelines").select("id, name, stages, fields").eq("account_id", req.accountId);
    const { data: acc } = await supabase.from("accounts").select("name").eq("id", req.accountId).maybeSingle();
    const pipeOf = new Map((pipes || []).map((p) => [p.id, p]));
    const safe = (x, fb = "Sem nome") => String(x || fb).replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || fb;
    const MESES = ["01 Janeiro", "02 Fevereiro", "03 Março", "04 Abril", "05 Maio", "06 Junho", "07 Julho", "08 Agosto", "09 Setembro", "10 Outubro", "11 Novembro", "12 Dezembro"];
    const fieldVal = (l, re) => {
      const fields = pipeOf.get(l.pipeline_id)?.fields || [];
      const f = fields.find((x) => re.test(x.id) || re.test(x.label || ""));
      return f ? (l.custom || {})[f.id] : null;
    };
    const levelName = (l, lv) => {
      if (lv === "mes") { const d = new Date(l.created_at); return `${d.getFullYear()}/${MESES[d.getMonth()]}`; }
      if (lv === "seguradora") return safe(fieldVal(l, /seguradora|^cia$|companhia/i), "Sem seguradora");
      if (lv === "produto") return safe(fieldVal(l, /^produto|produto/i) || fieldVal(l, /ramo|tipo_seguro|tipo de seguro/i) || l.crm_lead_products?.[0]?.crm_products?.name, "Sem produto");
      if (lv === "etapa") return safe(pipeOf.get(l.pipeline_id)?.stages?.find((s) => s.id === l.stage)?.name || l.stage, "Sem etapa");
      if (lv === "responsavel") return safe(l.owner?.name, "Sem responsável");
      return "Outros";
    };
    const stamp = new Date().toISOString().slice(0, 10);
    const root = safe(`CRM ${acc?.name || ""} ${stamp}`);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(root)}.zip"`);
    const zip = createZip(res);
    // Planilha geral (abre no Excel)
    const allFields = [...new Map((pipes || []).flatMap((p) => p.fields || []).map((f) => [f.id, f])).values()];
    const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Nome", "Empresa", "Telefone", "E-mail", "Funil", "Etapa", "Situação", "Responsável", "Valor", "Criado em", "Arquivado", ...allFields.map((f) => f.label), "Produtos"];
    const rows = [head.map(csvCell).join(";")];
    let totalBytes = 0;
    for (const l of leads || []) {
      const p = pipeOf.get(l.pipeline_id);
      const stage = p?.stages?.find((s) => s.id === l.stage)?.name || l.stage || "";
      const situ = l.outcome === "won" ? "Ganho" : l.outcome === "lost" ? "Perdido" : "Em andamento";
      const prods = (l.crm_lead_products || []).map((x) => x.crm_products?.name).filter(Boolean).join(", ");
      rows.push([l.name, l.company, l.phone, l.email, p?.name, stage, situ, l.owner?.name, l.value, new Date(l.created_at).toLocaleDateString("pt-BR"), l.archived_at ? "Sim" : "",
        ...allFields.map((f) => (l.custom || {})[f.id]), prods].map(csvCell).join(";"));
      const folder = [root, ...levels.map((lv) => levelName(l, lv)), safe(`${l.name}${l.company && l.company !== l.name ? ` - ${l.company}` : ""}`)].join("/");
      const lines = [
        `CLIENTE: ${l.name || ""}`, l.company ? `Empresa: ${l.company}` : null, l.phone ? `Telefone: ${l.phone}` : null, l.email ? `E-mail: ${l.email}` : null,
        `Funil: ${p?.name || ""}`, `Etapa: ${stage}`, `Situação: ${situ}${l.lost_reason ? ` (${l.lost_reason})` : ""}`, l.owner?.name ? `Responsável: ${l.owner.name}` : null,
        l.value != null ? `Valor: R$ ${Number(l.value).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : null,
        `Criado em: ${new Date(l.created_at).toLocaleString("pt-BR")}`, "", "DADOS DO CARD",
        ...(p?.fields || []).map((f) => `${f.label}: ${(l.custom || {})[f.id] ?? ""}`),
        prods ? `Produtos: ${prods}` : null, "", "HISTÓRICO",
        ...(l.history || []).filter((h) => h.type === "note" || h.type === "whats" || h.type === "stage" || h.type === "outcome").map((h) =>
          `${h.at ? new Date(h.at).toLocaleString("pt-BR") : ""} · ${h.type === "note" ? "Anotação" : h.type === "whats" ? "WhatsApp" : h.type === "stage" ? "Mudou de etapa" : "Resultado"}${h.by ? ` (${h.by})` : ""}${h.text ? `: ${h.text}` : ""}`),
        ...(l.checklist || []).length ? ["", "CHECKLIST", ...(l.checklist || []).map((c) => `[${c.done ? "x" : " "}] ${c.text}`)] : []
      ].filter((x) => x !== null);
      await zip.add(`${folder}/Dados do cliente.txt`, "\ufeff" + lines.join("\r\n"));
      if (withFiles) {
        for (const a of l.attachments || []) {
          if (!a?.url || totalBytes > 1500 * 1024 * 1024) continue;
          try {
            const r = await fetch(a.url);
            if (!r.ok) continue;
            const buf = Buffer.from(await r.arrayBuffer());
            totalBytes += buf.length;
            await zip.add(`${folder}/Anexos/${safe(a.name, "arquivo")}`, buf);
          } catch {}
        }
      }
    }
    await zip.add(`${root}/Planilha geral.csv`, "\ufeff" + rows.join("\r\n"));
    await zip.finish();
  } catch (err) {
    if (!res.headersSent) fail(res, err); else try { res.end(); } catch {}
  }
});

// ---------------------------------------------------------------- Produtos / serviços
router.get("/products", async (req, res) => {
  try {
    const { data, error } = await supabase.from("crm_products").select("*").eq("account_id", req.accountId).order("name");
    if (error) throw error;
    res.json(data.map((p) => ({ ...p, price: Number(p.price) })));
  } catch (err) { fail(res, err); }
});
router.post("/products", async (req, res) => {
  try {
    const b = req.body || {};
    if (!String(b.name || "").trim()) return res.status(400).json({ error: "Dê um nome ao produto." });
    const { data, error } = await supabase.from("crm_products").insert({
      account_id: req.accountId, name: String(b.name).trim().slice(0, 120), description: b.description || null,
      price: money(b.price), recurring: !!b.recurring, active: b.active !== false,
      ...(b.parentId ? { parent_id: b.parentId } : {}),
      ...(b.vigenciaTipo ? { vigencia_tipo: b.vigenciaTipo, vigencia_meses: Math.max(1, parseInt(b.vigenciaMeses, 10) || 12) } : {})
    }).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (err) { fail(res, err); }
});
// Importa todos os ramos de seguro como produtos, com os subprodutos dentro (não duplica)
router.post("/products/import-ramos", async (req, res) => {
  try {
    const { data: cur, error } = await supabase.from("crm_products").select("id, name, parent_id").eq("account_id", req.accountId);
    if (error) throw error;
    const key = (n) => String(n || "").trim().toLowerCase();
    let created = 0;
    for (const [ramo, subs] of Object.entries(RAMOS)) {
      let parent = cur.find((p) => !p.parent_id && key(p.name) === key(ramo));
      if (!parent) {
        const { data: np, error: e1 } = await supabase.from("crm_products").insert({ account_id: req.accountId, name: ramo, price: 0, active: true }).select("id, name, parent_id").single();
        if (e1) throw e1;
        parent = np; cur.push(np); created++;
      }
      const missing = subs.filter((sname) => !cur.some((p) => p.parent_id === parent.id && key(p.name) === key(sname)));
      if (missing.length) {
        const { data: ins, error: e2 } = await supabase.from("crm_products")
          .insert(missing.map((sname) => ({ account_id: req.accountId, name: sname, price: 0, active: true, parent_id: parent.id }))).select("id, name, parent_id");
        if (e2) throw e2;
        cur.push(...ins); created += ins.length;
      }
    }
    res.json({ created });
  } catch (err) {
    if (/parent_id/.test(err.message || "")) return res.status(500).json({ error: "Rode a migration 036 no Supabase (subprodutos)." });
    fail(res, err);
  }
});
router.patch("/products/:id", async (req, res) => {
  try {
    const b = req.body || {};
    const patch = {};
    if (b.name !== undefined) patch.name = String(b.name).slice(0, 120);
    if (b.description !== undefined) patch.description = b.description;
    if (b.price !== undefined) patch.price = money(b.price);
    if (b.recurring !== undefined) patch.recurring = !!b.recurring;
    if (b.active !== undefined) patch.active = !!b.active;
    if (b.parentId !== undefined) patch.parent_id = b.parentId && b.parentId !== req.params.id ? b.parentId : null;
    if (b.vigenciaTipo !== undefined) patch.vigencia_tipo = ["anual", "recorrente", "prazo", "pontual"].includes(b.vigenciaTipo) ? b.vigenciaTipo : "anual";
    if (b.vigenciaMeses !== undefined) patch.vigencia_meses = Math.max(1, Math.min(600, parseInt(b.vigenciaMeses, 10) || 12));
    let { data, error } = await supabase.from("crm_products").update(patch).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.delete("/products/:id", async (req, res) => {
  try {
    const { error } = await supabase.from("crm_products").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});

// ---------------------------------------------------------------- Agenda
router.get("/events", async (req, res) => {
  try {
    let q = supabase.from("crm_events").select("*, crm_leads(name, phone, company, pipeline_id), owner:profiles!crm_events_owner_id_fkey(name)").eq("account_id", req.accountId).order("starts_at").limit(2000);
    if (req.query.done === "1") q = q.eq("done", true);
    if (req.query.done === "0") q = q.eq("done", false);
    if (req.query.ownerId && isManager(req) && /^[0-9a-f-]{36}$/.test(req.query.ownerId)) q = q.or(`owner_id.eq.${req.query.ownerId},notify->owners.cs.["${req.query.ownerId}"]`);
    if (req.query.from) q = q.gte("starts_at", req.query.from);
    if (req.query.to) q = q.lte("starts_at", req.query.to);
    if (req.query.leadId) q = q.eq("lead_id", req.query.leadId);
    if (!isManager(req)) q = q.or(`owner_id.eq.${req.userId},notify->owners.cs.["${req.userId}"]`);
    const { data, error } = await q;
    if (error) throw error;
    // Tarefas antigas ligadas ao card (aba Tarefas) entram aqui como atividades do tipo "Tarefa"
    let tasks = [];
    try {
      let tq = supabase.from("tasks").select("id, title, description, assignee_id, due_at, created_at, status, lead_id, crm_leads(name, phone, company, pipeline_id), assignee:profiles!tasks_assignee_id_fkey(name)")
        .eq("account_id", req.accountId).not("lead_id", "is", null).limit(2000);
      if (req.query.leadId) tq = tq.eq("lead_id", req.query.leadId);
      if (req.query.done === "1") tq = tq.eq("status", "done");
      if (req.query.done === "0") tq = tq.eq("status", "open");
      if (req.query.from) tq = tq.gte("due_at", req.query.from);
      if (req.query.to) tq = tq.lte("due_at", req.query.to);
      const ownerF = !isManager(req) ? req.userId : req.query.ownerId && /^[0-9a-f-]{36}$/.test(req.query.ownerId) ? req.query.ownerId : null;
      if (ownerF) tq = tq.eq("assignee_id", ownerF);
      const { data: tl0 } = await tq;
      let tl = tl0 || [];
      // Tarefas antigas sem vínculo: liga pelo "Lead do CRM: <nome>" da descrição (só leitura, nada é alterado)
      let oq = supabase.from("tasks").select("id, title, description, assignee_id, due_at, created_at, status, lead_id, assignee:profiles!tasks_assignee_id_fkey(name)")
        .eq("account_id", req.accountId).is("lead_id", null).ilike("description", "%Lead do CRM:%").limit(2000);
      if (req.query.done === "1") oq = oq.eq("status", "done");
      if (req.query.done === "0") oq = oq.eq("status", "open");
      if (ownerF) oq = oq.eq("assignee_id", ownerF);
      const { data: old } = await oq;
      if (old?.length) {
        const nameOf = (t) => (String(t.description).match(/Lead do CRM:\s*(.+)/) || [])[1]?.trim();
        const names = [...new Set(old.map(nameOf).filter(Boolean))];
        const { data: ls } = names.length ? await supabase.from("crm_leads").select("id, name, phone, company, pipeline_id").eq("account_id", req.accountId).in("name", names.slice(0, 500)) : { data: [] };
        const byName = new Map();
        for (const l of ls || []) byName.set(l.name, byName.has(l.name) ? null : l);
        for (const t of old) {
          const l = byName.get(nameOf(t));
          if (!l) continue;
          if (req.query.leadId && l.id !== req.query.leadId) continue;
          tl.push({ ...t, lead_id: l.id, crm_leads: l });
        }
      }
      tasks = tl.map((t) => ({
        id: `task:${t.id}`, source: "task", title: t.title, kind: "tarefa", startsAt: t.due_at || t.created_at, endsAt: null, done: t.status === "done",
        notes: (() => { const d = String(t.description || "").split(/\r?\n/).filter((l) => !/^\s*(Lead do CRM|Funil|WhatsApp|Conversa):/i.test(l)).join("\n").trim(); return d && d !== t.title ? `${t.title}\n${d}` : t.title; })(), owners: [t.assignee_id].filter(Boolean), files: [],
        leadId: t.lead_id, leadName: t.crm_leads?.name || null, leadCompany: t.crm_leads?.company || null, pipelineId: t.crm_leads?.pipeline_id || null, createdAt: t.created_at,
        leadPhone: t.crm_leads?.phone || null, ownerId: t.assignee_id, ownerName: t.assignee?.name || null, meetLink: null, googleEventId: null
      }));
    } catch {}
    res.json([...tasks, ...data.map((e) => ({
      owners: [e.owner_id, ...((e.notify?.owners || []).filter((x) => x !== e.owner_id))].filter(Boolean), files: e.notify?.files || [], billing: e.notify?.billing || null,
      id: e.id, title: e.title, kind: e.kind, startsAt: e.starts_at, endsAt: e.ends_at, done: e.done, notes: e.notes,
      leadId: e.lead_id, leadName: e.crm_leads?.name || null, leadCompany: e.crm_leads?.company || null, pipelineId: e.crm_leads?.pipeline_id || null, createdAt: e.created_at, leadPhone: e.crm_leads?.phone || null, ownerId: e.owner_id, ownerName: e.owner?.name || null,
      meetLink: e.meet_link || null, googleEventId: e.google_event_id || null,
      status: e.notify?.status || (e.done ? "compareceu" : "agendada"), reminders: !!e.notify?.reminders, confirmSentAt: e.notify?.r24h || null
    }))].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)));
  } catch (err) { fail(res, err); }
});
// Tipos de atividade criados pela equipe (os que já foram usados em alguma atividade)
const BASE_KINDS = ["reuniao", "call", "followup", "tarefa", "email", "whatsapp", "proposta", "visita", "cobranca"];
router.get("/activity-kinds", async (req, res) => {
  try {
    const { data, error } = await supabase.from("crm_events").select("kind").eq("account_id", req.accountId).order("created_at", { ascending: false }).limit(3000);
    if (error) throw error;
    const seen = new Map();
    for (const r of data || []) {
      const k = String(r.kind || "").trim();
      if (!k || BASE_KINDS.includes(k) || seen.has(k.toLowerCase())) continue;
      seen.set(k.toLowerCase(), k);
    }
    res.json([...seen.values()].slice(0, 30));
  } catch (err) { fail(res, err); }
});
router.post("/events", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.startsAt) return res.status(400).json({ error: "Escolha data e hora." });
    const { data, error } = await supabase.from("crm_events").insert({
      account_id: req.accountId, lead_id: b.leadId || null, title: String(b.title || "Reunião").slice(0, 120), kind: String(b.kind || "reuniao").trim().slice(0, 40) || "reuniao",
      starts_at: b.startsAt, ends_at: b.endsAt || null, notes: b.notes || null, owner_id: (Array.isArray(b.owners) && b.owners[0]) || b.ownerId || req.userId, done: !!b.done,
      ...(Array.isArray(b.owners) && b.owners.length > 1 || Array.isArray(b.files) && b.files.length ? { notify: { owners: (b.owners || []).slice(1, 10), files: (b.files || []).slice(0, 10) } } : {})
    }).select().single();
    if (error) throw error;
    if (b.leadId) await supabase.from("crm_leads").update({ last_interaction_at: new Date().toISOString() }).eq("id", b.leadId);
    // Google Agenda + Meet (se o usuário conectou a conta Google)
    let google = null, googleError = null;
    if (b.google) {
      try {
        let attendee = null, leadName = "";
        if (b.leadId) {
          const { data: lead } = await supabase.from("crm_leads").select("name, email").eq("id", b.leadId).maybeSingle();
          attendee = b.inviteLead ? lead?.email || null : null;
          leadName = lead?.name || "";
        }
        google = await createGoogleEvent(b.ownerId || req.userId, {
          title: leadName ? `${data.title} · ${leadName}` : data.title, startsAt: data.starts_at, endsAt: data.ends_at,
          description: data.notes || "", attendeeEmail: attendee, meet: b.meet !== false
        });
        if (google) await supabase.from("crm_events").update({ google_event_id: google.eventId, meet_link: google.meetLink }).eq("id", data.id);
        else googleError = "Conecte sua conta Google (CRM → Agenda) para criar o evento com Meet.";
      } catch (err) { googleError = err.message; }
    }
    // Avisar o cliente (WhatsApp / e-mail com convite) e lembretes
    let notifyResult = null;
    if (b.leadId && (b.notifyWhatsApp || b.notifyEmail || b.reminders)) {
      const { notifyMeeting } = await import("../meetingNotify.js");
      notifyResult = await notifyMeeting(req.accountId, data.id, { whatsapp: !!b.notifyWhatsApp, email: !!b.notifyEmail, reminders: !!b.reminders }, req.userName).catch((e) => ({ error: e.message }));
    }
    res.status(201).json({ ...data, meet_link: google?.meetLink || null, googleError, notifyResult });
  } catch (err) { fail(res, err); }
});
// ---------------------------------------------------------------- Agenda da clínica (consultas)
export const APPT_STATUS = ["agendada", "confirmada", "remarcar", "compareceu", "faltou", "cancelada"];
/** Nova consulta: acha (ou cria) o paciente no CRM pelo telefone e marca no horário do profissional. */
router.post("/appointments", async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.startsAt) return res.status(400).json({ error: "Escolha o dia e o horário." });
    const ownerId = b.ownerId || req.userId;
    let leadId = b.leadId || null;
    if (!leadId) {
      const phone = br55(b.phone);
      if (phone.length < 12) return res.status(400).json({ error: "Informe o WhatsApp do paciente com DDD." });
      const { data: found } = await supabase.from("crm_leads").select("id, phone").eq("account_id", req.accountId).is("deleted_at", null).ilike("phone", `%${phone.slice(-8)}`).limit(5);
      leadId = (found || []).find((l) => onlyDigits(l.phone).endsWith(phone.slice(-8)))?.id || null;
      if (!leadId) {
        const { data: pipe } = await supabase.from("crm_pipelines").select("id, stages").eq("account_id", req.accountId).order("created_at").limit(1).maybeSingle();
        const { data: lead, error } = await supabase.from("crm_leads").insert({ account_id: req.accountId, name: String(b.name || "").trim() || phone, phone, pipeline_id: pipe?.id || null, stage: pipe?.stages?.[0]?.id || null, owner_id: ownerId, source: "agenda", stage_changed_at: new Date().toISOString() }).select("id").single();
        if (error) throw error;
        leadId = lead.id;
      }
    }
    // Conflito: o profissional já tem consulta nesse horário
    const s = new Date(b.startsAt).getTime(), e = b.endsAt ? new Date(b.endsAt).getTime() : s + 30 * 60000;
    const { data: same } = await supabase.from("crm_events").select("id, starts_at, ends_at, notify").eq("account_id", req.accountId).eq("owner_id", ownerId)
      .gte("starts_at", new Date(s - 8 * 3600e3).toISOString()).lt("starts_at", new Date(e).toISOString());
    if ((same || []).some((x) => x.notify?.status !== "cancelada" && new Date(x.ends_at || new Date(x.starts_at).getTime() + 30 * 60000).getTime() > s)) return res.status(409).json({ error: "Esse profissional já tem um compromisso nesse horário." });
    const { data, error } = await supabase.from("crm_events").insert({
      account_id: req.accountId, lead_id: leadId, title: String(b.title || "Consulta").slice(0, 120), kind: "consulta",
      starts_at: new Date(s).toISOString(), ends_at: new Date(e).toISOString(), notes: b.notes || null, owner_id: ownerId, done: false,
      notify: { status: "agendada", reminders: b.reminders !== false }
    }).select().single();
    if (error) throw error;
    let notifyResult = null;
    if (b.notifyNow) {
      const { notifyMeeting } = await import("../meetingNotify.js");
      notifyResult = await notifyMeeting(req.accountId, data.id, { whatsapp: true, reminders: b.reminders !== false }, req.userName).catch((err) => ({ whatsapp: `erro: ${err.message}` }));
    }
    res.status(201).json({ id: data.id, leadId, notifyResult });
  } catch (err) { fail(res, err); }
});

router.post("/events/:id/notify", async (req, res) => {
  try {
    const { notifyMeeting } = await import("../meetingNotify.js");
    res.json(await notifyMeeting(req.accountId, req.params.id, { whatsapp: !!req.body?.whatsapp, email: !!req.body?.email, reminders: req.body?.reminders }, req.userName));
  } catch (err) { fail(res, err); }
});
router.patch("/events/:id", async (req, res) => {
  try {
    const b = req.body || {};
    if (req.params.id.startsWith("task:")) {
      const patch = {};
      if (b.done !== undefined) { patch.status = b.done ? "done" : "open"; patch.done_at = b.done ? new Date().toISOString() : null; patch.stage = b.done ? "done" : "todo"; }
      if (b.title !== undefined) patch.title = String(b.title).slice(0, 200);
      if (b.notes !== undefined) patch.description = b.notes;
      if (b.startsAt !== undefined) patch.due_at = b.startsAt;
      if (Array.isArray(b.owners) && b.owners[0]) patch.assignee_id = b.owners[0];
      let { data, error } = await supabase.from("tasks").update(patch).eq("account_id", req.accountId).eq("id", req.params.id.slice(5)).select().single();
      if (error && /stage/.test(error.message)) { delete patch.stage; ({ data, error } = await supabase.from("tasks").update(patch).eq("account_id", req.accountId).eq("id", req.params.id.slice(5)).select().single()); }
      if (error) throw error;
      return res.json(data);
    }
    const patch = {};
    for (const [k, col] of [["title", "title"], ["kind", "kind"], ["startsAt", "starts_at"], ["endsAt", "ends_at"], ["notes", "notes"], ["done", "done"]]) if (b[k] !== undefined) patch[col] = b[k];
    // Situação da consulta (agenda da clínica): fica no campo notify, sem mudar o banco
    if (b.status !== undefined && APPT_STATUS.includes(b.status)) {
      const { data: cur } = await supabase.from("crm_events").select("notify").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
      patch.notify = { ...(cur?.notify || {}), status: b.status };
      patch.done = b.status === "compareceu";
      if (b.status === "cancelada" || b.status === "faltou") patch.notify.awaitConv = null;
    }
    if (Array.isArray(b.owners) || Array.isArray(b.files)) {
      const { data: cur } = await supabase.from("crm_events").select("notify").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
      const n = { ...(cur?.notify || {}) };
      if (Array.isArray(b.owners) && b.owners.length) { patch.owner_id = b.owners[0]; n.owners = b.owners.slice(1, 10); }
      if (Array.isArray(b.files)) n.files = b.files.slice(0, 10);
      patch.notify = n;
    }
    const { data, error } = await supabase.from("crm_events").update(patch).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) { fail(res, err); }
});
router.delete("/events/:id", async (req, res) => {
  try {
    if (req.params.id.startsWith("task:")) {
      const { error } = await supabase.from("tasks").delete().eq("account_id", req.accountId).eq("id", req.params.id.slice(5));
      if (error) throw error;
      return res.sendStatus(204);
    }
    const { data: ev } = await supabase.from("crm_events").select("google_event_id, owner_id").eq("account_id", req.accountId).eq("id", req.params.id).maybeSingle();
    if (ev?.google_event_id) deleteGoogleEvent(ev.owner_id || req.userId, ev.google_event_id);
    const { error } = await supabase.from("crm_events").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});


/* ---------------------------------------------------------------- Apólices (vigência e cobrança) */
const addMonths = (ymd, n) => { const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10); };
const withDay = (ymd, day) => { if (!day) return ymd; const [y, m] = ymd.split("-").map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`; };
const mapPolicy = (p, inst = []) => ({
  id: p.id, leadId: p.lead_id, productId: p.product_id, product: p.product_name || "", insurer: p.insurer || "", number: p.number || "", tipo: p.tipo,
  start: p.start_date, end: p.end_date, payment: p.payment, installments: p.installments, amount: p.amount != null ? Number(p.amount) : null, premium: p.premium != null ? Number(p.premium) : null,
  dueDay: p.due_day, commission: p.commission_pct != null ? Number(p.commission_pct) : null, billing: p.billing || {}, renewalDays: p.renewal_days, renewalLeadId: p.renewal_lead_id,
  status: p.status, notes: p.notes || "", createdAt: p.created_at,
  parcels: inst.filter((i) => i.policy_id === p.id).sort((a, b) => a.n - b.n).map((i) => ({ id: i.id, n: i.n, total: i.total, due: i.due_date, amount: i.amount != null ? Number(i.amount) : null, paidAt: i.paid_at, eventId: i.event_id }))
});

/** Cria as parcelas (e as atividades de cobrança, se pedidas) de uma apólice. Recorrente: gera 12 meses à frente. */
async function buildInstallments(pol, lead, ownerId, fromN = 1) {
  const recurrent = pol.payment === "mensal" || pol.tipo === "recorrente";
  const total = recurrent ? null : pol.payment === "parcelado" ? Math.max(1, pol.installments || 1) : 1;
  const count = recurrent ? 12 : total - fromN + 1;
  if (count <= 0) return;
  const first = withDay(pol.start_date || new Date().toISOString().slice(0, 10), pol.due_day);
  const rows = [];
  for (let i = 0; i < count; i++) {
    const n = fromN + i;
    rows.push({ account_id: pol.account_id, policy_id: pol.id, lead_id: pol.lead_id, n, total, due_date: withDay(addMonths(first, n - 1), pol.due_day), amount: pol.amount });
  }
  const { data: ins, error } = await supabase.from("crm_installments").insert(rows).select();
  if (error) throw error;
  const b = pol.billing || {};
  if (!b.enabled || !pol.lead_id) return;
  const before = Math.max(0, parseInt(b.daysBefore, 10) || 0);
  for (const i of ins) {
    const d = new Date(`${i.due_date}T09:00:00-03:00`); d.setDate(d.getDate() - before);
    const valor = i.amount != null ? Number(i.amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "";
    const { data: ev } = await supabase.from("crm_events").insert({
      account_id: pol.account_id, lead_id: pol.lead_id, kind: "cobranca", owner_id: ownerId || null, starts_at: d.toISOString(),
      title: `Cobrança ${i.total ? `parcela ${i.n}/${i.total}` : `mensalidade ${String(i.due_date).slice(5, 7)}/${String(i.due_date).slice(0, 4)}`}${valor ? ` · ${valor}` : ""}`.slice(0, 120),
      notes: `${pol.product_name || "Seguro"}${pol.insurer ? ` · ${pol.insurer}` : ""} · vence ${String(i.due_date).split("-").reverse().join("/")}`,
      notify: { billing: { policyId: pol.id, installmentId: i.id, due: i.due_date, amount: i.amount, n: i.n, total: i.total, template: b.template || null, needsAttachment: !!b.needsAttachment } }
    }).select("id").single();
    if (ev) await supabase.from("crm_installments").update({ event_id: ev.id }).eq("id", i.id);
  }
}

router.get("/policies", async (req, res) => {
  try {
    let q = supabase.from("crm_policies").select("*").eq("account_id", req.accountId).order("end_date", { ascending: true, nullsFirst: false }).limit(5000);
    if (req.query.leadId) q = q.eq("lead_id", req.query.leadId);
    if (req.query.leadIds) q = q.in("lead_id", String(req.query.leadIds).split(",").filter(Boolean).slice(0, 200));
    const { data, error } = await q;
    if (error) return res.status(error.code === "42P01" || /crm_policies/.test(error.message) ? 200 : 500).json(error.code === "42P01" || /crm_policies/.test(error.message) ? { missing: true, policies: [] } : { error: error.message });
    const ids = (data || []).map((p) => p.id);
    let inst = [];
    for (let i = 0; i < ids.length; i += 200) {
      const { data: x } = await supabase.from("crm_installments").select("*").in("policy_id", ids.slice(i, i + 200));
      inst = inst.concat(x || []);
    }
    let pols = (data || []).map((p) => mapPolicy(p, inst));
    if (req.query.summary) {
      const leadIds = [...new Set(pols.map((p) => p.leadId).filter(Boolean))];
      const names = new Map();
      for (let i = 0; i < leadIds.length; i += 300) {
        const { data: ls } = await supabase.from("crm_leads").select("id, name, owner_id, pipeline_id, owner:profiles!crm_leads_owner_id_fkey(name)").in("id", leadIds.slice(i, i + 300));
        for (const l of ls || []) names.set(l.id, l);
      }
      if (!isManager(req)) pols = pols.filter((p) => names.get(p.leadId)?.owner_id === req.userId);
      pols = pols.map((p) => ({ ...p, leadName: names.get(p.leadId)?.name || "", ownerName: names.get(p.leadId)?.owner?.name || "", pipelineId: names.get(p.leadId)?.pipeline_id || null }));
    }
    res.json({ policies: pols });
  } catch (err) { fail(res, err); }
});
router.post("/policies", async (req, res) => {
  try {
    const b = req.body || {};
    const { data: lead } = await supabase.from("crm_leads").select("id, owner_id").eq("account_id", req.accountId).eq("id", b.leadId).maybeSingle();
    if (!lead) return res.status(404).json({ error: "Negócio não encontrado." });
    const tipo = ["anual", "recorrente", "prazo", "pontual"].includes(b.tipo) ? b.tipo : "anual";
    const row = {
      account_id: req.accountId, lead_id: lead.id, product_id: b.productId || null, product_name: String(b.product || "").slice(0, 160) || null, insurer: String(b.insurer || "").slice(0, 120) || null,
      number: String(b.number || "").slice(0, 80) || null, tipo, start_date: b.start || null, end_date: tipo === "recorrente" ? null : b.end || null,
      payment: ["avista", "parcelado", "mensal"].includes(b.payment) ? b.payment : "avista", installments: Math.max(1, Math.min(120, parseInt(b.installments, 10) || 1)),
      amount: b.amount !== "" && b.amount != null ? money(b.amount) : null, premium: b.premium !== "" && b.premium != null ? money(b.premium) : null,
      due_day: b.dueDay ? Math.max(1, Math.min(31, parseInt(b.dueDay, 10))) : null, commission_pct: b.commission !== "" && b.commission != null ? Number(String(b.commission).replace(",", ".")) || null : null,
      billing: b.billing && b.billing.enabled ? { enabled: true, daysBefore: Math.max(0, parseInt(b.billing.daysBefore, 10) || 0), template: b.billing.template || null, needsAttachment: !!b.billing.needsAttachment } : { enabled: false },
      renewal_days: tipo === "anual" || tipo === "prazo" ? (b.renewalDays === 0 || b.renewalDays === "0" ? 0 : Math.max(1, parseInt(b.renewalDays, 10) || 60)) : 0, notes: b.notes || null, created_by: req.userId
    };
    const { data: pol, error } = await supabase.from("crm_policies").insert(row).select().single();
    if (error) throw /crm_policies|42P01/.test(error.message + error.code) ? new Error("Rode a migration 043 (apólices) no Supabase.") : error;
    await buildInstallments(pol, lead, b.billingOwnerId || lead.owner_id || req.userId);
    await pushHistory(lead.id, [{ type: "note", text: `📄 Apólice registrada: ${row.product_name || "Seguro"}${row.insurer ? ` · ${row.insurer}` : ""}${row.number ? ` · nº ${row.number}` : ""}${row.end_date ? ` · vigência até ${row.end_date.split("-").reverse().join("/")}` : row.tipo === "recorrente" ? " · recorrente" : ""}`, by: req.userName || null, byId: req.userId }]);
    res.status(201).json(mapPolicy(pol));
  } catch (err) { fail(res, err); }
});
router.patch("/policies/:id", async (req, res) => {
  try {
    const b = req.body || {};
    const patch = { updated_at: new Date().toISOString() };
    for (const [k, col] of [["insurer", "insurer"], ["number", "number"], ["start", "start_date"], ["end", "end_date"], ["notes", "notes"], ["product", "product_name"]]) if (b[k] !== undefined) patch[col] = b[k] || null;
    if (b.commission !== undefined) patch.commission_pct = b.commission === "" || b.commission == null ? null : Number(String(b.commission).replace(",", ".")) || null;
    if (b.renewalDays !== undefined) patch.renewal_days = Math.max(0, parseInt(b.renewalDays, 10) || 0);
    if (b.status && ["ativa", "cancelada", "renovada", "encerrada"].includes(b.status)) patch.status = b.status;
    const { data, error } = await supabase.from("crm_policies").update(patch).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    if (patch.status === "cancelada" || patch.status === "encerrada") {
      // cancela as cobranças futuras ainda não pagas
      const { data: open } = await supabase.from("crm_installments").select("id, event_id").eq("policy_id", data.id).is("paid_at", null).gte("due_date", new Date().toISOString().slice(0, 10));
      const evIds = (open || []).map((i) => i.event_id).filter(Boolean);
      if (evIds.length) await supabase.from("crm_events").delete().in("id", evIds).eq("done", false);
      if (open?.length) await supabase.from("crm_installments").delete().in("id", open.map((i) => i.id));
    }
    res.json(mapPolicy(data));
  } catch (err) { fail(res, err); }
});
router.delete("/policies/:id", async (req, res) => {
  try {
    const { data: inst } = await supabase.from("crm_installments").select("event_id").eq("policy_id", req.params.id);
    const evIds = (inst || []).map((i) => i.event_id).filter(Boolean);
    if (evIds.length) await supabase.from("crm_events").delete().in("id", evIds).eq("account_id", req.accountId);
    const { error } = await supabase.from("crm_policies").delete().eq("account_id", req.accountId).eq("id", req.params.id);
    if (error) throw error;
    res.sendStatus(204);
  } catch (err) { fail(res, err); }
});
router.patch("/installments/:id", async (req, res) => {
  try {
    const paid = !!req.body?.paid;
    const { data, error } = await supabase.from("crm_installments").update({ paid_at: paid ? new Date().toISOString() : null }).eq("account_id", req.accountId).eq("id", req.params.id).select().single();
    if (error) throw error;
    if (paid && data.event_id) await supabase.from("crm_events").update({ done: true }).eq("id", data.event_id);
    res.json(data);
  } catch (err) { fail(res, err); }
});

/** Rotina diária: abre a renovação X dias antes do fim e mantém 12 meses de mensalidades nas apólices recorrentes. */
export async function runPolicyJobs() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const { data: pols, error } = await supabase.from("crm_policies").select("*").eq("status", "ativa").limit(5000);
    if (error) return;
    for (const p of pols || []) {
      try {
        if (p.end_date && !p.renewal_lead_id && p.lead_id && (p.tipo === "anual" || p.tipo === "prazo") && p.renewal_days > 0) {
          const limit = new Date(`${p.end_date}T12:00:00Z`); limit.setUTCDate(limit.getUTCDate() - (p.renewal_days ?? 60));
          if (limit.toISOString().slice(0, 10) <= today) {
            const { data: l } = await supabase.from("crm_leads").select("*").eq("id", p.lead_id).maybeSingle();
            if (l) {
              const { data: pipe } = await supabase.from("crm_pipelines").select("stages, fields").eq("id", l.pipeline_id).maybeSingle();
              const custom = { ...(l.custom || {}) };
              const kindF = (pipe?.fields || []).find((f) => f.kind || /tipo de neg/i.test(f.label || ""));
              if (kindF) custom[kindF.id] = (kindF.options || []).find((o) => /renova/i.test(o)) || "Renovação";
              const endBr = p.end_date.split("-").reverse().join("/");
              const { data: nl } = await supabase.from("crm_leads").insert({
                account_id: l.account_id, pipeline_id: l.pipeline_id, stage: pipe?.stages?.[0]?.id || l.stage, name: l.name, phone: l.phone, email: l.email, company: l.company,
                value: p.premium ?? l.value, owner_id: l.owner_id, tag_ids: l.tag_ids || [], source: "Renovação", conversation_id: l.conversation_id, custom,
                notes: `Renovação da apólice ${p.number || ""} (${p.product_name || "seguro"}${p.insurer ? ` · ${p.insurer}` : ""}), vigência até ${endBr}.`
              }).select("id").single();
              if (nl) {
                await supabase.from("crm_policies").update({ renewal_lead_id: nl.id }).eq("id", p.id);
                await supabase.from("crm_events").insert({ account_id: l.account_id, lead_id: nl.id, kind: "call", owner_id: l.owner_id, starts_at: new Date().toISOString(), title: `Renovar: ${p.product_name || "seguro"} vence em ${endBr}`.slice(0, 120) });
                await pushHistory(l.id, [{ type: "note", text: `🔁 Renovação aberta automaticamente (vence ${endBr}).` }]);
              }
            }
          }
        }
        if (p.end_date && p.end_date < today && p.renewal_lead_id) {
          // mantém ativa até a renovação ser ganha/perdida; nada a fazer aqui
        }
        if (p.payment === "mensal" || p.tipo === "recorrente") {
          const { data: last } = await supabase.from("crm_installments").select("n, due_date").eq("policy_id", p.id).order("n", { ascending: false }).limit(1).maybeSingle();
          const horizon = new Date(); horizon.setMonth(horizon.getMonth() + 6);
          if (last && last.due_date < horizon.toISOString().slice(0, 10)) {
            const { data: l } = await supabase.from("crm_leads").select("owner_id").eq("id", p.lead_id).maybeSingle();
            await buildInstallments(p, null, l?.owner_id, last.n + 1);
          }
        }
      } catch (e) { console.warn("[apólices]", p.id, e.message); }
    }
  } catch (e) { console.warn("[apólices] rotina:", e.message); }
}

// ---------------------------------------------------------------- Metas de vendas
// Guardadas em account_integrations (provider "crm_goals"): { goals: [{ id, name, period, start, end, scope, ownerId, pipelineId, tagId, targetValue, targetCount, entries: [] }] }
// Períodos no horário de Brasília (UTC-3); o servidor roda em UTC.
const BRT = 3 * 3600e3;
const brt = (y, m, d, end = false) => new Date(Date.UTC(y, m, d, end ? 23 : 0, end ? 59 : 0, end ? 59 : 0, end ? 999 : 0) + BRT);
const goalPeriod = (g, now = new Date()) => {
  const l = new Date(now.getTime() - BRT), y = l.getUTCFullYear(), m = l.getUTCMonth();
  if (g.period === "custom" && g.start && g.end) { const [a1, a2, a3] = g.start.split("-").map(Number), [b1, b2, b3] = g.end.split("-").map(Number); return [brt(a1, a2 - 1, a3), brt(b1, b2 - 1, b3, true)]; }
  if (g.period === "quarter") { const q = Math.floor(m / 3) * 3; return [brt(y, q, 1), brt(y, q + 3, 0, true)]; }
  if (g.period === "year") return [brt(y, 0, 1), brt(y, 11, 31, true)];
  return [brt(y, m, 1), brt(y, m + 1, 0, true)];
};
// Filtros com vários itens (vendedores, funis, etiquetas, produtos); aceita o formato antigo de um item só.
const arr = (nv, nOne, ov, oOne) => Array.isArray(nv) ? nv.filter(Boolean).slice(0, 50) : nOne !== undefined ? (nOne ? [nOne] : []) : Array.isArray(ov) ? ov : oOne ? [oOne] : [];
const many = (g, k) => (g[k + "s"]?.length ? g[k + "s"] : g[k] ? [g[k]] : []);
const pids = (g) => g.productIds?.length ? g.productIds : g.productId ? [g.productId] : [];
const readGoals = async (accountId) => (await getIntegration(accountId, "crm_goals"))?.config?.goals || [];
const writeGoals = (accountId, goals) => saveIntegration(accountId, "crm_goals", { goals });
const cleanGoal = (b, old = {}) => ({
  id: old.id || randomUUID(),
  name: String(b.name ?? old.name ?? "Meta").slice(0, 80),
  period: ["month", "quarter", "year", "custom"].includes(b.period) ? b.period : old.period || "month",
  start: /^\d{4}-\d{2}-\d{2}$/.test(b.start || "") ? b.start : old.start ?? null, end: /^\d{4}-\d{2}-\d{2}$/.test(b.end || "") ? b.end : old.end ?? null,
  ownerIds: arr(b.ownerIds, b.ownerId, old.ownerIds, old.ownerId),
  pipelineIds: arr(b.pipelineIds, b.pipelineId, old.pipelineIds, old.pipelineId),
  tagIds: arr(b.tagIds, b.tagId, old.tagIds, old.tagId),
  productIds: arr(b.productIds, b.productId, old.productIds, old.productId),
  ownerId: null, pipelineId: null, tagId: null, productId: null,
  targetValue: Math.max(0, Number(b.targetValue ?? old.targetValue ?? 0) || 0),
  targetCount: Math.max(0, parseInt(b.targetCount ?? old.targetCount ?? 0) || 0),
  entries: old.entries || []
});

router.get("/goals", async (req, res) => {
  try { res.json(await readGoals(req.accountId)); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post("/goals", async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: "Só o gestor cria metas." });
  const b0 = req.body || {};
  if (b0.period === "custom" && (!b0.start || !b0.end || b0.end < b0.start)) return res.status(400).json({ error: "Informe a data de início e a de fim (o fim não pode ser antes do início)." });
  try { const goals = await readGoals(req.accountId); const g = cleanGoal(req.body || {}); goals.push(g); await writeGoals(req.accountId, goals); res.json(g); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.patch("/goals/:id", async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: "Só o gestor edita metas." });
  try {
    const goals = await readGoals(req.accountId); const i = goals.findIndex((g) => g.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: "Meta não encontrada." });
    goals[i] = cleanGoal(req.body || {}, goals[i]); await writeGoals(req.accountId, goals); res.json(goals[i]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete("/goals/:id", async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: "Só o gestor exclui metas." });
  try { await writeGoals(req.accountId, (await readGoals(req.accountId)).filter((g) => g.id !== req.params.id)); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// Lançamento manual (venda fora do CRM): { value, count, note, date }
router.post("/goals/:id/entries", async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: "Só o gestor lança resultados." });
  try {
    const goals = await readGoals(req.accountId); const g = goals.find((x) => x.id === req.params.id);
    if (!g) return res.status(404).json({ error: "Meta não encontrada." });
    const b = req.body || {};
    const e = { id: randomUUID(), value: Number(b.value) || 0, count: parseInt(b.count) || 0, note: String(b.note || "").slice(0, 140), date: b.date || new Date().toISOString().slice(0, 10), by: req.userId };
    g.entries = [...(g.entries || []), e]; await writeGoals(req.accountId, goals); res.json(e);
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.delete("/goals/:id/entries/:entryId", async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ error: "Só o gestor remove lançamentos." });
  try {
    const goals = await readGoals(req.accountId); const g = goals.find((x) => x.id === req.params.id);
    if (!g) return res.status(404).json({ error: "Meta não encontrada." });
    g.entries = (g.entries || []).filter((e) => e.id !== req.params.entryId); await writeGoals(req.accountId, goals); res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
// Progresso: vendas ganhas no CRM (outcome = won, pela data do ganho) + lançamentos manuais.
router.get("/goals/progress", async (req, res) => {
  try {
    const goals = await readGoals(req.accountId);
    if (!goals.length) return res.json([]);
    const now = new Date();
    const ranges = goals.map((g) => goalPeriod(g, now));
    const minStart = new Date(Math.min(...ranges.map((r) => r[0].getTime())));
    // Metas da empresa contam as vendas de todos; por isso a consulta não filtra pelo dono aqui.
    const won = [];
    for (let from = 0; from < 50000; from += 1000) {
      let q = supabase.from("crm_leads").select("id, name, company, value, custom, outcome_at, owner_id, pipeline_id, stage, tag_ids, owner:profiles!crm_leads_owner_id_fkey(name), crm_lead_products(qty, price, product_id)")
        .eq("account_id", req.accountId).eq("outcome", "won").gte("outcome_at", minStart.toISOString()).range(from, from + 999);
      if (await hasArchiveCols()) q = q.is("deleted_at", null);
      const { data, error } = await q; if (error) throw error;
      won.push(...data); if (data.length < 1000) break;
    }
    // Em prospecção: negócios abertos (ainda não ganhos nem perdidos) que batem com o filtro da meta.
    const openDeals = [];
    for (let from = 0; from < 50000; from += 1000) {
      let q = supabase.from("crm_leads").select("id, value, custom, owner_id, pipeline_id, tag_ids, crm_lead_products(qty, price, product_id)")
        .eq("account_id", req.accountId).is("outcome", null).range(from, from + 999);
      if (await hasArchiveCols()) q = q.is("deleted_at", null).is("archived_at", null);
      const { data, error } = await q; if (error) throw error;
      openDeals.push(...data); if (data.length < 1000) break;
    }
    // Só conta o que está numa etapa de ganho de verdade (se o funil tiver uma); evita contar card que
    // foi marcado como ganho por estar numa etapa intermediária com nome parecido.
    const wonPipeIds = [...new Set(won.map((l) => l.pipeline_id).filter(Boolean))];
    const { data: pipesW } = wonPipeIds.length ? await supabase.from("crm_pipelines").select("id, stages").in("id", wonPipeIds) : { data: [] };
    const pipeMap = new Map((pipesW || []).map((p) => [p.id, p.stages || []]));
    for (let i = won.length - 1; i >= 0; i--) {
      const st = pipeMap.get(won[i].pipeline_id) || [];
      if (st.some((x) => WON_RE.test(x.name)) && !st.some((x) => x.id === won[i].stage && WON_RE.test(x.name))) won.splice(i, 1);
    }
    // Produto/ramo: vale o produto adicionado no negócio OU um campo do card com o mesmo nome
    // (muita corretora marca o ramo num campo "Ramo"/"Tipo de seguro" em vez de adicionar produto).
    const allPids = [...new Set(goals.flatMap((g) => pids(g)))];
    const { data: prodRows } = allPids.length ? await supabase.from("crm_products").select("id, name").eq("account_id", req.accountId).in("id", allPids) : { data: [] };
    const nrm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    const prodName = new Map((prodRows || []).map((p) => [p.id, nrm(p.name)]));
    const hasProd = (l, ids) => (l.crm_lead_products || []).some((p) => ids.includes(p.product_id)) ||
      Object.values(l.custom || {}).some((v) => { const vals = (Array.isArray(v) ? v : String(v ?? "").split(/[,;]/)).map(nrm).filter(Boolean); return ids.some((id) => { const n = prodName.get(id); return n && vals.some((x) => x === n || x.startsWith(n + " ")); }); });
    const mine = !isManager(req);
    const out = goals
      .filter((g) => !mine || !many(g, "ownerId").length || many(g, "ownerId").includes(req.userId))
      .map((g) => {
        const [s, e] = goalPeriod(g, now);
        const rows = won.filter((l) => { const t = new Date(l.outcome_at); return t >= s && t <= e && (!many(g, "ownerId").length || many(g, "ownerId").includes(l.owner_id)) && (!many(g, "pipelineId").length || many(g, "pipelineId").includes(l.pipeline_id)) && (!many(g, "tagId").length || (l.tag_ids || []).some((t) => many(g, "tagId").includes(t))) && (!pids(g).length || hasProd(l, pids(g))); })
          .map((l) => {
            // Meta de um produto/ramo: vale o que foi vendido daquele produto no negócio (ou o valor do negócio, se não tiver preço).
            let v = Number(l.value) || 0;
            if (pids(g).length) { const pv = (l.crm_lead_products || []).filter((p) => pids(g).includes(p.product_id)).reduce((a, p) => a + (Number(p.price) || 0) * (Number(p.qty) || 1), 0); if (pv) v = pv; }
            return { ...l, value: v };
          });
        const ents = (g.entries || []).filter((x) => { const t = new Date(x.date + "T15:00:00Z"); return t >= s && t <= e; });
        const value = rows.reduce((a, l) => a + (Number(l.value) || 0), 0) + ents.reduce((a, x) => a + x.value, 0);
        const count = rows.length + ents.reduce((a, x) => a + x.count, 0);
        const matchG = (l) => (!many(g, "ownerId").length || many(g, "ownerId").includes(l.owner_id)) && (!many(g, "pipelineId").length || many(g, "pipelineId").includes(l.pipeline_id)) && (!many(g, "tagId").length || (l.tag_ids || []).some((t) => many(g, "tagId").includes(t))) && (!pids(g).length || hasProd(l, pids(g)));
        const opens = openDeals.filter((l) => matchG(l) && (!mine || l.owner_id === req.userId));
        const pipeValue = opens.reduce((a, l) => { let v = Number(l.value) || 0; if (pids(g).length) { const pv = (l.crm_lead_products || []).filter((p) => pids(g).includes(p.product_id)).reduce((x, p) => x + (Number(p.price) || 0) * (Number(p.qty) || 1), 0); if (pv) v = pv; } return a + v; }, 0);
        const by = {};
        for (const l of rows) { const k = l.owner_id || "none"; by[k] ||= { ownerId: l.owner_id, name: l.owner?.name || "Sem responsável", value: 0, count: 0 }; by[k].value += Number(l.value) || 0; by[k].count++; }
        // Meta futura: ainda não começou (sem projeção). Encerrada: projeção = resultado final.
        const total = e - s, status = now < s ? "future" : now > e ? "ended" : "active";
        const elapsed = status === "future" ? 0 : Math.min(total, Math.max(1, now - s)), f = elapsed ? total / elapsed : 1;
        return { ...g, entries: ents, start: s.toISOString(), end: e.toISOString(), value, count, wonCount: rows.length, status,
          projectedValue: Math.round(value * f), projectedCount: Math.round(count * f), timePct: Math.round(elapsed / total * 100),
          daysLeft: Math.max(0, Math.ceil((e - now) / 86400000)), daysToStart: Math.max(0, Math.ceil((s - now) / 86400000)),
          pipeValue, pipeCount: opens.length,
          ranking: mine ? [] : Object.values(by).sort((a, b) => b.value - a.value),
          deals: rows.filter((l) => !mine || l.owner_id === req.userId).sort((a, b) => new Date(b.outcome_at) - new Date(a.outcome_at)).slice(0, 300)
            .map((l) => ({ id: l.id, name: l.name, company: l.company, value: l.value, wonAt: l.outcome_at, owner: l.owner?.name || null, pipelineId: l.pipeline_id })) };
      });
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
