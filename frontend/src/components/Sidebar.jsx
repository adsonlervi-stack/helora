import { pilotOn } from "../pilot.js";
import { newTabHandlers } from "../newTab.js";
import React, { useEffect, useMemo, useState } from "react";
import { Search, SquarePen, SlidersHorizontal, X, MessageCircle, Hourglass, Users, CheckCircle2, BellOff, Pin, PinOff, ChevronDown, MailOpen } from "lucide-react";
import { useMuted } from "../muted.js";
import { getLabels, getDepartments, prefetchMessages, getPinsApi, savePinsApi, getChannelColors, getTeam } from "../api.js";
import { priorityMeta } from "./PrioritySelector.jsx";
import Avatar from "./Avatar.jsx";
import { ClosedList } from "./Attendances.jsx";


function formatWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function waitingFor(iso) {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `${h}h ${mins % 60}m` : `${Math.floor(h / 24)}d`;
}

/**
 * Abas (igual ao ClickMassa):
 *  - Ativos:    abertas e comigo (ou de todos, com "Ver todos")
 *  - Pendentes: abertas sem atendente (bot respondendo ou esperando alguém assumir)
 *  - Grupos:    grupos de WhatsApp
 *  - Fechados:  encerradas (minhas, ou de todos com "Ver todos")
 */
const QUEUES = [
  { key: "active", label: "Ativos", icon: MessageCircle },
  { key: "pending", label: "Pendentes", icon: Hourglass },
  { key: "groups", label: "Grupos", icon: Users },
  { key: "closed", label: "Fechados", icon: CheckCircle2 }
];

function inQueue(c, q, userId, viewAll) {
  const open = c.status !== "resolved";
  if (q === "groups") return c.isGroup;
  if (c.isGroup) return false;
  const mine = c.assignedAgentId === userId;
  if (q === "active") return open && (viewAll ? !!c.assignedAgentId : mine);
  if (q === "pending") return open && !c.assignedAgentId;
  // Fechados: só as que a própria pessoa encerrou (as antigas, sem esse registro, valem pelo atendente).
  // Administrador com "Toda a equipe" ligado vê todas.
  if (q === "closed") return !open && (viewAll || (c.flowVars?.__closedBy || c.assignedAgentId) === userId);
  return false;
}

