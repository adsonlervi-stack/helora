import React, { useEffect, useState } from "react";
import { Plus, Trash2, User, Building2 } from "lucide-react";
import { api, getDepartments, getTeam } from "../api.js";

const newRule = () => ({ id: `kw${Date.now()}`, enabled: true, keywords: [], targetType: "user", targetId: "", targetName: "", text: "" });

export default function KeywordRoutesTab() {
  const [rules, setRules] = useState(null);
  const [team, setTeam] = useState([]);
  const [deps, setDeps] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [drafts, setDrafts] = useState({});

  useEffect(() => {
    api.get("/keyword-routes").then((r) => setRules(r.data || [])).catch(() => setRules([]));
    getTeam().then(setTeam).catch(() => {});
    getDepartments().then(setDeps).catch(() => {});
  }, []);

  const upd = (id, patch) => setRules((l) => l.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addKw = (r) => {
    const parts = String(drafts[r.id] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    upd(r.id, { keywords: [...new Set([...r.keywords, ...parts])] });
    setDrafts((d) => ({ ...d, [r.id]: "" }));
  };
  const save = async () => {
    setBusy(true); setMsg("");
    try {
      const list = rules.map((r) => {
        const pend = String(drafts[r.id] || "").split(",").map((s) => s.trim()).filter(Boolean);
        const src = r.targetType === "user" ? team : deps;
        return { ...r, keywords: [...new Set([...r.keywords, ...pend])], targetName: src.find((x) => x.id === r.targetId)?.name || r.targetName };
      });
      const { data } = await api.put("/keyword-routes", { rules: list });
      setRules(data); setDrafts({}); setMsg("Salvo.");
    } catch (e) { setMsg(e.response?.data?.error || "Não foi possível salvar."); }
    setBusy(false);
  };

  if (!rules) return <div className="card"><div className="muted">Carregando…</div></div>;

  return (
    <div className="card kw-card">
      <p className="sp-desc">Quando o cliente escrever uma destas palavras enquanto fala com o robô, a conversa vai direto para o atendente ou setor escolhido. Ex.: o cliente manda <b>"Maria"</b> e cai com a Maria; manda <b>"boleto"</b> e cai no Financeiro. Não diferencia maiúsculas nem acentos. Respostas a perguntas do fluxo (como "qual seu nome?") não contam.</p>

      {rules.length === 0 && <div className="kw-empty">Nenhuma palavra-chave configurada.</div>}

      <div className="kw-list">
        {rules.map((r) => (
          <div key={r.id} className={`kw-rule${r.enabled ? "" : " off"}`}>
            <div className="kw-top">
              <div className="kw-seg">
                <button className={r.targetType === "user" ? "on" : ""} onClick={() => upd(r.id, { targetType: "user", targetId: "" })}><User size={14} /> Atendente</button>
                <button className={r.targetType === "department" ? "on" : ""} onClick={() => upd(r.id, { targetType: "department", targetId: "" })}><Building2 size={14} /> Setor</button>
              </div>
              <select value={r.targetId} onChange={(e) => upd(r.id, { targetId: e.target.value })}>
                <option value="">{r.targetType === "user" ? "Escolha o atendente" : "Escolha o setor"}</option>
                {(r.targetType === "user" ? team : deps).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <label className="kw-toggle"><input type="checkbox" checked={r.enabled} onChange={(e) => upd(r.id, { enabled: e.target.checked })} /> Ativa</label>
              <button className="kw-del" title="Remover" onClick={() => setRules((l) => l.filter((x) => x.id !== r.id))}><Trash2 size={16} /></button>
            </div>
            <div className="kw-label">Palavras-chave</div>
            <div className="kw-chips">
              {r.keywords.map((k) => (
                <span key={k} className="kw-chip">{k}<button onClick={() => upd(r.id, { keywords: r.keywords.filter((x) => x !== k) })}>×</button></span>
              ))}
              <input value={drafts[r.id] || ""} placeholder="Digite e aperte Enter (ex.: maria, mari)" onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addKw(r); } }} onBlur={() => addKw(r)} />
            </div>
            <div className="kw-label">Mensagem para o cliente (opcional)</div>
            <textarea rows={2} value={r.text} placeholder="Ex.: Certo! Já vou te passar para a Maria." onChange={(e) => upd(r.id, { text: e.target.value })} />
          </div>
        ))}
      </div>

      <div className="kw-actions">
        <button className="ag-ghost" onClick={() => setRules((l) => [...l, newRule()])}><Plus size={15} /> Nova palavra-chave</button>
        <span className="kw-msg">{msg}</span>
        <button className="connect-btn" disabled={busy} onClick={save}>{busy ? "Salvando…" : "Salvar"}</button>
      </div>
    </div>
  );
}
