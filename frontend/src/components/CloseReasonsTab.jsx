import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Flag, Plus, Pencil, Trash2, X, Search, RefreshCw } from "lucide-react";
import {
  getCloseReasons, createCloseReasonApi, updateCloseReasonApi, deleteCloseReasonApi,
  getDepartments, getAccountSettingsApi, updateAccountSettingsApi
} from "../api.js";
import { askConfirm } from "../dialogs.js";

/** Configurações → Motivos de fechamento */
export default function CloseReasonsTab({ canManage }) {
  const [items, setItems] = useState([]);
  const [deps, setDeps] = useState([]);
  const [st, setSt] = useState(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [edit, setEdit] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = () => getCloseReasons().then(setItems).catch((e) => setMsg(e.response?.data?.error || e.message));
  useEffect(() => {
    load();
    getDepartments().then(setDeps).catch(() => {});
    getAccountSettingsApi().then(setSt).catch(() => {});
  }, []);
  const depName = (id) => deps.find((d) => d.id === id)?.name || "Setor";
  const shown = items
    .filter((r) => filter === "all" || (filter === "on" ? r.active : !r.active))
    .filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const toggleReq = async (v) => { try { setSt(await updateAccountSettingsApi({ requireCloseReason: v })); } catch (e) { setMsg(e.response?.data?.error || e.message); } };
  const remove = async (r) => {
    if (!(await askConfirm(`Apagar o motivo "${r.name}"? Conversas já encerradas com ele ficam sem motivo.`, { title: "Apagar motivo", okText: "Apagar", danger: true }))) return;
    try { await deleteCloseReasonApi(r.id); load(); } catch (e) { setMsg(e.response?.data?.error || e.message); }
  };
  return (
    <div className="crt">
      <div className="crt-head">
        <span className="crt-ico"><Flag size={18} /></span>
        <div className="crt-title">
          <h3>Motivos de fechamento</h3>
          <p>O atendente escolhe um motivo ao encerrar o atendimento.</p>
        </div>
        <span className="crt-pill">{items.length} no total</span>
        <span className="crt-pill ok">{items.filter((r) => r.active).length} ativos</span>
        <button type="button" className="icon-btn" title="Atualizar" onClick={load}><RefreshCw size={15} /></button>
        {canManage && <button type="button" className="crt-add" onClick={() => setEdit({ name: "", active: true, sendCsat: true, departmentIds: [], closingMessage: "" })}><Plus size={16} /> Adicionar</button>}
      </div>

      {st && (
        <label className="crt-req">
          <input type="checkbox" checked={st.requireCloseReason !== false} disabled={!canManage} onChange={(e) => toggleReq(e.target.checked)} />
          <i />
          <span><b>Exigir motivo para encerrar</b><small>Com motivos ativos, o atendente só encerra depois de escolher um.</small></span>
        </label>
      )}

      <div className="crt-bar">
        <div className="crt-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar motivo" /></div>
        <div className="crt-seg">
          {[["all", "Todos"], ["on", "Ativos"], ["off", "Inativos"]].map(([k, l]) => (
            <button type="button" key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </div>

      <div className="crt-table">
        <div className="crt-row crt-th"><span>Motivo</span><span>Setores</span><span>Opções</span><span>Status</span><span /></div>
        {shown.map((r) => (
          <div className="crt-row" key={r.id}>
            <span className="crt-name"><span className="crt-flag"><Flag size={14} /></span>{r.name}</span>
            <span className="crt-tags">{r.departmentIds?.length ? r.departmentIds.slice(0, 2).map((d) => <em key={d}>{depName(d)}</em>) : <em className="all">Todos</em>}{r.departmentIds?.length > 2 && <em>+{r.departmentIds.length - 2}</em>}</span>
            <span className="crt-opts">{[r.sendCsat && "Pesquisa", r.closingMessage && "Mensagem"].filter(Boolean).join(" · ") || "—"}</span>
            <span><b className={`crt-st ${r.active ? "on" : ""}`}>{r.active ? "Ativo" : "Inativo"}</b></span>
            <span className="crt-act">
              {canManage && <button type="button" className="icon-btn" title="Editar" onClick={() => setEdit(r)}><Pencil size={15} /></button>}
              {canManage && <button type="button" className="icon-btn" title="Apagar" onClick={() => remove(r)}><Trash2 size={15} /></button>}
            </span>
          </div>
        ))}
        {!shown.length && <div className="crt-empty">{items.length ? "Nenhum motivo com esse filtro." : "Nenhum motivo cadastrado. Enquanto não houver motivos, o encerramento continua sem pedir motivo."}</div>}
      </div>
      {msg && <div className="admin-feedback error" style={{ marginTop: 10 }}>{msg}</div>}
      {edit && <ReasonEditor value={edit} deps={deps} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}

function ReasonEditor({ value, deps, onClose, onSaved }) {
  const [v, setV] = useState({ ...value });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (p) => setV((x) => ({ ...x, ...p }));
  const toggleDep = (id) => set({ departmentIds: v.departmentIds?.includes(id) ? v.departmentIds.filter((d) => d !== id) : [...(v.departmentIds || []), id] });
  const save = async () => {
    if (!v.name.trim()) { setErr("Dê um nome para o motivo."); return; }
    setBusy(true);
    try {
      const body = { name: v.name, active: v.active, sendCsat: v.sendCsat, departmentIds: v.departmentIds || [], closingMessage: v.closingMessage || "" };
      if (v.id) await updateCloseReasonApi(v.id, body); else await createCloseReasonApi(body);
      onSaved();
    } catch (e) { setErr(e.response?.data?.error || e.message); setBusy(false); }
  };
  const Sw = ({ on, onChange, title, desc }) => (
    <button type="button" className={`crt-card ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
      <i />
      <span><b>{title}</b><small>{desc}</small></span>
    </button>
  );
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal crt-ed" onClick={(e) => e.stopPropagation()}>
        <div className="ccm-head">
          <span className="ccm-ico"><Flag size={19} /></span>
          <div><h3>{v.id ? "Editar motivo" : "Novo motivo"}</h3><p>Aparece para o atendente ao encerrar</p></div>
          <button type="button" className="icon-btn" onClick={onClose} title="Fechar"><X size={16} /></button>
        </div>
        <div className="ccm-body">
          <div className="ccm-sec">
            <div className="ccm-lbl">Nome do motivo</div>
            <input className="crt-input" value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Venda fechada, Cliente não responde, Só cotação" autoFocus />
          </div>
          <div className="ccm-sec">
            <div className="ccm-lbl">Comportamento</div>
            <div className="crt-cards">
              {Sw({ on: v.active, onChange: (x) => set({ active: x }), title: "Motivo ativo", desc: "Aparece na hora de encerrar" })}
              {Sw({ on: v.sendCsat, onChange: (x) => set({ sendCsat: x }), title: "Enviar pesquisa", desc: "Já vem marcado para enviar a pesquisa de satisfação" })}
            </div>
          </div>
          <div className="ccm-sec">
            <div className="ccm-lbl">Setores <span>(nenhum marcado = todos)</span></div>
            <div className="ccm-reasons">
              {deps.map((d) => <button type="button" key={d.id} className={`ccm-reason ${v.departmentIds?.includes(d.id) ? "on" : ""}`} onClick={() => toggleDep(d.id)}>{d.name}</button>)}
            </div>
          </div>
          <div className="ccm-sec">
            <div className="ccm-lbl">Mensagem de fechamento <span>(opcional)</span></div>
            <textarea rows={3} value={v.closingMessage || ""} onChange={(e) => set({ closingMessage: e.target.value })} placeholder="Enviada ao cliente ao encerrar com este motivo. Deixe em branco para não enviar." />
          </div>
        </div>
        {err && <div className="admin-feedback error" style={{ margin: "0 22px" }}>{err}</div>}
        <div className="ccm-foot">
          <button type="button" className="ccm-btn ghost" onClick={onClose}>Cancelar</button>
          <button type="button" className="ccm-btn" disabled={busy} onClick={save}>{busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