import HeloraMascot from "./HeloraMascot.jsx";
import { Sheet, Group, Row, Switch, Button } from "./ui.jsx";
const PLAT_LABEL = { whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Facebook", facebook: "Facebook", email: "E-mail", webchat: "Site" };

export default function Sidebar({ conversations, selectedId, onSelect, onNewConversation, onMarkUnread, currentUserId, canSeeAll = false, className = "", attendanceId = null, onSelectAttendance }) {
  // Conversas fixadas: de cada usuário (salvas no servidor, valem em qualquer computador dele).
  const [pins, setPins] = useState([]);
  useEffect(() => { getPinsApi().then(setPins).catch(() => {}); }, [currentUserId]);
  const togglePin = (id) => {
    const next = pins.includes(id) ? pins.filter((x) => x !== id) : [id, ...pins];
    setPins(next);
    savePinsApi(next).then((r) => { if (Array.isArray(r) && r.length === next.length) setPins(r); }).catch(() => setPins(pins));
  };
  const [menu, setMenu] = useState(null); // { id, x, y }
  useEffect(() => {
    if (!menu) return;
    const close = (e) => { if (!e.target.closest?.(".cv-ctx")) setMenu(null); };
    const esc = (e) => e.key === "Escape" && setMenu(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", () => setMenu(null), { once: true, capture: true });
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [menu]);
  const openMenu = (e, id) => {
    e.preventDefault(); e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 230), y = Math.min(e.clientY, window.innerHeight - 110);
    setMenu({ id, x, y });
  };
  const isMuted = useMuted();
  const [search, setSearch] = useState("");
  const [queue, setQueue] = useState("pending");
  // Fechados por atendimento (com código). Se o banco ainda não tiver a tabela, usa a lista antiga por conversa.
  const [byAttendance, setByAttendance] = useState(pilotOn);
  const [closedAgent, setClosedAgent] = useState("");
  const closedMode = queue === "closed" && byAttendance && !!onSelectAttendance;
  const closedKey = useMemo(() => conversations.filter((c) => c.status === "resolved" && !c.isGroup).map((c) => `${c.id}${c.resolvedAt || ""}`).sort().join().length + ":" + conversations.reduce((m, c) => (c.status === "resolved" && c.resolvedAt > m ? c.resolvedAt : m), ""), [conversations]);
  const [viewAll, setViewAll] = useState(() => {
    try {
      return canSeeAll && localStorage.getItem("helora_view_all") === "1";
    } catch {
      return false;
    }
  });
  const toggleViewAll = () =>
    setViewAll((v) => {
      try {
        localStorage.setItem("helora_view_all", v ? "0" : "1");
      } catch {}
      return !v;
    });
  const [showFilters, setShowFilters] = useState(false);
  const [labels, setLabels] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [team, setTeam] = useState([]);
  useEffect(() => { if (queue === "closed" && canSeeAll && !team.length) getTeam().then((t) => setTeam([...(t || [])].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))))).catch(() => {}); }, [queue, canSeeAll]);
  // Filtros avançados (ficam salvos neste navegador)
  const EMPTY_F = { sort: "recent", window: "all", depts: [], labels: [], agents: [], unanswered: false, unread: false };
  const [f, setF] = useState(() => { try { return { ...EMPTY_F, ...JSON.parse(localStorage.getItem("helora_conv_filters") || "{}") }; } catch { return EMPTY_F; } });
  useEffect(() => { try { localStorage.setItem("helora_conv_filters", JSON.stringify(f)); } catch {} }, [f]);

  useEffect(() => {
    getLabels().then(setLabels).catch(() => {});
    getDepartments().then(setDepartments).catch(() => {});
  }, []);

  // Começa em "Meus" se eu já tenho conversa; senão na fila.
  useEffect(() => {
    if (conversations.some((c) => inQueue(c, "active", currentUserId, viewAll))) setQueue((q) => (q === "pending" ? "active" : q));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations.length > 0]);

  const counts = useMemo(() => {
    const out = {};
    QUEUES.forEach((q) => (out[q.key] = conversations.filter((c) => inQueue(c, q.key, currentUserId, viewAll)).length));
    out.groupsUnread = conversations.filter((c) => c.isGroup && c.unread > 0).length;
    return out;
  }, [conversations, currentUserId, viewAll]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return conversations
      .filter((c) => inQueue(c, queue, currentUserId, viewAll))
      .filter((c) => (f.labels.length ? (c.labels || []).some((l) => f.labels.includes(l.id)) : true))
      .filter((c) => (f.depts.length ? f.depts.includes(c.departmentId) : true))
      .filter((c) => (f.agents.length ? f.agents.includes(c.assignedAgentId || "none") : true))
      .filter((c) => (f.unread ? c.unread > 0 : true))
      .filter((c) => (f.unanswered ? (c.lastDirection ? c.lastDirection === "in" : c.unread > 0) : true))
      .filter((c) => {
        if (f.window === "all") return true;
        const open = c.lastMessageAt && Date.now() - new Date(c.lastMessageAt).getTime() < 24 * 3600e3;
        return f.window === "open" ? open : !open;
      })
      .filter((c) =>
        !term
          ? true
          : (c.name || "").toLowerCase().includes(term) ||
            (c.externalId || "").includes(term.replace(/\D/g, "") || "§") ||
            (c.code && String(c.code) === term.replace("#", "")) ||
            (c.lastMessagePreview || "").toLowerCase().includes(term)
      );
  }, [conversations, search, queue, f, currentUserId, viewAll]);
  const sorted = useMemo(() => {
    const t = (c) => new Date(c.lastMessageAt || 0).getTime();
    const l = [...filtered];
    if (f.sort === "old") l.sort((a, b) => t(a) - t(b));
    // Quem mandou a última mensagem e está sem resposta vem primeiro, do que espera há mais tempo
    else if (f.sort === "waiting") {
      const waiting = (c) => (c.lastDirection ? c.lastDirection === "in" : c.unread > 0);
      l.sort((a, b) => (waiting(b) - waiting(a)) || (waiting(a) ? t(a) - t(b) : t(b) - t(a)));
    }
    else if (f.sort === "unread") l.sort((a, b) => (b.unread > 0) - (a.unread > 0) || t(b) - t(a));
    else if (f.sort === "name") l.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    // Fixadas sempre no topo (na ordem em que foram fixadas: a última fixada primeiro)
    if (pins.length) {
      const pos = new Map(pins.map((id, i) => [id, i]));
      l.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
    }
    return l;
  }, [filtered, f.sort, pins]);
  const agentsInList = useMemo(() => {
    const m = new Map();
    conversations.forEach((c) => { if (c.assignedAgentId) m.set(c.assignedAgentId, c.assignedAgentName || "Atendente"); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [conversations]);

  const [moreQ, setMoreQ] = useState(false);
  // Deixa prontas as conversas do topo da lista (sem marcar como lidas), para abrir sem esperar.
  // Busca uma de cada vez, devagar, e repete a cada minuto.
  const topIds = sorted.slice(0, 25).map((c) => `${c.id}|${c.lastMessageAt || ""}`).join(",");
  useEffect(() => {
    if (!topIds) return;
    let stop = false, timer;
    const ids = topIds.split(",").map((x) => x.split("|")[0]);
    const run = (i = 0) => {
      if (stop || i >= ids.length) return;
      prefetchMessages(ids[i]);
      timer = setTimeout(() => run(i + 1), 250);
    };
    const start = setTimeout(() => run(0), 800);
    const again = setInterval(() => run(0), 60000);
    return () => { stop = true; clearTimeout(start); clearTimeout(timer); clearInterval(again); };
  }, [topIds]);

  const activeFilters = (f.sort !== "recent" ? 1 : 0) + (f.window !== "all" ? 1 : 0) + f.depts.length + f.labels.length + f.agents.length + (f.unanswered ? 1 : 0) + (f.unread ? 1 : 0);

  // Mais de um canal (número) na empresa: mostra em cada conversa por qual canal ela veio
  // Cor discreta por canal (fixa para cada canal, calculada pelo id).
  const CH_COLORS = ["#2b82ea", "#8e5cd9", "#1f9d6b", "#dd8a1f", "#d94f4f", "#0b3d91", "#0f9fb3", "#c2418a", "#6b8e23", "#b8860b"];
  const [chCustom, setChCustom] = useState({});
  useEffect(() => { getChannelColors().then((m) => setChCustom(m || {})).catch(() => {}); }, []);
  const chColor = (c) => { if (c.channelId && chCustom[c.channelId]) return chCustom[c.channelId]; const k = c.channelId || c.channelName; if (!k) return null; let h = 0; for (const ch of String(k)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return CH_COLORS[h % CH_COLORS.length]; };
  const multiChannel = new Set(conversations.map((c) => c.channelName || c.platform).filter(Boolean)).size > 1;
  return (
    <aside className={`conv-panel lg-panel ${className}`}>
      <div className="cv-head">
        <div className="cv-head-row">
          <h2 className="cv-title">Conversas</h2>
          <button className="cv-icon-btn primary" title="Nova conversa" onClick={onNewConversation}>
            <SquarePen size={17} />
          </button>
        </div>

        <div className="cv-search">
          <Search size={15} />
          <input placeholder={closedMode ? "Buscar nome, número ou código" : byAttendance ? "Buscar nome, número, código ou mensagem" : "Buscar nome, número ou mensagem"} value={search} onChange={(e) => setSearch(e.target.value)} />
          {search && (
            <button onClick={() => setSearch("")} aria-label="Limpar">
              <X size={14} />
            </button>
          )}
          <button
            className={`cv-filter-btn ${showFilters || activeFilters ? "on" : ""}`}
            title="Filtros"
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={15} />
            {activeFilters > 0 && <span className="cv-dot-count">{activeFilters}</span>}
          </button>
        </div>

        <div className="cv-tabs" role="tablist">
          {QUEUES.filter((q) => q.key !== "closed").map((q) => {
            const n = q.key === "groups" ? counts.groupsUnread : counts[q.key];
            return (
              <button key={q.key} role="tab" className={`cv-tab ${queue === q.key ? "on" : ""}`} onClick={() => { setQueue(q.key); setMoreQ(false); }}>
                {q.label}{n > 0 && <span className={`cv-tab-n ${q.key}`}>{n}</span>}
              </button>
            );
          })}
          <div className="cv-tab-more">
            <button className={`cv-tab ${queue === "closed" ? "on" : ""}`} title="Mais" onClick={() => setMoreQ((v) => !v)}>
              {queue === "closed" ? "Fechados" : "•••"}
            </button>
            {moreQ && (
              <div className="cv-tab-pop">
                <button className={queue === "closed" ? "on" : ""} onClick={() => { setQueue("closed"); setMoreQ(false); }}>Fechados</button>
              </div>
            )}
          </div>
        </div>

        <div className="cv-listbar">
          {canSeeAll && viewAll ? (
            <button className="cv-scope-chip" onClick={toggleViewAll} title="Voltar a ver só os seus atendimentos">Toda a equipe <X size={11} /></button>
          ) : <span />}
          {closedMode && canSeeAll && viewAll && (
            <select className="cv-sort att-who" value={closedAgent} onChange={(e) => setClosedAgent(e.target.value)} title="Ver os fechados de um atendente">
              <option value="">Todos os atendentes</option>
              {team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {closedMode ? (
            <select className="cv-sort" value={f.sort === "old" ? "old" : "recent"} onChange={(e) => setF((x) => ({ ...x, sort: e.target.value }))} title="Ordenar a lista">
              <option value="recent">Recentes</option>
              <option value="old">Antigas</option>
            </select>
          ) : <select className="cv-sort" value={f.sort} onChange={(e) => setF((x) => ({ ...x, sort: e.target.value }))} title="Ordenar a lista">
            <option value="recent">Recentes</option>
            <option value="waiting">Esperando</option>
            <option value="old">Antigas</option>
            <option value="unread">Não lidas</option>
            <option value="name">Nome (A–Z)</option>
          </select>}
        </div>

        {closedMode && f.depts.length + f.labels.length > 0 && (
          <div className="cv-active-filters"><span>Filtro de setor ou etiqueta ativo</span><button onClick={() => setF((x) => ({ ...x, depts: [], labels: [] }))}>Limpar</button></div>
        )}
        {!closedMode && activeFilters > 0 && (
          <div className="cv-active-filters">
            <span>{activeFilters} filtro{activeFilters > 1 ? "s" : ""} ativo{activeFilters > 1 ? "s" : ""} · {sorted.length} conversa{sorted.length === 1 ? "" : "s"}</span>
            <button onClick={() => setF(EMPTY_F)}>Limpar</button>
          </div>
        )}
      </div>

      {showFilters && (
        <FiltersSheet
          f={f}
          setF={setF}
          empty={EMPTY_F}
          departments={departments}
          labels={labels}
          agents={agentsInList}
          canSeeAll={canSeeAll}
          viewAll={viewAll}
          toggleViewAll={toggleViewAll}
          currentUserId={currentUserId}
          onClose={() => setShowFilters(false)}
        />
      )}

      <div className="conversation-list cv-list">
        {closedMode && <ClosedList query={search} viewAll={canSeeAll && viewAll} agentId={canSeeAll && viewAll ? closedAgent : ""} depts={f.depts} labels={f.labels} sort={f.sort} refreshKey={closedKey}
          selectedId={attendanceId} onSelect={onSelectAttendance} chColor={chColor} multiChannel={multiChannel} onUnavailable={() => setByAttendance(false)} />}
        {!closedMode && sorted.map((c) => {
          const pMeta = c.priority ? priorityMeta(c.priority) : null;
          const waiting = queue === "pending" && c.mode === "human" && !c.assignedAgentId;
          return (
            <button
              key={c.id}
              className={`cv-item ${selectedId === c.id ? "active" : ""} ${c.unread > 0 ? "unread" : ""} ${waiting ? "waiting" : ""} ${multiChannel && chColor(c) ? "has-ch" : ""}`}
              style={multiChannel && chColor(c) ? { "--ch": chColor(c) } : undefined}
              {...newTabHandlers({ c: c.id }, () => onSelect(c.id))}
              onMouseEnter={() => prefetchMessages(c.id)}
              onTouchStart={() => prefetchMessages(c.id)}
              onContextMenu={(e) => openMenu(e, c.id)}
            >
              <div className="cv-avatar">
                <Avatar name={c.name} url={c.avatarUrl} size={46} group={c.isGroup} />
                {c.online && <span className="cv-online" title="Online agora" />}
              </div>
              <div className="cv-body">
                <div className="cv-row">
                  <span className="cv-name-wrap">
                    <span className="cv-name">{c.name}</span>
                    {(c.labels || []).slice(0, 2).map((l) => (
                      <span key={l.id} className="cv-name-label" style={{ "--tag": l.color }} title={l.title}>{l.title}</span>
                    ))}
                    {(c.labels || []).length > 2 && <span className="cv-name-label more" title={(c.labels || []).slice(2).map((l) => l.title).join(", ")}>+{c.labels.length - 2}</span>}
                  </span>
                  <span className="cv-time">
                    {pins.includes(c.id) && <Pin size={12} className="cv-pin-ico" aria-label="Fixada" />}
                    {formatWhen(c.lastMessageAt)}
                    <span role="button" tabIndex={-1} className="cv-menu-btn" title="Opções" onClick={(e) => openMenu(e, c.id)} onMouseDown={(e) => e.stopPropagation()}><ChevronDown size={15} /></span>
                  </span>
                </div>
                <div className="cv-row">
                  <span className="cv-preview">
                    {(c.lastMessagePreview || "").replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?\s*/u, "").replace(/^\*([^*\n]{1,60})(?::\*|\*:)\s*/, "$1: ").replace(/\*([^*\n]+)\*/g, "$1").replace(/_([^_\n]+)_/g, "$1").replace(/~([^~\n]+)~/g, "$1") || (c.mode === "bot" ? "Bot em atendimento" : "Atendimento humano")}
                  </span>
                  {isMuted(c.id) && <BellOff size={13} className="cv-muted-ico" aria-label="Silenciada" />}
                  {c.unread > 0 && <span className={`cv-unread ${isMuted(c.id) ? "muted" : ""}`}>{c.unread}</span>}
                </div>
                <div className="cv-tags">
                  {pMeta && (
                    <span className="cv-tag" style={{ "--tag": pMeta.color }}>
                      {pMeta.label}
                    </span>
                  )}
                  {multiChannel && (c.channelName || c.platform) && <span className={`cv-tag channel p-${c.platform || "whatsapp"}`} title={`${PLAT_LABEL[c.platform] || c.platform} · canal da conversa`}>{c.channelName || PLAT_LABEL[c.platform] || c.platform}</span>}
                  {c.departmentName && <span className="cv-tag neutral">{c.departmentName}</span>}
                  {c.assignedAgentName && <span className="cv-tag blue">{c.assignedAgentName}</span>}
                  {queue === "pending" && c.mode === "bot" && <span className="cv-tag" style={{ "--tag": "#af52de" }}>Bot</span>}
                  {waiting && <span className="cv-tag warn">{waitingFor(c.lastMessageAt)}</span>}
                </div>
              </div>
            </button>
          );
        })}

        {menu && (() => {
          const mc = conversations.find((x) => x.id === menu.id);
          const pinned = pins.includes(menu.id);
          return (
            <div className="cv-ctx" style={{ left: menu.x, top: menu.y }} onContextMenu={(e) => e.preventDefault()}>
              {onMarkUnread && !(mc?.unread > 0) && <button onClick={() => { setMenu(null); onMarkUnread(menu.id); }}><MailOpen size={15} /> Marcar como não lida</button>}
              <button onClick={() => { setMenu(null); togglePin(menu.id); }}>{pinned ? <><PinOff size={15} /> Desafixar conversa</> : <><Pin size={15} /> Fixar conversa</>}</button>
            </div>
          );
        })()}

        {!closedMode && filtered.length === 0 && (
          <div className="cv-empty">
            {(queue === "pending" || queue === "active") && <div className="cv-empty-mascot"><HeloraMascot size={44} /></div>}
            {queue !== "closed" && byAttendance && /^#?\d{4,9}$/.test(search.trim()) && <button className="att-link" style={{ marginBottom: 8 }} onClick={() => setQueue("closed")}>Procurar este código em Fechados</button>}
            {queue === "active" && (viewAll ? "Ninguém da equipe está em atendimento agora." : "Nenhum atendimento com você agora. Veja em Pendentes.")}
            {queue === "pending" && "Nada pendente. Ninguém esperando atendimento."}
            {queue === "groups" && "Nenhum grupo ainda. As mensagens de grupos do WhatsApp conectado aparecem aqui."}
            {queue === "closed" && (viewAll ? "Nenhum atendimento encerrado ainda." : "Nenhum atendimento encerrado por você.")}
          </div>
        )}
      </div>
    </aside>
  );
}


/** Filtros avançados da lista de conversas. */
function FiltersSheet({ f, setF, empty, departments, labels, agents, canSeeAll, viewAll, toggleViewAll, currentUserId, onClose }) {
  const [d, setD] = useState(f);
  const tog = (k, id) => setD((x) => ({ ...x, [k]: x[k].includes(id) ? x[k].filter((v) => v !== id) : [...x[k], id] }));
  return (
    <Sheet
      title="Filtros avançados"
      subtitle="Refine a lista de atendimentos exibidos"
      onClose={onClose}
      width={560}
      footer={<><Button variant="secondary" onClick={() => setD(empty)}>Limpar tudo</Button><Button onClick={() => { setF(d); onClose(); }}>Filtrar</Button></>}
    >
      {canSeeAll && (
        <Group title="De quem" hint="Só para gestor. Desligado, mostra só os seus atendimentos.">
          <Row label="Ver atendimentos de toda a equipe"><Switch checked={viewAll} onChange={toggleViewAll} /></Row>
        </Group>
      )}
      <Group title="Ordenação">
        <Row label="Ordenar por">
          <select value={d.sort} onChange={(e) => setD((x) => ({ ...x, sort: e.target.value }))}>
            <option value="recent">Recentes primeiro</option>
            <option value="waiting">Esperando há mais tempo</option>
            <option value="old">Mais antigas primeiro</option>
            <option value="unread">Não lidas primeiro</option>
            <option value="name">Nome (A–Z)</option>
          </select>
        </Row>
      </Group>
      <Group title="Janela de conversa" hint="Aberta = teve mensagem nas últimas 24 horas (janela do WhatsApp).">
        <Row label="Estado da janela">
          <select value={d.window} onChange={(e) => setD((x) => ({ ...x, window: e.target.value }))}>
            <option value="all">Todas as janelas</option>
            <option value="open">Abertas (últimas 24 h)</option>
            <option value="closed">Fechadas (mais de 24 h)</option>
          </select>
        </Row>
      </Group>
      {departments.length > 0 && (
        <Group title="Departamento">
          <div className="cvf-chips">
            {departments.map((x) => <button type="button" key={x.id} className={`cvf-chip ${d.depts.includes(x.id) ? "on" : ""}`} onClick={() => tog("depts", x.id)}>{x.name}</button>)}
          </div>
        </Group>
      )}
      {labels.length > 0 && (
        <Group title="Etiquetas">
          <div className="cvf-chips">
            {labels.map((l) => <button type="button" key={l.id} className={`cvf-chip ${d.labels.includes(l.id) ? "on" : ""}`} style={{ "--c": l.color }} onClick={() => tog("labels", l.id)}><i style={{ background: l.color }} />{l.title}</button>)}
          </div>
        </Group>
      )}
      <Group title="Usuários">
        <div className="cvf-chips">
          <button type="button" className={`cvf-chip ${d.agents.includes(currentUserId) ? "on" : ""}`} onClick={() => tog("agents", currentUserId)}>Somente o meu</button>
          <button type="button" className={`cvf-chip ${d.agents.includes("none") ? "on" : ""}`} onClick={() => tog("agents", "none")}>Sem atendente</button>
          {agents.filter(([id]) => id !== currentUserId).map(([id, name]) => <button type="button" key={id} className={`cvf-chip ${d.agents.includes(id) ? "on" : ""}`} onClick={() => tog("agents", id)}>{name}</button>)}
        </div>
      </Group>
      <Group title="Comportamento">
        <Row label="Somente não respondidos"><Switch checked={d.unanswered} onChange={(v) => setD((x) => ({ ...x, unanswered: v }))} /></Row>
        <Row label="Somente com mensagens não lidas"><Switch checked={d.unread} onChange={(v) => setD((x) => ({ ...x, unread: v }))} /></Row>
      </Group>
    </Sheet>
  );
}
