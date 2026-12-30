/**
 * Cliente da IA. Cada empresa pode conectar a própria conta (aba Conexões):
 * ChatGPT (OpenAI), Claude (Anthropic) ou Gemini (Google). Sem conexão própria,
 * usa a chave do servidor: OPENAI_API_KEY ou ANTHROPIC_API_KEY (AI_PROVIDER escolhe).
 */

const envProvider = () => {
  const want = String(process.env.AI_PROVIDER || "").toLowerCase();
  if (want === "anthropic" && process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.GEMINI_API_KEY) return "gemini";
  return null;
};
export const DEFAULT_MODELS = { openai: "gpt-4o-mini", anthropic: "claude-haiku-5-5", gemini: "gemini-2.5-flash" };

/** Qual IA usar para esta empresa: a conectada por ela (preferida) ou a do servidor. */
/** IA da própria Helora (chave do servidor). As empresas não conectam IA própria: o uso é cobrado à parte. */
export async function resolveAI(accountId) { // eslint-disable-line no-unused-vars
  const p = envProvider();
  if (!p) return null;
  const apiKey = p === "openai" ? process.env.OPENAI_API_KEY : p === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
  const model = p === "openai" ? process.env.OPENAI_MODEL || DEFAULT_MODELS.openai : p === "anthropic" ? process.env.AI_MODEL || DEFAULT_MODELS.anthropic : process.env.GEMINI_MODEL || DEFAULT_MODELS.gemini;
  return { provider: p, apiKey, model, own: false };
}

/** Módulo Helora IA liberado para a empresa? (contratado à parte; liberado em Gestão → abas da empresa) */
export async function aiEnabledFor(accountId) {
  if (!accountId) return false;
  const { supabase } = await import("./config/db.js");
  const { data } = await supabase.from("accounts").select("enabled_tabs").eq("id", accountId).maybeSingle();
  return !Array.isArray(data?.enabled_tabs) || data.enabled_tabs.includes("ai");
}

/** Conta o uso de IA por empresa e por mês (para cobrança). Guardado em account_integrations (provider "ai_usage"). */
export async function trackAIUsage(accountId, kind, units = 1) {
  if (!accountId) return;
  try {
    const { supabase } = await import("./config/db.js");
    const month = new Date().toISOString().slice(0, 7);
    const { data } = await supabase.from("account_integrations").select("config").eq("account_id", accountId).eq("provider", "ai_usage").maybeSingle();
    const cfg = data?.config || {};
    const m = cfg[month] || {};
    m[kind] = (m[kind] || 0) + units;
    cfg[month] = m;
    await supabase.from("account_integrations").upsert({ account_id: accountId, provider: "ai_usage", config: cfg, updated_at: new Date().toISOString() }, { onConflict: "account_id,provider" });
  } catch (e) { console.warn("[IA] uso não registrado:", e.message); }
}

// Cortar um texto no meio de um emoji deixa meio caractere solto, e a IA recusa o pedido inteiro ("failed to parse JSON").
const whole = (t) => (t == null ? t : String(t).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, ""));
const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content || []).map((c) => c.text || "").join("\n"));

/** Chamada direta a um provedor (também usada para testar a chave na hora de conectar). */
export async function callAI(cfg, { system, messages, maxTokens = 500, json = false, temperature = 0.4 }) {
  const { provider, apiKey, model } = cfg;
  system = whole(system);
  messages = (messages || []).map((m) => ({ role: m.role, content: whole(textOf(m)) }));
  if (provider === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: model || DEFAULT_MODELS.openai, max_tokens: maxTokens, temperature,
        ...(json ? { response_format: { type: "json_object" } } : {}),
        messages: [...(system ? [{ role: "system", content: system }] : []), ...(messages || []).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: textOf(m) }))]
      })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error?.message || `Falha na IA (${r.status})`);
    return String(data.choices?.[0]?.message?.content || "").trim();
  }
  if (provider === "gemini") {
    const contents = (messages || []).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: textOf(m) }] }));
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || DEFAULT_MODELS.gemini)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: contents.length ? contents : [{ role: "user", parts: [{ text: "Olá" }] }],
        generationConfig: { maxOutputTokens: maxTokens, temperature, ...(json ? { responseMimeType: "application/json" } : {}) }
      })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error?.message || `Falha na IA (${r.status})`);
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
  }
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: model || DEFAULT_MODELS.anthropic, max_tokens: maxTokens, temperature, system, messages: (messages || []).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: textOf(m) })) })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message || `Falha na IA (${r.status})`);
  return (data.content || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
}

export async function aiChat({ system, messages, maxTokens = 500, json = false, accountId = null }) {
  const cfg = await resolveAI(accountId);
  if (!cfg) throw new Error("A Helora IA ainda não está ativa no servidor.");
  const out = await callAI(cfg, { system, messages, maxTokens, json });
  const chars = (system || "").length + (messages || []).reduce((t, m) => t + textOf(m).length, 0) + String(out || "").length;
  trackAIUsage(accountId, "textos", 1).then(() => trackAIUsage(accountId, "caracteres", chars)).catch(() => {});
  return out;
}

/** Transcreve o áudio do cliente (nota de voz) para texto. Usa OPENAI_API_KEY (Whisper). */
export const transcriptionConfigured = () => !!process.env.OPENAI_API_KEY;
export async function transcribeAudio(url) {
  if (!transcriptionConfigured() || !url) return null;
  const audio = await fetch(url);
  if (!audio.ok) throw new Error("Não consegui baixar o áudio.");
  const buf = Buffer.from(await audio.arrayBuffer());
  if (buf.length > 24 * 1024 * 1024) return null;
  const form = new FormData();
  form.append("file", new Blob([buf], { type: audio.headers.get("content-type") || "audio/ogg" }), "audio.ogg");
  form.append("model", process.env.TRANSCRIBE_MODEL || "whisper-1");
  form.append("language", "pt");
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: form
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message || `Falha na transcrição (${r.status})`);
  return String(data.text || "").trim() || null;
}


/** Voz da IA (OpenAI TTS). Devolve áudio OGG/Opus, o formato de nota de voz do WhatsApp. */
export const TTS_VOICES = ["nova", "shimmer", "coral", "sage", "alloy", "ash", "echo", "onyx", "fable"];
export async function synthesizeSpeech(text, { voice = "nova", speed = 1, format = "opus" } = {}) {
  if (!process.env.OPENAI_API_KEY) throw new Error("Voz da IA não configurada no servidor.");
  const r = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.TTS_MODEL || "gpt-4o-mini-tts", voice: TTS_VOICES.includes(voice) ? voice : "nova", input: String(text).slice(0, 3800), speed: Math.min(1.5, Math.max(0.75, Number(speed) || 1)), response_format: format,
      instructions: "Fale em português do Brasil, com tom simpático, natural e acolhedor, como um atendente de WhatsApp." })
  });
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e?.error?.message || `Falha na voz (${r.status})`); }
  return Buffer.from(await r.arrayBuffer());
}
