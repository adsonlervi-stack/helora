/**
 * Lembretes por data do CRM: em campos de data (ex.: data da viagem, vigência do seguro)
 * o gestor configura "X dias antes, mandar esta mensagem". Roda de hora em hora, das 8h às 20h
 * (horário de Brasília), e nunca manda o mesmo lembrete duas vezes para o mesmo card.
 */
import { supabase } from "./config/db.js";
import { leadConversation, runPipelineAutomations, runStageAutomations, applySchedule } from "./routes/crm.js";
import { sendTextToConversation, sendMediaUrlToConversation } from "./messaging.js";
import { runAs } from "./whatsapp/sendGuard.js";

const SERVER = String(process.env.SERVER_ID || "1").replace(/^main$/, "1");

function todaySP() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t)?.value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: parseInt(g("hour"), 10) % 24 };
}
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
function fill(text, lead, pipe) {
  const fmt = (f, v) => (v == null || v === "" ? "" : f?.type === "date" ? String(v).slice(0, 10).split("-").reverse().join("/") : f?.type === "percent" ? `${Number(String(v).replace(",", ".")).toLocaleString("pt-BR")}%` : f?.type === "currency" ? Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : String(v));
  const vars = {
    nome: String(lead.name || "").split(" ")[0], nome_completo: lead.name || "", empresa: lead.company || "",
    valor: lead.value != null ? Number(lead.value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "",
    etapa: (pipe.stages || []).find((s) => s.id === lead.stage)?.name || ""
  };
  for (const f of pipe.fields || []) vars[f.id] = fmt(f, (lead.custom || {})[f.id]);
  return String(text).replace(/\{([a-z0-9_]+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
}

let running = false;
export async function runCrmReminders() {
  if (running) return;
  running = true;
  try {
    const { date: today, hour } = todaySP();
    if (hour < 8 || hour >= 20) return;
    const { data: pipes } = await supabase.from("crm_pipelines").select("id, account_id, name, stages, fields");
    for (const pipe of pipes || []) {
      const dateFields = (pipe.fields || []).filter((f) => f.type === "date" && (f.reminders || []).length);
      if (!dateFields.length) continue;
      const { data: acc } = await supabase.from("accounts").select("server_id, status").eq("id", pipe.account_id).maybeSingle();
      if (acc && String(acc.server_id || "1").replace(/^main$/, "1") !== SERVER) continue;
      const { data: leads } = await supabase.from("crm_leads").select("*").eq("pipeline_id", pipe.id).not("phone", "is", null).limit(5000);
      for (const lead of leads || []) {
        if (lead.outcome === "lost" || lead.deleted_at || lead.archived_at || lead.snooze_until) continue;
        for (const f of dateFields) {
          const when = String((lead.custom || {})[f.id] || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) continue;
          const left = daysBetween(today, when);
          for (const r of f.reminders) {
            if (left !== r.days) continue;
            const key = `${f.id}:${r.days}:${when}`;
            if ((lead.history || []).some((h) => h.type === "reminder" && h.key === key)) continue;
            try {
              const conv = await leadConversation(pipe.account_id, lead, {});
              const text = fill(r.text, lead, pipe);
              await sendTextToConversation(pipe.account_id, conv, text, { sign: false });
              if (r.sendFiles) {
                for (const a of (lead.attachments || []).slice(0, 10)) {
                  const mediaType = /^image\//.test(a.type || "") ? "image" : /^video\//.test(a.type || "") ? "video" : "document";
                  await sendMediaUrlToConversation(pipe.account_id, conv, { url: a.url, mediaType, caption: a.name, fileName: a.name, mimetype: a.type || undefined }, { fromBot: true }).catch(() => {});
                }
              }
              const entry = { id: `r_${Date.now().toString(36)}`, type: "reminder", key, text, at: new Date().toISOString(), by: "Lembrete automático" };
              lead.history = [...(lead.history || []), entry].slice(-300);
              await supabase.from("crm_leads").update({ history: lead.history, last_interaction_at: entry.at }).eq("id", lead.id);
            } catch (err) {
              console.warn("[CRM lembrete]", lead.id, err.message);
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn("[CRM lembretes]", err.message);
  } finally {
    running = false;
  }
}

/**
 * Automações por tempo: "card parado X dias na etapa" e "X dias antes/depois de uma data do card".
 * Cada regra roda uma vez por entrada na etapa (ou por data), controlado em crm_leads.auto_log.
 */
let runningRules = false;
export async function runTimedRules() {
  if (runningRules) return;
  runningRules = true;
  try {
    const { date: today, hour } = todaySP();
    if (hour < 8 || hour >= 20) return;
    const { data: pipes, error } = await supabase.from("crm_pipelines").select("id, account_id, automations");
    if (error) return; // migration 038 ainda não rodou
    for (const pipe of pipes || []) {
      const rules = (pipe.automations || []).filter((r) => r.active !== false && ["idle", "date"].includes(r.trigger?.type));
      if (!rules.length) continue;
      const { data: acc } = await supabase.from("accounts").select("server_id").eq("id", pipe.account_id).maybeSingle();
      if (acc && String(acc.server_id || "1").replace(/^main$/, "1") !== SERVER) continue;
      const { data: leads } = await supabase.from("crm_leads").select("*").eq("pipeline_id", pipe.id).is("deleted_at", null).is("archived_at", null).is("snooze_until", null).limit(5000);
      for (const lead of leads || []) {
        for (const rule of rules) {
          const t = rule.trigger;
          let key = null;
          if (t.type === "idle") {
            if (t.stageId && t.stageId !== lead.stage) continue;
            const since = lead.stage_changed_at || lead.created_at;
            if ((Date.now() - new Date(since).getTime()) / 86400000 < (t.days ?? 3)) continue;
            key = `${rule.id}:${since}`;
          } else {
            const when = String((lead.custom || {})[t.fieldId] || "").slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(when) || daysBetween(today, when) !== (t.days ?? 0)) continue;
            key = `${rule.id}:${when}`;
          }
          const log = lead.auto_log || {};
          if (log[key]) continue;
          lead.auto_log = { ...log, [key]: new Date().toISOString() };
          // grava antes de rodar: nunca dispara duas vezes, mesmo se cair no meio
          const keep = Object.fromEntries(Object.entries(lead.auto_log).slice(-200));
          await supabase.from("crm_leads").update({ auto_log: keep }).eq("id", lead.id);
          await runPipelineAutomations(pipe.account_id, lead, { type: t.type, ruleId: rule.id }, "Automação").catch((e) => console.warn("[CRM regra tempo]", e.message));
        }
      }
    }
  } catch (err) {
    console.warn("[CRM regras por tempo]", err.message);
  } finally {
    runningRules = false;
  }
}

/** Cards em "Agendados": no dia do contato voltam para "A tratar" com uma atividade para o responsável. */
let runningSchedule = false;
async function runSchedules() {
  if (runningSchedule || todaySP().hour < 6) return;
  runningSchedule = true;
  try {
    const { data: pipes } = await supabase.from("crm_pipelines").select("id, account_id, stages, fields");
    for (const pipe of pipes || []) {
      const wait = (pipe.fields || []).find((f) => f.schedule)?.schedule.wait;
      if (!wait) continue;
      const { data: acc } = await supabase.from("accounts").select("server_id").eq("id", pipe.account_id).maybeSingle();
      if (acc && String(acc.server_id || "1").replace(/^main$/, "1") !== SERVER) continue;
      const { data: leads } = await supabase.from("crm_leads").select("*").eq("pipeline_id", pipe.id).eq("stage", wait).is("deleted_at", null).is("archived_at", null).is("snooze_until", null).limit(1000);
      for (const lead of leads || []) {
        if (!(await applySchedule(pipe, lead))) continue;
        await supabase.from("crm_events").insert({ account_id: pipe.account_id, lead_id: lead.id, kind: "tarefa", title: `Entrar em contato com ${lead.name || "o cliente"}`.slice(0, 120), starts_at: new Date().toISOString(), owner_id: lead.owner_id || null, notes: "Dia do contato agendado" });
        await runStageAutomations(pipe.account_id, lead, "Agendamento");
      }
    }
  } catch (err) {
    console.warn("[CRM agendados]", err.message);
  } finally {
    runningSchedule = false;
  }
}

export function startCrmReminders() {
  setTimeout(runSchedules, 75 * 1000);
  setInterval(runSchedules, 30 * 60 * 1000);
  setTimeout(runTimedRules, 90 * 1000);
  setInterval(runTimedRules, 60 * 60 * 1000);
  setTimeout(() => runAs("auto", runCrmReminders), 60 * 1000);
  setInterval(() => runAs("auto", runCrmReminders), 60 * 60 * 1000);
}
