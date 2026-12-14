import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare, Paperclip, MessageSquare, CalendarClock, Trash2, MessageCircle, Plus, X, Search, Flag, Tag, Send, FileText, Check, KanbanSquare, Pencil,
  Repeat, Users, Archive, ArchiveRestore, Copy, MoveRight, Palette, ChevronLeft, ChevronRight, AlignLeft, ListChecks, Activity
} from "lucide-react";
import { askConfirm, askPrompt, notify } from "../dialogs.js";
import { Sheet, Group, Row } from "./ui.jsx";
import Avatar from "./Avatar.jsx";
import {
  createTaskApi, updateTaskApi, getTaskColumnsApi, saveTaskColumnsApi, deleteTaskApi, addTaskCommentApi, deleteTaskCommentApi, uploadTaskFileApi, deleteTaskFileApi,
  getTasksApi, getTaskLabelsApi, saveTaskLabelsApi
} from "../api.js";

const BASE_STAGES = [
  { id: "todo", name: "A fazer", color: "#8e8e93" },
  { id: "doing", name: "Fazendo", color: "#0071e3" },
  { id: "review", name: "Em revisão", color: "#ff9500" },
  { id: "done", name: "Concluído", color: "#34c759" }
];
/** Colunas do quadro: as fixas + as criadas pela empresa (antes de "Concluído"). */
export const TASK_STAGES = [...BASE_STAGES];
let extraCols = [];
const applyCols = (cols) => { extraCols = cols || []; TASK_STAGES.splice(0, TASK_STAGES.length, ...BASE_STAGES.slice(0, 3), ...extraCols.map((c) => ({ ...c, custom: true })), BASE_STAGES[3]); };
const PRIORITIES = {
  low: { label: "Baixa", color: "#8e8e93" },
  normal: { label: "Normal", color: "#0071e3" },
  high: { label: "Alta", color: "#ff9500" },
  urgent: { label: "Urgente", color: "#ff3b30" }
};
const LABEL_COLORS = ["#0071e3", "#34c759", "#ff9500", "#ff3b30", "#af52de", "#5ac8fa", "#ff2d55", "#8e8e93", "#1d3c78", "#a2845e"];
const COVER_COLORS = ["#0071e3", "#34c759", "#ff9500", "#ff3b30", "#af52de", "#5ac8fa", "#1d3c78", "#8e8e93"];
const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const realComments = (t) => (t.comments || []).filter((c) => c.kind !== "activity");
/** "Toda segunda", "Todo mês, dia 1", "A cada 2 semanas"… */
export function recurrenceText(r) {
  if (!r) return "";
  const n = r.interval || 1;
  if (r.freq === "daily") return n === 1 ? "Todo dia" : `A cada ${n} dias`;
  if (r.freq === "weekly") {
    const d = (r.weekdays || []).slice().sort();
    const names = d.map((x) => WEEKDAYS[x].toLowerCase()).join(", ");
    if (n === 1) return d.length ? (d.length === 1 ? `Toda ${["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"][d[0]]}` : `Toda semana (${names})`) : "Toda semana";
    return `A cada ${n} semanas${d.length ? ` (${names})` : ""}`;
  }
  if (r.freq === "monthly") return `${n === 1 ? "Todo mês" : `A cada ${n} meses`}, dia ${r.day || 1}`;
  if (r.freq === "yearly") return n === 1 ? "Todo ano" : `A cada ${n} anos`;
  return "";
}
const errText = (e) => e?.response?.data?.error || e?.message || "Erro";
const toLocalInput = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const rel = (v) => {
  if (!v || isNaN(new Date(v))) return "";
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return new Date(v).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
};
function dueInfo(t) {
  if (!t.dueAt) return null;
  const d = new Date(t.dueAt);
  const done = t.stage === "done";
  const diff = d - new Date();
  const label = d.toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  const cls = done ? "ok" : diff < 0 ? "late" : diff < 86400000 ? "soon" : "";
  const hm = d.getHours() || d.getMinutes() ? ` ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "";
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
  const short = days === 0 ? `hoje${hm}` : days === 1 ? `amanhã${hm}` : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
  return { label, cls, short };
}

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
/** Dia da tarefa para o topo do card: "Hoje · 14:00", "Amanhã", "Qua, 28 out", "Atrasada · 25 out". */
function dayHeader(t) {
  if (!t.dueAt) return null;
  const d = new Date(t.dueAt);
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
  const hm = d.getHours() || d.getMinutes() ? ` · ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "";
  const dm = d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" }).replace(".", "");
  const done = t.stage === "done";
  if (!done && d < new Date()) return { text: `Atrasada · ${days === 0 ? "hoje" + hm : dm}`, cls: "late" };
  if (days === 0) return { text: `Hoje${hm}`, cls: done ? "ok" : "today" };
  if (days === 1) return { text: `Amanhã${hm}`, cls: done ? "ok" : "soon" };
  return { text: `${dm.charAt(0).toUpperCase() + dm.slice(1)}${hm}`, cls: done ? "ok" : "" };
}
const DAY_FILTERS = [["", "Todas"], ["late", "Atrasadas"], ["today", "Hoje"], ["tomorrow", "Amanhã"], ["week", "7 dias"], ["nodate", "Sem data"]];
function matchDay(t, day) {
  if (!day) return true;
  if (day === "nodate") return !t.dueAt;
  if (!t.dueAt) return false;
  const d = new Date(t.dueAt);
  const today = startOfDay(new Date());
  const days = Math.round((startOfDay(d) - today) / 86400000);
  if (day === "late") return t.stage !== "done" && d < new Date();
  if (day === "today") return days === 0;
  if (day === "tomorrow") return days === 1;
  if (day === "week") return days >= 0 && days <= 7;
  return dayKey(d) === day; // dia específico (yyyy-mm-dd)
}

