import React, { useEffect, useState } from "react";
import { Workflow, Plus, Pencil, Copy, Trash2, Search, Upload } from "lucide-react";
import { getFlows, createFlowApi, saveFlowApi, setFlowActiveApi, deleteFlowApi, getDepartments, getChannels } from "../api.js";
import { parseFlowFile, applyQueueMap } from "../flowImport.js";
import PromptsPage from "./PromptsPage.jsx";
import FlowEditor from "./FlowEditor.jsx";

const when = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function FlowsPage({ canEdit }) {
  const [view, setView] = useState("flows");
  const [flows, setFlows] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const [imp, setImp] = useState(null); // { name, graph, queues, warnings, map, departments, saving }
  const [channels, setChannels] = useState([]);

  const load = () => {
    getChannels().then((l) => setChannels(Array.isArray(l) ? l : [])).catch(() => {});
    return getFlows().then(setFlows).catch((e) => setError(e.response?.data?.error || e.message));
  };
  useEffect(() => {
    if (!openId) load();
  }, [openId]);

  if (openId) return <FlowEditor flowId={openId} canEdit={canEdit} onBack={() => setOpenId(null)} />;
  const switcher = (
    <div className="crm-tabs" style={{ marginBottom: 16 }}>
      <button className={view === "flows" ? "active" : ""} onClick={() => setView("flows")}>Fluxos</button>
      <button className={view === "prompts" ? "active" : ""} onClick={() => setView("prompts")}>Prompts de IA</button>
    </div>
  );
  if (view === "prompts") return <div className="page">{switcher}<PromptsPage canEdit={canEdit} /></div>;

  const create = async (duplicateFrom) => {
    try {
      const src = flows.find((f) => f.id === duplicateFrom);
      const f = await createFlowApi({ name: src ? `${src.name} (cópia)` : "Novo fluxo", duplicateFrom });
      setOpenId(f.id);
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    }
  };

  // Importar fluxo de outra plataforma (ou de outro Helora) a partir do .json exportado
  const pickFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = parseFlowFile(JSON.parse(await file.text()));
        const departments = await getDepartments().catch(() => []);
        // Já sugere o setor de mesmo nome do caminho do menu (ex.: fila do "Comercial" → setor Comercial)
        const norm = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        const map = {};
        for (const q of parsed.queues) {
          const dep = departments.find((d) => q.hint.split(", ").some((h) => norm(d.name) === norm(h)));
          if (dep) map[q.id] = dep.id;
        }
        setImp({ ...parsed, map, departments });
      } catch (e) {
        setError(e.message.includes("JSON") ? "Este arquivo não é um .json válido." : e.message);
      }
    };
    input.click();
  };

  const doImport = async () => {
    setImp((x) => ({ ...x, saving: true }));
    try {
      const graph = applyQueueMap(imp.graph, imp.map, imp.departments);
      const f = await createFlowApi({ name: imp.name || "Fluxo importado" });
      await saveFlowApi(f.id, { graph, name: imp.name || "Fluxo importado" });
      setImp(null);
      setOpenId(f.id);
    } catch (e) {
      setImp((x) => ({ ...x, saving: false }));
      setError(e.response?.data?.error || e.message);
    }
  };

  const toggle = async (f) => {
    await setFlowActiveApi(f.id, !f.active).catch((e) => setError(e.response?.data?.error || e.message));
    load();
  };

  const remove = async (id) => {
    await deleteFlowApi(id).catch((e) => setError(e.response?.data?.error || e.message));
    setConfirmDel(null);
    load();
  };

  const list = flows
    .filter((f) => (filter === "all" ? true : filter === "active" ? f.active : !f.active))
    .filter((f) => f.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="page">
      <div className="pg-top">
        <h1>Fluxos</h1>
        <div className="pg-tabs">
          {[["all", "Todos", flows.length], ["active", "Ativo"], ["inactive", "Inativos"]].map(([k, l, n]) => (
            <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}{n != null && <span>{n}</span>}</button>
          ))}
        </div>
        <span className="pg-sp" />
        <div className="pg-search"><Search size={15} /><input placeholder="Buscar fluxo" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        {canEdit && <button className="pg-btn" onClick={pickFile} title="Trazer um fluxo exportado de outra plataforma (.json)"><Upload size={15} /> Importar fluxo</button>}
        {canEdit && <button className="pg-btn p" onClick={() => create()}><Plus size={15} /> Novo fluxo</button>}
      </div>
      <p className="pg-desc">Monte o roteiro do bot arrastando blocos. O fluxo é por canal: escolha o fluxo de cada número em Canais. Vários fluxos podem ficar ativos ao mesmo tempo.</p>

      {error && <div className="admin-feedback error" style={{ margin: "12px 0" }}>{error}</div>}

      {imp && (
        <div className="modal-backdrop" onClick={() => !imp.saving && setImp(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560, width: "92%", textAlign: "left" }}>
            <h3 style={{ marginTop: 0 }}>Importar fluxo</h3>
            <label className="fe-field" style={{ display: "block", marginBottom: 12 }}>
              <span style={{ display: "block", fontSize: 12, opacity: 0.7, marginBottom: 4 }}>Nome</span>
              <input style={{ width: "100%" }} value={imp.name} onChange={(e) => setImp((x) => ({ ...x, name: e.target.value }))} />
            </label>
            <p style={{ fontSize: 13, opacity: 0.8, margin: "0 0 12px" }}>
              {imp.graph.nodes.length} blocos e {imp.graph.edges.length} ligações. O fluxo entra <strong>inativo</strong>: confira no editor e ative quando quiser.
            </p>
            {imp.queues.length > 0 && (
              <>
                <strong style={{ fontSize: 13 }}>Para qual setor do Helora vai cada fila?</strong>
                <div style={{ display: "grid", gap: 8, margin: "8px 0 12px" }}>
                  {imp.queues.map((q) => (
                    <div key={q.id} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span style={{ flex: 1, fontSize: 13 }}>Fila {q.id}{q.hint ? <span style={{ opacity: 0.6 }}> · {q.hint}</span> : null}</span>
                      <select value={imp.map[q.id] || ""} onChange={(e) => setImp((x) => ({ ...x, map: { ...x.map, [q.id]: e.target.value } }))}>
                        <option value="">Atendimento humano (sem setor)</option>
                        {imp.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </>
            )}
            {imp.warnings.length > 0 && (
              <div className="admin-feedback" style={{ fontSize: 12, margin: "0 0 12px" }}>
                <strong>Revise depois de importar:</strong>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{imp.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </div>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="pg-btn" disabled={imp.saving} onClick={() => setImp(null)}>Cancelar</button>
              <button className="pg-btn p" disabled={imp.saving} onClick={doImport}>{imp.saving ? "Importando…" : "Importar"}</button>
            </div>
          </div>
        </div>
      )}

      <div className="ct-table fl-table">
        {list.map((f) => (
          <div className="contact-row fl-row" key={f.id}>
            <span className="fl-row-icon"><Workflow size={16} /></span>
            <div className="contact-info" onClick={() => setOpenId(f.id)} style={{ cursor: "pointer" }}>
              <strong>{f.name}</strong>
              <span>
                {f.graph?.nodes?.length || 0} {(f.graph?.nodes?.length || 0) === 1 ? "bloco" : "blocos"} · v{f.version} · atualizado em {when(f.updatedAt)}
                {(() => {
                  const used = channels.filter((c) => c.flowId === f.id).map((c) => c.name);
                  return used.length ? ` · Canais: ${used.join(", ")}` : f.active ? " · Padrão (canais sem fluxo escolhido)" : "";
                })()}
              </span>
            </div>
            <button className={`pill-btn ${f.active ? "on" : ""}`} onClick={() => canEdit && toggle(f)} disabled={!canEdit}>
              <span className={`fe-dot ${f.active ? "on" : ""}`} /> {f.active ? "Ativo" : "Inativo"}
            </button>
            <button className="cv-icon-btn" title="Editar" onClick={() => setOpenId(f.id)}><Pencil size={15} /></button>
            {canEdit && (
              <>
                <button className="cv-icon-btn" title="Duplicar" onClick={() => create(f.id)}><Copy size={15} /></button>
                {confirmDel === f.id ? (
                  <button className="pill-btn wa-danger" style={{ color: "#fff" }} onClick={() => remove(f.id)}>Confirmar</button>
                ) : (
                  <button className="cv-icon-btn" title="Apagar" onClick={() => setConfirmDel(f.id)}><Trash2 size={15} /></button>
                )}
              </>
            )}
          </div>
        ))}
        {list.length === 0 && !error && (
          <div className="cv-empty">
            Nenhum fluxo ainda. {canEdit && <>Clique em <strong>Novo fluxo</strong>: ele já vem com um menu de exemplo pronto para editar.</>}
          </div>
        )}
      </div>
    </div>
  );
}
