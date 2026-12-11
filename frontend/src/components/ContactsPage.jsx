import React, { useEffect, useState } from "react";
import { Search, Download, UserPlus, MessageCircle, Pencil, Trash2, X, FileSpreadsheet, Upload } from "lucide-react";
import { getContactsPage, createContactApi, updateContactApi, removeContactApi, importContactsApi, importContactsSheetApi, api } from "../api.js";
import { Sheet } from "./ui.jsx";
import Avatar from "./Avatar.jsx";

const fmtPhone = (d) => {
  const s = String(d || "");
  if (s.startsWith("55") && s.length >= 12) {
    const rest = s.slice(4);
    return `+55 (${s.slice(2, 4)}) ${rest.slice(0, rest.length - 4)}-${rest.slice(-4)}`;
  }
  return s ? `+${s}` : "";
};
const ago = (d) => {
  if (!d) return "—";
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 864e5);
  return days <= 0 ? "Hoje" : days === 1 ? "Ontem" : days < 7 ? `${days} dias` : days < 14 ? "1 semana" : days < 30 ? `${Math.floor(days / 7)} semanas` : new Date(d).toLocaleDateString("pt-BR");
};
const SOURCE = { whatsapp: "Agenda do WhatsApp", conversa: "Veio por conversa", manual: "Cadastrado", importacao: "Importado" };

function ContactEditor({ contact, onClose, onSaved, canDelete }) {
  const [f, setF] = useState({
    name: contact?.name || contact?.pushName || "",
    phone: contact?.phone || "55",
    email: contact?.email || "",
    notes: contact?.notes || ""
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: k === "phone" ? e.target.value.replace(/\D/g, "") : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      contact ? await updateContactApi(contact.id, f) : await createContactApi(f);
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    }
    setBusy(false);
  };

  const remove = async () => {
    setBusy(true);
    try {
      await removeContactApi(contact.id);
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    }
    setBusy(false);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <form className="modal-card lg-sheet" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="sheet-head">
          <h3>{contact ? "Editar contato" : "Novo contato"}</h3>
          <button type="button" className="cv-icon-btn" onClick={onClose}><X size={16} /></button>
        </div>
        <label className="login-field"><span>Nome</span><input value={f.name} onChange={set("name")} autoFocus /></label>
        <label className="login-field"><span>WhatsApp (DDI + DDD + número)</span><input value={f.phone} onChange={set("phone")} inputMode="numeric" /></label>
        <label className="login-field"><span>E-mail</span><input value={f.email} onChange={set("email")} /></label>
        <label className="login-field"><span>Observações</span><textarea rows={3} value={f.notes} onChange={set("notes")} /></label>
        {error && <div className="admin-feedback error">{error}</div>}
        <button className="connect-btn" disabled={busy || f.phone.length < 12}>{busy ? "Salvando…" : "Salvar"}</button>
        {contact && canDelete && (
          <button type="button" className="reply-delete team-remove-btn" style={{ marginTop: 12 }} onClick={remove} disabled={busy}>
            <Trash2 size={14} style={{ marginRight: 6, verticalAlign: -2 }} /> Excluir contato
          </button>
        )}
      </form>
    </div>
  );
}