export default function TaskBoard({
  tasks, setTasks, team, profile, isManager, scope, setScope, setLayout, openId, setOpenId, reload, onOpenConversation, onAttachScheduled
}) {
  const [q, setQ] = useState("");
  const [day, setDay] = useState("");
  const [who, setWho] = useState("");
  const [labelF, setLabelF] = useState("");
  const [view, setView] = useState("board"); // board | calendar
  const [labelsCat, setLabelsCat] = useState([]);
  useEffect(() => { getTaskLabelsApi().then(setLabelsCat); }, []);
  const [archived, setArchived] = useState(null); // lista de arquivadas quando aberta
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const [adding, setAdding] = useState(null);
  const [newTitle, setNewTitle] = useState("");
  const [colsV, setColsV] = useState(0);
  useEffect(() => { getTaskColumnsApi().then((c) => { applyCols(c); setColsV((v) => v + 1); }); }, []);
  const saveCols = async (cols) => { try { applyCols(await saveTaskColumnsApi(cols)); setColsV((v) => v + 1); } catch (e) { alert(e?.response?.data?.error || e.message); } };
  const addCol = async () => { const n = await askPrompt("Nome da nova coluna", "", { okText: "Criar" }); if (n && n.trim()) saveCols([...extraCols, { name: n.trim(), color: ["#5856d6", "#af52de", "#ff2d55", "#5ac8fa", "#a2845e"][extraCols.length % 5] }]); };
  const renameCol = async (c) => { const n = await askPrompt("Novo nome da coluna", c.name, { okText: "Salvar" }); if (n && n.trim()) saveCols(extraCols.map((x) => (x.id === c.id ? { ...x, name: n.trim() } : x))); };
  const delCol = async (c) => {
    if (!(await askConfirm(`Excluir a coluna "${c.name}"? As tarefas dela voltam para "A fazer".`))) return;
    for (const t of (tasks || []).filter((t) => t.stage === c.id)) await updateTaskApi(t.id, { stage: "todo" }).catch(() => {});
    await saveCols(extraCols.filter((x) => x.id !== c.id)); reload?.();
  };

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (tasks || []).filter((t) =>
      (!term || `${t.title} ${t.description} ${t.conversationName || ""}`.toLowerCase().includes(term)) &&
      (!who || (who === "none" ? !(t.assigneeIds || []).length && !t.assigneeId : (t.assigneeIds || []).includes(who) || t.assigneeId === who)) &&
      (!labelF || (t.labels || []).some((l) => (l.id || l.text) === labelF)) &&
      matchDay(t, day)
    );
  }, [tasks, q, who, day, labelF]);
  const byCol = useMemo(() => {
    const m = Object.fromEntries(TASK_STAGES.map((s) => [s.id, []]));
    for (const t of list) (m[t.stage] || m.todo).push(t);
    const prio = { urgent: 0, high: 1, normal: 2, low: 3 };
    for (const k of Object.keys(m)) {
      // Mais próximas da data primeiro (atrasadas no topo); sem data vão para o fim
      m[k].sort((a, b) =>
        (a.dueAt ? new Date(a.dueAt).getTime() : 9e15) - (b.dueAt ? new Date(b.dueAt).getTime() : 9e15) ||
        (prio[a.priority] ?? 2) - (prio[b.priority] ?? 2) ||
        (a.position ?? 1e15) - (b.position ?? 1e15)
      );
    }
    m.done = m.done.sort((a, b) => new Date(b.doneAt || 0) - new Date(a.doneAt || 0));
    return m;
    // eslint-disable-next-line
  }, [list, colsV]);

  const patchLocal = (id, patch) => setTasks((cur) => (cur || []).map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const move = async (id, stage) => {
    const t = (tasks || []).find((x) => x.id === id);
    if (!t || t.stage === stage) return;
    patchLocal(id, { stage, status: stage === "done" ? "done" : "open", doneAt: stage === "done" ? new Date().toISOString() : null });
    try {
      const saved = await updateTaskApi(id, { stage });
      const { nextTask, ...rest } = saved;
      patchLocal(id, rest);
      if (nextTask) { setTasks((cur) => [nextTask, ...(cur || [])]); notify(`Próxima "${nextTask.title}" criada para ${new Date(nextTask.dueAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}.`); }
    } catch (e) { notify(errText(e), "error"); reload(); }
  };
  const quickAdd = async (stage) => {
    const title = newTitle.trim();
    if (!title) return setAdding(null);
    try {
      let t = await createTaskApi({ title, assigneeId: profile?.id || null });
      if (stage !== "todo") t = await updateTaskApi(t.id, { stage });
      setTasks((cur) => [t, ...(cur || [])]);
      setNewTitle("");
    } catch (e) { notify(errText(e), "error"); }
  };

  const open = (tasks || []).find((t) => t.id === openId) || null;

  return (
    <>
      <div className="tb-toolbar">
        <div className="tb-search">
          <Search size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar tarefa…" />
        </div>
        {isManager && (
          <>
            <div className="dash-presets">
              <button className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>Equipe</button>
              <button className={scope === "mine" ? "active" : ""} onClick={() => setScope("mine")}>Minhas</button>
            </div>
            {scope === "all" && (
              <select className="tb-select" value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">Todos os responsáveis</option>
                <option value="none">Sem responsável</option>
                {team.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
              </select>
            )}
          </>
        )}
        <div className="dash-presets tb-days">
          {DAY_FILTERS.map(([k, l]) => <button key={k || "all"} className={day === k ? "active" : ""} onClick={() => setDay(k)}>{l}</button>)}
          <input type="date" className={`tb-day-pick ${/^\d{4}-/.test(day) ? "active" : ""}`} value={/^\d{4}-/.test(day) ? day : ""} onChange={(e) => setDay(e.target.value)} title="Filtrar por um dia" />
        </div>
        {labelsCat.length > 0 && (
          <select className="tb-select" value={labelF} onChange={(e) => setLabelF(e.target.value)}>
            <option value="">Todas as etiquetas</option>
            {labelsCat.map((l) => <option key={l.id} value={l.id}>{l.text}</option>)}
          </select>
        )}
        <div className="dash-presets" style={{ marginLeft: "auto" }}>
          <button className={view === "board" ? "active" : ""} onClick={() => setView("board")}>Quadro</button>
          <button onClick={() => setLayout("list")}>Lista</button>
          <button className={view === "calendar" ? "active" : ""} onClick={() => setView("calendar")}>Calendário</button>
        </div>
        <button className="tb-archived-btn" title="Tarefas arquivadas" onClick={() => getTasksApi(scope === "mine" ? "mine" : undefined, { archived: 1 }).then(setArchived).catch((e) => notify(errText(e), "error"))}><Archive size={15} /></button>
      </div>

      {tasks === null ? (
        <div className="cv-muted" style={{ padding: 20 }}>Carregando…</div>
      ) : view === "calendar" ? (
        <TaskCalendar list={list} onOpen={(id) => setOpenId(id)} />
      ) : (
        <div className="tb-board">
          {TASK_STAGES.map((col) => (
            <div
              key={col.id}
              className={`tb-col ${overCol === col.id ? "over" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOverCol(col.id); }}
              onDragLeave={() => setOverCol((c) => (c === col.id ? null : c))}
              onDrop={(e) => { e.preventDefault(); setOverCol(null); if (dragId) move(dragId, col.id); setDragId(null); }}
            >
              <div className="tb-col-head">
                <span className="tb-dot" style={{ background: col.color }} />
                <strong>{col.name}</strong>
                <span className="tb-count">{byCol[col.id].length}</span>
                {col.custom && isManager && <span className="tb-col-tools"><button title="Renomear" onClick={() => renameCol(col)}><Pencil size={12} /></button><button title="Excluir coluna" onClick={() => delCol(col)}><Trash2 size={12} /></button></span>}
              </div>
              <div className="tb-col-body">
                {byCol[col.id].map((t) => (
                  <TaskCard
                    key={t.id} t={t} team={team}
                    onOpen={() => setOpenId(t.id)}
                    onDragStart={() => setDragId(t.id)}
                    onDragEnd={() => { setDragId(null); setOverCol(null); }}
                    dragging={dragId === t.id}
                    onToggleDone={() => move(t.id, t.stage === "done" ? "todo" : "done")}
                  />
                ))}
                {!byCol[col.id].length && <div className="tb-empty">Arraste tarefas para cá</div>}
              </div>
              {col.id !== "done" && (adding === col.id ? (
                <div className="tb-add-form">
                  <textarea
                    autoFocus rows={2} value={newTitle} placeholder="Título da tarefa…"
                    onChange={(e) => setNewTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); quickAdd(col.id); }
                      if (e.key === "Escape") { setAdding(null); setNewTitle(""); }
                    }}
                  />
                  <div className="tb-add-actions">
                    <button className="ap-btn primary" onClick={() => quickAdd(col.id)}>Adicionar</button>
                    <button className="icon-btn" onClick={() => { setAdding(null); setNewTitle(""); }}><X size={15} /></button>
                  </div>
                </div>
              ) : (
                <button className="tb-add" onClick={() => { setAdding(col.id); setNewTitle(""); }}><Plus size={15} /> Adicionar tarefa</button>
              ))}
            </div>
          ))}
          {isManager && <button className="tb-newcol" onClick={addCol}><Plus size={16} /> Nova coluna</button>}
        </div>
      )}

      {archived && (
        <Sheet title="Tarefas arquivadas" subtitle="Saem do quadro, mas continuam guardadas" onClose={() => setArchived(null)} width={620}>
          {!archived.length && <div className="cv-muted">Nenhuma tarefa arquivada.</div>}
          <div className="tb-arch-list">
            {archived.map((t) => (
              <div key={t.id} className="tb-arch-row">
                <span>{t.title}</span>
                <button className="ap-btn" onClick={async () => {
                  try { const saved = await updateTaskApi(t.id, { archived: false }); setArchived((l) => l.filter((x) => x.id !== t.id)); setTasks((cur) => [saved, ...(cur || [])]); notify("Tarefa voltou para o quadro."); } catch (e) { notify(errText(e), "error"); }
                }}><ArchiveRestore size={14} /> Restaurar</button>
              </div>
            ))}
          </div>
        </Sheet>
      )}
      {open && (
        <TaskSheet
          key={open.id} task={open} team={team} profile={profile} isManager={isManager}
          labelsCat={labelsCat} setLabelsCat={setLabelsCat}
          onCreated={(t) => setTasks((cur) => [t, ...(cur || [])])}
          onArchived={() => { setTasks((cur) => (cur || []).filter((x) => x.id !== open.id)); setOpenId(null); }}
          onClose={() => setOpenId(null)}
          onChange={(saved) => patchLocal(saved.id, saved)}
          onDeleted={() => { setTasks((cur) => (cur || []).filter((x) => x.id !== open.id)); setOpenId(null); }}
          onOpenConversation={onOpenConversation}
          onAttachScheduled={onAttachScheduled}
        />
      )}
    </>
  );
}

function Avatars({ ids, team, size = 24, max = 3 }) {
  const people = (ids || []).map((id) => (team || []).find((m) => m.id === id)).filter(Boolean);
  if (!people.length) return null;
  return (
    <span className="tb-avs">
      {people.slice(0, max).map((m) => <span key={m.id} className="tb-av" title={m.name || m.email}><Avatar name={m.name || m.email} url={m.avatarUrl} size={size} /></span>)}
      {people.length > max && <span className="tb-av more" style={{ width: size, height: size }}>+{people.length - max}</span>}
    </span>
  );
}

function TaskCard({ t, team, onOpen, onDragStart, onDragEnd, dragging, onToggleDone }) {
  const du = dueInfo(t);
  const done = t.checklist.filter((i) => i.done).length;
  const pr = PRIORITIES[t.priority] || PRIORITIES.normal;
  const comments = realComments(t).length;
  const ids = (t.assigneeIds && t.assigneeIds.length ? t.assigneeIds : t.assigneeId ? [t.assigneeId] : []);
  return (
    <div
      className={`tb-card tr ${dragging ? "dragging" : ""} ${t.stage === "done" ? "is-done" : ""}`}
      draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; onDragStart(); }} onDragEnd={onDragEnd}
      onClick={onOpen}
    >
      {t.cover && <div className="tb-cover" style={{ background: t.cover }} />}
      {(t.labels.length > 0 || t.priority === "high" || t.priority === "urgent") && (
        <div className="tb-labels">
          {(t.priority === "high" || t.priority === "urgent") && <span className="tb-label" style={{ background: pr.color }}>{pr.label}</span>}
          {t.labels.map((l, i) => <span key={l.id || i} className="tb-label" style={{ background: l.color }}>{l.text}</span>)}
        </div>
      )}
      <div className="tb-card-title">
        <button
          type="button" className={`tb-check ${t.stage === "done" ? "on" : ""}`}
          title={t.stage === "done" ? "Reabrir" : "Concluir"}
          onClick={(e) => { e.stopPropagation(); onToggleDone(); }}
        >{t.stage === "done" && <Check size={11} strokeWidth={3} />}</button>
        <span>{t.kind === "attachment" ? "Anexo: " : ""}{t.title}</span>
      </div>
      {t.conversationName && <div className="tb-card-conv"><MessageCircle size={12} /> {t.conversationName}</div>}
      <div className="tb-card-foot">
        {du && <span className={`tb-due ${du.cls}`}>{du.cls === "ok" ? <Check size={12} strokeWidth={3} /> : <CalendarClock size={12} />} {du.cls === "late" ? "Atrasada · " : ""}{du.short}</span>}
        {t.recurrence && <span className="tb-badge" title={recurrenceText(t.recurrence)}><Repeat size={12} /> {recurrenceText(t.recurrence)}</span>}
        {t.checklist.length > 0 && <span className={`tb-badge ${done === t.checklist.length ? "ok" : ""}`}><CheckSquare size={12} /> {done}/{t.checklist.length}</span>}
        {comments > 0 && <span className="tb-badge"><MessageSquare size={12} /> {comments}</span>}
        {t.attachments.length > 0 && <span className="tb-badge"><Paperclip size={12} /> {t.attachments.length}</span>}
        {t.description && <span className="tb-badge" title="Tem descrição"><AlignLeft size={12} /></span>}
        <span style={{ marginLeft: "auto" }}>
          {ids.length ? <Avatars ids={ids} team={team} /> : <span className="tb-noowner" title="Sem responsável">?</span>}
        </span>
      </div>
    </div>
  );
}

/** Visão de calendário do mês: cada tarefa no dia do prazo. */
function TaskCalendar({ list, onOpen }) {
  const [ref, setRef] = useState(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; });
  const start = new Date(ref); start.setDate(1 - start.getDay());
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const byDay = useMemo(() => {
    const m = {};
    for (const t of list) if (t.dueAt) (m[dayKey(t.dueAt)] ||= []).push(t);
    return m;
  }, [list]);
  const today = dayKey(new Date());
  const noDate = list.filter((t) => !t.dueAt && t.stage !== "done").length;
  return (
    <div className="tb-cal">
      <div className="tb-cal-head">
        <button className="icon-btn" onClick={() => setRef((r) => new Date(r.getFullYear(), r.getMonth() - 1, 1))}><ChevronLeft size={16} /></button>
        <strong>{ref.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }).replace(/^./, (c) => c.toUpperCase())}</strong>
        <button className="icon-btn" onClick={() => setRef((r) => new Date(r.getFullYear(), r.getMonth() + 1, 1))}><ChevronRight size={16} /></button>
        <button className="ap-btn" onClick={() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); setRef(d); }}>Hoje</button>
        {noDate > 0 && <span className="cv-muted" style={{ marginLeft: "auto" }}>{noDate} tarefa(s) sem prazo não aparecem aqui</span>}
      </div>
      <div className="tb-cal-grid">
        {WEEKDAYS.map((w) => <div key={w} className="tb-cal-wd">{w}</div>)}
        {days.map((d) => {
          const k = dayKey(d);
          const items = byDay[k] || [];
          return (
            <div key={k} className={`tb-cal-day ${d.getMonth() !== ref.getMonth() ? "out" : ""} ${k === today ? "today" : ""}`}>
              <span className="tb-cal-n">{d.getDate()}</span>
              {items.slice(0, 4).map((t) => {
                const du = dueInfo(t);
                return (
                  <button key={t.id} className={`tb-cal-item ${du?.cls || ""}`} onClick={() => onOpen(t.id)} title={t.title}
                    style={t.labels?.[0] ? { borderLeftColor: t.labels[0].color } : undefined}>
                    {t.title}
                  </button>
                );
              })}
              {items.length > 4 && <span className="tb-cal-more">+{items.length - 4}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Painel pequeno que abre ao lado do botão da barra lateral. */
function Pop({ title, onClose, children }) {
  useEffect(() => {
    const close = (e) => { if (!e.target.closest?.(".tb-pop") && !e.target.closest?.(".tb-side-btn") && !e.target.closest?.(".tb-pop-trigger")) onClose(); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);
  return (
    <div className="tb-pop" onMouseDown={(e) => e.stopPropagation()}>
      <div className="tb-pop-head"><strong>{title}</strong><button className="icon-btn" onClick={onClose}><X size={14} /></button></div>
      {children}
    </div>
  );
}

function TaskSheet({ task, team, profile, isManager, labelsCat, setLabelsCat, onClose, onChange, onCreated, onArchived, onDeleted, onOpenConversation, onAttachScheduled }) {
  const [title, setTitle] = useState(task.title);
  const [desc, setDesc] = useState(task.description || "");
  const [editDesc, setEditDesc] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [comment, setComment] = useState("");
  const [uploading, setUploading] = useState(false);
  const [pop, setPop] = useState(null); // members | labels | due | repeat | cover | move
  const [hideDone, setHideDone] = useState(false);
  const [newLabel, setNewLabel] = useState({ text: "", color: LABEL_COLORS[0] });
  const [rec, setRec] = useState(task.recurrence || { freq: "weekly", interval: 1, weekdays: [new Date().getDay()], day: new Date().getDate() });
  const fileRef = useRef(null);
  const ckRef = useRef(null);

  const save = async (patch) => {
    onChange({ ...task, ...patch });
    try {
      const saved = await updateTaskApi(task.id, patch);
      const { nextTask, ...rest } = saved;
      onChange(rest);
      if (nextTask) { onCreated?.(nextTask); notify(`Próxima "${nextTask.title}" criada para ${new Date(nextTask.dueAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}.`); }
    } catch (e) { notify(errText(e), "error"); }
  };
  const saveTitle = () => { const t = title.trim(); if (t && t !== task.title) save({ title: t }); else setTitle(task.title); };
  const saveDesc = () => { setEditDesc(false); if (desc !== (task.description || "")) save({ description: desc }); };

  const checklist = task.checklist || [];
  const doneCount = checklist.filter((i) => i.done).length;
  const pct = checklist.length ? Math.round((doneCount / checklist.length) * 100) : 0;
  const setChecklist = (next) => save({ checklist: next });
  const addItem = () => {
    const t = newItem.trim();
    if (!t) return;
    setChecklist([...checklist, { id: Math.random().toString(36).slice(2, 10), text: t, done: false }]);
    setNewItem("");
  };

  const ids = task.assigneeIds && task.assigneeIds.length ? task.assigneeIds : task.assigneeId ? [task.assigneeId] : [];
  const canAssign = isManager || task.createdById === profile?.id || ids.includes(profile?.id);
  const toggleMember = (id) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    const first = team.find((m) => m.id === next[0]);
    save({ assigneeIds: next, assigneeId: next[0] || null, assigneeName: first ? first.name || first.email : null });
  };
  const hasLabel = (l) => (task.labels || []).some((x) => (x.id && x.id === l.id) || (!x.id && x.text === l.text));
  const toggleLabel = (l) => save({ labels: hasLabel(l) ? task.labels.filter((x) => !((x.id && x.id === l.id) || (!x.id && x.text === l.text))) : [...(task.labels || []), { id: l.id, text: l.text, color: l.color }] });
  const createLabel = async () => {
    const text = newLabel.text.trim();
    if (!text) return;
    try {
      const cat = await saveTaskLabelsApi([...labelsCat, { text, color: newLabel.color }]);
      setLabelsCat(cat);
      const made = cat.find((l) => l.text === text && l.color === newLabel.color) || cat[cat.length - 1];
      if (made) save({ labels: [...(task.labels || []), { id: made.id, text: made.text, color: made.color }] });
      setNewLabel({ text: "", color: LABEL_COLORS[(labelsCat.length + 1) % LABEL_COLORS.length] });
    } catch (e) { notify(errText(e), "error"); }
  };
  const deleteLabel = async (l) => {
    if (!(await askConfirm(`Excluir a etiqueta "${l.text}" da lista? Ela sai das próximas escolhas (as tarefas que já têm continuam com ela).`))) return;
    try { setLabelsCat(await saveTaskLabelsApi(labelsCat.filter((x) => x.id !== l.id))); } catch (e) { notify(errText(e), "error"); }
  };

  const addFiles = async (files) => {
    setUploading(true);
    try {
      let last = null;
      for (const f of files) last = await uploadTaskFileApi(task.id, f);
      if (last) onChange(last);
    } catch (e) { notify(errText(e), "error"); }
    setUploading(false);
  };
  const delFile = async (f) => {
    if (!await askConfirm(`Remover o anexo "${f.name}"?`)) return;
    try { onChange(await deleteTaskFileApi(task.id, f.id)); } catch (e) { notify(errText(e), "error"); }
  };
  const sendComment = async () => {
    const t = comment.trim();
    if (!t) return;
    try { onChange(await addTaskCommentApi(task.id, t)); setComment(""); } catch (e) { notify(errText(e), "error"); }
  };
  const delComment = async (c) => {
    if (!await askConfirm("Apagar este comentário?")) return;
    try { onChange(await deleteTaskCommentApi(task.id, c.id)); } catch (e) { notify(errText(e), "error"); }
  };
  const copy = async () => {
    try {
      let t = await createTaskApi({ title: `${task.title} (cópia)`, description: task.description, assigneeId: ids[0] || profile?.id || null, dueAt: task.dueAt, conversationId: task.conversationId });
      t = await updateTaskApi(t.id, { labels: task.labels, priority: task.priority, checklist: checklist.map((i) => ({ ...i, id: Math.random().toString(36).slice(2, 10), done: false })), stage: task.stage === "done" ? "todo" : task.stage, ...(ids.length > 1 ? { assigneeIds: ids } : {}), ...(task.cover ? { cover: task.cover } : {}) });
      onCreated?.(t);
      notify("Cópia criada.");
    } catch (e) { notify(errText(e), "error"); }
  };
  const archive = async () => {
    try { await updateTaskApi(task.id, { archived: true }); onArchived?.(); notify("Tarefa arquivada. Para ver de novo, use o botão de arquivadas no topo."); } catch (e) { notify(errText(e), "error"); }
  };
  const remove = async () => {
    if (!await askConfirm("Excluir esta tarefa? Não dá para desfazer.", { danger: true, okText: "Excluir" })) return;
    try { await deleteTaskApi(task.id); onDeleted(); notify("Tarefa excluída."); } catch (e) { notify(errText(e), "error"); }
  };
  const stage = TASK_STAGES.find((s) => s.id === task.stage) || TASK_STAGES[0];
  const du = dueInfo(task);
  const timeline = [...(task.comments || [])].reverse();

  const SideBtn = ({ id, icon: Ico, children, onClick, disabled }) => (
    <button type="button" className={`tb-side-btn ${pop === id ? "on" : ""}`} disabled={disabled} onClick={onClick || (() => setPop(pop === id ? null : id))}><Ico size={15} /> {children}</button>
  );

  return (
    <Sheet
      title={
        <input
          className="tb-title-input" value={title} onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      }
      subtitle={`na coluna ${stage.name}${task.createdByName ? ` · criada por ${task.createdByName}` : ""}${task.createdAt ? ` · ${rel(task.createdAt)}` : ""}`}
      onClose={onClose}
      width={980}
    >
      {task.cover && <div className="tb-sheet-cover" style={{ background: task.cover }} />}
      <div className="tb-detail">
        <div className="tb-main">
          <div className="tb-meta">
            <div className="tb-meta-b">
              <div className="tb-meta-t">Responsáveis</div>
              <div className="tb-meta-v">
                <Avatars ids={ids} team={team} size={30} max={6} />
                {canAssign && <button className="tb-plus tb-pop-trigger" onClick={() => setPop(pop === "members" ? null : "members")} title="Responsáveis"><Plus size={14} /></button>}
              </div>
            </div>
            <div className="tb-meta-b">
              <div className="tb-meta-t">Etiquetas</div>
              <div className="tb-meta-v">
                {(task.priority === "high" || task.priority === "urgent") && <span className="tb-label lg" style={{ background: PRIORITIES[task.priority].color }}>{PRIORITIES[task.priority].label}</span>}
                {(task.labels || []).map((l, i) => <span key={l.id || i} className="tb-label lg" style={{ background: l.color }}>{l.text}</span>)}
                <button className="tb-plus tb-pop-trigger" onClick={() => setPop(pop === "labels" ? null : "labels")} title="Etiquetas"><Plus size={14} /></button>
              </div>
            </div>
            <div className="tb-meta-b">
              <div className="tb-meta-t">Prazo</div>
              <div className="tb-meta-v">
                <button className="tb-due-btn tb-pop-trigger" onClick={() => setPop(pop === "due" ? null : "due")}>
                  <span className={`tb-ck-box ${task.stage === "done" ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); save({ stage: task.stage === "done" ? "todo" : "done" }); }} title={task.stage === "done" ? "Reabrir" : "Concluir"}>{task.stage === "done" && <Check size={11} strokeWidth={3} />}</span>
                  {du ? du.label : "Sem prazo"}
                  {du && du.cls && <b className={`tb-due-tag ${du.cls}`}>{du.cls === "late" ? "atrasada" : du.cls === "soon" ? "em breve" : "concluída"}</b>}
                </button>
              </div>
            </div>
          </div>

          {task.recurrence && (
            <div className="tb-rec-note"><Repeat size={14} /> Repete <b>{recurrenceText(task.recurrence).toLowerCase()}</b>. Ao concluir, a próxima é criada sozinha, com a checklist zerada.</div>
          )}

          <div className="tb-sec">
            <div className="tb-sec-h"><AlignLeft size={16} /> Descrição</div>
            {editDesc || !task.description ? (
              <textarea className="tb-desc-area" rows={4} value={desc} autoFocus={editDesc} onChange={(e) => setDesc(e.target.value)} placeholder="Adicione mais detalhes: o que precisa ser feito, contexto, links…" onBlur={saveDesc} />
            ) : (
              <div className="tb-desc" onClick={() => setEditDesc(true)} title="Clique para editar">{task.description}</div>
            )}
          </div>

          {(checklist.length > 0 || pop === "checklist") && (
            <div className="tb-sec">
              <div className="tb-sec-h"><ListChecks size={16} /> Checklist
                <span className="tb-sec-tools">
                  {doneCount > 0 && <button className="tb-link" onClick={() => setHideDone((v) => !v)}>{hideDone ? "Mostrar marcados" : `Ocultar marcados (${doneCount})`}</button>}
                  {checklist.length > 0 && <button className="tb-link" onClick={async () => { if (await askConfirm("Excluir a checklist inteira?")) setChecklist([]); }}>Excluir</button>}
                </span>
              </div>
              <div className="tb-ck-prog"><span>{pct}%</span><div className="crm-progress"><span style={{ width: `${pct}%`, background: pct === 100 ? "#34c759" : undefined }} /></div></div>
              <div className="tb-checklist">
                {checklist.filter((i) => !(hideDone && i.done)).map((i) => (
                  <div key={i.id} className={`tb-ck ${i.done ? "done" : ""}`}>
                    <input type="checkbox" checked={i.done} onChange={() => setChecklist(checklist.map((x) => (x.id === i.id ? { ...x, done: !x.done } : x)))} />
                    <span>{i.text}</span>
                    <button type="button" className="icon-btn" title="Remover item" onClick={() => setChecklist(checklist.filter((x) => x.id !== i.id))}><X size={13} /></button>
                  </div>
                ))}
                <div className="tb-ck-add">
                  <input ref={ckRef} value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Adicionar um item…" onKeyDown={(e) => e.key === "Enter" && addItem()} />
                  <button type="button" className="ap-btn" onClick={addItem} disabled={!newItem.trim()}>Adicionar</button>
                </div>
              </div>
            </div>
          )}

          {task.attachments.length > 0 && (
            <div className="tb-sec">
              <div className="tb-sec-h"><Paperclip size={16} /> Anexos</div>
              <div className="tb-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const l = [...(e.dataTransfer.files || [])]; l.length && addFiles(l); }}>
                {task.attachments.map((f) => (
                  <div key={f.id} className="tb-file">
                    {/^image\//.test(f.type || "") ? <img src={f.url} alt="" /> : <span className="tb-file-ico"><FileText size={18} /></span>}
                    <a href={f.url} target="_blank" rel="noreferrer">{f.name}</a>
                    <span className="cv-muted">{f.by ? `${f.by} · ` : ""}{rel(f.at)}</span>
                    <button type="button" className="icon-btn" onClick={() => delFile(f)}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="tb-sec">
            <div className="tb-sec-h"><Activity size={16} /> Atividade e comentários</div>
            <div className="tb-comment-new">
              <Avatar name={profile?.name || "Eu"} url={profile?.avatarUrl} size={30} />
              <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Escreva um comentário…" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendComment(); }} />
              <button type="button" className="ap-btn primary" onClick={sendComment} disabled={!comment.trim()}><Send size={14} /></button>
            </div>
            <div className="tb-comments">
              {timeline.map((c) => c.kind === "activity" ? (
                <div key={c.id} className="tb-act">
                  <Avatar name={c.by || "?"} url={(team || []).find((m) => m.id === c.byId)?.avatarUrl} size={22} />
                  <span><b>{c.by || "Alguém"}</b> {c.text} · {rel(c.at)}</span>
                </div>
              ) : (
                <div key={c.id} className="tb-comment">
                  <Avatar name={c.by || "?"} url={(team || []).find((m) => m.id === c.byId)?.avatarUrl || (c.byId === profile?.id ? profile?.avatarUrl : undefined)} size={30} />
                  <div>
                    <div className="tb-comment-head"><strong>{c.by || "Alguém"}</strong><span className="cv-muted">{rel(c.at)}</span>
                      {(isManager || c.byId === profile?.id) && <button type="button" className="tb-link" onClick={() => delComment(c)}>apagar</button>}
                    </div>
                    <div className="tb-comment-text">{c.text}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="tb-side">
          <div className="tb-side-t">Adicionar</div>
          <div className="tb-side-wrap">
            <SideBtn id="members" icon={Users} disabled={!canAssign}>Responsáveis</SideBtn>
            {pop === "members" && (
              <Pop title="Responsáveis" onClose={() => setPop(null)}>
                {team.map((m) => (
                  <button key={m.id} className={`tb-pop-row ${ids.includes(m.id) ? "on" : ""}`} onClick={() => toggleMember(m.id)}>
                    <Avatar name={m.name || m.email} url={m.avatarUrl} size={24} /> <span>{m.name || m.email}</span> {ids.includes(m.id) && <Check size={14} />}
                  </button>
                ))}
              </Pop>
            )}
          </div>
          <div className="tb-side-wrap">
            <SideBtn id="labels" icon={Tag}>Etiquetas</SideBtn>
            {pop === "labels" && (
              <Pop title="Etiquetas" onClose={() => setPop(null)}>
                {labelsCat.map((l) => (
                  <div key={l.id} className="tb-pop-label">
                    <button className="tb-pop-check" onClick={() => toggleLabel(l)}>{hasLabel(l) ? <Check size={13} strokeWidth={3} /> : null}</button>
                    <button className="tb-label lg full" style={{ background: l.color }} onClick={() => toggleLabel(l)}>{l.text}</button>
                    {isManager && <button className="icon-btn" title="Excluir etiqueta" onClick={() => deleteLabel(l)}><Trash2 size={13} /></button>}
                  </div>
                ))}
                {!labelsCat.length && <div className="cv-muted" style={{ fontSize: 12.5, margin: "2px 0 8px" }}>Crie as etiquetas da empresa (ex.: Cotação, Renovação, Sinistro). Elas ficam disponíveis em todas as tarefas.</div>}
                <div className="tb-pop-new">
                  <input value={newLabel.text} maxLength={30} placeholder="Nova etiqueta" onChange={(e) => setNewLabel((x) => ({ ...x, text: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && createLabel()} />
                  <div className="tb-swatches">{LABEL_COLORS.map((c) => <button key={c} className={`tb-swatch ${newLabel.color === c ? "on" : ""}`} style={{ background: c }} onClick={() => setNewLabel((x) => ({ ...x, color: c }))} />)}</div>
                  <button className="ap-btn primary" disabled={!newLabel.text.trim()} onClick={createLabel}>Criar etiqueta</button>
                </div>
                <div className="tb-pop-sub">Prioridade</div>
                <div className="tb-stage-pick">
                  {Object.entries(PRIORITIES).map(([k, p]) => (
                    <button key={k} type="button" className={task.priority === k ? "active" : ""} style={task.priority === k ? { background: p.color, color: "#fff" } : undefined} onClick={() => save({ priority: k })}>{p.label}</button>
                  ))}
                </div>
              </Pop>
            )}
          </div>
          <SideBtn id="checklist" icon={ListChecks} onClick={() => { setPop("checklist"); setTimeout(() => ckRef.current?.focus(), 50); }}>Checklist</SideBtn>
          <div className="tb-side-wrap">
            <SideBtn id="due" icon={CalendarClock}>Prazo</SideBtn>
            {pop === "due" && (
              <Pop title="Prazo" onClose={() => setPop(null)}>
                <input type="datetime-local" className="tb-pop-input" value={toLocalInput(task.dueAt)} onChange={(e) => save({ dueAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
                {task.dueAt && <button className="ap-btn" style={{ marginTop: 8 }} onClick={() => save({ dueAt: null })}>Remover prazo</button>}
              </Pop>
            )}
          </div>
          <div className="tb-side-wrap">
            <SideBtn id="repeat" icon={Repeat}>{task.recurrence ? "Repetição" : "Repetir"}</SideBtn>
            {pop === "repeat" && (
              <Pop title="Repetir tarefa" onClose={() => setPop(null)}>
                <div className="tb-rec-form">
                  <label>Frequência
                    <select value={rec.freq} onChange={(e) => setRec((r) => ({ ...r, freq: e.target.value }))}>
                      <option value="daily">Diária</option>
                      <option value="weekly">Semanal</option>
                      <option value="monthly">Mensal</option>
                      <option value="yearly">Anual</option>
                    </select>
                  </label>
                  <label>A cada
                    <span className="tb-rec-int"><input type="number" min={1} max={52} value={rec.interval} onChange={(e) => setRec((r) => ({ ...r, interval: Math.max(1, Number(e.target.value) || 1) }))} />
                      {{ daily: "dia(s)", weekly: "semana(s)", monthly: "mês(es)", yearly: "ano(s)" }[rec.freq]}</span>
                  </label>
                  {rec.freq === "weekly" && (
                    <div className="tb-rec-days">
                      {WEEKDAYS.map((w, i) => (
                        <button key={w} className={(rec.weekdays || []).includes(i) ? "on" : ""} onClick={() => setRec((r) => ({ ...r, weekdays: (r.weekdays || []).includes(i) ? r.weekdays.filter((x) => x !== i) : [...(r.weekdays || []), i] }))}>{w}</button>
                      ))}
                    </div>
                  )}
                  {rec.freq === "monthly" && (
                    <label>No dia
                      <input type="number" min={1} max={31} value={rec.day || 1} onChange={(e) => setRec((r) => ({ ...r, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) }))} />
                    </label>
                  )}
                  <div className="cv-muted" style={{ fontSize: 12.5 }}>{recurrenceText(rec)}. Ao concluir esta tarefa, a próxima é criada sozinha{!task.dueAt ? " (dica: defina um prazo para a primeira)" : ""}.</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="ap-btn primary" onClick={() => { save({ recurrence: rec }); setPop(null); }}>Salvar</button>
                    {task.recurrence && <button className="ap-btn" onClick={() => { save({ recurrence: null }); setPop(null); }}>Parar de repetir</button>}
                  </div>
                </div>
              </Pop>
            )}
          </div>
          <SideBtn id="file" icon={Paperclip} onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? "Enviando…" : "Anexo"}</SideBtn>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { const l = [...(e.target.files || [])]; e.target.value = ""; l.length && addFiles(l); }} />
          <div className="tb-side-wrap">
            <SideBtn id="cover" icon={Palette}>Capa</SideBtn>
            {pop === "cover" && (
              <Pop title="Capa" onClose={() => setPop(null)}>
                <div className="tb-swatches big">{COVER_COLORS.map((c) => <button key={c} className={`tb-swatch ${task.cover === c ? "on" : ""}`} style={{ background: c }} onClick={() => save({ cover: c })} />)}</div>
                {task.cover && <button className="ap-btn" style={{ marginTop: 8 }} onClick={() => save({ cover: null })}>Remover capa</button>}
              </Pop>
            )}
          </div>

          {(task.conversationId || task.leadId || (task.kind === "attachment" && task.stage !== "done" && task.scheduledMessageId)) && <div className="tb-side-t">Ligações</div>}
          {task.conversationId && <button className="tb-side-btn" onClick={() => { onClose(); onOpenConversation?.(task.conversationId); }}><MessageCircle size={15} /> Abrir conversa</button>}
          {task.leadId && <a className="tb-side-btn" href={`/crm/${task.leadId}`}><KanbanSquare size={15} /> Abrir card do CRM</a>}
          {task.kind === "attachment" && task.stage !== "done" && task.scheduledMessageId && (
            <label className="tb-side-btn"><Paperclip size={15} /> Anexar à mensagem agendada
              <input type="file" hidden onChange={(e) => onAttachScheduled?.(task.scheduledMessageId, e.target.files?.[0])} />
            </label>
          )}

          <div className="tb-side-t">Ações</div>
          <button className="tb-side-btn" onClick={() => save({ stage: task.stage === "done" ? "todo" : "done" })}><CheckSquare size={15} /> {task.stage === "done" ? "Reabrir" : "Concluir"}</button>
          <div className="tb-side-wrap">
            <SideBtn id="move" icon={MoveRight}>Mover</SideBtn>
            {pop === "move" && (
              <Pop title="Mover para" onClose={() => setPop(null)}>
                {TASK_STAGES.map((s) => (
                  <button key={s.id} className={`tb-pop-row ${task.stage === s.id ? "on" : ""}`} onClick={() => { save({ stage: s.id }); setPop(null); }}>
                    <span className="tb-dot" style={{ background: s.color }} /> <span>{s.name}</span> {task.stage === s.id && <Check size={14} />}
                  </button>
                ))}
              </Pop>
            )}
          </div>
          <button className="tb-side-btn" onClick={copy}><Copy size={15} /> Copiar</button>
          <button className="tb-side-btn" onClick={archive}><Archive size={15} /> Arquivar</button>
          <button className="tb-side-btn danger" onClick={remove}><Trash2 size={15} /> Excluir</button>
        </div>
      </div>
    </Sheet>
  );
}
