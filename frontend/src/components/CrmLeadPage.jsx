import React, { useEffect, useMemo, useRef, useState } from "react";
import { SelectField, ProductOptions, makeAddOption, DocumentField, applyCnpjData, runAfterClose, isDocField, PhoneInput, isCepField, fillFromCep } from "./CrmFieldBits.jsx";
import { createPortal } from "react-dom";
import SlotPicker from "./SlotPicker.jsx";
import { celebrate } from "./MascotMoments.jsx";
import { loadQuickReplies } from "./QuickReplies.jsx";
import {
  X, ListTodo, MessageCircle, CalendarDays, Paperclip, Phone, FileText, CheckSquare, StickyNote, Trash2, MoreHorizontal, Plus, Check,
  Building2, User, Tag, Flag, Package, Mail, ChevronDown, ChevronUp, ExternalLink, Trophy, ThumbsDown, RotateCcw, ArrowRight, Clock, Send, Archive, Pin, Pencil, Users, MapPin, Receipt
} from "lucide-react";
import { crm, createTaskApi, integrations } from "../api.js";
import MailBox from "./MailBox.jsx";
import { TemplateChooser, fillVars } from "./WaTemplates.jsx";
import { getChannels, waTemplates } from "../api.js";
import { PolicyForm, PoliciesSection, BillingSend } from "./CrmPolicies.jsx";
import { askConfirm, askPrompt, notify } from "../dialogs.js";

