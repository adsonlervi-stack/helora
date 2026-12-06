import React, { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Settings2, Search, Phone, Clock3, MessageCircle, Trash2 } from "lucide-react";
import { crm, getContacts, getConversations } from "../api.js";
import { Sheet } from "./ui.jsx";
import { askConfirm } from "../dialogs.js";
import { MascotEmpty } from "./MascotMoments.jsx";

// Agenda de atendimento (clínicas, consultórios, serviços com hora marcada).
const TZ = "America/Sao_Paulo";
const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const STATUS = {
  agendada: { label: "Agendada", c: "#0071e3" },
  confirmada: { label: "Confirmada", c: "#1a9b50" },
  remarcar: { label: "Remarcar", c: "#d98200" },
  compareceu: { label: "Compareceu", c: "#6e6e73" },
  faltou: { label: "Faltou", c: "#d70015" },
  cancelada: { label: "Cancelada", c: "#a1a1a6" }
};
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -d.getDay());
const hm = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const minsOf = (iso) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const fmtLong = (d) => d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" });
const digits = (x) => String(x || "").replace(/\D/g, "");
const norm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const fmtPhone = (d) => { d = digits(d); return d.length >= 12 ? `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}` : d; };
const HOUR = 80; // altura de 1 hora na grade

export default function AgendaPage({ onOpenConversation }) {
  const [day, setDay] = useState(() => new Date());
  const [view, setView] = useState(() => { try { return localStorage.getItem("helora:agenda-view") || "day"; } catch { return "day"; } });
  const [pros, setPros] = useState([]);
  const [who, setWho] = useState("");
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newAt, setNewAt] = useState(null);
  const [open, setOpen] = useState(null);
  const [cfg, setCfg] = useState(false);

  const range = useMemo(() => {
    if (view === "week") { const s = startOfWeek(day); return [s, addDays(s, 7)]; }
    const s = new Date(day.getFullYear(), day.getMonth(), day.getDate()); return [s, addDays(s, 1)];
  }, [day, view]);
  const loadPros = () => crm.agendas().then((l) => setPros(l || [])).catch(() => setPros([]));
  const load = () => {
    setLoading(true);
    crm.events({ from: range[0].toISOString(), to: range[1].toISOString() })
      .then((l) => setEvents((l || []).filter((e) => e.source !== "task" && !String(e.kind || "").startsWith("cad_"))))
      .catch(() => setEvents([])).finally(() => setLoading(false));
  };
  useEffect(() => { loadPros(); }, []);
  useEffect(() => { load(); }, [range[0].getTime(), range[1].getTime()]);
  useEffect(() => { try { localStorage.setItem("helora:agenda-view", view); } catch {} }, [view]);

  const active = pros.filter((p) => p.active !== false);
  const cols = view === "week" ? [...Array(7)].map((_, i) => ({ key: ymd(addDays(range[0], i)), date: addDays(range[0], i) })) : (who ? active.filter((p) => p.id === who) : active).map((p) => ({ key: p.id, pro: p }));
  const weekPro = view === "week" ? (who || active[0]?.id || "") : "";
  const visible = events.filter((e) => view === "week" ? (!weekPro || e.ownerId === weekPro) : (!who || e.ownerId === who));
  const startMin = Math.min(7 * 60, ...active.map((p) => hm(p.start)), ...visible.map((e) => minsOf(e.startsAt))) - 0;
  const endMin = Math.max(19 * 60, ...active.map((p) => hm(p.end)), ...visible.map((e) => minsOf(e.endsAt || e.startsAt) + 30));
  const h0 = Math.floor(startMin / 60), h1 = Math.ceil(endMin / 60);
  const hours = [...Array(h1 - h0)].map((_, i) => h0 + i);
  const top = (iso) => ((minsOf(iso) - h0 * 60) / 60) * HOUR;
  const height = (e) => Math.max(26, (((e.endsAt ? new Date(e.endsAt) : new Date(new Date(e.startsAt).getTime() + 30 * 60000)) - new Date(e.startsAt)) / 3600000) * HOUR - 3);

  const counts = {};
  visible.forEach((e) => { const s = e.status || "agendada"; counts[s] = (counts[s] || 0) + 1; });
  const step = (n) => setDay((d) => addDays(d, view === "week" ? 7 * n : n));
  const isToday = ymd(day) === ymd(new Date());
  const label = view === "week" ? `${range[0].toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })} a ${addDays(range[1], -1).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" })}` : fmtLong(day);

  const offHours = (p, dateObj) => {
    if (!p) return [];
    const dow = (dateObj || day).getDay();
    if (p.active === false || !(p.days || []).includes(dow)) return [[h0 * 60, h1 * 60]];
    const out = [[h0 * 60, hm(p.start)], [hm(p.end), h1 * 60]];
    if (p.lunchStart && p.lunchEnd) out.push([hm(p.lunchStart), hm(p.lunchEnd)]);
    return out.filter(([a, b]) => b > a);
  };
  const clickGrid = (ev, col) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const m = h0 * 60 + Math.floor(((ev.clientY - r.top) / HOUR) * 60 / 15) * 15;
    const date = col.date || day;
    const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(m / 60), m % 60);
    setNewAt({ ownerId: col.pro?.id || weekPro || active[0]?.id || "", date: ymd(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` });
  };

  return (
    <div className="page ag">
      <div className="ag-top">
        <div className="ag-nav">
          <button className="ag-ic" onClick={() => step(-1)} aria-label="Anterior"><ChevronLeft size={18} /></button>
          <button className={`ag-today ${isToday ? "on" : ""}`} onClick={() => setDay(new Date())}>Hoje</button>
          <button className="ag-ic" onClick={() => step(1)} aria-label="Próximo"><ChevronRight size={18} /></button>
          <input type="date" className="ag-date" value={ymd(day)} onChange={(e) => e.target.value && setDay(new Date(`${e.target.value}T12:00:00`))} />
          <h1>{label.charAt(0).toUpperCase() + label.slice(1)}</h1>
        </div>
        <div className="ag-actions">
          <div className="ag-seg">{[["day", "Dia"], ["week", "Semana"]].map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>)}</div>
          {active.length > 1 && (
            <select className="ag-select" value={who} onChange={(e) => setWho(e.target.value)}>
              {view === "day" && <option value="">Todos os profissionais</option>}
              {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <button className="ag-ic" title="Horários dos profissionais" onClick={() => setCfg(true)}><Settings2 size={17} /></button>
          <button className="ag-primary" onClick={() => setNewAt({ ownerId: who || weekPro || active[0]?.id || "", date: ymd(day), time: "" })}><Plus size={16} /> Agendar</button>
        </div>
      </div>

      <div className="ag-legend">
        {Object.entries(STATUS).map(([k, s]) => <span key={k}><i style={{ background: s.c }} />{s.label}{counts[k] ? <b>{counts[k]}</b> : null}</span>)}
      </div>

      {!loading && !active.length ? (
        <div className="ag-card"><MascotEmpty title="Nenhum profissional na agenda" text="Cada usuário da equipe tem a própria agenda. Cadastre os profissionais em Configurações › Equipe e defina os horários de atendimento de cada um." /></div>
      ) : (
        <div className="ag-card ag-gridwrap">
          <div className="ag-head" style={{ gridTemplateColumns: `64px repeat(${cols.length}, minmax(150px, 1fr))` }}>
            <div />
            {cols.map((c) => (
              <div key={c.key} className={`ag-colh ${c.date && ymd(c.date) === ymd(new Date()) ? "today" : ""}`}>
                {c.pro ? <><b>{c.pro.name}</b><small>{(c.pro.days || []).includes(day.getDay()) ? `${c.pro.start} às ${c.pro.end}` : "Não atende neste dia"}</small></> : <><small>{DOW[c.date.getDay()]}</small><b>{c.date.getDate()}</b></>}
              </div>
            ))}
          </div>
          <div className="ag-body" style={{ gridTemplateColumns: `64px repeat(${cols.length}, minmax(150px, 1fr))` }}>
            <div className="ag-hours">{hours.map((h) => <div key={h} style={{ height: HOUR }}>{pad(h)}:00</div>)}</div>
            {cols.map((c) => {
              const pro = c.pro || active.find((p) => p.id === weekPro);
              const list = visible.filter((e) => c.pro ? e.ownerId === c.pro.id && ymd(new Date(e.startsAt)) === ymd(day) : ymd(new Date(e.startsAt)) === c.key);
              const nowTop = (c.date ? ymd(c.date) : ymd(day)) === ymd(new Date()) ? top(new Date().toISOString()) : null;
              return (
                <div key={c.key} className="ag-col" style={{ height: hours.length * HOUR }} onClick={(ev) => ev.target === ev.currentTarget && clickGrid(ev, c)}>
                  {hours.map((h) => <div key={h} className="ag-line" style={{ top: (h - h0) * HOUR }} />)}
                  {offHours(pro, c.date).map(([a, b], i) => <div key={i} className="ag-off" style={{ top: ((a - h0 * 60) / 60) * HOUR, height: ((b - a) / 60) * HOUR }} />)}
                  {nowTop !== null && nowTop >= 0 && <div className="ag-now" style={{ top: nowTop }} />}
                  {list.map((e) => {
                    const st = STATUS[e.status] || STATUS.agendada;
                    return (
                      <button key={e.id} className={`ag-ev ${e.status || ""} ${height(e) < 50 ? "compact" : ""}`} style={{ top: top(e.startsAt), height: height(e), "--c": st.c }} onClick={() => setOpen(e)} title={`${fmtTime(e.startsAt)} · ${e.leadName || ""} · ${e.title} · ${st.label}`}>
                        {height(e) < 50 ? (
                          <span className="ag-ev-line"><small>{fmtTime(e.startsAt)}</small> <b>{e.leadName || e.title}</b>{e.status && e.status !== "agendada" ? <em> · {st.label}</em> : null}</span>
                        ) : <>
                          <b>{e.leadName || e.title}</b>
                          <small>{fmtTime(e.startsAt)}{e.endsAt ? `–${fmtTime(e.endsAt)}` : ""} · {e.title}{view === "week" && !weekPro ? ` · ${e.ownerName || ""}` : ""}</small>
                          {e.status && e.status !== "agendada" && <em>{st.label}</em>}
                        </>}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {loading && <div className="ag-loading">Carregando…</div>}
        </div>
      )}

      {newAt && <NewAppointment init={newAt} pros={active} onClose={() => setNewAt(null)} onSaved={() => { setNewAt(null); load(); }} />}
      {open && <Appointment ev={open} pro={pros.find((p) => p.id === open.ownerId)} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); }} onOpenConversation={onOpenConversation} />}
      {cfg && <ProsConfig pros={pros} onClose={() => setCfg(false)} onSaved={() => { loadPros(); }} />}
    </div>
  );
}

/** Novo agendamento: paciente (busca ou número), profissional, dia e horário livre. */
function NewAppointment({ init, pros, onClose, onSaved }) {
  const [q, setQ] = useState("");
  const [person, setPerson] = useState(null);
  const [convs, setConvs] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [leads, setLeads] = useState([]);
  const [ownerId, setOwnerId] = useState(init.ownerId || pros[0]?.id || "");
  const [date, setDate] = useState(init.date);
  const [time, setTime] = useState(init.time || "");
  const [slots, setSlots] = useState(null);
  const [title, setTitle] = useState("Consulta");
  const [duration, setDuration] = useState(null);
  const [notes, setNotes] = useState("");
  const [notifyNow, setNotifyNow] = useState(true);
  const [reminders, setReminders] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const pro = pros.find((p) => p.id === ownerId);
  const dur = duration || pro?.duration || 30;

  useEffect(() => { getConversations().then(setConvs).catch(() => {}); crm.leads({ include: "all", light: "1" }).then((l) => setLeads(l || [])).catch(() => {}); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setContacts([]); return; }
    const t = setTimeout(() => getContacts(q.trim()).then((l) => setContacts(Array.isArray(l) ? l : l?.items || [])).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (!ownerId || !date) return;
    setSlots(null);
    crm.agendaSlots(ownerId, { date, duration: dur }).then((r) => setSlots(r?.slots || [])).catch(() => setSlots([]));
  }, [ownerId, date, dur]);

  const results = useMemo(() => {
    const t = norm(q.trim()), d = digits(q);
    if (!t) return [];
    const out = [], seen = new Set();
    const add = (r) => { const k = digits(r.phone).slice(-8); if (!k || seen.has(k)) return; seen.add(k); out.push(r); };
    for (const l of leads) if (norm(l.name).includes(t) || (d.length >= 4 && digits(l.phone).includes(d))) add({ leadId: l.id, name: l.name, phone: l.phone, from: "CRM" });
    for (const c of convs) if (!c.isGroup && (norm(c.name).includes(t) || (d.length >= 4 && digits(c.phone).includes(d)))) add({ name: c.name, phone: c.phone, from: "Conversa" });
    for (const c of contacts) add({ name: c.name || c.pushName, phone: c.phone, from: "Contato" });
    let typed = d; if (typed.length === 10 || typed.length === 11) typed = "55" + typed;
    if (typed.length >= 12 && typed.length <= 13 && !out.some((r) => digits(r.phone).endsWith(typed.slice(-8)))) out.unshift({ name: "", phone: typed, isNumber: true });
    return out.slice(0, 10);
  }, [q, leads, convs, contacts]);

  const save = async () => {
    setErr("");
    if (!person) return setErr("Escolha o paciente: busque pelo nome ou digite o WhatsApp com DDD.");
    if (person.isNumber && !person.name?.trim()) return setErr("Informe o nome do paciente.");
    if (!ownerId) return setErr("Escolha o profissional.");
    if (!date || !time) return setErr("Escolha o dia e o horário.");
    const s = new Date(`${date}T${time}:00`);
    if (s < new Date()) return setErr("Esse horário já passou.");
    setBusy(true);
    try {
      const r = await crm.createAppointment({ leadId: person.leadId, phone: person.phone, name: person.name, ownerId, title: title.trim() || "Consulta", notes, startsAt: s.toISOString(), endsAt: new Date(s.getTime() + dur * 60000).toISOString(), notifyNow, reminders });
      if (notifyNow && r?.notifyResult?.whatsapp && r.notifyResult.whatsapp !== "enviado") alert(`Agendado, mas a confirmação não foi enviada: ${r.notifyResult.whatsapp.replace(/^erro: /, "")}`);
      onSaved();
    } catch (e) { setErr(e?.response?.data?.error || e.message); }
    setBusy(false);
  };

  return (
    <Sheet title="Novo agendamento" onClose={onClose} width={560}
      footer={<><button className="ag-ghost" onClick={onClose}>Cancelar</button><button className="ag-primary" disabled={busy} onClick={save}>{busy ? "Agendando…" : "Agendar"}</button></>}>
      <div className="ag-form">
        <div className="ag-f">
          <span>Paciente</span>
          {person ? (
            <div className="ag-person">
              <div><b>{person.isNumber ? fmtPhone(person.phone) : person.name}</b><small>{person.isNumber ? "Novo paciente" : fmtPhone(person.phone)}</small></div>
              <button onClick={() => setPerson(null)}>Trocar</button>
            </div>
          ) : (
            <>
              <label className="ag-search"><Search size={15} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do paciente ou WhatsApp com DDD" /></label>
              {q.trim() && (
                <div className="ag-results">
                  {results.map((r, i) => (
                    <button key={i} onClick={() => { setPerson(r); setQ(""); }}>
                      {r.isNumber ? <><Phone size={14} /><span>Novo paciente com o número <b>{fmtPhone(r.phone)}</b></span></> : <span><b>{r.name || "Sem nome"}</b><small>{fmtPhone(r.phone)} · {r.from}</small></span>}
                    </button>
                  ))}
                  {!results.length && <div className="ag-none">Ninguém encontrado. Digite o WhatsApp com DDD para cadastrar um novo paciente.</div>}
                </div>
              )}
            </>
          )}
          {person?.isNumber && <input className="ag-in" value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} placeholder="Nome do paciente" />}
        </div>

        <div className="ag-row">
          <label className="ag-f"><span>Profissional</span><select className="ag-in" value={ownerId} onChange={(e) => { setOwnerId(e.target.value); setTime(""); }}>{pros.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="ag-f"><span>Procedimento</span><input className="ag-in" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Consulta, retorno, limpeza…" /></label>
        </div>
        <div className="ag-row">
          <label className="ag-f"><span>Dia</span><input className="ag-in" type="date" value={date} min={ymd(new Date())} onChange={(e) => { setDate(e.target.value); setTime(""); }} /></label>
          <label className="ag-f"><span>Duração</span><select className="ag-in" value={dur} onChange={(e) => { setDuration(Number(e.target.value)); setTime(""); }}>{[15, 20, 30, 40, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h${m % 60 ? ` ${m % 60}` : ""}`}</option>)}</select></label>
        </div>

        <div className="ag-f">
          <span>Horário {slots && slots.length > 0 ? <small>({slots.length} livres)</small> : null}</span>
          {slots === null ? <div className="ag-none">Buscando horários livres…</div> : slots.length ? (
            <div className="ag-slots">{slots.map((s) => <button key={s.time} className={time === s.time ? "on" : ""} onClick={() => setTime(s.time)}>{s.time}</button>)}</div>
          ) : <div className="ag-none">Sem horários livres neste dia{pro && !(pro.days || []).includes(new Date(`${date}T12:00:00`).getDay()) ? " (o profissional não atende neste dia)" : ""}. Escolha outro dia ou informe um horário:</div>}
          <input className="ag-in sm" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>

        <label className="ag-f"><span>Observações</span><textarea className="ag-in" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: primeira consulta, trazer exames" /></label>

        <label className="ag-check"><input type="checkbox" checked={notifyNow} onChange={(e) => setNotifyNow(e.target.checked)} /> Enviar a confirmação do agendamento agora pelo WhatsApp</label>
        <label className="ag-check"><input type="checkbox" checked={reminders} onChange={(e) => setReminders(e.target.checked)} /> Lembrar o paciente 1 dia antes e pedir confirmação (1 confirma, 2 remarca)</label>
        {err && <div className="admin-feedback error">{err}</div>}
      </div>
    </Sheet>
  );
}

