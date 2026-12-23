import React, { useEffect, useRef, useState } from "react";
import { getCannedResponses, crm, saveCannedResponseApi, getDepartments, uploadCannedAttachment, removeCannedAttachment } from "../api.js";
import { Sheet, Button } from "./ui.jsx";
import { Users, Building2, Lock, Braces, Paperclip, X } from "lucide-react";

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


/** Rótulo de visibilidade de uma mensagem rápida. */
export const scopeLabel = (r, departments = [], nameOf = () => "") =>
  r.scope === "department" ? `Setor: ${departments.find((d) => d.id === r.departmentId)?.name || "—"}` : r.scope === "personal" ? `Só ${nameOf(r.ownerId) || "do dono"}` : "Equipe";

/**
 * Janela para criar/editar mensagem rápida (Configurações e conversa usam a mesma).
 * initial: { id?, shortCode, content, scope, departmentId }
 */
export function QuickReplyEditor({ initial = {}, onClose, onSaved, agentName = "" }) {
  const [code, setCode] = useState(initial.shortCode || "");
  const [content, setContent] = useState(initial.content || "");
  const [scope, setScope] = useState(initial.scope || "team");
  const [dep, setDep] = useState(initial.departmentId || "");
  const [deps, setDeps] = useState([]);
  const [varsOpen, setVarsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const [att, setAtt] = useState(initial.attachment || null); // anexo salvo
  const [newFile, setNewFile] = useState(null); // arquivo escolhido, sobe ao salvar
  const fileRef = useRef(null);
  const ta = useRef(null);
  useEffect(() => { getDepartments().then((l) => { setDeps(l || []); if (!dep && l?.length) setDep(l[0].id); }).catch(() => {}); }, []);

  const insertVar = (k) => {
    const tag = `{{${k}}}`; const el = ta.current;
    const st = el?.selectionStart ?? content.length, en = el?.selectionEnd ?? content.length;
    setContent(content.slice(0, st) + tag + content.slice(en)); setVarsOpen(false);
    setTimeout(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = st + tag.length; } }, 0);
  };
  const save = async () => {
    const c = String(code).replace(/^\/+/, "").trim().replace(/\s+/g, "-").toLowerCase();
    if (!c || !content.trim()) return setErr("Preencha o atalho e a mensagem.");
    if (scope === "department" && !dep) return setErr("Escolha o setor.");
    setSaving(true); setErr(null);
    try {
      const saved = await saveCannedResponseApi(initial.id, { shortCode: c, content: content.trim(), scope, departmentId: scope === "department" ? dep : null });
      if (newFile) await uploadCannedAttachment(saved.id, newFile);
      else if (!att && initial.attachment) await removeCannedAttachment(saved.id);
      resetQuickReplies(); onSaved?.(saved);
    } catch (e) { setErr(e.response?.data?.error || e.message); setSaving(false); }
  };
  return (
    <Sheet title={initial.id ? "Editar mensagem rápida" : "Nova mensagem rápida"} subtitle="Na conversa, digite / e o atalho para usar." onClose={onClose} width={620}
      footer={<><Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button><Button onClick={save} disabled={saving}>{saving ? "Salvando…" : "Salvar"}</Button></>}>
      <div className="qre">
        {err && <div className="admin-feedback error">{err}</div>}
        <label className="qre-f"><span>Atalho</span>
          <div className="qre-code"><b>/</b><input autoFocus value={code} placeholder="ex: horario" onChange={(e) => setCode(e.target.value.replace(/\s/g, "-"))} /></div>
          <small>É o que o atendente digita depois da barra para achar a mensagem.</small>
        </label>
        <label className="qre-f"><span>Mensagem</span>
          <div className="qre-box">
            <textarea ref={ta} rows={7} spellCheck lang="pt-BR" value={content} placeholder="Ex.: {{saudacao}}, {{primeiro_nome}}! Tudo bem?" onChange={(e) => setContent(e.target.value)} />
            <div className="qre-tools">
              <button type="button" className={varsOpen ? "on" : ""} title="Inserir variável" onClick={() => setVarsOpen((v) => !v)}><Braces size={15} /> Variáveis</button>
              {varsOpen && (
                <div className="qre-vars">
                  {QR_VARS.map((v) => <button type="button" key={v.key} onClick={() => insertVar(v.key)}><b>{v.label}</b><small>{v.hint}</small></button>)}
                </div>
              )}
            </div>
          </div>
        </label>
        <div className="qre-f"><span>Anexo</span>
          <input ref={fileRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { if (f.size > 25 * 1024 * 1024) return setErr("Arquivo acima de 25 MB."); setNewFile(f); setErr(null); } }} />
          {newFile || att ? (
            <div className="qre-att"><Paperclip size={15} /><b>{newFile ? newFile.name : att.fileName}</b>
              <button type="button" className="qre-att-x" title="Tirar anexo" onClick={() => { setNewFile(null); setAtt(null); }}><X size={14} /></button></div>
          ) : (
            <button type="button" className="qre-att-add" onClick={() => fileRef.current?.click()}><Paperclip size={15} /> Anexar arquivo</button>
          )}
          <small>PDF, imagem ou vídeo. Vai junto com a mensagem, como legenda.</small>
        </div>
        {content.trim() && <div className="qre-prev"><span>Pré-visualização</span><p>{fillVars(content, "Maria Silva", { id: "a1b2c3d4", agentName })}</p></div>}
        <div className="qre-f"><span>Quem pode usar</span>
          <div className="qre-scope">
            {[["team", Users, "Equipe", "Todos da empresa"], ["department", Building2, "Setor", "Só quem é do setor"], ["personal", Lock, "Só eu", "Ninguém mais vê"]].map(([k, I, l, d]) => (
              <button type="button" key={k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}><I size={17} /><b>{l}</b><small>{d}</small></button>
            ))}
          </div>
          {scope === "department" && (
            <select className="qre-dep" value={dep} onChange={(e) => setDep(e.target.value)}>
              {!deps.length && <option value="">Nenhum setor cadastrado</option>}
              {deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
        </div>
      </div>
    </Sheet>
  );
}
