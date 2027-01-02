import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CircleCheck, Copy, MessageCircle, RotateCcw } from "lucide-react";
import { getClosedAttendances, getAttendanceApi, downloadMediaApi } from "../api.js";
import { notify } from "../dialogs.js";
import Avatar from "./Avatar.jsx";
import { MessageBubble, dayKey, dayLabel } from "./ChatWindow.jsx";

const clean = (t) => String(t || "").replace(/^\*([^*\n]{1,60})(?::\*|\*:)\s*/, "$1: ").replace(/[*_~]([^*_~\n]+)[*_~]/g, "$1");
const shortWhen = (iso) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "2-digit" } : {}) });
};
const period = (a) => {
  const o = new Date(a.openedAt), c = new Date(a.closedAt);
  const day = (d) => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const hour = (d) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return o.toDateString() === c.toDateString() ? `${day(o)}, das ${hour(o)} às ${hour(c)}` : `de ${day(o)}, ${hour(o)} até ${day(c)}, ${hour(c)}`;
};
const fmtPhone = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : d ? `+${d}` : "";
};

/** Aba Fechados: uma linha por atendimento encerrado, com o código dele. */
export function ClosedList({ query, viewAll, agentId, depts, labels, sort, refreshKey, selectedId, onSelect, chColor, multiChannel, onUnavailable }) {
  const [state, setState] = useState({ items: null, hasMore: false, cursor: null, error: null });
  const [more, setMore] = useState(false);
  const seq = useRef(0);
  const params = { q: query.trim(), all: viewAll ? "1" : "0", agents: agentId || "", depts: depts.join(","), labels: labels.join(","), sort: sort === "old" ? "old" : "recent" };
  const key = JSON.stringify(params);
  const lastKey = useRef(null);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await getClosedAttendances(JSON.parse(key));
      if (n !== seq.current) return;
      if (!r.ready) return onUnavailable?.();
      setState({ items: r.items, hasMore: r.hasMore, cursor: r.cursor, error: null });
    } catch (e) {
      if (n === seq.current) setState((s) => ({ ...s, items: s.items || [], error: e.response?.data?.error || e.message }));
    }
  }, [key]);

  useEffect(() => {
    // Trocou o filtro: espera a pessoa parar de digitar. Encerrou ou reabriu algo: atualiza sem piscar.
    const changed = lastKey.current !== key;
    if (changed && lastKey.current !== null) setState((s) => ({ ...s, items: null }));
    const t = setTimeout(load, lastKey.current === null ? 0 : changed ? 300 : 900);
    lastKey.current = key;
    return () => clearTimeout(t);
  }, [key, refreshKey, load]);

  const loadMore = async () => {
    if (more || !state.hasMore) return;
    setMore(true);
    const n = seq.current;
    try {
      const r = await getClosedAttendances({ ...params, before: state.cursor });
      if (n === seq.current) setState((s) => { const ids = new Set(s.items.map((x) => x.id)); return { ...s, items: [...s.items, ...r.items.filter((x) => !ids.has(x.id))], hasMore: r.hasMore, cursor: r.cursor }; });
    } catch (e) { notify(e.response?.data?.error || e.message, "error"); }
    setMore(false);
  };

  if (!state.items) return <div className="cv-empty">Carregando…</div>;
  return (
    <>
      {state.items.map((a) => (
        <button key={a.id} className={`cv-item att-item ${selectedId === a.id ? "active" : ""} ${multiChannel && chColor(a) ? "has-ch" : ""}`}
          style={multiChannel && chColor(a) ? { "--ch": chColor(a) } : undefined} onClick={() => onSelect(a)}>
          <div className="cv-avatar"><Avatar name={a.name} url={a.avatarUrl} size={46} /></div>
          <div className="cv-body">
            <div className="cv-row">
              <span className="cv-name-wrap"><span className="cv-name">{a.name}</span></span>
              <span className="cv-time">{shortWhen(a.closedAt)}</span>
            </div>
            <div className="cv-row">
              <span className="cv-preview">{clean(a.preview) || "Sem mensagens"}</span>
              <span className="att-code">#{a.code}</span>
            </div>
            <div className="cv-tags">
              {multiChannel && a.channelName && <span className={`cv-tag channel p-${a.platform || "whatsapp"}`}>{a.channelName}</span>}
              {a.departmentName && <span className="cv-tag neutral">{a.departmentName}</span>}
              {(a.closedByName || a.agentName) && <span className="cv-tag blue">{a.closedByName || a.agentName}</span>}
            </div>
            {a.reason && <div className="att-why"><CircleCheck size={13} /> {a.reason}</div>}
          </div>
        </button>
      ))}
      {state.error && <div className="cv-empty">Não foi possível carregar os fechados. <button className="att-link" onClick={load}>Tentar de novo</button></div>}
      {!state.items.length && !state.error && <div className="cv-empty">{query.trim() ? "Nenhum atendimento encontrado." : viewAll ? "Nenhum atendimento encerrado ainda." : "Nenhum atendimento encerrado por você."}</div>}
      {state.hasMore && <button className="att-more" onClick={loadMore} disabled={more}>{more ? "Carregando…" : "Mostrar mais antigos"}</button>}
    </>
  );
}