/** Detalhe da consulta: situação, contato, lembrete e cancelamento. */
function Appointment({ ev, pro, onClose, onChanged }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const st = ev.status || "agendada";
  const setStatus = async (s) => { setBusy(s); try { await crm.updateEvent(ev.id, { status: s }); onChanged(); } catch (e) { setMsg(e?.response?.data?.error || e.message); } setBusy(""); };
  const sendConfirm = async () => {
    setBusy("send");
    try { const r = await crm.notifyEvent(ev.id, { whatsapp: true }); setMsg(r?.whatsapp === "enviado" || !r ? "Confirmação enviada pelo WhatsApp." : String(r.whatsapp).replace(/^erro: /, "Não enviou: ")); } catch (e) { setMsg(e?.response?.data?.error || e.message); }
    setBusy("");
  };
  const remove = async () => { if (!(await askConfirm("Excluir este agendamento?", { okText: "Excluir" }))) return; await crm.deleteEvent(ev.id); onChanged(); };
  const s = new Date(ev.startsAt);
  return (
    <Sheet title={ev.leadName || ev.title} onClose={onClose} width={480}>
      <div className="ag-detail">
        <div className="ag-dl"><Clock3 size={15} /> {fmtLong(s).replace(/^./, (c) => c.toUpperCase())}, {fmtTime(ev.startsAt)}{ev.endsAt ? ` às ${fmtTime(ev.endsAt)}` : ""}</div>
        <div className="ag-dl"><b>{ev.title}</b>{pro ? ` com ${pro.name}` : ev.ownerName ? ` com ${ev.ownerName}` : ""}</div>
        {ev.leadPhone && <div className="ag-dl"><Phone size={15} /> {fmtPhone(ev.leadPhone)}</div>}
        {ev.notes && <p className="ag-notes">{ev.notes}</p>}
        {ev.confirmSentAt && st === "agendada" && <div className="ag-hint">Pedido de confirmação enviado. Aguardando o paciente responder.</div>}

        <div className="ag-f"><span>Situação</span>
          <div className="ag-status">
            {Object.entries(STATUS).map(([k, v]) => <button key={k} className={st === k ? "on" : ""} style={{ "--c": v.c }} disabled={!!busy} onClick={() => setStatus(k)}>{v.label}</button>)}
          </div>
        </div>
        <div className="ag-dactions">
          {ev.leadId && <button className="ag-ghost" disabled={!!busy} onClick={sendConfirm}><MessageCircle size={15} /> {busy === "send" ? "Enviando…" : "Enviar confirmação"}</button>}
          {ev.leadPhone && <a className="ag-ghost" href={`https://wa.me/${digits(ev.leadPhone)}`} target="_blank" rel="noreferrer"><Phone size={15} /> WhatsApp</a>}
          <button className="ag-ghost danger" onClick={remove}><Trash2 size={15} /> Excluir</button>
        </div>
        {msg && <div className="ag-hint">{msg}</div>}
      </div>
    </Sheet>
  );
}

