// Palavras-chave de direcionamento: o cliente escreve "Maria" (ou "financeiro", "boleto"...)
// e a conversa vai direto para o atendente ou setor configurado.
import { getIntegration, saveIntegration } from "./integrations/store.js";

const cache = new Map(); // accountId -> { at, rules }
const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

export async function getKeywordRoutes(accountId) {
  const c = cache.get(accountId);
  if (c && Date.now() - c.at < 30000) return c.rules;
  const cfg = (await getIntegration(accountId, "keyword_routes").catch(() => null))?.config || {};
  const rules = Array.isArray(cfg.rules) ? cfg.rules : [];
  cache.set(accountId, { at: Date.now(), rules });
  return rules;
}

export async function saveKeywordRoutes(accountId, rules) {
  const clean = (Array.isArray(rules) ? rules : []).slice(0, 100).map((r, i) => ({
    id: String(r.id || `kw${Date.now()}${i}`),
    enabled: r.enabled !== false,
    keywords: [...new Set((Array.isArray(r.keywords) ? r.keywords : String(r.keywords || "").split(","))
      .map((k) => String(k).trim()).filter(Boolean))].slice(0, 30),
    targetType: r.targetType === "department" ? "department" : "user",
    targetId: String(r.targetId || ""),
    targetName: String(r.targetName || "").slice(0, 80),
    text: String(r.text || "").slice(0, 1000)
  })).filter((r) => r.keywords.length && r.targetId);
  await saveIntegration(accountId, "keyword_routes", { rules: clean });
  cache.delete(accountId);
  return clean;
}

/** Acha a regra cuja palavra-chave aparece na mensagem (palavra inteira, sem acento/maiúscula). */
export async function matchKeywordRoute(accountId, rawText) {
  const text = ` ${norm(rawText)} `;
  if (text.trim().length === 0 || text.length > 400) return null;
  for (const r of await getKeywordRoutes(accountId)) {
    if (!r.enabled) continue;
    if (r.keywords.some((k) => { const n = norm(k); return n && text.includes(` ${n} `); })) return r;
  }
  return null;
}