/** Um atendimento encerrado: só as mensagens daquele período, sem campo de escrever. */
export function AttendanceView({ item, onBack, onOpenConversation, onReopen }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const listRef = useRef(null);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    getAttendanceApi(item.id).then((d) => live && setData(d)).catch((e) => live && setError(e.response?.data?.error || e.message));
    return () => { live = false; };
  }, [item.id]);
  useEffect(() => { if (data && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [data?.attendance?.id]);

  const a = data?.attendance || item;
  const isOpen = data?.conversationStatus === "open";
  const copy = async () => {
    try { await navigator.clipboard.writeText(`#${a.code}`); notify("Código copiado."); }
    catch { notify("Não foi possível copiar. O código é #" + a.code); }
  };
  const goQuote = (id) => {
    const el = id && document.getElementById(`msg-${id}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    else notify("A mensagem citada é de outro atendimento. Use Ver conversa inteira.");
  };
  const reopen = async () => { setBusy(true); try { await onReopen(a); } finally { setBusy(false); } };
  const who = a.agentName || a.closedByName;
  const info = [who, a.departmentName, period(a), a.reason].filter(Boolean).join(" · ");

  return (
    <div className="main-area visible-mobile att-view">
      <div className="chat-header">
        <div className="chat-header-left">
          <button className="back-btn" onClick={onBack} aria-label="Voltar"><ArrowLeft size={20} /></button>
          <Avatar name={a.name} url={a.avatarUrl} size={40} zoomable />
          <div style={{ minWidth: 0 }}>
            <div className="chat-header-name">{a.name}</div>
            <div className="chat-header-platform">{[fmtPhone(a.phone), a.channelName].filter(Boolean).join(" · ")}</div>
          </div>
        </div>
        <div className="chat-header-right">
          {data?.canOpen && (isOpen
            ? <button className="pill-btn" onClick={() => onOpenConversation(a.conversationId)}><MessageCircle size={15} /> Ir para a conversa atual</button>
            : <button className="pill-btn" onClick={reopen} disabled={busy}><RotateCcw size={15} /> {busy ? "Reabrindo…" : "Reabrir"}</button>)}
        </div>
      </div>
      <div className="att-bar">
        <div className="att-bar-t">
          <div className="att-bar-h">Atendimento <span>#{a.code}</span><button onClick={copy} title="Copiar código" aria-label="Copiar código"><Copy size={13} /></button></div>
          <div className="att-bar-i">{info}{a.closedByName && who !== a.closedByName ? ` · encerrado por ${a.closedByName}` : ""}</div>
          {a.note && <div className="att-bar-i">Observação: {a.note}</div>}
        </div>
        {data?.canOpen && <button className="att-full" onClick={() => onOpenConversation(a.conversationId)}>Ver conversa inteira</button>}
      </div>
      <div className="chat-body"><div className="chat-column">
        <div className="message-list" ref={listRef}>
          {!data && !error && <div className="msg-skeleton">{["in w60", "out w45", "in w75", "out w55"].map((c, i) => <div key={i} className={`msg-sk ${c}`} />)}</div>}
          {error && <div className="cv-empty">{error}</div>}
          {data && !data.messages.length && <div className="cv-empty">Este atendimento não tem mensagens guardadas.</div>}
          {data?.messages.map((m, i) => {
            const day = dayKey(m.timestamp), prev = i > 0 ? dayKey(data.messages[i - 1].timestamp) : null;
            return (
              <React.Fragment key={m.id}>
                {day && day !== prev && <div className="msg-day-sep"><span>{dayLabel(m.timestamp)}</span></div>}
                <MessageBubble message={m} onToggleMenu={() => {}} onQuote={goQuote} onDownload={async (id) => {
                  const up = await downloadMediaApi(id);
                  setData((d) => ({ ...d, messages: d.messages.map((x) => (x.id === id ? up : x)) }));
                }} />
              </React.Fragment>
            );
          })}
        </div>
        <div className="att-foot">
          {!data ? "" : !data.canOpen ? "Atendimento encerrado. Este cliente está agora com outro setor ou atendente."
            : isOpen ? "Atendimento encerrado. O cliente já tem um novo atendimento em aberto."
            : "Atendimento encerrado. Para voltar a falar com o cliente, clique em Reabrir."}
          {data?.canOpen && <button className="pill-btn att-foot-btn" disabled={busy} onClick={isOpen ? () => onOpenConversation(a.conversationId) : reopen}>{isOpen ? "Ir para a conversa atual" : busy ? "Reabrindo…" : "Reabrir"}</button>}
        </div>
      </div></div>
    </div>
  );
}