export default function ContactsPage({ onStartConversation, canDelete }) {
  const [exporting, setExporting] = useState(false);
  // Baixa a agenda inteira em planilha (CSV com ";" — abre direto no Excel em português)
  const exportContacts = async () => {
    setExporting(true);
    try {
      const r = await api.get("/contacts/export", { responseType: "blob" });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `contatos-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      alert(e.response?.data?.error || "Não foi possível exportar agora.");
    } finally {
      setExporting(false);
    }
  };
  const [list, setList] = useState([]);
  const [kind, setKind] = useState("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null); // contato | "new" | null
  const [importing, setImporting] = useState(false);
  // Importar planilha (abre também pelo botão da tela inicial: ?acao=importar)
  const [sheetOpen, setSheetOpen] = useState(() => new URLSearchParams(window.location.search).get("acao") === "importar");
  const [sheetBusy, setSheetBusy] = useState(null);
  const [sheetResult, setSheetResult] = useState(null);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("acao") === "importar") {
      try { const u = new URL(window.location.href); u.searchParams.delete("acao"); window.history.replaceState(null, "", u.pathname + u.search); } catch {}
    }
  }, []);
  const pickCol = (row, names) => { for (const k of Object.keys(row)) if (names.includes(k.trim().toLowerCase())) return row[k]; return undefined; };
  const importSheet = async (file) => {
    if (!file) return;
    setSheetResult(null); setSheetBusy("Lendo a planilha…");
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
      const rows = raw.map((r) => {
        const g = String(pickCol(r, ["isgroup", "grupo"]) ?? "").toLowerCase();
        return {
          name: String(pickCol(r, ["name", "nome", "nome completo", "contato"]) ?? ""),
          phone: String(pickCol(r, ["number", "numero", "número", "telefone", "phone", "whatsapp", "celular", "telefone (só números)"]) ?? ""),
          email: String(pickCol(r, ["email", "e-mail"]) ?? ""),
          isGroup: g === "true" || g === "verdadeiro" || g === "1"
        };
      }).filter((r) => r.phone);
      if (!rows.length) throw new Error("Não achei a coluna de número. Use as colunas name (ou nome) e number (ou telefone).");
      const tot = { total: 0, novos: 0, jaExistiam: 0, nomesPreenchidos: 0, ignorados: 0, repetidosNaPlanilha: 0 };
      for (let i = 0; i < rows.length; i += 500) {
        setSheetBusy(`Importando ${Math.min(i + 500, rows.length)} de ${rows.length}…`);
        const r = await importContactsSheetApi(rows.slice(i, i + 500));
        for (const k of Object.keys(tot)) tot[k] += r[k] || 0;
      }
      tot.ignorados += raw.length - rows.length;
      tot.total = raw.length;
      setSheetResult(tot);
      load(1);
    } catch (e) {
      setSheetResult({ error: e.response?.data?.error || e.message });
    }
    setSheetBusy(null);
  };
  const [msg, setMsg] = useState(null);

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pages = Math.max(1, Math.ceil(total / 30));
  const load = (p = page) =>
    getContactsPage(search, p)
      .then((r) => {
        setList(r.items || []);
        setTotal(r.total || 0);
      })
      .catch((e) => setMsg({ type: "error", text: e.response?.data?.error || e.message }));

  useEffect(() => {
    setPage(1);
    const t = setTimeout(() => load(1), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  const goPage = (p) => {
    setPage(p);
    load(p);
  };

  const runImport = async () => {
    setImporting(true);
    setMsg(null);
    try {
      const r = await importContactsApi();
      setMsg({
        type: "success",
        text: `Sincronização feita: ${r.fromWhatsApp} contato(s) recebidos do WhatsApp e ${r.fromConversations} novo(s) a partir das conversas.${
          r.fromWhatsApp === 0 ? " Se a agenda não veio, desconecte e conecte o WhatsApp de novo em Canais, o celular envia a agenda ao vincular." : ""
        }`
      });
      load();
    } catch (e) {
      setMsg({ type: "error", text: e.response?.data?.error || e.message });
    }
    setImporting(false);
  };

  return (
    <div className="page contacts-page">
      <div className="pg-top">
        <h1>Contatos</h1>
        <div className="pg-tabs">
          {[["all", "Todos", total], ["cliente", "Clientes"], ["lead", "Leads"]].map(([k, l, n]) => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}{n != null && <span>{n}</span>}</button>
          ))}
        </div>
        <span className="pg-sp" />
        <div className="pg-search"><Search size={15} /><input placeholder="Buscar por nome ou número" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <button className="pg-btn" onClick={exportContacts} disabled={exporting} title="Baixa a agenda em planilha (abre no Excel e no Google Planilhas)"><FileSpreadsheet size={15} /> {exporting ? "Exportando…" : "Exportar agenda"}</button>
        <button className="pg-btn" onClick={() => { setSheetResult(null); setSheetOpen(true); }}><Upload size={15} /> Importar planilha</button>
        <button className="pg-btn" onClick={runImport} disabled={importing}><Download size={15} /> {importing ? "Importando…" : "Importar do WhatsApp"}</button>
        <button className="pg-btn p" onClick={() => setEditing("new")}><UserPlus size={15} /> Novo contato</button>
      </div>

      {msg && <div className={`admin-feedback ${msg.type}`} style={{ marginBottom: 14 }}>{msg.text}</div>}

      {sheetOpen && (
        <Sheet title="Importar contatos" subtitle="Planilha .xlsx ou .csv para a agenda da empresa" onClose={() => !sheetBusy && setSheetOpen(false)} width={560}>
          <div className="ci-box">
            <div className="ci-rules">
              <b>Como a planilha deve estar</b>
              <ul>
                <li>Uma coluna <code>name</code> (ou <code>nome</code>) e uma coluna <code>number</code> (ou <code>telefone</code>). <code>email</code> é opcional.</li>
                <li>Número com DDI e DDD, ex.: 5561999998888. Sem o 55, o Helora completa.</li>
                <li>Número que já está na agenda não é duplicado (com ou sem o 9 conta como o mesmo). Se ele estava sem nome, recebe o nome da planilha.</li>
                <li>Grupos, números estrangeiros e códigos internos do WhatsApp ficam de fora.</li>
              </ul>
            </div>
            {!sheetBusy && !sheetResult && (
              <label className="ci-drop">
                <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { importSheet(e.target.files?.[0]); e.target.value = ""; }} />
                <Upload size={22} /><b>Escolher planilha</b><small>.xlsx, .xls ou .csv</small>
              </label>
            )}
            {sheetBusy && <div className="ci-busy">{sheetBusy}</div>}
            {sheetResult?.error && <div className="admin-feedback error">{sheetResult.error}</div>}
            {sheetResult && !sheetResult.error && (
              <div className="ci-result">
                <div><b>{sheetResult.novos}</b><span>contatos novos</span></div>
                <div><b>{sheetResult.jaExistiam}</b><span>já estavam na agenda</span></div>
                <div><b>{sheetResult.nomesPreenchidos}</b><span>ganharam nome</span></div>
                <div><b>{sheetResult.ignorados + sheetResult.repetidosNaPlanilha}</b><span>ignorados</span></div>
              </div>
            )}
            {sheetResult && !sheetBusy && <button className="pg-btn" onClick={() => setSheetResult(null)}>Importar outra planilha</button>}
          </div>
        </Sheet>
      )}

      <div className="ct-table">
        <div className="ct-tr ct-th"><span>Nome</span><span>Telefone</span><span>Empresa</span><span>Etiquetas</span><span>Último contato</span><span /></div>
        {list.filter((c) => kind === "all" || c.kind === kind).map((c) => (
          <div className="ct-tr" key={c.id}>
            <span className="ct-name">
              <Avatar name={c.name || c.pushName || c.phone} size={32} />
              <span><strong>{c.name || c.pushName || "Sem nome"}</strong>
                {c.pushName && c.name && c.pushName !== c.name && <small>"{c.pushName}" no WhatsApp</small>}</span>
            </span>
            <span className="ct-phone">{fmtPhone(c.phone)}</span>
            <span className="ct-co">{c.company || "—"}</span>
            <span className="ct-tags">{c.labels?.length ? c.labels.slice(0, 2).map((l) => <span key={l.id} className="ct-pill" style={{ color: l.color, background: `color-mix(in srgb, ${l.color} 12%, #fff)` }}>{l.title}</span>) : c.kind ? <span className={`ct-pill ${c.kind}`}>{c.kind === "cliente" ? "Cliente" : "Lead"}</span> : <span className="ct-pill">{SOURCE[c.source] || "Contato"}</span>}</span>
            <span className="ct-phone">{ago(c.lastContactAt)}</span>
            <span className="ct-r ct-acts">
              <button className="ct-btn" onClick={() => onStartConversation(c)}><MessageCircle size={14} /> Conversar</button>
              <button className="ct-btn icon" title="Editar" onClick={() => setEditing(c)}><Pencil size={14} /></button>
            </span>
          </div>
        ))}
        {list.length === 0 && (
          <div className="cv-empty">
            Nenhum contato ainda. Clique em <strong>Importar do WhatsApp</strong> ou cadastre um novo.
          </div>
        )}
        {pages > 1 && (
          <div className="ct-pager">
            <span>Página {page} de {pages}</span>
            <button className="ct-btn" disabled={page <= 1} onClick={() => goPage(page - 1)}>‹ Anterior</button>
            <button className="ct-btn" disabled={page >= pages} onClick={() => goPage(page + 1)}>Próxima ›</button>
          </div>
        )}
      </div>

      {editing && (
        <ContactEditor contact={editing === "new" ? null : editing} canDelete={canDelete} onClose={() => setEditing(null)} onSaved={() => load()} />
      )}
    </div>
  );
}
