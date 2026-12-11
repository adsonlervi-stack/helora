import React, { useEffect, useState } from "react";
import { getCannedResponses, crm } from "../api.js";

let cache = null;
/** Esquece a lista guardada (depois de criar uma resposta nova). */
export function resetQuickReplies() { cache = null; }
/** Todas as respostas prontas da empresa: as do chat (/atalho) e as do CRM, numa lista só. */
export function loadQuickReplies() {
  if (!cache) cache = Promise.all([getCannedResponses().catch(() => []), crm.pipelines().catch(() => [])]).then(([c, p]) => {
    const out = (c || []).map((r) => ({ id: `c-${r.id}`, code: r.shortCode || "", title: r.shortCode ? `/${r.shortCode}` : "Resposta", text: r.content || "" }));
    for (const pipe of p || []) for (const m of pipe.messages || []) out.push({ id: `m-${pipe.id}-${m.id}`, code: m.title.toLowerCase().replace(/\s+/g, ""), title: m.title, text: m.text || "", files: m.files || [] });
    return out;
  }).finally(() => setTimeout(() => { cache = null; }, 60000));
  return cache;
}
/** Variáveis das mensagens rápidas. Aceita {nome} ou {{nome}} (e os nomes em inglês do modelo antigo). */
export const QR_VARS = [
  { key: "saudacao", label: "Saudação", hint: "Bom dia / Boa tarde / Boa noite" },
  { key: "primeiro_nome", label: "Primeiro nome", hint: "Maria" },
  { key: "nome", label: "Nome completo", hint: "Maria Silva" },
  { key: "sobrenome", label: "Sobrenome", hint: "Silva" },
  { key: "protocolo", label: "Protocolo", hint: "Nº do atendimento" },
  { key: "dia", label: "Data", hint: "10/12/2026" },
  { key: "hora", label: "Hora", hint: "14:30" },
  { key: "atendente", label: "Seu nome", hint: "Quem envia" }
];
export const fillVars = (t, name, ctx = {}) => {
  const full = String(name || "").trim();
  const parts = full.split(/\s+/).filter(Boolean);
  const now = new Date();
  const h = now.getHours();
  const v = {
    saudacao: h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite",
    primeiro_nome: parts[0] || "", firstname: parts[0] || "",
    nome: full, name: full, nome_completo: full,
    sobrenome: parts.slice(1).join(" "), lastname: parts.slice(1).join(" "),
    protocolo: ctx.protocol || ctx.protocolo || (ctx.id ? String(ctx.id).replace(/-/g, "").slice(0, 8).toUpperCase() : ""),
    dia: now.toLocaleDateString("pt-BR"), hora: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
    atendente: ctx.agentName || ""
  };
  // compatível com o modelo antigo: {nome} era só o primeiro nome
  return String(t || "")
    .replace(/\{nome\}(?!\})/g, (m, off, str) => (str[off - 1] === "{" ? m : v.primeiro_nome))
    .replace(/\{\{?\s*([a-z_]+)\s*\}?\}/gi, (m, k) => (k.toLowerCase() in v ? v[k.toLowerCase()] : m));
};

/** Lista que abre ao digitar "/" (ou pelo botão) para escolher uma resposta pronta. */
export default function QuickReplies({ text, onPick, name, open: forceOpen, onClose }) {
  const [all, setAll] = useState([]);
  useEffect(() => { loadQuickReplies().then(setAll); }, []);
  const slash = /^\/\S*$/.test(String(text || "").trim());
  const open = forceOpen || slash;
  if (!open) return null;
  const q = slash ? String(text).trim().slice(1).toLowerCase() : "";
  const list = all.filter((r) => !q || r.code.toLowerCase().includes(q) || r.title.toLowerCase().includes(q) || r.text.toLowerCase().includes(q)).slice(0, 12);
  return (
    <div className="qr-pop">
      <div className="qr-h">Respostas prontas {forceOpen && <button type="button" onClick={onClose}>Fechar</button>}</div>
      {!list.length && <div className="qr-empty">{all.length ? "Nada com esse atalho." : "Nenhuma resposta pronta. Crie em Configurações → Respostas prontas."}</div>}
      {list.map((r) => (
        <button type="button" key={r.id} className="qr-item" onClick={() => onPick(fillVars(r.text, name), r)}>
          <strong>{r.title}</strong><span>{r.text}</span>
        </button>
      ))}
    </div>
  );
}
