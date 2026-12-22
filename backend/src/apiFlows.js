/**
 * Fluxos de integração: o que o Helora faz sozinho quando um sistema externo usa uma chave de API.
 * Hoje: criar um card num funil do CRM para cada cliente novo que chega por essa chave.
 * Config em account_integrations "api_flows": { byKey: { <keyId>: { active, pipelineId, stage, ownerId, origem } } }
 */
import { supabase, onlyDigits } from "./config/db.js";
import { getIntegration, saveIntegration } from "./integrations/store.js";
import { emitEvent } from "./webhooks.js";

export async function getApiFlows(accountId) {
  return (await getIntegration(accountId, "api_flows"))?.config?.byKey || {};
}
export async function saveApiFlow(accountId, keyId, flow) {
  const byKey = { ...(await getApiFlows(accountId)) };
  if (flow) byKey[keyId] = { ...flow, updatedAt: new Date().toISOString() };
  else delete byKey[keyId];
  await saveIntegration(accountId, "api_flows", { byKey });
}

const br55 = (v) => { const d = onlyDigits(v); return d.length === 10 || d.length === 11 ? `55${d}` : d; };
const last8 = (p) => String(p || "").slice(-8);

/** Cria o card no CRM se a chave tiver fluxo ligado e o cliente ainda não tiver card aberto naquele funil. */
// Lê "Rótulo: valor" da mensagem enviada (ex.: "* Placa: FDE2J31") para preencher os campos do card
const norm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const slugId = (x) => norm(x).replace(/ /g, "_").slice(0, 30);
export function parseKeyValues(text) {
  const out = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/^[\s*•\-–·>]+/, "").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").trim();
    const m = /^\*?([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 /().º°-]{1,28}?)\*?\s*:\s*\*?(.+?)\*?\s*$/.exec(line);
    if (!m) continue;
    const label = m[1].trim(), value = m[2].trim();
    if (!value || value.length > 300 || /^(ol[aá]|oi|bom dia|boa tarde|boa noite|https?)$/i.test(label)) continue;
    out.push({ label, value });
  }
  return out.slice(0, 20);
}
async function fieldsFromText(accountId, pipe, text) {
  const pairs = parseKeyValues(text);
  if (!pairs.length) return {};
  const fields = [...(pipe.fields || [])];
  const custom = {};
  let changed = false;
  for (const { label, value } of pairs) {
    const k = norm(label);
    let f = fields.find((x) => norm(x.label) === k || x.id === slugId(label)) || fields.find((x) => norm(x.label).split(" ").includes(k));
    if (!f) {
      const type = k === "cpf" || k === "cnpj" || k === "cpf cnpj" ? "document" : k === "cep" ? "cep" : "text";
      f = { id: slugId(label) || "campo", label, type, card: ["placa", "veiculo", "modelo"].includes(k) };
      fields.push(f); changed = true;
    }
    custom[f.id] = value;
  }
  if (changed) await supabase.from("crm_pipelines").update({ fields: fields.slice(0, 40) }).eq("id", pipe.id);
  return custom;
}

export async function crmFromApi(req, { phone, name, email, note, conversationId = null, text = "" } = {}) {
  try {
    if (!req.apiKeyId) return null;
    const flow = (await getApiFlows(req.accountId))[req.apiKeyId];
    if (!flow?.active || !flow.pipelineId) return null;
    const tel = br55(phone);
    if (tel.length < 10 && !email) return null;
    const { data: pipe } = await supabase.from("crm_pipelines").select("id, name, stages, fields").eq("account_id", req.accountId).eq("id", flow.pipelineId).maybeSingle();
    if (!pipe) return null;
    // já tem card aberto (não ganho/perdido, não apagado) para esse cliente neste funil?
    const custom = await fieldsFromText(req.accountId, pipe, text).catch(() => ({}));
    let q = supabase.from("crm_leads").select("id, phone, outcome, conversation_id, custom").eq("account_id", req.accountId).eq("pipeline_id", pipe.id).is("deleted_at", null).is("archived_at", null);
    q = tel.length >= 10 ? q.like("phone", `%${last8(tel)}`) : q.eq("email", email);
    const { data: existing } = await q.limit(20);
    const openOne = (existing || []).find((l) => !l.outcome || l.outcome === "open");
    if (openOne) {
      // Card já existe: só liga à conversa, se ainda não estiver ligado
      const patch = {};
      if (conversationId && !openOne.conversation_id) patch.conversation_id = conversationId;
      const missing = Object.fromEntries(Object.entries(custom).filter(([k]) => !openOne.custom?.[k]));
      if (Object.keys(missing).length) patch.custom = { ...(openOne.custom || {}), ...missing };
      if (Object.keys(patch).length) await supabase.from("crm_leads").update(patch).eq("id", openOne.id);
      return null;
    }
    const stage = (pipe.stages || []).find((s) => s.id === flow.stage) || pipe.stages?.[0];
    const { data: lead, error } = await supabase.from("crm_leads").insert({
      account_id: req.accountId, pipeline_id: pipe.id, stage: stage?.id || "novos",
      name: String(name || tel || email).slice(0, 120), phone: tel.length >= 10 ? tel : null, email: email || null,
      owner_id: flow.ownerId || null, source: String(flow.origem || req.apiKeyName || "Integração").slice(0, 80),
      notes: note ? String(note).slice(0, 2000) : null, stage_changed_at: new Date().toISOString(),
      ...(conversationId ? { conversation_id: conversationId } : {}),
      ...(Object.keys(custom).length ? { custom } : {})
    }).select().single();
    if (error) throw error;
    emitEvent(req.accountId, "lead.criado", { id: lead.id, funilId: pipe.id, funil: pipe.name, etapa: lead.stage, nome: lead.name, telefone: lead.phone, origem: lead.source });
    const { runStageAutomations } = await import("./routes/crm.js");
    runStageAutomations(req.accountId, lead, null, { created: true }).catch(() => {});
    // contador para a tela de integrações
    const byKey = await getApiFlows(req.accountId);
    if (byKey[req.apiKeyId]) {
      byKey[req.apiKeyId] = { ...byKey[req.apiKeyId], count: (byKey[req.apiKeyId].count || 0) + 1, lastLeadAt: new Date().toISOString() };
      await saveIntegration(req.accountId, "api_flows", { byKey }).catch(() => {});
    }
    return lead;
  } catch (err) {
    console.warn("[Integração → CRM]", err.message);
    return null;
  }
}

// Chamadas recentes por chave (memória do servidor; zera quando o servidor reinicia)
const calls = new Map();
export function noteApiCall(keyId, route, status) {
  const m = calls.get(keyId) || new Map();
  const r = m.get(route) || { route, count: 0, errors: 0 };
  r.count++; if (status >= 400) { r.errors++; r.lastError = status; }
  r.lastAt = new Date().toISOString(); r.lastStatus = status;
  m.set(route, r); calls.set(keyId, m);
}
export const apiCallsOf = (keyId) => [...(calls.get(keyId)?.values() || [])].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
