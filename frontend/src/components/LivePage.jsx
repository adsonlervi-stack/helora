import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X, ArrowRightLeft, MessageCircle, CheckCircle2, Users, Building2, RefreshCw, Inbox } from "lucide-react";
import { getConversations, getTeam, getDepartments, getChannelColors, getConversationMessages, getCloseReasons, setConversationStatus } from "../api.js";
import { presenceApi } from "./Away.jsx";
import Avatar from "./Avatar.jsx";
import TransferModal from "./TransferModal.jsx";
import CloseConversationModal from "./CloseConversationModal.jsx";
import { notify } from "../dialogs.js";

// Mesma cor por canal da lista de conversas
const CH_COLORS = ["#2b82ea", "#8e5cd9", "#1f9d6b", "#dd8a1f", "#d94f4f", "#0b3d91", "#0f9fb3", "#c2418a", "#6b8e23", "#b8860b"];
const autoColor = (k) => { let h = 0; for (const ch of String(k)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return CH_COLORS[h % CH_COLORS.length]; };

const when = (iso) => {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
};
const waitMin = (iso) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : 0);
const fmtWait = (m) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`);
const clean = (t) => String(t || "").replace(/^\*([^*\n]{1,60})(?::\*|\*:)\s*/, "$1: ").replace(/\*([^*\n]+)\*/g, "$1");

/** Ao vivo (só administradores): todos os atendimentos abertos, por atendente ou por setor. */
export default function LivePage({ conversations: fromApp, refreshConversations: refreshApp, onOpenConversation }) {
  // Busca a própria lista (a do app só carrega quando a aba Conversas é aberta).
  const [conversations, setConversations] = useState(fromApp || []);
  const refreshConversations = () => { getConversations().then((l) => setConversations(Array.isArray(l) ? l : [])).catch(() => {}); refreshApp?.(); };
  useEffect(() => { refreshConversations(); }, []);
  const [team, setTeam] = useState([]);
  const [deps, setDeps] = useState([]);
  const [online, setOnline] = useState([]);
  const [colors, setColors] = useState({});
  const [by, setBy] = useState(() => { try { return localStorage.getItem("helora_live_by") || "agent"; } catch { return "agent"; } });
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("");
  const [open, setOpen] = useState(null);

  useEffect(() => {
    getTeam().then((t) => setTeam((Array.isArray(t) ? t : t?.members || []).filter((m) => !m.isSuperAdmin && !m.is_super_admin))).catch(() => {});
    getDepartments().then((d) => setDeps(d || [])).catch(() => {});
    getChannelColors().then((c) => setColors(c || {})).catch(() => {});
    const load = () => presenceApi.online().then(setOnline);
    load();
    const t = setInterval(() => { load(); refreshConversations?.(); }, 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { try { localStorage.setItem("helora_live_by", by); } catch {} }, [by]);

  const colorOf = (c) => (c.channelId && colors[c.channelId]) || (c.channelId || c.channelName ? autoColor(c.channelId || c.channelName) : "#8e8e93");
  const channels = useMemo(() => [...new Map((conversations || []).filter((c) => c.channelId).map((c) => [c.channelId, c.channelName || "Canal"])).entries()], [conversations]);

  const active = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (conversations || []).filter((c) => c.status !== "resolved" && !c.isGroup)
      .filter((c) => !channel || c.channelId === channel)
      .filter((c) => !t || [c.name, c.phone, c.lastMessagePreview].some((x) => String(x || "").toLowerCase().includes(t)))
      .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));
  }, [conversations, q, channel]);

  const columns = useMemo(() => {
    if (by === "dept") {
      const cols = deps.map((d) => ({ id: d.id, title: d.name, items: active.filter((c) => c.departmentId === d.id) }));
      const none = active.filter((c) => !c.departmentId || !deps.some((d) => d.id === c.departmentId));
      return [{ id: "_none", title: "Sem setor", pending: true, items: none }, ...cols];
    }
    const pend = active.filter((c) => !c.assignedAgentId);
    const cols = team.map((m) => ({ id: m.id, title: m.name || m.email, avatar: m.avatarUrl || m.avatar_url, online: online.includes(m.id), items: active.filter((c) => c.assignedAgentId === m.id) }));
    cols.sort((a, b) => (b.online - a.online) || (b.items.length - a.items.length));
    return [{ id: "_pend", title: "Pendentes", pending: true, items: pend }, ...cols];
  }, [by, active, team, deps, online]);

  return (
    <div className="page live-page">
      <div className="live-head">
        <div className="live-title">Ao vivo <span className="live-count">{active.length}</span></div>
        <div className="live-tools">
          <div className="live-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nome, telefone ou mensagem" /></div>
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">Todos os canais</option>
            {channels.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </select>
          <div className="live-seg">
            <button className={by === "agent" ? "on" : ""} onClick={() => setBy("agent")}><Users size={14} /> Atendentes</button>
            <button className={by === "dept" ? "on" : ""} onClick={() => setBy("dept")}><Building2 size={14} /> Setores</button>
          </div>
          <button className="live-icon" title="Atualizar" onClick={() => refreshConversations?.()}><RefreshCw size={15} /></button>
        </div>
      </div>

      <div className="live-grid">
        {columns.map((col) => (
          <section key={col.id} className={`live-col ${col.pending ? "pending" : ""}`}>
            <header>
              {col.pending ? <span className="live-ico"><Inbox size={15} /></span> : by === "agent" ? <Avatar name={col.title} url={col.avatar} size={26} /> : <span className="live-ico"><Building2 size={15} /></span>}
              <b>{col.title}</b>
              {by === "agent" && !col.pending && <i className={`live-dot ${col.online ? "on" : ""}`} title={col.online ? "Online" : "Offline"} />}
              <span className="live-n">{col.items.length}</span>
            </header>
            <div className="live-list">
              {!col.items.length && <div className="live-empty">Sem atendimentos no momento</div>}
              {col.items.map((c) => {
                const w = waitMin(c.lastMessageAt);
                const late = c.lastDirection === "in" && w >= 15;
                return (
                  <button key={c.id} className="live-card" style={{ "--ch": colorOf(c) }} onClick={() => setOpen(c)}>
                    <Avatar name={c.name} url={c.avatarUrl} size={36} />
                    <div className="live-body">
                      <div className="live-r1"><b>{c.name}</b><span>{when(c.lastMessageAt)}</span></div>
                      <div className="live-r2">{clean(c.lastMessagePreview) || "—"}</div>
                      <div className="live-r3">
                        {c.channelName && <em className="live-ch">{c.channelName}</em>}
                        {by === "agent" ? c.departmentName && <em>{c.departmentName}</em> : c.assignedAgentName && <em>{c.assignedAgentName}</em>}
                        {late && <em className="live-late">Aguardando {fmtWait(w)}</em>}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {open && (
        <LivePreview
          conversation={open}
          team={team}
          deps={deps}
          onClose={() => setOpen(null)}
          onGo={() => { const id = open.id; setOpen(null); onOpenConversation?.(id); }}
          onChanged={() => { setOpen(null); refreshConversations?.(); }}
        />
      )}
    </div>
  );
}

function LivePreview({ conversation: c, team, deps, onClose, onGo, onChanged }) {
  const [msgs, setMsgs] = useState(null);
  const [transfer, setTransfer] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reasons, setReasons] = useState([]);
  useEffect(() => {
    getConversationMessages(c.id, { limit: 40 }).then((d) => setMsgs(d.messages || [])).catch(() => setMsgs([]));
    getCloseReasons().then(setReasons).catch(() => {});
  }, [c.id]);
  useEffect(() => { const el = document.querySelector(".live-msgs"); if (el) el.scrollTop = el.scrollHeight; }, [msgs]);
  const confirmClose = ({ reasonId, note, csat }) => {
    setClosing(false);
    onChanged();
    setConversationStatus(c.id, "resolved", csat === false ? false : undefined, { reasonId, note })
      .then(() => notify("Atendimento encerrado."))
      .catch((e) => notify("Não foi possível encerrar: " + (e.response?.data?.error || e.message), "error"));
  };
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal live-modal" onClick={(e) => e.stopPropagation()}>
        <div className="live-mh">
          <Avatar name={c.name} url={c.avatarUrl} size={40} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{c.name}</b>
            <small>{[c.phone && `+${c.phone}`, c.channelName, c.departmentName, c.assignedAgentName ? `com ${c.assignedAgentName}` : "na fila"].filter(Boolean).join(" · ")}</small>
          </div>
          <button className="icon-btn" onClick={onClose} title="Fechar"><X size={16} /></button>
        </div>
        <div className="live-msgs">
          {msgs === null && <div className="msg-skeleton">{["in w60", "out w45", "in w75"].map((k, i) => <div key={i} className={`msg-sk ${k}`} />)}</div>}
          {msgs?.map((m) => m.author === "system" ? (
            <div key={m.id} className="live-ev">{m.text}</div>
          ) : (
            <div key={m.id} className={`live-b ${m.direction}`}>
              {m.direction === "out" && m.senderName && <small>{m.author === "bot" ? "Bot" : m.senderName}</small>}
              <p>{clean(m.text) || (m.mediaType ? `[${m.mediaType === "image" ? "Imagem" : m.mediaType === "audio" ? "Áudio" : m.mediaType === "video" ? "Vídeo" : "Arquivo"}]` : "")}</p>
              <span>{when(m.timestamp || m.createdAt)}</span>
            </div>
          ))}
        </div>
        <div className="live-mf">
          <button className="pill-btn" onClick={onClose}>Sair</button>
          <span style={{ flex: 1 }} />
          <button className="pill-btn" onClick={() => setTransfer(true)}><ArrowRightLeft size={14} /> Transferir</button>
          <button className="pill-btn" onClick={onGo}><MessageCircle size={14} /> Ir para conversa</button>
          <button className="pill-btn primary" onClick={() => setClosing(true)}><CheckCircle2 size={14} /> Fechar atendimento</button>
        </div>
      </div>
      {transfer && <TransferModal conversation={c} departments={deps} team={team} onClose={() => setTransfer(false)} onDone={onChanged} />}
      {closing && <CloseConversationModal conversation={c} reasons={reasons} required csatOn onCancel={() => setClosing(false)} onConfirm={confirmClose} />}
    </div>,
    document.body
  );
}