/** Horário de atendimento de cada profissional. */
function ProsConfig({ pros, onClose, onSaved }) {
  const [list, setList] = useState(() => pros.map((p) => ({ ...p })));
  const [saved, setSaved] = useState("");
  const set = (id, patch) => setList((l) => l.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const save = async (p) => {
    try { await crm.saveAgenda(p.id, p); setSaved(p.id); onSaved(); setTimeout(() => setSaved(""), 1800); } catch (e) { alert(e?.response?.data?.error || e.message); }
  };
  return (
    <Sheet title="Horários dos profissionais" subtitle="Defina quando cada pessoa atende. Os horários livres da agenda saem daqui." onClose={onClose} width={640}>
      <div className="ag-pros">
        {list.map((p) => (
          <div key={p.id} className={`ag-pro ${p.active === false ? "off" : ""}`}>
            <div className="ag-pro-h">
              <b>{p.name}</b>
              <label className="ag-check"><input type="checkbox" checked={p.active !== false} onChange={(e) => set(p.id, { active: e.target.checked })} /> Atende pela agenda</label>
            </div>
            {p.active !== false && <>
              <div className="ag-days">{DOW.map((d, i) => <button key={i} className={(p.days || []).includes(i) ? "on" : ""} onClick={() => set(p.id, { days: (p.days || []).includes(i) ? p.days.filter((x) => x !== i) : [...(p.days || []), i].sort() })}>{d}</button>)}</div>
              <div className="ag-row4">
                <label className="ag-f"><span>Início</span><input className="ag-in" type="time" value={p.start} onChange={(e) => set(p.id, { start: e.target.value })} /></label>
                <label className="ag-f"><span>Fim</span><input className="ag-in" type="time" value={p.end} onChange={(e) => set(p.id, { end: e.target.value })} /></label>
                <label className="ag-f"><span>Almoço de</span><input className="ag-in" type="time" value={p.lunchStart || ""} onChange={(e) => set(p.id, { lunchStart: e.target.value })} /></label>
                <label className="ag-f"><span>até</span><input className="ag-in" type="time" value={p.lunchEnd || ""} onChange={(e) => set(p.id, { lunchEnd: e.target.value })} /></label>
              </div>
              <div className="ag-row4">
                <label className="ag-f"><span>Consulta dura</span><select className="ag-in" value={p.duration} onChange={(e) => set(p.id, { duration: Number(e.target.value) })}>{[15, 20, 30, 40, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
                <label className="ag-f"><span>Horários a cada</span><select className="ag-in" value={p.step} onChange={(e) => set(p.id, { step: Number(e.target.value) })}>{[10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
              </div>
            </>}
            <div className="ag-pro-f"><button className="ag-primary sm" onClick={() => save(p)}>{saved === p.id ? "Salvo" : "Salvar"}</button></div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