const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 2 });
const errText = (e) => e?.response?.data?.error || e?.message || "Erro";
const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const fmtPhone = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  if (d.length === 13) return `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12) return `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return d ? `+${d}` : "";
};
/** Texto curto do resultado do aviso ao cliente (WhatsApp / e-mail). */
export const notifyText = (r) => {
  if (!r) return "";
  if (r.error) return ` Aviso ao cliente: ${r.error}`;
  const p = [];
  if (r.whatsapp) p.push(`WhatsApp ${r.whatsapp === "enviado" ? "enviado ✓" : r.whatsapp.replace(/^erro: /, "não enviado: ")}`);
  if (r.email) p.push(`e-mail ${r.email === "enviado" ? "enviado ✓" : r.email.replace(/^erro: /, "não enviado: ")}`);
  return p.length ? ` ${p.join(" · ")}.` : "";
};
const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso || Date.now()).getTime()) / 86400000));
const when = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Hoje às ${hm}`;
  if (d.toDateString() === y.toDateString()) return `Ontem às ${hm}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: d.getFullYear() !== today.getFullYear() ? "numeric" : undefined })} às ${hm}`;
};
const toLocalInput = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const daysUntil = (d) => { if (!d) return null; return Math.round((new Date(`${String(d).slice(0, 10)}T12:00:00`) - new Date()) / 86400000); };
export const EV_KIND = { reuniao: "Reunião", call: "Ligação", followup: "Follow-up", tarefa: "Tarefa", email: "E-mail", whatsapp: "WhatsApp", proposta: "Proposta", visita: "Visita", cobranca: "Cobrança", cad_call: "Ligação", cad_whats: "WhatsApp", cad_email: "E-mail", cad_task: "Tarefa", cad_meeting: "Reunião" };
const WON_WORDS = /fechad|ganh|vendid|conclu|indeniz/i;
const NOT_WON = /cota|propost|vistori|aguard|an[aá]lis|pendent|document|envi|negocia|fechamento|^\s*em\s/i;
const WON_RE = { test: (n) => WON_WORDS.test(n || "") && !NOT_WON.test(n || "") };
const LOST_RE = /perdid|cancel|desist|negad|n[aã]o fechou/i;

/** Card do CRM aberto em tela cheia (modelo Pipedrive): etapas no topo, resumo à esquerda, atividades e histórico à direita. */
export default function CrmLeadPage({ ctx, lead: initial, onClose, onChanged }) {
  const { pipelines, tags, products, team, isManager } = ctx;
  const [lead, setLead] = useState(initial);
  const [f, setF] = useState(() => pick(initial));
  const [custom, setCustom] = useState(initial.custom || {});
  const [items, setItems] = useState((initial.products || []).map((p) => ({ productId: p.productId, qty: p.qty, price: p.price })));
  const [checklist, setChecklist] = useState(initial.checklist || []);
  const [events, setEvents] = useState([]);
  const [tab, setTab] = useState("note");
  const [editEv, setEditEv] = useState(null);
  const [mailTo, setMailTo] = useState(null);
  const [policyForm, setPolicyForm] = useState(false);
  const [polKey, setPolKey] = useState(0);
  const [billEv, setBillEv] = useState(null);
  const [histFilter, setHistFilter] = useState("all");
  const [saving, setSaving] = useState("");
  const [open, setOpen] = useState({ resumo: true, produtos: false, detalhes: true, contato: false });
  const [menu, setMenu] = useState(false);
  const fileRef = useRef(null);
  const dirty = useRef(false);
  const timer = useRef(null);

  const pipe = pipelines.find((p) => p.id === f.pipelineId) || pipelines[0];
  const stages = pipe?.stages || [];
  const stageIdx = stages.findIndex((s) => s.id === f.stage);
  const total = items.reduce((s, i) => s + (Number(i.qty) || 1) * (Number(i.price) || 0), 0);
  const value = items.length ? total : Number(String(f.value).replace(",", ".")) || 0;
  const changed = (l) => { setLead(l); onChanged?.(l); };

  useEffect(() => {
    crm.lead(initial.id).then((l) => { setLead(l); }).catch(() => {});
    loadEvents();
    const k = (e) => e.key === "Escape" && !document.querySelector(".hl-modal") && close();
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = ""; };
  }, []);
  const loadEvents = () => crm.events({ leadId: initial.id }).then(setEvents).catch(() => {});

  // ---- salvamento automático ----
  const persist = async (patch) => {
    setSaving("Salvando…");
    try {
      const saved = await crm.updateLead(lead.id, patch);
      changed(saved);
      setSaving("Salvo");
      setTimeout(() => setSaving((s) => (s === "Salvo" ? "" : s)), 1500);
      return saved;
    } catch (e) { setSaving(""); notify(errText(e), "error"); return null; }
  };
  const schedule = () => {
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 900);
  };
  const latest = useRef({});
  latest.current = { f, custom, checklist, items };
  const flush = async () => {
    if (!dirty.current) return;
    dirty.current = false;
    const { f: ff, custom: cc, checklist: ck } = latest.current;
    await persist({ name: ff.name, phone: ff.phone, email: ff.email, company: ff.company, source: ff.source, value: ff.value, tagIds: ff.tagIds, custom: cc, checklist: ck, expectedClose: ff.expectedClose || null, ownerId: ff.ownerId || null });
  };
  const setField = (k, v) => { setF((c) => ({ ...c, [k]: v })); schedule(); };
  const saveProducts = async (next) => {
    setItems(next);
    try { await crm.setLeadProducts(lead.id, next.filter((i) => i.productId)); const l = await crm.lead(lead.id); changed(l); } catch (e) { notify(errText(e), "error"); }
  };
  const close = async () => { clearTimeout(timer.current); await flush(); onClose(); };

  // Fechou ou perdeu: pergunta se arquiva, reagenda ou deixa no funil
  const afterClose = async (saved, o) => {
    if (!saved || !o) return;
    const l = await runAfterClose(saved, o);
    if (l) { changed(l); if (l.archivedAt || l.snoozeUntil) onClose(); }
  };
  const moveStage = async (st) => {
    if (st.id === f.stage) return;
    setF((c) => ({ ...c, stage: st.id }));
    const saved = await persist({ stage: st.id, pipelineId: f.pipelineId });
    const o = WON_RE.test(st.name) ? "won" : LOST_RE.test(st.name) ? "lost" : null;
    if (o && saved) await afterClose(saved, o);
  };
  const snooze = async () => {
    const d0 = new Date(); d0.setDate(d0.getDate() + 30);
    const v = await askPrompt("Reagendar: em que data o cliente volta como novo? (dd/mm/aaaa)", d0.toLocaleDateString("pt-BR"), { okText: "Reagendar" });
    if (!v) return;
    const m = String(v).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!m) return notify("Use o formato dd/mm/aaaa.", "error");
    const iso = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 8, 0, 0).toISOString();
    const saved = await persist({ snoozeUntil: iso });
    if (saved) { notify(`Reagendado: volta como cliente novo em ${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}.`, "success"); onClose(); }
  };
  const toggleArchive = async () => {
    const saved = await persist({ archived: !lead.archivedAt });
    if (saved) { notify(saved.archivedAt ? "Card arquivado." : "Card voltou para o funil."); if (saved.archivedAt) onClose(); }
  };
  const changePipeline = async (pid) => {
    const p = pipelines.find((x) => x.id === pid);
    const st = p?.stages?.[0]?.id;
    setF((c) => ({ ...c, pipelineId: pid, stage: st }));
    await persist({ pipelineId: pid, stage: st });
  };
  const setOutcome = async (o) => {
    let reason = null;
    if (o === "lost") {
      reason = await askPrompt("Motivo da perda (opcional)", "", { okText: "Marcar como perdido" });
      if (reason === null) return;
    }
    const target = o === "won" ? stages.find((s) => WON_RE.test(s.name)) : o === "lost" ? stages.find((s) => LOST_RE.test(s.name)) : null;
    const patch = { outcome: o, ...(o === "lost" ? { lostReason: reason || null } : {}), ...(target ? { stage: target.id, pipelineId: f.pipelineId } : {}) };
    if (target) setF((c) => ({ ...c, stage: target.id }));
    const s = await persist(patch);
    if (s && o === "won") celebrate("Negócio ganho!", lead?.name ? `${lead.name} fechou com a gente.` : "Mais uma venda para a meta.");
    if (s) notify(o === "won" ? "Negócio ganho!" : o === "lost" ? "Marcado como perdido." : "Negócio reaberto.", o === "won" ? "success" : undefined);
    if (s && o === "won") setPolicyForm(true);
    if (s && o) await afterClose(s, o);
  };
  const remove = async () => {
    if (!await askConfirm(`Excluir o negócio "${lead.name}"? Ele sai do funil, mas os dados ficam guardados no Helora.`)) return;
    try { await crm.deleteLead(lead.id); onChanged?.(null); onClose(); } catch (e) { notify(errText(e), "error"); }
  };
  const openConversation = async () => {
    try {
      await flush();
      const r = await crm.openLeadConversation(lead.id);
      onClose();
      ctx.onOpenConversation?.(r.conversationId);
    } catch (e) { notify(errText(e), "error"); }
  };
  const addFiles = async (list) => {
    for (const file of list) {
      try { changed(await crm.uploadLeadFile(lead.id, file)); } catch (e) { notify(errText(e), "error"); }
    }
  };
  const delFile = async (fl) => {
    if (!await askConfirm(`Remover o anexo "${fl.name}"?`)) return;
    try { changed(await crm.deleteLeadFile(lead.id, fl.id)); } catch (e) { notify(errText(e), "error"); }
  };
  const addProduct = async () => {
    if (products.length) {
      const p = products.find((x) => x.active) || products[0];
      return saveProducts([...items, { productId: p.id, qty: 1, price: p.price }]);
    }
    const name = await askPrompt("Nome do produto ou serviço", "", { okText: "Continuar" });
    if (!name || !name.trim()) return;
    const priceTxt = await askPrompt("Preço (R$)", "", { okText: "Adicionar" });
    if (priceTxt === null) return;
    const price = Number(String(priceTxt).replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", ".")) || 0;
    try {
      const prod = await crm.createProduct({ name: name.trim(), price, active: true });
      await ctx.loadProducts();
      saveProducts([...items, { productId: prod.id, qty: 1, price }]);
    } catch (e) { notify(errText(e), "error"); }
  };

  // ---- Foco e histórico ----
  const pendingEvents = events.filter((e) => !e.done && !String(e.kind).startsWith("cad_")).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const stageName = (pid, sid) => pipelines.find((p) => p.id === pid)?.stages?.find((s) => s.id === sid)?.name || pipelines.flatMap((p) => p.stages || []).find((s) => s.id === sid)?.name || sid || "—";
  const memberName = (id) => team.find((m) => m.id === id)?.name || "ninguém";
  const history = useMemo(() => {
    const h = (lead.history || []).map((x) => ({ ...x, cat: x.type === "note" || x.type === "whats" ? "notes" : x.type === "file" ? "files" : x.type === "task" ? "activities" : "changes" }));
    for (const e of events) h.push({ id: `ev-${e.id}`, type: "event", at: e.startsAt, ev: e, cat: "activities" });
    for (const a of lead.attachments || []) if (!h.some((x) => x.type === "file" && x.url === a.url)) h.push({ id: `f-${a.id}`, type: "file", text: a.name, url: a.url, by: a.by, at: a.at, cat: "files" });
    if (lead.notes && !h.some((x) => x.type === "note" && x.text === lead.notes)) h.push({ id: "legacy-note", type: "note", text: lead.notes, at: lead.createdAt, legacy: true, cat: "notes" });
    h.push({ id: "created", type: "created", at: lead.createdAt, cat: "changes" });
    return h.sort((a, b) => new Date(b.at) - new Date(a.at));
  }, [lead, events]);
  const shownHistory = histFilter === "all" ? history : history.filter((x) => x.cat === histFilter);
  const counts = { notes: history.filter((x) => x.cat === "notes").length, activities: history.filter((x) => x.cat === "activities").length, files: history.filter((x) => x.cat === "files").length };

  // Itens do histórico fixados no topo do card (guardados no próprio lead)
  const pinned = String(custom.__pinned || "").split(",").filter(Boolean);
  const togglePin = (id) => {
    const next = pinned.includes(id) ? pinned.filter((x) => x !== id) : [id, ...pinned].slice(0, 10);
    setCustom((c) => ({ ...c, __pinned: next.join(",") }));
    schedule();
  };
  const [editNote, setEditNote] = useState(null);
  const tlBody = (h) => (
  <div className="lp-tl-body">
    {h.type === "note" && (
      <div className="lp-note">
        {editNote?.id === h.id ? (
          <div className="lp-note-edit">
            <textarea className="lp-autogrow" rows={Math.max(3, String(editNote.text || "").split("\n").length + 1)} spellCheck lang="pt-BR" value={editNote.text} ref={(el) => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + 4 + "px"; } }} onChange={(e) => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + 4 + "px"; setEditNote({ ...editNote, text: e.target.value }); }} autoFocus />
            <div className="lp-row-end">
              <button className="lp-ghost" onClick={() => setEditNote(null)}>Cancelar</button>
              <button className="lp-primary" disabled={!editNote.text.trim()} onClick={async () => { try { changed(await crm.editLeadNote(lead.id, h.id, editNote.text.trim())); setEditNote(null); } catch (e) { notify(errText(e), "error"); } }}>Salvar</button>
            </div>
          </div>
        ) : <p>{h.text}</p>}
        {h.editedAt && editNote?.id !== h.id && <small className="lp-edited">editado{h.editedBy ? ` por ${h.editedBy}` : ""} em {new Date(h.editedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</small>}
        {!h.legacy && editNote?.id !== h.id && <div className="lp-note-acts">
        <button title="Editar" onClick={() => setEditNote({ id: h.id, text: h.text })}><Pencil size={13} /></button>
        <button title="Apagar" onClick={async () => { if (await askConfirm("Apagar esta anotação?")) { try { changed(await crm.deleteLeadNote(lead.id, h.id)); } catch (e) { notify(errText(e), "error"); } } }}><Trash2 size={13} /></button></div>}
      </div>
    )}
    {h.type === "file" && (
      <div className="lp-file">
        <a href={h.url} target="_blank" rel="noreferrer"><FileText size={14} /> {h.text}</a>
        {(lead.attachments || []).find((a) => a.url === h.url) && <button className="lp-icon sm" onClick={() => delFile((lead.attachments || []).find((a) => a.url === h.url))}><Trash2 size={13} /></button>}
      </div>
    )}
    {h.type === "whats" && <div className="lp-note whats"><p>{h.text}</p></div>}
    {h.type === "event" && <div className="lp-ev lp-ag-click" onClick={() => setEditEv(h.ev)}><div className="lp-ev-h"><span className={`lp-ev-k ${h.ev.done ? "done" : ""}`}>{EV_KIND[h.ev.kind] || h.ev.kind}{h.ev.done ? " · feita" : " · pendente"}</span>{h.ev.ownerName && <small>{h.ev.ownerName}</small>}</div><div className="lp-ag-note">{h.ev.notes || h.ev.title}</div>{h.ev.files?.length ? <div className="lp-ag-files">{h.ev.files.map((x, i) => <a key={i} href={x.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Paperclip size={12} /> {x.name}</a>)}</div> : null}</div>}
    {h.type === "stage" && <div className="lp-tl-text">Etapa: {stageName(h.fromPipeline, h.from)} <ArrowRight size={12} /> <strong>{stageName(h.toPipeline, h.to)}</strong></div>}
    {h.type === "owner" && <div className="lp-tl-text">Responsável: <strong>{memberName(h.to)}</strong></div>}
    {h.type === "value" && <div className="lp-tl-text">Valor: {brl(h.from)} <ArrowRight size={12} /> <strong>{brl(h.to)}</strong></div>}
    {h.type === "archived" && <div className="lp-tl-text">Card arquivado</div>}
    {h.type === "unarchived" && <div className="lp-tl-text">Card desarquivado</div>}
    {h.type === "snoozed" && <div className="lp-tl-text">Reagendado para {new Date(h.to).toLocaleDateString("pt-BR")}</div>}
    {h.type === "snooze_wake" && <div className="lp-tl-text">Voltou do reagendamento como cliente novo</div>}
    {h.type === "outcome" && <div className="lp-tl-text">{h.to === "won" ? "Marcado como ganho" : h.to === "lost" ? `Marcado como perdido${h.reason ? `: ${h.reason}` : ""}` : "Negócio reaberto"}</div>}
    {h.type === "task" && <div className="lp-tl-text">{h.to === "done" ? <>Tarefa concluída: <strong>{h.text}</strong></> : <>Tarefa reaberta: <strong>{h.text}</strong></>}</div>}
    {h.type === "created" && <div className="lp-tl-text">Negócio criado{lead.source ? ` · origem: ${lead.source}` : ""}</div>}
    <button type="button" className={`lp-pin ${pinned.includes(h.id) ? "on" : ""}`} title={pinned.includes(h.id) ? "Desafixar do topo" : "Fixar no topo do card"} onClick={() => togglePin(h.id)}><Pin size={13} /> {pinned.includes(h.id) ? "Fixado" : "Fixar"}</button>
    <small>{when(h.at)}{h.by ? ` · ${h.by}` : ""}</small>
  </div>
  );
  const outcome = lead.outcome;
  const tagById = new Map(tags.map((t) => [t.id, t]));

  return createPortal(
    <div className="lp-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="lp">
        {/* ---------- Cabeçalho ---------- */}
        <header className="lp-head">
          <div className="lp-title">
            <span className="kind-badge negocio">Negócio</span>
            <input value={f.name} onChange={(e) => setField("name", e.target.value)} placeholder="Nome do negócio" />
            {outcome && <span className={`lp-outcome ${outcome}`}>{outcome === "won" ? "Ganho" : "Perdido"}{lead.lostReason ? ` · ${lead.lostReason}` : ""}</span>}
          </div>
          <div className="lp-head-right">
            <span className="lp-saving">{saving}</span>
            {lead.id && <button className="lp-btn" title="Todos os negócios, histórico e pessoas deste cliente" onClick={() => { const id = lead.id; close(); setTimeout(() => window.dispatchEvent(new CustomEvent("helora:client", { detail: id })), 50); }}><Building2 size={15} /> Ver cliente</button>}
            <label className="lp-owner" title="Responsável">
              <span className="lp-av">{initials(memberName(f.ownerId) === "ninguém" ? "?" : memberName(f.ownerId))}</span>
              <span><strong>{f.ownerId ? memberName(f.ownerId) : "Sem responsável"}</strong><small>Responsável</small></span>
              <ChevronDown size={14} />
              <select value={f.ownerId || ""} disabled={!isManager} onChange={(e) => setField("ownerId", e.target.value)}>
                <option value="">Sem responsável</option>
                {team.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
              </select>
            </label>
            {outcome ? (
              <button className="lp-btn" onClick={() => setOutcome(null)}><RotateCcw size={15} /> Reabrir</button>
            ) : (
              <>
                <button className="lp-btn won" onClick={() => setOutcome("won")}><Trophy size={15} /> Ganho</button>
                <button className="lp-btn lost" onClick={() => setOutcome("lost")}><ThumbsDown size={15} /> Perdido</button>
              </>
            )}
            <div className="lp-menu-wrap">
              <button className="lp-icon" onClick={() => setMenu((v) => !v)} title="Mais"><MoreHorizontal size={18} /></button>
              {menu && (
                <div className="lp-menu" onMouseLeave={() => setMenu(false)}>
                  <button onClick={() => { setMenu(false); snooze(); }}><RotateCcw size={14} /> Reagendar contato</button>
                  <button onClick={() => { setMenu(false); toggleArchive(); }}><Archive size={14} /> {lead.archivedAt ? "Desarquivar" : "Arquivar card"}</button>
                  <button onClick={() => { setMenu(false); remove(); }} className="danger"><Trash2 size={14} /> Excluir negócio</button>
                </div>
              )}
            </div>
            <a className="lp-icon lp-newtab" href={`/crm/${lead.id}`} target="_blank" rel="noopener noreferrer" title="Abrir este card em nova guia"><ExternalLink size={17} /></a>
            <button className="lp-icon" onClick={close} title="Fechar (Esc)"><X size={18} /></button>
          </div>
        </header>

        {/* ---------- Barra de etapas ---------- */}
        <div className="lp-stages">
          {stages.map((s, i) => (
            <button key={s.id} className={`lp-stage ${i < stageIdx ? "past" : ""} ${i === stageIdx ? "cur" : ""}`} style={i <= stageIdx ? { "--c": s.color || "#34c759" } : undefined} onClick={() => moveStage(s)} title={`Mover para ${s.name}`}>
              <span className="lp-stage-n">{i < stageIdx ? <><Check size={11} /> Etapa {i + 1}</> : i === stageIdx ? `Etapa ${i + 1} · há ${daysSince(lead.stageChangedAt)} dia${daysSince(lead.stageChangedAt) === 1 ? "" : "s"}` : `Etapa ${i + 1}`}</span>
              <span className="lp-stage-name">{s.name}</span>
            </button>
          ))}
        </div>
        <div className="lp-crumb">
          <select value={f.pipelineId} onChange={(e) => changePipeline(e.target.value)}>
            {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <ArrowRight size={13} />
          <span>{stages[stageIdx]?.name || "—"}</span>
        </div>

        <div className="lp-body">
          {/* ---------- Coluna esquerda ---------- */}
          <aside className="lp-left">
            <div className="lp-actions">
              <h4>Ações</h4>
              <div>
                <button onClick={() => (f.email ? integrations.myEmail().then((m) => (m.connected ? setMailTo({ to: f.email }) : (window.location.href = `mailto:${f.email}`))).catch(() => (window.location.href = `mailto:${f.email}`)) : notify("Cadastre o e-mail do cliente em Pessoa.", "error"))}><Mail size={15} /> Enviar e-mail</button>
                <button onClick={() => { if (!f.phone) return notify("Cadastre o telefone em Pessoa.", "error"); window.location.href = `tel:+${String(f.phone).replace(/\D/g, "")}`; setTab("call"); }}><Phone size={15} /> Fazer ligação</button>
                <button onClick={() => setTab("proposta")}><FileText size={15} /> Gerar proposta</button>
                <button onClick={() => setTab("whats")}><MessageCircle size={15} /> Enviar WhatsApp</button>
              </div>
            </div>
            <Section title="Resumo" open={open.resumo} onToggle={() => setOpen((o) => ({ ...o, resumo: !o.resumo }))}>
              <div className="lp-sum-row">
                <span className="lp-sum-ico">R$</span>
                {items.length ? <strong className="lp-value">{brl(total)}</strong> : (
                  <input className="lp-inline lp-value" value={f.value} onChange={(e) => setField("value", e.target.value.replace(/[^\d.,]/g, ""))} placeholder="Valor" inputMode="decimal" />
                )}
                <button className="lp-link" onClick={addProduct}><Plus size={13} /> Produtos</button>
              </div>
              <div className="lp-sum-row">
                <Building2 size={16} className="lp-sum-ico" />
                <input className="lp-inline lp-blue" value={f.company} onChange={(e) => setField("company", e.target.value)} placeholder="Adicionar empresa" />
              </div>
              <div className="lp-sum-row">
                <User size={16} className="lp-sum-ico" />
                <span className="lp-blue">{f.name || "—"}</span>
                {f.phone && <span className="lp-muted">{fmtPhone(f.phone)}</span>}
              </div>
              <div className="lp-sum-row lp-tags">
                <Tag size={16} className="lp-sum-ico" />
                <div className="lp-chips">
                  {f.tagIds.map((id) => tagById.get(id)).filter(Boolean).map((t) => (
                    <span key={t.id} className="lp-chip" style={{ "--c": t.color }}>{t.name}<button onClick={() => setField("tagIds", f.tagIds.filter((x) => x !== t.id))}><X size={10} /></button></span>
                  ))}
                  {tags.filter((t) => !f.tagIds.includes(t.id)).length > 0 && (
                    <select className="lp-tag-add" value="" onChange={(e) => e.target.value && setField("tagIds", [...f.tagIds, e.target.value])}>
                      <option value="">{f.tagIds.length ? "+" : "Adicionar etiquetas"}</option>
                      {tags.filter((t) => !f.tagIds.includes(t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  )}
                  {!tags.length && <span className="lp-muted">Crie etiquetas na aba Tags</span>}
                </div>
              </div>
              <div className="lp-sum-row">
                <Flag size={16} className="lp-sum-ico" />
                <input type="date" className="lp-inline" value={f.expectedClose || ""} onChange={(e) => setField("expectedClose", e.target.value)} title="Previsão de fechamento" />
                {f.expectedClose && <span className={`lp-due ${daysUntil(f.expectedClose) < 0 ? "late" : ""}`}>{daysUntil(f.expectedClose) < 0 ? "atrasado" : `em ${daysUntil(f.expectedClose)}d`}</span>}
              </div>
              {lead.conversationId && (
                <div className="lp-sum-row">
                  <MessageCircle size={16} className="lp-sum-ico" />
                  <button className="lp-link" onClick={openConversation}>Ver conversa no WhatsApp</button>
                </div>
              )}
            </Section>

            <Section title="Apólices" open={open.apolices ?? !!outcome} onToggle={() => setOpen((o) => ({ ...o, apolices: !(o.apolices ?? !!outcome) }))}>
              <PoliciesSection lead={{ ...lead, name: f.name, value: f.value, custom }} ctx={ctx} pipe={pipe} refreshKey={polKey} onChanged={loadEvents} />
            </Section>
            <Section title={`Produtos${items.length ? ` · ${items.length}` : ""}`} open={open.produtos} onToggle={() => setOpen((o) => ({ ...o, produtos: !o.produtos }))}>
              {items.map((it, i) => (
                <div key={i} className="lp-prod">
                  <select value={it.productId} onChange={(e) => { const p = products.find((x) => x.id === e.target.value); saveProducts(items.map((x, j) => (j === i ? { ...x, productId: e.target.value, price: p?.price ?? x.price } : x))); }}>
                    <ProductOptions products={products} currentId={it.productId} />
                  </select>
                  <input type="number" min="1" value={it.qty} onChange={(e) => setItems((c) => c.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} onBlur={() => saveProducts(items)} title="Qtd" />
                  <input value={it.price} onChange={(e) => setItems((c) => c.map((x, j) => (j === i ? { ...x, price: e.target.value.replace(",", ".") } : x)))} onBlur={() => saveProducts(items)} title="Preço" inputMode="decimal" />
                  <button className="lp-icon sm" onClick={() => saveProducts(items.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
                </div>
              ))}
              {items.length > 0 && <div className="lp-prod-total">Total <strong>{brl(total)}</strong></div>}
              <button className="lp-add" onClick={addProduct}><Package size={14} /> {products.length ? "Adicionar produto" : "Cadastrar produto"}</button>
            </Section>

            <Section title="Detalhes" open={open.detalhes} onToggle={() => setOpen((o) => ({ ...o, detalhes: !o.detalhes }))}>
              {(pipe?.fields || []).length ? pipe.fields.map((fd) => {
                const v = custom[fd.id] ?? "";
                const setV = (val) => { setCustom((c) => ({ ...c, [fd.id]: val })); schedule(); };
                return (
                  <label key={fd.id} className={`lp-field ${fd.type === "textarea" ? "stack" : ""}`}>
                    <span>{fd.label}</span>
                    {fd.type === "select" ? (
                      <SelectField fd={fd} value={v} onChange={setV} custom={custom} onAddOption={makeAddOption(ctx, pipe, custom)} />
                    ) : isDocField(fd) ? (
                      <DocumentField value={v} onChange={setV} onCnpjData={(d) => applyCnpjData(d, { f, setField, fields: pipe?.fields, custom, setCustomValue: (id, val) => { setCustom((c) => ({ ...c, [id]: val })); schedule(); } })} />
                    ) : fd.type === "textarea" ? (
                      <textarea rows={3} value={v} onChange={(e) => setV(e.target.value)} />
                    ) : fd.type === "date" ? (
                      <input type="date" value={v} onChange={(e) => setV(e.target.value)} />
                    ) : (
                      <input value={v} onChange={(e) => {
                        let val = e.target.value;
                        if (isCepField(fd)) { const d = val.replace(/\D/g, "").slice(0, 8); val = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; if (d.length === 8) fillFromCep(d, pipe?.fields, (id, x) => { setCustom((c) => ({ ...c, [id]: x })); schedule(); }); }
                        setV(val);
                      }} inputMode={fd.type === "number" || fd.type === "currency" || fd.type === "percent" || isCepField(fd) ? "decimal" : undefined} placeholder={isCepField(fd) ? "00000-000" : "—"} />
                    )}
                  </label>
                );
              }) : <p className="lp-muted lp-pad">Este funil não tem campos personalizados. Crie em “Campos” no funil.</p>}
            </Section>

            <Section title="Pessoa" open={open.contato} onToggle={() => setOpen((o) => ({ ...o, contato: !o.contato }))}>
              <label className="lp-field"><span>Telefone</span><PhoneInput value={f.phone} onChange={(v) => setField("phone", v)} /></label>
              <label className="lp-field"><span>E-mail</span><input value={f.email} onChange={(e) => setField("email", e.target.value)} inputMode="email" placeholder="—" /></label>
              <label className="lp-field"><span>Origem</span><input value={f.source} onChange={(e) => setField("source", e.target.value)} placeholder="Instagram, site…" /></label>
              <div className="lp-quick">
                <button onClick={openConversation} disabled={!f.phone}><MessageCircle size={15} /> WhatsApp</button>
                {f.phone && <a href={`tel:+${String(f.phone).replace(/\D/g, "")}`}><Phone size={15} /> Ligar</a>}
                {f.email && <a href={`mailto:${f.email}`}><Mail size={15} /> E-mail</a>}
              </div>
            </Section>
          </aside>

          {/* ---------- Coluna direita ---------- */}
          <main className="lp-right">
            <div className="lp-composer">
              <div className="lp-tabs ag">
                {AG_TABS.map(([k, Ic, l]) => (
                  <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><Ic size={15} /> {l}</button>
                ))}
                <span className="lp-tabs-sep" />
                {[["whats", Send, "Enviar mensagem"], ["files", Paperclip, "Arquivos"], ["check", CheckSquare, "Checklist"]].map(([k, Ic, l]) => (
                  <button key={k} className={`sm ${tab === k ? "on" : ""}`} title={l} onClick={() => setTab(k)}><Ic size={14} /><span>{l}</span></button>
                ))}
              </div>
              <div className="lp-tab-body">
                {tab === "note" && <NoteBox onSave={async (t) => { try { changed(await crm.addLeadNote(lead.id, t)); return true; } catch (e) { notify(errText(e), "error"); return false; } }} />}
                {AG_TABS.some((x) => x[0] === tab) && tab !== "note" && tab !== "reuniao" && (
                  <AgActivity key={tab} kind={tab} team={team} me={ctx.profile} defaultOwner={f.ownerId}
                    uploadFile={async (file) => { const l = await crm.uploadLeadFile(lead.id, file); changed(l); const a = [...(l.attachments || [])].reverse().find((x) => x.name === file.name) || (l.attachments || []).slice(-1)[0]; return a ? { name: a.name, url: a.url } : null; }}
                    onCancel={() => setTab("note")}
                    onSave={async (a) => {
                      try { await crm.createEvent({ ...a, leadId: lead.id }); loadEvents(); notify(a.done ? "Atividade registrada." : "Atividade agendada.", "success"); setTab("note"); return true; }
                      catch (e) { notify(errText(e), "error"); return false; }
                    }} />
                )}
                {tab === "task" && (
                  <TaskBox team={team} defaultOwner={f.ownerId} leadName={f.name}
                    onSave={async (t) => {
                      try {
                        await createTaskApi({
                          leadId: lead.id,
                          title: t.title, dueAt: t.due ? new Date(t.due).toISOString() : null, assigneeId: t.assigneeId || undefined,
                          conversationId: lead.conversationId || undefined,
                          description: [t.description, `Lead do CRM: ${f.name}`, pipe?.name ? `Funil: ${pipe.name}` : "", f.phone ? `WhatsApp: ${f.phone}` : ""].filter(Boolean).join("\n")
                        });
                        try { changed(await crm.addLeadNote(lead.id, `Tarefa criada: ${t.title}${t.due ? ` (prazo ${new Date(t.due).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })})` : ""}`)); } catch {}
                        notify("Tarefa criada na aba Tarefas.", "success");
                        return true;
                      } catch (e) { notify(errText(e), "error"); return false; }
                    }} />
                )}
                {tab === "reuniao" && <ActivityBox onSave={async (ev) => { try { const r = await crm.createEvent({ ...ev, leadId: lead.id, startsAt: new Date(ev.startsAt).toISOString() }); loadEvents(); notify(`Atividade agendada.${notifyText(r.notifyResult)}`, /erro/.test(JSON.stringify(r.notifyResult || {})) ? "error" : "success"); return true; } catch (e) { notify(errText(e), "error"); return false; } }} />}
                {tab === "whats" && (
                  <MessageBox
                    ctx={ctx} pipe={pipe} lead={lead} f={f} custom={custom} value={value} stageName={stages[stageIdx]?.name || ""} ownerName={f.ownerId ? memberName(f.ownerId) : ""}
                    onOpen={openConversation}
                    onSend={async (text, files, extra) => {
                      try { await flush(); const r = await crm.sendLeadMessage(lead.id, text, files, extra); changed(r.lead); notify("Mensagem enviada pelo WhatsApp.", "success"); return true; }
                      catch (e) { notify(errText(e), "error"); return false; }
                    }}
                  />
                )}
                {tab === "files" && (
                  <div className="lp-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const l = [...(e.dataTransfer.files || [])]; l.length && addFiles(l); }} onClick={() => fileRef.current?.click()}>
                    <Paperclip size={18} /> Clique ou arraste arquivos aqui (apólice, proposta, documentos…)
                  </div>
                )}
                {tab === "check" && (
                  <Checklist list={checklist} onChange={(l) => { setChecklist(l); schedule(); }} />
                )}
                <input ref={fileRef} type="file" multiple hidden onChange={(e) => { const l = [...(e.target.files || [])]; e.target.value = ""; l.length && addFiles(l); }} />
              </div>
            </div>

            {/* Foco */}
            {events.some((e) => String(e.kind).startsWith("cad_")) && (
              <CadencePanel lead={lead} f={f} custom={custom} pipe={pipe} profile={ctx.profile}
                events={events.filter((e) => String(e.kind).startsWith("cad_"))}
                onDone={async (ev, done = true) => { await crm.updateEvent(ev.id, { done }); loadEvents(); }}
                onSend={async (text) => { try { await flush(); const r = await crm.sendLeadMessage(lead.id, text); changed(r.lead); notify("Mensagem enviada pelo WhatsApp.", "success"); return true; } catch (e) { notify(errText(e), "error"); return false; } }} />
            )}
            <h3 className="lp-h3">Atividades pendentes</h3>
            {pendingEvents.length ? (
              <div className="lp-focus">
                {pendingEvents.map((ev) => {
                  const late = new Date(ev.startsAt) < new Date();
                  return (
                    <div key={ev.id} className="lp-focus-item">
                      <span className="lp-ag-ic">{agIcon(ev.kind)}</span>
                      <div className="lp-ag-click" title="Clique para editar" onClick={() => setEditEv(ev)}>
                        <small className="lp-ag-k">{EV_KIND[ev.kind] || ev.kind}{ev.ownerName ? ` · ${ev.ownerName}` : ""}</small>
                        <strong>{ev.title}</strong>
                        <span className={`lp-ag-due ${late ? "late" : ""}`}><Clock size={12} /> Prazo: {when(ev.startsAt)}</span>
                      </div>
                      {ev.kind === "cobranca" && ev.billing && <button className="lp-primary sm" onClick={() => setBillEv(ev)}><Send size={13} /> Enviar cobrança</button>}
                      <label className="lp-fin"><input type="checkbox" onChange={async () => { await crm.updateEvent(ev.id, { done: true }); loadEvents(); notify("Atividade finalizada.", "success"); }} /> Finalizar</label>
                    </div>
                  );
                })}

              </div>
            ) : <div className="lp-empty">Nenhuma atividade pendente. Registre a próxima Ligação, WhatsApp ou Visita para não perder o negócio de vista.</div>}
            {checklist.some((c) => !c.done) && (
              <>
                <h3 className="lp-h3">Checklist <small className="lp-muted" style={{ fontWeight: 400, fontSize: 12 }}>· {checklist.filter((c) => c.done).length}/{checklist.length} feitos</small></h3>
                <div className="lp-focus lp-check-list">
                {checklist.filter((c) => !c.done).map((c) => (
                  <div key={c.id} className="lp-focus-item">
                    <button className="lp-round" onClick={() => { const l = checklist.map((x) => (x.id === c.id ? { ...x, done: true } : x)); setChecklist(l); schedule(); }} title="Marcar feito" />
                    <div><strong>{c.text}</strong><span><CheckSquare size={12} /> Checklist</span></div>
                  </div>
                ))}
                </div>
              </>
            )}

            {/* Fixados */}
            {history.some((h) => pinned.includes(h.id)) && (
              <div className="lp-pinned">
                <h3 className="lp-h3"><Pin size={14} /> Fixado</h3>
                {pinned.map((id) => history.find((h) => h.id === id)).filter(Boolean).map((h) => (
                  <div key={`pin-${h.id}`} className={`lp-tl ${h.type} pinned`}>{tlBody(h)}</div>
                ))}
              </div>
            )}

            {/* Histórico */}
            <h3 className="lp-h3">Histórico</h3>
            <div className="lp-hfilter">
              {[["all", "Todos"], ["notes", `Anotações (${counts.notes})`], ["activities", `Atividades (${counts.activities})`], ["files", `Arquivos (${counts.files})`], ["changes", "Alterações"]].map(([k, l]) => (
                <button key={k} className={histFilter === k ? "on" : ""} onClick={() => setHistFilter(k)}>{l}</button>
              ))}
            </div>
            <div className="lp-timeline">
              {shownHistory.map((h) => (
                <div key={h.id} className={`lp-tl ${h.type}`}>
                  <span className="lp-tl-dot">{h.type === "whats" ? <MessageCircle size={13} /> : h.type === "note" ? <StickyNote size={13} /> : h.type === "file" ? <Paperclip size={13} /> : h.type === "event" ? <CalendarDays size={13} /> : <ArrowRight size={13} />}</span>
                  {tlBody(h)}
                </div>
              ))}
            </div>
          </main>
        </div>
        {policyForm && <PolicyForm lead={{ ...lead, name: f.name, value: f.value, custom }} ctx={ctx} pipe={pipe} onClose={() => setPolicyForm(false)} onSaved={() => { setPolicyForm(false); setPolKey((k) => k + 1); loadEvents(); }} />}
        {billEv && <BillingSend ev={billEv} lead={{ name: f.name }} onClose={() => setBillEv(null)} onDone={() => { setBillEv(null); loadEvents(); setPolKey((k) => k + 1); }} />}
        {mailTo && <MailBox compose={mailTo} onClose={() => setMailTo(null)} />}
        {editEv && <EditActivity ev={editEv} team={team} me={ctx.profile} onClose={() => setEditEv(null)} onSaved={() => { setEditEv(null); loadEvents(); }} />}
      </div>
    </div>,
    document.body
  );
}

function pick(l) {
  return {
    name: l.name || "", phone: l.phone || "", email: l.email || "", company: l.company || "", value: l.value ?? "",
    ownerId: l.ownerId || "", source: l.source || "", stage: l.stage, pipelineId: l.pipelineId, tagIds: l.tagIds || [],
    expectedClose: l.expectedClose || ""
  };
}

function Section({ title, open, onToggle, children }) {
  return (
    <section className="lp-sec">
      <button className="lp-sec-head" onClick={onToggle}>{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />} {title}</button>
      {open && <div className="lp-sec-body">{children}</div>}
    </section>
  );
}

export function NoteBox({ onSave }) {
  const [t, setT] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => { if (!t.trim()) return; setBusy(true); if (await onSave(t.trim())) setT(""); setBusy(false); };
  return (
    <div className="lp-notebox">
      <textarea rows={3} value={t} onChange={(e) => setT(e.target.value)} placeholder="O que foi feito e qual o próximo passo?" onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }} />
      <div className="lp-row-end"><button className="lp-primary" disabled={!t.trim() || busy} onClick={go}><Send size={14} /> Salvar anotação</button></div>
    </div>
  );
}

export const AG_TABS = [["note", StickyNote, "Nota"], ["email", Mail, "E-mail"], ["call", Phone, "Ligação"], ["whatsapp", MessageCircle, "WhatsApp"], ["proposta", FileText, "Proposta"], ["reuniao", Users, "Reunião"], ["visita", MapPin, "Visita"], ["tarefa", CheckSquare, "Tarefa"]];
export const agIcon = (k, size = 15) => { const I = { cobranca: Receipt, email: Mail, call: Phone, cad_call: Phone, whatsapp: MessageCircle, cad_whats: MessageCircle, proposta: FileText, reuniao: Users, cad_meeting: Users, visita: MapPin, tarefa: CheckSquare, cad_task: CheckSquare, cad_email: Mail }[k] || CalendarDays; return <I size={size} />; };

/** Registro rápido de atividade, igual ao Agendor: o que foi feito / próximo passo, responsável, prazo e horário. */
export function AgActivity({ kind, team, me, defaultOwner, onSave, onCancel, uploadFile }) {
  const now = new Date();
  const [text, setText] = useState("");
  const [owners, setOwners] = useState([defaultOwner || me?.id].filter(Boolean));
  const [date, setDate] = useState(toLocalInput(now).slice(0, 10));
  const [time, setTime] = useState(now.toTimeString().slice(0, 5));
  const [done, setDone] = useState(false);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const label = EV_KIND[kind];
  const ref = useRef(null);
  const save = async () => {
    setBusy(true);
    const startsAt = new Date(`${date}T${time || "09:00"}:00`).toISOString();
    const t = text.trim();
    if (await onSave({ kind, title: (t.split("\n")[0] || label).slice(0, 120), notes: t || null, owners, ownerId: owners[0], startsAt, done, files })) { setText(""); setFiles([]); }
    setBusy(false);
  };
  return (
    <div className="lp-ag">
      <textarea rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={`${label}: o que foi feito e qual o próximo passo?`} />
      <div className="lp-ag-row">
        <label><span>Responsáveis</span><OwnersPicker team={team} me={me} value={owners} onChange={setOwners} /></label>
        <label><span>Prazo</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label><span>Horário</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      </div>
      {files.length > 0 && <div className="lp-ag-files">{files.map((x, i) => <span key={i}><Paperclip size={12} /> {x.name}<button onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}><X size={11} /></button></span>)}</div>}
      <div className="lp-ag-foot">
        {uploadFile && <button className="lp-ghost" disabled={busy} onClick={() => ref.current?.click()}><Paperclip size={14} /> Adicionar anexo</button>}
        <input ref={ref} type="file" multiple hidden onChange={async (e) => { const l = [...(e.target.files || [])]; e.target.value = ""; setBusy(true); for (const fl of l) { try { const r = await uploadFile(fl); if (r) setFiles((x) => [...x, r]); } catch (er) { notify(errText(er), "error"); } } setBusy(false); }} />
        <label className="lp-fin"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> Já foi feita</label>
        <span style={{ flex: 1 }} />
        <button className="lp-ghost" onClick={onCancel}>Cancelar</button>
        <button className="lp-primary" disabled={busy} onClick={save}>{busy ? "Salvando…" : "Salvar"}</button>
      </div>
    </div>
  );
}

/** Escolha de um ou mais responsáveis, em chips (igual ao Agendor). */
export function OwnersPicker({ team, me, value, onChange }) {
  const name = (id) => { const m = team.find((x) => x.id === id); return id === me?.id ? `Eu (${(m?.name || me?.name || "").split(" ")[0]})` : m?.name || m?.email || "—"; };
  const rest = team.filter((m) => !value.includes(m.id));
  return (
    <div className="lp-owners">
      {value.map((id) => <span key={id}>{name(id)}{value.length > 1 && <button onClick={() => onChange(value.filter((x) => x !== id))}><X size={11} /></button>}</span>)}
      {rest.length > 0 && <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}><option value="">+</option>{rest.map((m) => <option key={m.id} value={m.id}>{name(m.id)}</option>)}</select>}
    </div>
  );
}

/** Editar uma atividade: texto, tipo, responsáveis, prazo; finalizar ou excluir. */
export function EditActivity({ ev, team, me, onClose, onSaved }) {
  const d = new Date(ev.startsAt);
  const [f, setF] = useState({ kind: ev.kind, text: ev.notes || ev.title || "", owners: ev.owners?.length ? ev.owners : [ev.ownerId].filter(Boolean), date: toLocalInput(d).slice(0, 10), time: d.toTimeString().slice(0, 5), done: !!ev.done });
  const [busy, setBusy] = useState(false);
  const kinds = ["email", "call", "whatsapp", "proposta", "reuniao", "visita", "tarefa"];
  if (!kinds.includes(f.kind)) kinds.push(f.kind);
  const save = async () => {
    setBusy(true);
    try {
      const t = f.text.trim();
      await crm.updateEvent(ev.id, { kind: f.kind, title: (t.split("\n")[0] || EV_KIND[f.kind] || f.kind).slice(0, 120), notes: t || null, owners: f.owners, startsAt: new Date(`${f.date}T${f.time || "09:00"}:00`).toISOString(), done: f.done });
      notify("Atividade atualizada.", "success"); onSaved();
    } catch (e) { notify(errText(e), "error"); }
    setBusy(false);
  };
  const del = async () => { if (!await askConfirm("Excluir esta atividade?", { okText: "Excluir", danger: true })) return; try { await crm.deleteEvent(ev.id); onSaved(); } catch (e) { notify(errText(e), "error"); } };
  return createPortal(
    <div className="lp-overlay" style={{ zIndex: 1300 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cl-form ea">
        <h3>Editar atividade</h3>
        <div className="full ea-kinds">{kinds.map((k) => <button key={k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{agIcon(k, 14)} {EV_KIND[k] || k}</button>)}</div>
        <label className="full"><span>Descrição</span><textarea rows={4} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
        <label className="full"><span>Responsáveis</span><OwnersPicker team={team} me={me} value={f.owners} onChange={(owners) => setF({ ...f, owners })} /></label>
        <label><span>Prazo</span><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label><span>Horário</span><input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>
        {ev.files?.length > 0 && <div className="full lp-ag-files">{ev.files.map((x, i) => <a key={i} href={x.url} target="_blank" rel="noreferrer"><Paperclip size={12} /> {x.name}</a>)}</div>}
        <label className="full lp-fin"><input type="checkbox" checked={f.done} onChange={(e) => setF({ ...f, done: e.target.checked })} /> Finalizada</label>
        <div className="cl-form-foot" style={{ justifyContent: "space-between" }}>
          <button className="lp-btn" style={{ color: "#d70015" }} onClick={del}><Trash2 size={14} /> Excluir</button>
          <span style={{ display: "flex", gap: 8 }}><button className="lp-btn" onClick={onClose}>Cancelar</button><button className="lp-btn primary" disabled={busy} onClick={save}>Salvar</button></span>
        </div>
      </div>
    </div>,
    document.body
  );
}

function TaskBox({ team, defaultOwner, leadName, onSave }) {
  const tomorrow = () => { const d = new Date(Date.now() + 86400000); d.setHours(9, 0, 0, 0); return toLocalInput(d); };
  const [t, setT] = useState({ title: "", due: tomorrow(), assigneeId: defaultOwner || "", description: "" });
  const [busy, setBusy] = useState(false);
  const title = t.title.trim() || `Retornar para ${leadName || "o cliente"}`;
  return (
    <div className="lp-activity">
      <input value={t.title} onChange={(e) => setT((c) => ({ ...c, title: e.target.value }))} placeholder={title} />
      <textarea rows={2} value={t.description} onChange={(e) => setT((c) => ({ ...c, description: e.target.value }))} placeholder="Detalhes (opcional)" />
      <div className="lp-row-end">
        <select value={t.assigneeId} onChange={(e) => setT((c) => ({ ...c, assigneeId: e.target.value }))}>
          <option value="">Eu</option>
          {team.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
        </select>
        <input type="datetime-local" value={t.due} onChange={(e) => setT((c) => ({ ...c, due: e.target.value }))} />
        <button className="lp-primary" disabled={busy} onClick={async () => { setBusy(true); if (await onSave({ ...t, title })) setT({ title: "", due: tomorrow(), assigneeId: defaultOwner || "", description: "" }); setBusy(false); }}><ListTodo size={14} /> Criar tarefa</button>
      </div>
    </div>
  );
}

function ActivityBox({ onSave }) {
  const [slotOpen, setSlotOpen] = useState(false);
  const [ev, setEv] = useState({ kind: "reuniao", title: "Reunião", startsAt: toLocalInput(new Date(Date.now() + 86400000)) });
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState([]);
  useEffect(() => { crm.activityKinds().then((l) => setCustom(Array.isArray(l) ? l : [])).catch(() => {}); }, []);
  const label = (k) => EV_KIND[k] || k;
  const kinds = [...Object.keys(EV_KIND).filter((k) => k !== "tarefa"), ...custom];
  const pick = (k) => setEv((c) => ({ ...c, kind: k, title: !c.title.trim() || c.title === label(c.kind) ? label(k) : c.title }));
  const addKind = async () => {
    const name = await askPrompt("Nome do novo tipo de atividade", "", { okText: "Criar" });
    const n = String(name || "").trim().slice(0, 40);
    if (!n) return;
    if (!kinds.some((k) => label(k).toLowerCase() === n.toLowerCase())) setCustom((l) => [...l, n]);
    const existing = kinds.find((k) => label(k).toLowerCase() === n.toLowerCase());
    pick(existing || n);
  };
  return (
    <div className="lp-activity">
      <div className="lp-kinds">
        {kinds.map((k) => (
          <button key={k} className={ev.kind === k ? "on" : ""} onClick={() => pick(k)}>{label(k)}</button>
        ))}
        <button onClick={addKind} title="Criar outro tipo de atividade (ex.: Visita, Vistoria, Assinatura)"><Plus size={13} /> Novo tipo</button>
      </div>
      <input value={ev.title} onChange={(e) => setEv((c) => ({ ...c, title: e.target.value }))} placeholder="Título" />
      <div className="lp-notify">
        <span>Avisar o cliente:</span>
        <label><input type="checkbox" checked={!!ev.notifyWhatsApp} onChange={(e) => setEv((c) => ({ ...c, notifyWhatsApp: e.target.checked }))} /> WhatsApp</label>
        <label><input type="checkbox" checked={!!ev.notifyEmail} onChange={(e) => setEv((c) => ({ ...c, notifyEmail: e.target.checked }))} /> E-mail com convite</label>
        <label title="Pelo WhatsApp, 1 dia e 1 hora antes"><input type="checkbox" checked={!!ev.reminders} onChange={(e) => setEv((c) => ({ ...c, reminders: e.target.checked }))} /> Lembretes</label>
      </div>
      <div className="lp-row-end">
        <button className="lp-ghost" onClick={() => setSlotOpen(true)}><Clock size={14} /> Horários livres</button>
        <input type="datetime-local" value={ev.startsAt} onChange={(e) => setEv((c) => ({ ...c, startsAt: e.target.value, endsAt: undefined }))} />
        <button className="lp-primary" disabled={busy || !ev.title.trim()} onClick={async () => { setBusy(true); await onSave(ev); setBusy(false); }}><CalendarDays size={14} /> Agendar</button>
      </div>
      {ev.ownerName && <div className="lp-muted" style={{ fontSize: 12 }}>Na agenda de {ev.ownerName}</div>}
      {slotOpen && <SlotPicker onClose={() => setSlotOpen(false)} onPick={(s) => { setEv((c) => ({ ...c, startsAt: toLocalInput(new Date(s.startsAt)), endsAt: s.endsAt, ownerId: s.ownerId, ownerName: s.ownerName, google: s.google, meet: false })); setSlotOpen(false); }} />}
    </div>
  );
}

function Checklist({ list, onChange }) {
  const [t, setT] = useState("");
  const add = () => { if (!t.trim()) return; onChange([...list, { id: Math.random().toString(36).slice(2, 10), text: t.trim(), done: false }]); setT(""); };
  const done = list.filter((c) => c.done).length;
  return (
    <div className="lp-check">
      {list.length > 0 && <div className="crm-progress"><span style={{ width: `${Math.round((done / list.length) * 100)}%` }} /></div>}
      {list.map((c) => (
        <div key={c.id} className={`lp-ck ${c.done ? "done" : ""}`}>
          <button className={`lp-round ${c.done ? "on" : ""}`} onClick={() => onChange(list.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)))}>{c.done && <Check size={11} strokeWidth={3} />}</button>
          <span>{c.text}</span>
          <button className="lp-icon sm" onClick={() => onChange(list.filter((x) => x.id !== c.id))}><X size={13} /></button>
        </div>
      ))}
      <div className="lp-row-end">
        <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Adicionar item (ex.: pedir documentos)" style={{ flex: 1 }} />
        <button className="lp-primary" onClick={add} disabled={!t.trim()}><Plus size={14} /> Adicionar</button>
      </div>
    </div>
  );
}

const DEFAULT_MESSAGES = [
  { id: "d1", title: "Primeiro contato", text: "Olá {nome}, tudo bem? Aqui é {meu_nome}. Recebi seu contato e queria entender melhor o que você procura. Posso te ajudar agora?" },
  { id: "d2", title: "Cotação pronta", text: "Oi {nome}! Sua cotação ficou pronta. Posso te enviar os detalhes por aqui?" },
  { id: "d3", title: "Follow-up da proposta", text: "Oi {nome}, passando para saber se conseguiu avaliar a proposta. Ficou alguma dúvida que eu possa esclarecer?" },
  { id: "d4", title: "Renovação", text: "Olá {nome}, tudo bem? Seu seguro está perto do vencimento. Já posso preparar a renovação com as melhores condições para você?" }
];
const BASE_VARS = [["nome", "Primeiro nome"], ["nome_completo", "Nome completo"], ["empresa", "Empresa"], ["valor", "Valor"], ["etapa", "Etapa"], ["responsavel", "Responsável"], ["meu_nome", "Seu nome"]];

function MessageBox({ ctx, pipe, lead, f, custom, value, stageName, ownerName, onOpen, onSend }) {
  const saved = pipe?.messages || [];
  const [chatReplies, setChatReplies] = useState([]);
  useEffect(() => { loadQuickReplies().then((l) => setChatReplies(l.filter((r) => r.id.startsWith("c-")).map((r) => ({ id: r.id, title: r.title, text: r.text })))); }, []);
  const list = [...(saved.length ? saved : DEFAULT_MESSAGES), ...chatReplies];
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [manage, setManage] = useState(false);
  const boxFile = useRef(null);
  const addBoxFile = async (file) => { try { const r = await crm.uploadMessageFile(file); setFiles((l) => [...l, r].slice(0, 5)); } catch (e) { notify(errText(e), "error"); } };
  const fieldVars = (pipe?.fields || []).map((fd) => [fd.id, fd.label]);
  const fmt = (fd, v) => (fd?.type === "date" && v ? String(v).slice(0, 10).split("-").reverse().join("/") : fd?.type === "percent" && v !== "" && v != null ? `${Number(String(v).replace(",", ".")).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%` : fd?.type === "currency" && v ? brl(v) : v);
  const fill = (t) => String(t || "")
    .replace(/\{nome\}/g, String(f.name || "").split(" ")[0])
    .replace(/\{nome_completo\}/g, f.name || "")
    .replace(/\{empresa\}/g, f.company || "")
    .replace(/\{valor\}/g, value ? brl(value) : "")
    .replace(/\{etapa\}/g, stageName || "")
    .replace(/\{responsavel\}/g, ownerName || "")
    .replace(/\{meu_nome\}/g, String(ctx.profile?.name || "").split(" ")[0])
    .replace(/\{([a-z0-9_]+)\}/g, (m, k) => { const fd = (pipe?.fields || []).find((x) => x.id === k); return fd ? (custom[k] ? fmt(fd, custom[k]) : m) : m; });
  const missing = (text.match(/\{[a-z0-9_]+\}/g) || []);
  const [chans, setChans] = useState([]);
  const [channelId, setChannelId] = useState("");
  const [tplV, setTplV] = useState(null);
  useEffect(() => { getChannels().then((l) => setChans(l.filter((c) => c.platform === "whatsapp"))).catch(() => {}); }, []);
  const isCloud = chans.find((c) => c.id === channelId)?.provider === "cloud";
  const send = async () => { setBusy(true); if (await onSend(text.trim(), files, { channelId })) { setText(""); setFiles([]); } setBusy(false); };
  const sendTpl = async () => {
    setBusy(true);
    const who = { name: f.name || "", phone: f.phone || "" };
    const template = { name: tplV.tpl.name, language: tplV.tpl.language, vars: fillVars(tplV.map, who, tplV.headerMedia && { ...tplV.headerMedia, kind: tplV.kind }) };
    if (await onSend("", [], { channelId, template })) { waTemplates.saveMap(tplV.key, tplV.map).catch(() => {}); setTplV(null); }
    setBusy(false);
  };
  const chanPick = (
    <div className="lp-chan">
      <span>Canal</span>
      <select value={channelId} onChange={(e) => { setChannelId(e.target.value); setTplV(null); }}>
        <option value="">Escolha o número…</option>
        {chans.map((c) => <option key={c.id} value={c.id}>{c.name}{c.provider === "cloud" ? " · API oficial" : " · QR Code"}</option>)}
      </select>
    </div>
  );
  if (isCloud) return (
    <div className="lp-msgs">
      {chanPick}
      <TemplateChooser channelId={channelId} who={{ name: f.name || "", phone: f.phone || "" }} value={tplV} onChange={setTplV} />
      <div className="lp-row-end">
        <button className="lp-ghost" onClick={onOpen} disabled={!f.phone}><MessageCircle size={14} /> {lead.conversationId ? "Ver conversa" : "Abrir conversa"}</button>
        <button className="lp-primary" disabled={!f.phone || !tplV || busy} onClick={sendTpl}><Send size={14} /> {busy ? "Enviando…" : "Enviar template"}</button>
      </div>
    </div>
  );
  return (
    <div className="lp-msgs">
      {chanPick}
      <div className="lp-msg-list">
        {list.map((m) => <button key={m.id} className="lp-msg-pill" onClick={() => { setText(fill(m.text)); setFiles(m.files || []); }} title={m.text}>{m.files?.length ? "" : ""}{m.title}</button>)}
        {ctx.isManager && <button className="lp-msg-pill ghost" onClick={() => setManage(true)}>{saved.length ? "Editar respostas" : "+ Criar respostas do funil"}</button>}
      </div>
      <textarea rows={4} spellCheck lang="pt-BR" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (channelId && f.phone && (text.trim() || files.length) && !busy && !missing.length) send(); } }}
        onPaste={(e) => { const it = [...(e.clipboardData?.items || [])].find((x) => x.kind === "file"); if (it) { e.preventDefault(); const fl = it.getAsFile(); fl && addBoxFile(fl); } }}
        placeholder={f.phone ? "Escolha uma resposta pronta acima ou escreva aqui…" : "Cadastre o telefone do cliente para enviar mensagens."} />
      {files.length > 0 && <div className="lp-msg-files">{files.map((fl, i) => <span key={i} className="lp-msg-file">{fl.name}<button onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}><X size={11} /></button></span>)}</div>}
      <input ref={boxFile} type="file" hidden onChange={(e) => { const fl = e.target.files?.[0]; e.target.value = ""; fl && addBoxFile(fl); }} />
      {missing.length > 0 && <div className="lp-warn">Faltam dados no card: {missing.join(", ")}. Preencha o campo ou edite o texto antes de enviar.</div>}
      <div className="lp-row-end">
        <button className="lp-ghost" onClick={onOpen} disabled={!f.phone}><MessageCircle size={14} /> {lead.conversationId ? "Ver conversa" : "Abrir conversa"}</button>
        <button className="lp-ghost" onClick={() => boxFile.current?.click()} disabled={!f.phone || files.length >= 5}><Paperclip size={14} /> Anexo</button>
        <button className="lp-primary" disabled={!channelId || !f.phone || (!text.trim() && !files.length) || busy || missing.length > 0} onClick={send}><Send size={14} /> {busy ? "Enviando…" : "Enviar pelo WhatsApp"}</button>
      </div>
      {manage && <MessagesEditor ctx={ctx} pipe={pipe} initial={saved.length ? saved : DEFAULT_MESSAGES} vars={[...BASE_VARS, ...fieldVars]} onClose={() => setManage(false)} />}
    </div>
  );
}

function MsgFiles({ files, onChange }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const add = async (file) => { setBusy(true); try { const r = await crm.uploadMessageFile(file); onChange([...files, r].slice(0, 5)); } catch (e) { notify(errText(e), "error"); } setBusy(false); };
  return (
    <div className="lp-msg-files">
      {files.map((fl, i) => <span key={i} className="lp-msg-file">{fl.name}<button onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={11} /></button></span>)}
      {files.length < 5 && <button className="lp-link sm" disabled={busy} onClick={() => ref.current?.click()}>{busy ? "Enviando…" : "+ anexo"}</button>}
      <input ref={ref} type="file" hidden onChange={(e) => { const fl = e.target.files?.[0]; e.target.value = ""; fl && add(fl); }} />
    </div>
  );
}

function MessagesEditor({ ctx, pipe, initial, vars, onClose }) {
  const [list, setList] = useState(initial.map((m) => ({ ...m })));
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(0);
  const refs = useRef([]);
  const insert = (v) => {
    const el = refs.current[focus];
    const tok = `{${v}}`;
    setList((l) => l.map((m, i) => {
      if (i !== focus) return m;
      const pos = el?.selectionStart ?? m.text.length;
      return { ...m, text: m.text.slice(0, pos) + tok + m.text.slice(pos) };
    }));
  };
  const save = async () => {
    setBusy(true);
    try { await crm.updatePipeline(pipe.id, { messages: list.filter((m) => m.title.trim() && (m.text.trim() || m.files?.length)) }); await ctx.loadPipelines(); notify("Respostas salvas.", "success"); onClose(); }
    catch (e) { notify(errText(e), "error"); }
    setBusy(false);
  };
  return createPortal(
    <div className="lp-overlay top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lp-dialog">
        <div className="lp-dialog-head"><strong>Respostas prontas · {pipe.name}</strong><button className="lp-icon" onClick={onClose}><X size={16} /></button></div>
        <p className="lp-muted" style={{ margin: "0 0 10px" }}>Clique numa variável para inserir no texto.</p>
        <div className="lp-vars">{vars.map(([k, l]) => <button key={k} onClick={() => insert(k)} title={`{${k}}`}>{l}</button>)}</div>
        <div className="lp-msg-edit-list">
          {list.map((m, i) => (
            <div key={m.id || i} className={`lp-msg-edit ${focus === i ? "on" : ""}`} onClick={() => setFocus(i)}>
              <div className="lp-row-end" style={{ justifyContent: "space-between" }}>
                <input value={m.title} onChange={(e) => setList((l) => l.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} placeholder="Nome (ex.: Primeiro contato)" />
                <button className="lp-icon sm" onClick={() => setList((l) => l.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
              </div>
              <MsgFiles files={m.files || []} onChange={(fl) => setList((l) => l.map((x, j) => (j === i ? { ...x, files: fl } : x)))} />
              <textarea ref={(el) => (refs.current[i] = el)} rows={4} spellCheck lang="pt-BR" value={m.text} onFocus={() => setFocus(i)} onChange={(e) => setList((l) => l.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} placeholder="Olá {nome}, tudo bem?…" />
            </div>
          ))}
        </div>
        <div className="lp-row-end" style={{ justifyContent: "space-between", marginTop: 12 }}>
          <button className="lp-ghost" onClick={() => { setList((l) => [...l, { id: "", title: "", text: "" }]); setFocus(list.length); }}><Plus size={14} /> Nova resposta</button>
          <button className="lp-primary" disabled={busy} onClick={save}>{busy ? "Salvando…" : "Salvar respostas"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}


/** Atividades da etapa (cadência): lista por dia à esquerda, roteiro e ação à direita. */
function CadencePanel({ lead, f, custom, pipe, profile, events, onDone, onSend }) {
  const sorted = [...events].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const [selId, setSelId] = useState(() => (sorted.find((e) => !e.done) || sorted[0])?.id);
  const [busy, setBusy] = useState(false);
  const sel = sorted.find((e) => e.id === selId) || sorted[0];
  const fmtField = (fd, v) => (fd?.type === "date" && v ? String(v).slice(0, 10).split("-").reverse().join("/") : v);
  const fill = (t) => String(t || "")
    .replace(/\{nome\}/g, String(f.name || "").split(" ")[0]).replace(/\{nome_completo\}/g, f.name || "")
    .replace(/\{empresa\}/g, f.company || "").replace(/\{meu_nome\}/g, String(profile?.name || "").split(" ")[0])
    .replace(/\{([a-z0-9_]+)\}/g, (m, k) => { const fd = (pipe?.fields || []).find((x) => x.id === k); return fd && custom[k] ? fmtField(fd, custom[k]) : m; });
  const groups = [];
  for (const e of sorted) {
    const d = new Date(e.startsAt).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
    const g = groups.find((x) => x.d === d);
    if (g) g.items.push(e); else groups.push({ d, items: [e] });
  }
  const KI = { cad_call: Phone, cad_whats: MessageCircle, cad_email: Mail, cad_task: ListTodo, cad_meeting: CalendarDays };
  const text = sel ? fill(sel.notes) : "";
  const phone = String(f.phone || "").replace(/\D/g, "");
  return (
    <div className="cadp">
      <div className="cadp-list">
        <div className="cadp-title">Atividades da etapa</div>
        {groups.map((g) => (
          <div key={g.d}>
            <div className="cadp-day">{g.d} <span>{g.items.length}</span></div>
            {g.items.map((e) => {
              const I = KI[e.kind] || ListTodo;
              const late = !e.done && new Date(e.startsAt) < new Date();
              return (
                <div key={e.id} className={`cadp-item ${e.id === sel?.id ? "on" : ""} ${e.done ? "done" : ""}`} onClick={() => setSelId(e.id)}>
                  <I size={15} className="cadp-ico" />
                  <span className="cadp-it"><strong>{e.title}</strong><small className={late ? "late" : ""}>{new Date(e.startsAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}{late ? " · atrasada" : e.done ? " · feita" : ""}</small></span>
                  <input type="checkbox" checked={!!e.done} onClick={(ev) => ev.stopPropagation()} onChange={(ev) => onDone(e, ev.target.checked)} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {sel && (
        <div className="cadp-detail">
          <div className="cadp-dh">{(() => { const I = KI[sel.kind] || ListTodo; return <I size={15} />; })()} {sel.title}</div>
          <div className={`cadp-script ${sel.kind === "cad_whats" ? "bubble" : ""}`}>{text || <span className="lp-muted">Sem roteiro.</span>}</div>
          <div className="cadp-actions">
            {sel.kind === "cad_whats" && <button className="lp-primary" disabled={!f.phone || !text || busy || sel.done} onClick={async () => { setBusy(true); if (await onSend(text)) await onDone(sel, true); setBusy(false); }}><Send size={14} /> {busy ? "Enviando…" : "Enviar mensagem"}</button>}
            {sel.kind === "cad_call" && (phone ? <a className="lp-primary" href={`tel:+${phone}`}><Phone size={14} /> Ligar para {String(f.name || "").split(" ")[0]}</a> : <span className="lp-muted">Sem telefone no card.</span>)}
            {sel.kind === "cad_email" && (f.email ? <a className="lp-primary" href={`mailto:${f.email}?subject=${encodeURIComponent(sel.title)}&body=${encodeURIComponent(text)}`}><Mail size={14} /> Abrir e-mail</a> : <span className="lp-muted">Sem e-mail no card.</span>)}
            {!sel.done && <button className="lp-ghost" onClick={() => onDone(sel, true)}><Check size={14} /> Marcar como feita</button>}
          </div>
        </div>
      )}
    </div>
  );
}
