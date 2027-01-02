import { pilotOn } from "../pilot.js";
import { askConfirm, askPrompt, notify } from "../dialogs.js";
import { createPortal } from "react-dom";
import HeloraMascot from "./HeloraMascot.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, PanelRight, Paperclip, Mic, Hand, Undo2, Send, PenLine, ArrowRightLeft, MailOpen, CheckCircle2,
  RotateCcw, Users, Check, CheckCheck, Clock, AlertCircle, Forward, Reply, Copy, Trash2, Ban, UserRound, MapPin, X,
  LocateFixed, FileText, WifiOff, CalendarClock, Sticker, Upload, Smile, Trash, Bot, Headset, Plus, FileDown, Bell, BellOff, Zap, Search, MoreHorizontal, ChevronDown, ChevronUp, Repeat, Pencil, ExternalLink, Paperclip as Clip,
  StickyNote,
} from "lucide-react";
import { useMuted, setMuted } from "../muted.js";
import ExportConversationModal from "./ExportConversationModal.jsx";
import QuickReplies, { fillVars, QuickReplyEditor } from "./QuickReplies.jsx";
import { SendTemplateSheet } from "./WaTemplates.jsx";
import { waTemplates, api } from "../api.js";
import { isSignOn, onSignChange, setSign } from "../signature.js";
import { Dock } from "../dock.js";
import Avatar from "./Avatar.jsx";
import ClientPanel from "./ClientPanel.jsx";
import { Sheet, Group, Row, Button } from "./ui.jsx";
import TransferModal from "./TransferModal.jsx";

// Separador de dia como no WhatsApp: Hoje, Ontem, dia da semana (até 6 dias) ou data.
export const dayKey = (t) => { if (!t) return null; const d = new Date(t); return isNaN(d) ? null : d.toDateString(); };
export function dayLabel(t) {
  const d = new Date(t), now = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  if (diff > 1 && diff < 7) { const w = d.toLocaleDateString("pt-BR", { weekday: "long" }); return w[0].toUpperCase() + w.slice(1); }
  return d.toLocaleDateString("pt-BR", d.getFullYear() === now.getFullYear() ? { day: "2-digit", month: "long" } : { day: "2-digit", month: "2-digit", year: "numeric" });
}

// Cartão de documento (como no WhatsApp): ícone do tipo, nome, tamanho e baixar.
const DOC_COLORS = { pdf: "#e5484d", doc: "#2b6cdf", docx: "#2b6cdf", xls: "#1f9d55", xlsx: "#1f9d55", csv: "#1f9d55", ppt: "#e8780c", pptx: "#e8780c", zip: "#8e7cc3", rar: "#8e7cc3", txt: "#6e6e73" };
function DocCard({ message }) {
  const url = message.mediaUrl || "";
  const txt = (message.text || "").replace(/^📄\s*/, "").trim();
  const name = message.extra?.file?.name || (/\.[a-z0-9]{2,5}$/i.test(txt) ? txt : "") || "Documento";
  const ext = ((name.includes(".") ? name : url.split("?")[0]).split(".").pop() || "").toLowerCase().slice(0, 4);
  const color = DOC_COLORS[ext] || "#0071e3";
  const size = fmtSize(message.extra?.file?.size);
  return (
    <a href={url} target="_blank" rel="noreferrer" className="doc-card" title="Abrir documento">
      <span className="doc-card-ico" style={{ background: color }}>{ext ? ext.toUpperCase() : "DOC"}</span>
      <span className="doc-card-info"><b>{name}</b><small>{[ext && ext.toUpperCase(), size, "Toque para abrir"].filter(Boolean).join(" · ")}</small></span>
      <span className="doc-card-dl" aria-hidden="true">⤓</span>
    </a>
  );
}
import {
  getCannedResponses, getDepartments, getTeam, getConversationChannelStatus, sendTypingApi, getPresenceApi,
  getStickersApi, getGroupMembersApi, sendStickerApi, createScheduledMessageApi, getScheduledMessages, cancelScheduledMessageApi, getContactsPage
} from "../api.js";

// Cor fixa por pessoa no grupo (igual WhatsApp)
const GROUP_COLORS = ["#e5484d", "#0090ff", "#30a46c", "#f76b15", "#8e4ec6", "#d6409f", "#12a594", "#ad7f58", "#3e63dd", "#e54666"];
function colorFor(key = "") {
  let h = 0;
  for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return GROUP_COLORS[h % GROUP_COLORS.length];
}
function fmtPhone(p) {
  const d = String(p || "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) return `+55 ${d.slice(2, 4)} ${d.slice(4, d.length - 4)}-${d.slice(-4)}`;
  return d ? `+${d}` : "";
}

const PLATFORM_LABELS = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram"
};

const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

function formatTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Formatação do WhatsApp: *negrito*, _itálico_, ~riscado~ e quebras de linha. */
// Player de áudio (nota de voz): play/pausa, barra para pular, tempo e velocidade 1x / 1,5x / 2x.
const SPEEDS = [1, 1.5, 2];
let currentAudio = null; // só um áudio tocando por vez
function fmtT(t) { if (!isFinite(t) || t < 0) t = 0; const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, "0")}`; }
function AudioPlayer({ src, out }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  const [speed, setSpeed] = useState(() => { try { return Number(localStorage.getItem("helora_audio_speed")) || 1; } catch { return 1; } });
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (ref.current) ref.current.playbackRate = speed; }, [speed]);
  // Enquanto toca, atualiza a barra a cada quadro (o evento de tempo do navegador só vem ~4x por segundo)
  useEffect(() => {
    if (!playing) return;
    let raf;
    const tick = () => { if (ref.current) setCur(ref.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const toggle = async () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      if (currentAudio && currentAudio !== a) currentAudio.pause();
      currentAudio = a;
      a.playbackRate = speed;
      try { await a.play(); } catch { setFailed(true); }
    } else a.pause();
  };
  const cycle = (e) => {
    e.stopPropagation();
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    try { localStorage.setItem("helora_audio_speed", String(next)); } catch {}
  };
  const seek = (e) => {
    const a = ref.current;
    if (!a || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
    setCur(a.currentTime);
  };
  const pct = dur ? (cur / dur) * 100 : 0;
  return (
    <div className={`aud ${out ? "out" : ""}`}>
      <audio
        ref={ref} src={src} preload="metadata"
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (isFinite(d)) setDur(d); else { /* webm sem duração: descobre pulando para o fim */ e.currentTarget.currentTime = 1e7; } }}
        onDurationChange={(e) => { const d = e.currentTarget.duration; if (isFinite(d) && d > 0) { setDur(d); if (e.currentTarget.currentTime > d - 0.05 && !playing) e.currentTarget.currentTime = 0; } }}
        onTimeUpdate={(e) => { if (e.currentTarget.paused) setCur(e.currentTarget.currentTime); }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(e) => { setPlaying(false); e.currentTarget.currentTime = 0; setCur(0); }}
        onError={() => setFailed(true)}
      />
      {failed ? (
        <a className="aud-fail" href={src} target="_blank" rel="noreferrer" download>Este navegador não toca o áudio aqui. Baixar áudio</a>
      ) : (
        <>
          <button type="button" className="aud-play" onClick={toggle} aria-label={playing ? "Pausar" : "Ouvir"}>
            {playing
              ? <svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="1" width="3.6" height="12" rx="1.2" fill="currentColor" /><rect x="8.4" y="1" width="3.6" height="12" rx="1.2" fill="currentColor" /></svg>
              : <svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 1.6v10.8c0 .7.8 1.2 1.4.8l8.4-5.4c.6-.4.6-1.2 0-1.6L4.4.8C3.8.4 3 .9 3 1.6z" fill="currentColor" /></svg>}
          </button>
          <div className="aud-mid">
            <div className="aud-bar" onClick={seek} role="slider" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(cur)}>
              <span className="aud-fill" style={{ width: `${pct}%` }} />
              <span className="aud-knob" style={{ left: `${pct}%` }} />
            </div>
            <div className="aud-time">{playing || cur ? <>{fmtT(cur)}{dur ? <span> / {fmtT(dur)}</span> : null}</> : fmtT(dur)}</div>
          </div>
          <button type="button" className="aud-speed" onClick={cycle} title="Velocidade">{String(speed).replace(".", ",")}x</button>
        </>
      )}
    </div>
  );
}

// Links clicáveis: http(s)://… e www.… (abre em nova guia, sem passar a sessão para o site).
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]}])/gi;
function Linkify({ text }) {
  const parts = String(text || "").split(URL_RE);
  return parts.map((p, i) => {
    if (i % 2 === 1) {
      const href = /^https?:\/\//i.test(p) ? p : `https://${p}`;
      return <a key={i} className="msg-link" href={href} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>{p}</a>;
    }
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}
// Marcação em grupo: "@162805131030670" vira "@Bruno Ribeiro" (destacado)
const MENTION_RE = /(@\d{6,20})/g;
// Quem já falou no grupo aberto (dígitos do id/número -> nome), para mensagens antigas sem a marcação salva
const GROUP_SENDERS = new Map();
function withMentions(node, key, mentions) {
  if (typeof node !== "string" || !node.includes("@") || !MENTION_RE.test(node)) return node;
  MENTION_RE.lastIndex = 0;
  return node.split(MENTION_RE).map((p, i) => {
    if (i % 2 === 0) return p;
    const tag = p.slice(1);
    const name = mentions?.find((x) => x.tag === tag)?.name || GROUP_SENDERS.get(tag);
    return <span key={`${key}-m${i}`} className="msg-mention">@{name || tag}</span>;
  });
}
export function WaText({ text, mentions }) {
  const M = (t, k) => withMentions(t, k, mentions);
  // Links primeiro, para o "_" de um endereço não virar itálico
  const chunks = String(text || "").split(URL_RE);
  return chunks.map((chunk, ci) => {
    if (ci % 2 === 1) return <Linkify key={ci} text={chunk} />;
    const parts = chunk.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
    return parts.map((p, i) => {
      const k = `${ci}-${i}`;
      if (/^\*[^*]+\*$/.test(p)) return <strong key={k}>{M(p.slice(1, -1), k)}</strong>;
      if (/^_[^_]+_$/.test(p)) return <em key={k}>{M(p.slice(1, -1), k)}</em>;
      if (/^~[^~]+~$/.test(p)) return <s key={k}>{M(p.slice(1, -1), k)}</s>;
      return <React.Fragment key={k}>{M(p, k)}</React.Fragment>;
    });
  });
}

function Ticks({ status }) {
  if (status === "pending") return <Clock size={12} className="tick pending" />;
  if (status === "failed") return <AlertCircle size={13} className="tick failed" />;
  if (status === "read") return <CheckCheck size={14} className="tick read" />;
  if (status === "delivered") return <CheckCheck size={14} className="tick" />;
  return <Check size={14} className="tick" />;
}

function fmtSize(b) {
  if (!b) return "";
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

function PendingMedia({ message, onDownload }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const p = message.extra.pendingMedia;
  const label = { image: "Foto", video: "Vídeo", document: p.fileName || "Documento" }[message.mediaType];
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onDownload(message.id);
    } catch (e) {
      setErr(e.response?.data?.error || e.message);
    }
    setBusy(false);
  };
  return (
    <div className={`pending-media ${message.mediaType}`}>
      {p.thumb && <img src={p.thumb} alt="" className="pending-thumb" />}
      <button type="button" className="pending-btn" onClick={go} disabled={busy}>
        {busy ? "Baixando…" : <>Baixar {label}{p.size ? ` · ${fmtSize(p.size)}` : ""}</>}
      </button>
      {err && <small className="pending-err">{err}</small>}
    </div>
  );
}

/** Nota interna: post-it no meio da conversa. O cliente nunca vê. */
function NotePostit({ message, onDelete }) {
  if (message.deletedAt) return null;
  const when = message.timestamp || message.createdAt;
  return (
    <div className="chat-note-row" id={`msg-${message.id}`}>
      <div className="chat-note">
        <div className="chat-note-h"><StickyNote size={14} /><b>Nota interna</b><small>o cliente não vê</small>
          {onDelete && <button type="button" title="Apagar nota" aria-label="Apagar nota" onClick={() => onDelete(message.id)}><Trash2 size={14} /></button>}
        </div>
        <p>{message.text}</p>
        <div className="chat-note-f">{message.senderName || "Equipe"}{when ? ` · ${new Date(when).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}</div>
      </div>
    </div>
  );
}

/** Campo da nota: separado do campo de mensagem, para nunca mandar a nota ao cliente por engano. */
function NoteComposer({ onSave, onClose }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const t = v.trim();
    if (!t || busy) return;
    setBusy(true);
    try { await onSave(t); onClose(); }
    catch (e) { notify(e.response?.data?.error || e.message, "error"); setBusy(false); }
  };
  return (
    <div className="note-composer">
      <div className="note-composer-h"><StickyNote size={15} /><b>Nota interna</b><span>Só a equipe vê. Não vai para o cliente.</span></div>
      <textarea autoFocus rows={2} maxLength={4000} value={v} placeholder="Escreva a nota para a equipe…" spellCheck lang="pt-BR"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); onClose(); }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
        }} />
      <div className="note-composer-a">
        <button type="button" className="note-cancel" onClick={onClose}>Cancelar</button>
        <button type="button" className="note-save" disabled={!v.trim() || busy} onClick={save}>{busy ? "Salvando…" : "Salvar nota"}</button>
      </div>
    </div>
  );
}

function EventPill({ message }) {
  const kind = message.extra?.kind;
  const when = message.timestamp || message.createdAt;
  // Transferência com observação: o texto vem no fim, entre aspas → vira um quadro destacado embaixo
  const obs = kind === "transferred" ? /^([\s\S]*?) · "([\s\S]+)"\s*$/.exec(message.text || "") : null;
  return (
    <div className={`chat-event ${kind || ""} ${obs ? "has-obs" : ""}`}>
      <span>{obs ? obs[1] : message.text}{when ? ` · ${new Date(when).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}</span>
      {obs && <div className="chat-obs"><StickyNote size={18} /><div><b>Observação da transferência</b><p>{obs[2]}</p></div></div>}
    </div>
  );
}

/** Foto da conversa: clica e abre ampliada na própria tela (sem abrir aba nova). */
function ChatImage({ src }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <img
        src={src}
        alt="Anexo"
        className="bubble-media-image"
        loading="lazy"
        style={{ cursor: "zoom-in" }}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
      />
      {open &&
        createPortal(
          <div className="avatar-lightbox" onClick={() => setOpen(false)}>
            <img
              src={src}
              alt="Imagem"
              style={{ maxWidth: "92vw", maxHeight: "86vh" }}
              onClick={(e) => e.stopPropagation()}
            />
            <div className="img-lb-actions" onClick={(e) => e.stopPropagation()}>
              <button type="button" onClick={() => downloadFile(src)}><FileDown size={17} /> Baixar</button>
              <a href={src} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Abrir em nova aba</a>
            </div>
            <button type="button" className="avatar-lightbox-x" onClick={() => setOpen(false)} aria-label="Fechar"><X size={20} /></button>
          </div>,
          document.body
        )}
    </>
  );
}

/** Baixa o arquivo para o computador (o servidor é outro domínio, então busca e salva). */
async function downloadFile(src, name) {
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error();
    const blob = await r.blob();
    const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg").replace(/\+.*/, "");
    const fileName = name || `helora-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.${ext}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch {
    window.open(src, "_blank", "noopener");
  }
}

// No celular o menu da mensagem abre como folha por cima de tudo (fora do quadro da conversa)
const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
function wrapMenu(node, close) {
  if (!isPhone()) return node;
  return createPortal(<div className="msg-sheet" onClick={close}>{node}</div>, document.body);
}

/** Menu da mensagem: se não couber embaixo (última mensagem da conversa), abre para cima. */
function placeMenu(el) {
  if (!el || isPhone()) return;
  el.classList.remove("up");
  const box = el.closest(".messages, .chat-messages, .message-list") || el.parentElement?.closest("[class*='messages']");
  const limit = box ? box.getBoundingClientRect().bottom : window.innerHeight;
  if (el.getBoundingClientRect().bottom > limit - 8) el.classList.add("up");
}

export function MessageBubble({ message, onAction, menuOpen, onToggleMenu, onRetry, onStartChat, isGroup, onDownload, onButton, onDeleteNote, onQuote }) {
  if (message.extra?.kind === "note") return <NotePostit message={message} onDelete={onDeleteNote} />;
  if (message.author === "system" || message.extra?.type === "event") return <EventPill message={message} />;
  const deleted = !!message.deletedAt;
  // Grupo: quem mandou (novo formato em extra.sender; antigo vinha "*Nome:* texto")
  let groupSender = null;
  let bodyText = message.text;
  if (isGroup && message.direction === "in") {
    if (message.extra?.sender) groupSender = message.extra.sender;
    else {
      const m = /^\*([^*\n]{1,60}):\*\s?/.exec(message.text || "");
      if (m) {
        groupSender = { name: m[1] };
        bodyText = message.text.slice(m[0].length);
      }
    }
  }
  // Documento: o nome do arquivo já aparece no cartão, não repete como texto
  if (message.mediaType === "document" && message.mediaUrl && /^(📄\s*)?[^\n]{1,200}\.[a-z0-9]{2,5}$/i.test((bodyText || "").trim()) && !/\s{2,}/.test(bodyText)) bodyText = "";
  const isSticker = message.mediaType === "sticker";
  // A assinatura aparece uma vez só: se o texto já começa com "*Nome:*" (o que o cliente vê, em verde),
  // o rodapé mostra só a hora; sem assinatura no texto, o nome de quem enviou fica no rodapé.
  const signedInText = message.direction === "out" && /^\*[^*\n]{1,60}:\*\s*\n/.test(String(message.text || ""));
  const authorLabel = message.extra?.fromPhone
    ? "Envio externo (celular)"
    : signedInText ? null
    : message.author === "bot" ? "Bot" : message.author === "operator" ? message.senderName || "Atendente" : null;
  const extra = message.extra;
  const pending = String(message.id).startsWith("tmp-");

  return (
    <div id={`msg-${message.id}`} className={`bubble-row ${message.direction}`}>
      <div
        className={`bubble ${message.direction} by-${message.author || ""} ${message.extra?.ai ? "by-ai" : ""} ${deleted ? "deleted" : ""} ${menuOpen ? "menu-open" : ""} ${isSticker && !deleted ? "sticker" : ""}`}
        onClick={(e) => {
          if (pending || deleted || e.target.closest("a,button,audio,video")) return;
          onToggleMenu(message.id);
        }}
        onContextMenu={(e) => {
          if (pending || deleted) return;
          e.preventDefault();
          onToggleMenu(message.id);
        }}
      >
        {groupSender && (
          <div className="bubble-sender" style={{ color: colorFor(groupSender.id || groupSender.phone || groupSender.name) }}>
            <span className="bubble-sender-name">{groupSender.name || fmtPhone(groupSender.phone) || "Participante"}</span>
            {groupSender.name && groupSender.phone && <span className="bubble-sender-phone">{fmtPhone(groupSender.phone)}</span>}
          </div>
        )}
        {message.forwarded && !deleted && <div className="bubble-forwarded"><Forward size={11} /> Encaminhada</div>}

        {message.quotedText && !deleted && (
          <button
            type="button"
            className="bubble-quote"
            title="Ir para a mensagem"
            onClick={() => onQuote ? onQuote(message.quotedId) : message.quotedId && document.getElementById(`msg-${message.quotedId}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
          >
            <strong>{message.quotedAuthor || "Mensagem"}</strong>
            <span><WaText text={message.quotedText} /></span>
          </button>
        )}

        {deleted && (
          <div className="bubble-deleted">
            <Ban size={13} /> {message.deletedBy === "cliente" ? "Apagada pelo cliente" : message.deletedBy === "celular" ? "Apagada pelo celular da empresa" : "Mensagem apagada"}
            <span className="bubble-deleted-note"> · só a equipe vê</span>
          </div>
        )}
        {false ? null : (
          <>
            {message.mediaUrl && message.mediaType === "image" && (
              <ChatImage src={message.mediaUrl} />
            )}
            {!message.mediaUrl && message.extra?.pendingMedia && <PendingMedia message={message} onDownload={onDownload} />}
            {message.mediaUrl && isSticker && <img src={message.mediaUrl} alt="Figurinha" className="bubble-sticker" loading="lazy" />}
            {message.mediaUrl && message.mediaType === "video" && <video src={message.mediaUrl} controls className="bubble-media-video" />}
            {message.mediaUrl && message.mediaType === "audio" && <AudioPlayer src={message.mediaUrl} out={message.direction === "out"} />}
            {message.mediaUrl && message.mediaType === "document" && (
              <DocCard message={message} />
            )}
            {!message.mediaUrl && message.mediaType && pending && <div className="bubble-media-doc">Enviando anexo…</div>}

            {extra?.type === "contact" && (
              <div className="bubble-contact">
                <div className="bubble-contact-head"><UserRound size={18} /> <strong>{extra.name}</strong></div>
                {extra.phone && <div className="bubble-contact-phone">+{extra.phone}</div>}
                {extra.phone && message.direction === "in" && (
                  <button type="button" className="bubble-contact-btn" onClick={() => onStartChat?.({ phone: extra.phone, name: extra.name })}>
                    Iniciar conversa
                  </button>
                )}
              </div>
            )}
            {extra?.type === "location" && (
              <a
                className="bubble-location"
                href={`https://www.google.com/maps?q=${extra.lat},${extra.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                <LocationMap lat={extra.lat} lng={extra.lng} />
                <strong>{extra.name || "Localização"}</strong>
                {extra.address && <span>{extra.address}</span>}
                <span className="bubble-location-link">Abrir no Google Maps</span>
              </a>
            )}

            {bodyText && <div className="bubble-text"><WaText text={bodyText} mentions={extra?.mentions} /></div>}
            {Array.isArray(extra?.buttons) && extra.buttons.length > 0 && (
              <div className="bubble-buttons">
                {extra.footer && <small className="bubble-buttons-foot">{extra.footer}</small>}
                {extra.buttons.map((b, i) => (
                  b.kind === "url" ? <a key={i} className="bubble-btn" href={b.url} target="_blank" rel="noreferrer">{b.text}</a> :
                  b.kind === "call" ? <a key={i} className="bubble-btn" href={`tel:${b.phone}`}>{b.text}</a> :
                  b.kind === "copy" ? <button key={i} type="button" className="bubble-btn" onClick={() => navigator.clipboard?.writeText(b.copy || "")}>{b.text}</button> :
                  <button key={i} type="button" className="bubble-btn" disabled={message.direction !== "in" || !onButton} title={b.desc || "Responder com esta opção"} onClick={() => onButton?.(b, message)}>
                    {b.text}{b.desc ? <small> · {b.desc}</small> : null}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        <span className="bubble-meta">
          {authorLabel ? `${authorLabel} · ` : ""}
          {message.extra?.edited && <span className="bubble-edited" title={message.extra.originalText ? `Antes: ${message.extra.originalText}` : ""}>Editada · </span>}
          {formatTime(message.timestamp)}
          {message.direction === "out" && !deleted && <Ticks status={message.status} />}
        </span>
        {message.status === "failed" && (
          <button type="button" className="bubble-retry" onClick={() => onRetry?.(message)} title={message.error || ""}>
            Não enviou{message.error ? `: ${message.error}` : ""} · Tentar de novo
          </button>
        )}

        {message.reactions && message.reactions.length > 0 && (
          <div className="bubble-reactions">
            {Object.entries(message.reactions.reduce((acc, r) => { if (r.emoji) acc[r.emoji] = (acc[r.emoji] || 0) + 1; return acc; }, {})).map(([emoji, n]) => (
              <span key={emoji} className="bubble-reaction-chip">{emoji}{n > 1 ? <small> {n}</small> : null}</span>
            ))}
          </div>
        )}

        {menuOpen && wrapMenu(
          <div className="msg-menu" ref={placeMenu} onClick={(e) => e.stopPropagation()}>
            <div className="msg-menu-emojis">
              {QUICK_EMOJIS.map((emoji) => (
                <button key={emoji} type="button" onClick={() => onAction("react", message, emoji)}>{emoji}</button>
              ))}
            </div>
            <button type="button" onClick={() => onAction("reply", message)}><Reply size={15} /> Responder</button>
            {groupSender?.phone && (
              <button type="button" onClick={() => { onAction("close", message); onStartChat?.({ phone: String(groupSender.phone).replace(/\D/g, ""), name: groupSender.name || "", text: bodyText ? `Sobre sua mensagem no grupo: "${String(bodyText).slice(0, 120)}${String(bodyText).length > 120 ? "…" : ""}"\n\n` : "" }); }}><UserRound size={15} /> Responder no particular</button>
            )}
            <button type="button" onClick={() => onAction("forward", message)}><Forward size={15} /> Encaminhar</button>
            {message.text && <button type="button" onClick={() => onAction("copy", message)}><Copy size={15} /> Copiar</button>}
            {message.direction === "out" && !deleted && message.whatsappMessageId && message.text && !message.mediaUrl && !message.extra?.type && Date.now() - new Date(message.timestamp).getTime() < 15 * 60 * 1000 && (
              <button type="button" onClick={() => onAction("edit", message)}><Pencil size={15} /> Editar</button>
            )}
            {message.direction === "out" && (
              <button type="button" className="danger" onClick={() => onAction("delete", message)}><Trash2 size={15} /> Apagar para todos</button>
            )}
          </div>, () => onToggleMenu(message.id)
        )}
      </div>
    </div>
  );
}

/** Reduz a imagem no navegador antes de subir (máx. 1600px, JPEG). */
async function compressImage(file) {
  if (!file.type.startsWith("image/") || /gif|svg/.test(file.type) || file.size < 300 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

function ForwardModal({ message, conversations, onClose, onSend }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const list = conversations
    .filter((c) => !c.isGroup || true)
    .filter((c) => `${c.name || ""} ${c.externalId || ""}`.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 60);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const go = async () => {
    setBusy(true);
    try {
      const results = await onSend(message.id, [...picked]);
      const fails = results.filter((r) => !r.ok);
      if (!fails.length) return onClose();
      setResult(`${results.length - fails.length} enviada(s), ${fails.length} com erro: ${fails[0].error}`);
    } catch (err) {
      setResult(err.response?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal lg-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header"><h3>Encaminhar mensagem</h3><button className="icon-btn" onClick={onClose}><X size={16} /></button></div>
        <div className="forward-preview">{message.text ? <WaText text={message.text} /> : message.mediaType ? "Anexo" : message.extra?.type === "contact" ? "Contato" : "Localização"}</div>
        <input className="response" placeholder="Buscar conversa" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="forward-list">
          {list.map((c) => (
            <label key={c.id} className={`forward-item ${picked.has(c.id) ? "on" : ""}`}>
              <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              <Avatar name={c.name} url={c.avatarUrl} size={30} />
              <span>{c.name}</span>
            </label>
          ))}
        </div>
        {result && <div className="admin-feedback error">{result}</div>}
        <button className="connect-btn" disabled={!picked.size || busy} onClick={go}>
          {busy ? "Enviando…" : `Encaminhar${picked.size ? ` para ${picked.size}` : ""}`}
        </button>
      </div>
    </div>
  , document.body);
}

function ScheduleModal({ conversation, initialText, onClose, defaultSign }) {
  const pad = (n) => String(n).padStart(2, "0");
  const toLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const d = new Date(Date.now() + 60 * 60 * 1000);
  const [text, setText] = useState(initialText || "");
  const [when, setWhen] = useState(toLocal(d));
  const [preset, setPreset] = useState("1h");
  const [list, setList] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [sign, setSign] = useState(!!defaultSign);
  const [kind, setKind] = useState("msg");
  const isNote = kind === "note";
  const [recurrence, setRecurrence] = useState("none");
  const [recurDay, setRecurDay] = useState(d.getDate() > 28 ? 28 : d.getDate());
  const [recurEvery, setRecurEvery] = useState(15);
  const [needsAttachment, setNeedsAttachment] = useState(false);
  const [file, setFile] = useState(null);
  const [qrOpen, setQrOpen] = useState(false);
  const fileRef = useRef(null);
  const presets = useMemo(() => {
    const at = (days, h) => { const x = new Date(); x.setDate(x.getDate() + days); x.setHours(h, 0, 0, 0); return x; };
    const nextMon = (() => { const x = new Date(); const add = ((8 - x.getDay()) % 7) || 7; return at(add, 9); })();
    return [
      { id: "1h", label: "Em 1 hora", date: new Date(Date.now() + 3600e3) },
      { id: "3h", label: "Em 3 horas", date: new Date(Date.now() + 3 * 3600e3) },
      { id: "tm9", label: "Amanhã, 9h", date: at(1, 9) },
      { id: "tm14", label: "Amanhã, 14h", date: at(1, 14) },
      { id: "mon", label: "Segunda, 9h", date: nextMon },
    ];
  }, []);
  const pick = (p) => { setPreset(p.id); setWhen(toLocal(p.date)); };
  const load = () =>
    getScheduledMessages()
      .then((all) => setList(all.filter((m) => m.conversationId === conversation.id && ["pending", "waiting_attachment"].includes(m.status))))
      .catch(() => {});
  useEffect(() => { load(); }, []);
  const whenDate = new Date(when);
  const past = !(whenDate.getTime() > Date.now());
  const canSave = !busy && !past && (isNote ? !!text.trim() : (text.trim() || file || needsAttachment));
  const save = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    setBusy(true);
    try {
      await createScheduledMessageApi({
        conversationId: conversation.id, text: isNote ? "::nota::" + text.trim() : text.trim(), sendAt: whenDate.toISOString(), sign: isNote ? false : sign,
        recurrence, recurDay, recurEveryDays: recurEvery, needsAttachment: !isNote && recurrence !== "none" && needsAttachment
      }, isNote || needsAttachment ? null : file);
      setText(""); setFile(null); setErr(null); setOk(true); setTimeout(() => setOk(false), 2500);
      load();
    } catch (e2) {
      setErr(e2.response?.data?.error || e2.message);
    } finally { setBusy(false); }
  };
  const fmtWhen = (() => {
    if (isNaN(whenDate)) return "";
    const hoje = new Date(), amanha = new Date(Date.now() + 864e5);
    const same = (x, y) => x.toDateString() === y.toDateString();
    const dia = same(whenDate, hoje) ? "hoje" : same(whenDate, amanha) ? "amanhã"
      : whenDate.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }).toLowerCase();
    return `${dia}, às ${whenDate.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  })();
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal sch2" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="sch2-head">
          <span className="sch2-ico"><CalendarClock size={20} /></span>
          <div><h3>{isNote ? "Agendar lembrete" : "Agendar mensagem"}</h3><p>Para <b>{conversation.name}</b></p></div>
          <button type="button" className="icon-btn" onClick={onClose} title="Fechar"><X size={16} /></button>
        </div>

        <div className="sch2-body">
          <div className="sch2-sec">
            <div className="sch2-seg">
              <button type="button" className={!isNote ? "on" : ""} onClick={() => setKind("msg")}>Mensagem para o cliente</button>
              <button type="button" className={isNote ? "on" : ""} onClick={() => setKind("note")}>Nota interna (lembrete)</button>
            </div>
            {isNote && <div className="sch2-when"><StickyNote size={14} /> <span>Não vai para o cliente. No horário, a conversa reabre atribuída a você, como não lida, com a nota e uma notificação.</span></div>}
          </div>

          <div className="sch2-sec">
            <div className="sch2-lbl">{isNote ? "Nota" : "Mensagem"} {!isNote && <button type="button" className="sch2-link" onClick={() => setQrOpen((v) => !v)}><Zap size={13} /> Resposta pronta</button>}</div>
            <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder={isNote ? "Ex.: Ligar para o cliente e confirmar o pagamento" : "Escreva a mensagem… use *negrito*, _itálico_ ou / para respostas prontas"} />
            <QuickReplies text={text} name={conversation.name} open={qrOpen} onClose={() => setQrOpen(false)} onPick={(t) => { setText(t); setQrOpen(false); }} />
            {!isNote && <div className="sch2-row">
              {!needsAttachment && (
                <>
                  <button type="button" className="sch2-chip ghost" onClick={() => fileRef.current?.click()}><Clip size={14} /> {file ? file.name : "Anexar arquivo"}</button>
                  {file && <button type="button" className="sch2-x" title="Tirar anexo" onClick={() => setFile(null)}><X size={13} /></button>}
                  <input ref={fileRef} type="file" hidden onChange={(e) => { setFile(e.target.files?.[0] || null); e.target.value = ""; }} />
                </>
              )}
              <label className="sch2-sw"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} /><i /> Com minha assinatura</label>
            </div>}
          </div>

          <div className="sch2-sec">
            <div className="sch2-lbl">{isNote ? (recurrence === "none" ? "Quando lembrar" : "Primeiro lembrete") : recurrence === "none" ? "Quando enviar" : "Primeiro envio"}</div>
            <div className="sch2-chips">
              {presets.map((p) => <button type="button" key={p.id} className={`sch2-chip ${preset === p.id ? "on" : ""}`} onClick={() => pick(p)}>{p.label}</button>)}
              <input type="datetime-local" className={`sch2-dt ${preset === "custom" ? "on" : ""}`} value={when} onChange={(e) => { setWhen(e.target.value); setPreset("custom"); }} />
            </div>
            <div className={`sch2-when ${past ? "bad" : ""}`}><Clock size={14} /> {past ? "Escolha um horário no futuro" : <span>{isNote ? "Lembrete" : "Será enviada"} <b>{fmtWhen}</b></span>}</div>
          </div>

          <div className="sch2-sec">
            <div className="sch2-lbl"><Repeat size={13} /> Repetir</div>
            <div className="sch2-seg">
              {[["none", "Só uma vez"], ["monthly", "Todo mês"], ["interval", "A cada X dias"]].map(([v, l]) => (
                <button type="button" key={v} className={recurrence === v ? "on" : ""} onClick={() => setRecurrence(v)}>{l}</button>
              ))}
            </div>
            {recurrence === "monthly" && <div className="sch2-inline">No dia <input type="number" min="1" max="28" value={recurDay} onChange={(e) => setRecurDay(e.target.value)} /> de cada mês</div>}
            {recurrence === "interval" && <div className="sch2-inline">A cada <input type="number" min="1" max="365" value={recurEvery} onChange={(e) => setRecurEvery(e.target.value)} /> dias</div>}
            {!isNote && recurrence !== "none" && (
              <label className="sch2-sw block"><input type="checkbox" checked={needsAttachment} onChange={(e) => setNeedsAttachment(e.target.checked)} /><i /> O anexo muda a cada envio (ex.: boleto) — me pedir o arquivo antes</label>
            )}
          </div>

          {list.length > 0 && (
            <div className="sch2-sec">
              <div className="sch2-lbl">Já agendadas nesta conversa <span className="sch2-count">{list.length}</span></div>
              <div className="sch2-list">
                {list.map((m) => (
                  <div key={m.id} className="sch2-item">
                    <div className="sch2-date">
                      <b>{new Date(m.sendAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })}</b>
                      <small>{new Date(m.sendAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</small>
                    </div>
                    <div className="sch2-txt">
                      <span>{m.text?.startsWith("::nota::") ? <><StickyNote size={12} /> Lembrete: {m.text.slice(8)}</> : (m.text || m.fileName || "Anexo")}</span>
                      <small>
                        {m.recurrence === "monthly" ? `Todo dia ${m.recurDay}` : m.recurrence === "interval" ? `A cada ${m.recurEveryDays} dias` : "Envio único"}
                        {m.status === "waiting_attachment" ? " · aguardando anexo" : ""}{m.fileName && m.text ? ` · ${m.fileName}` : ""}
                      </small>
                    </div>
                    <button type="button" className="icon-btn" title="Cancelar agendamento" onClick={async () => { await cancelScheduledMessageApi(m.id); load(); }}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {err && <div className="admin-feedback error" style={{ margin: "0 22px" }}>{err}</div>}
        <div className="sch2-foot">
          {ok ? <span className="sch2-ok"><Check size={15} /> Agendada</span> : <span />}
          <button type="button" className="sch2-btn ghost" onClick={onClose}>Fechar</button>
          <button type="submit" className="sch2-btn" disabled={!canSave}><CalendarClock size={15} /> {busy ? "Agendando…" : isNote ? "Agendar lembrete" : "Agendar"}</button>
        </div>
      </form>
    </div>
  , document.body);
}

function StickerPicker({ onPick, onUpload, onClose }) {
  const [items, setItems] = useState(null);
  const fileRef = useRef(null);
  useEffect(() => {
    getStickersApi().then(setItems).catch(() => setItems([]));
  }, []);
  return (
    <div className="sticker-picker" onMouseLeave={onClose}>
      <div className="sticker-head">
        <strong>Figurinhas</strong>
        <button type="button" className="pill-btn" onClick={() => fileRef.current?.click()}><Upload size={13} /> Criar de uma imagem</button>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onUpload(f); }} />
      </div>
      <div className="sticker-grid">
        {items === null && <span className="cv-muted">Carregando…</span>}
        {items?.length === 0 && <span className="cv-muted">As figurinhas que chegarem no WhatsApp da empresa aparecem aqui para você reutilizar.</span>}
        {items?.map((u) => (
          <button type="button" key={u} onClick={() => onPick(u)}><img src={u} alt="" loading="lazy" /></button>
        ))}
      </div>
    </div>
  );
}

// Mapinho de verdade (OpenStreetMap) com o pino no ponto exato
function LocationMap({ lat, lng }) {
  const z = 16, W = 260, H = 130;
  const la = Number(lat), lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return <div className="bubble-location-map"><MapPin size={26} /></div>;
  const n = 2 ** z;
  const xf = ((lo + 180) / 360) * n;
  const yf = ((1 - Math.log(Math.tan((la * Math.PI) / 180) + 1 / Math.cos((la * Math.PI) / 180)) / Math.PI) / 2) * n;
  const tx = Math.floor(xf), ty = Math.floor(yf);
  const offX = W / 2 - (xf - tx + 1) * 256, offY = H / 2 - (yf - ty + 1) * 256;
  const tiles = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tiles.push([dx, dy]);
  return (
    <div className="bubble-location-map real" style={{ width: W, height: H }}>
      {tiles.map(([dx, dy]) => (
        <img key={`${dx}${dy}`} alt="" loading="lazy" draggable={false}
          src={`https://tile.openstreetmap.org/${z}/${((tx + dx) % n + n) % n}/${ty + dy}.png`}
          style={{ left: offX + (dx + 1) * 256, top: offY + (dy + 1) * 256 }} />
      ))}
      <MapPin className="bubble-location-pin" size={30} />
    </div>
  );
}

function SpecialModal({ kind, onClose, onSend }) {
  const [f, setF] = useState({ name: "", phone: "", lat: "", lng: "", address: "", link: "" });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const useMine = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => setF((v) => ({ ...v, lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6) })),
      () => setErr("Não consegui pegar sua localização. Libere a permissão do navegador ou cole um link do Google Maps.")
    );
  const fromLink = (e) => {
    const link = e.target.value;
    const m = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(link) || /[?&]q=(-?\d+\.\d+),\s*(-?\d+\.\d+)/.exec(link) || /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/.exec(link);
    setF((v) => ({ ...v, link, ...(m ? { lat: m[1], lng: m[2] } : { lat: "", lng: "" }) }));
    setErr(null);
    // Link curto do celular (maps.app.goo.gl) ou sem coordenadas: o servidor abre e descobre
    if (!m && /^https?:\/\/\S*(goo\.gl|google\.)/i.test(link.trim())) {
      api.get("/maps/resolve", { params: { url: link.trim() } })
        .then(({ data }) => setF((v) => (v.link === link ? { ...v, lat: String(data.lat), lng: String(data.lng), name: v.name || data.name || "" } : v)))
        .catch((er) => setErr(er.response?.data?.error || "Não consegui ler esse link."));
    }
  };
  // Enviar contato: só da agenda (Contatos)
  const [q, setQ] = useState("");
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState(null);
  useEffect(() => {
    if (kind !== "contact") return;
    const t = setTimeout(() => getContactsPage(q, 1).then((r) => setFound((r.items || []).slice(0, 30))).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [q, kind]);
  const submit = (e) => {
    e.preventDefault();
    if (kind === "contact") {
      if (!picked) return setErr("Escolha um contato da sua agenda.");
      const phone = String(picked.phone || "").replace(/\D/g, "");
      onSend({ type: "contact", name: picked.name || picked.pushName || phone, phone: phone.length <= 11 ? "55" + phone : phone });
    } else {
      if (!f.lat || !f.lng) return setErr("Use sua localização ou cole um link do Google Maps.");
      onSend({ type: "location", lat: Number(f.lat), lng: Number(f.lng), name: f.name || undefined, address: f.address || undefined });
    }
    onClose();
  };
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal lg-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-header"><h3>{kind === "contact" ? "Enviar contato" : "Enviar localização"}</h3><button type="button" className="icon-btn" onClick={onClose}><X size={16} /></button></div>
        {kind === "contact" ? (
          <>
            <label className="login-field"><span>Buscar na agenda</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou número" autoFocus /></label>
            <div style={{ maxHeight: 260, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4 }}>
              {found.map((c) => (
                <button type="button" key={c.id} className={`sched-item${picked?.id === c.id ? " active" : ""}`}
                  style={{ border: picked?.id === c.id ? "2px solid #0071e3" : "2px solid transparent", cursor: "pointer", textAlign: "left" }}
                  onClick={() => setPicked(c)}>
                  <strong>{c.name || c.pushName || "Sem nome"}</strong><span className="cv-muted">+{c.phone}</span>
                </button>
              ))}
              {!found.length && <span className="cv-muted">Nenhum contato encontrado. Cadastre em Contatos primeiro.</span>}
            </div>
          </>
        ) : (
          <>
            <button type="button" className="pill-btn" onClick={useMine}><LocateFixed size={14} /> Usar minha localização</button>
            <label className="login-field"><span>Ou cole o link do Google Maps / coordenadas</span><input value={f.link} onChange={fromLink} placeholder="https://maps.google.com/... ou -5.18, -37.34" /></label>
            {f.lat && f.lng && <div className="loc-preview"><LocationMap lat={f.lat} lng={f.lng} /><span className="cv-muted">{f.lat}, {f.lng}</span></div>}
            <label className="login-field"><span>Nome do local (opcional)</span><input value={f.name} onChange={set("name")} placeholder="Ex: Nossa loja" /></label>
            <label className="login-field"><span>Endereço (opcional)</span><input value={f.address} onChange={set("address")} /></label>
          </>
        )}
        {err && <div className="admin-feedback error">{err}</div>}
        <button className="connect-btn">Enviar</button>
      </form>
    </div>
  , document.body);
}

const DRAFTS = new Map();
const EMOJIS = "😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😜 🤪 🤗 🤭 🤔 🤨 😐 😶 🙄 😏 😬 😌 😴 😎 🤓 🥳 😕 😟 😮 😲 🥺 😢 😭 😱 😡 🤯 👍 👎 👏 🙌 🙏 🤝 💪 👋 ✌️ 🤞 👌 👉 👀 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 💯 ✅ ❌ ⚠️ 🔥 ⭐ ✨ 🎉 🎁 📌 📞 📲 💬 📄 📅 ⏰ 💰 💳 🚗 🏠 🏥 ☀️ 🌙 🌧️ ☕ 🍕 🎂".split(" ");

/** Biblioteca de respostas rápidas: as minhas e as da empresa, com busca. */
function QuickReplyLibrary({ list, currentUserId, onClose, onUse, onNew, onEdit, preview }) {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all");
  const term = q.trim().toLowerCase();
  const n = (k) => (list || []).filter((c) => (k === "all" ? true : c.scope === k)).length;
  const shown = (list || []).filter((c) => (tab === "all" || c.scope === tab) &&
    (!term || c.shortCode.toLowerCase().includes(term) || String(c.content || "").toLowerCase().includes(term)));
  return (
    <Sheet title="Mensagens rápidas" subtitle="Clique para colocar na mensagem. Atalho: digite / e o nome." onClose={onClose} width={820}>
      <div className="qrl">
        <div className="qrl-bar">
          <div className="pg-search qrl-search"><Search size={15} /><input placeholder="Buscar mensagem rápida" value={q} autoFocus onChange={(e) => setQ(e.target.value)} /></div>
          <button type="button" className="qrl-new" onClick={onNew}><Plus size={15} /> Criar mensagem rápida</button>
        </div>
        <div className="qrl-tabs">
          {[["all", "Todas"], ["team", "Equipe"], ["department", "Meu setor"], ["personal", "Minhas"]].map(([k, l]) => (
            <button type="button" key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}<em>{n(k)}</em></button>
          ))}
        </div>
        <div className="qrl-list">
          {!shown.length && <div className="qrl-empty">{list?.length ? "Nada encontrado." : "Nenhuma mensagem rápida ainda. Clique em Criar mensagem rápida."}</div>}
          {shown.map((c) => (
            <div key={c.id} className="qrl-card" onClick={() => onUse(c)}>
              <div className="qrl-txt">
                <div className="qrl-t"><b>/{c.shortCode}</b><em className={`qrt-vis ${c.scope}`}>{c.scope === "team" ? "Equipe" : c.scope === "department" ? "Setor" : "Minha"}</em></div>
                <p>{preview(c.content)}</p>
              </div>
              {(c.scope !== "personal" || c.ownerId === currentUserId) && (
                <button type="button" className="qrl-edit" title="Editar" onClick={(e) => { e.stopPropagation(); onEdit(c); }}><Pencil size={15} /></button>
              )}
              <span className="qrl-send" title="Usar esta mensagem"><Send size={17} /></span>
            </div>
          ))}
        </div>
      </div>
    </Sheet>
  );
}


export default function ChatWindow({
  loadingMessages,
  conversation,
  messages,
  hasMore = false,
  onReloadMessages,
  onLoadOlder,
  history = null,
  onLoadHistory,
  onRevealMessage,
  onSend,
  onSendMedia,
  onSendAudio,
  onReact,
  onSendSpecial,
  onDeleteMessage,
  onEditMessage,
  onForwardMessage,
  onAddNote,
  onDeleteNote,
  onRetry,
  onStartChat,
  onStickerSent,
  onDownloadMedia,
  conversations = [],
  onSetMode,
  onSetStatus,
  onSetPriority,
  onSetDepartment,
  onAssign,
  onToggleLabel,
  onTakeOver,
  onReturnToQueue,
  onMarkUnread,
  onTransfer,
  currentUserId,
  onBack,
  className = ""
}) {
  const isMuted = useMuted();
  const closed = pilotOn() && !!conversation && conversation.status === "resolved" && !conversation.isGroup; // encerrada: só escreve depois de reabrir
  const [noteMode, setNoteMode] = useState(false);
  useEffect(() => { setNoteMode(false); }, [conversation?.id]);
  const [text, setText] = useState(() => DRAFTS.get(conversation?.id) || "");
  // Rascunho por conversa: o que foi digitado fica na conversa certa ao trocar
  const draftConvRef = useRef(conversation?.id);
  useEffect(() => {
    if (draftConvRef.current === conversation?.id) return;
    draftConvRef.current = conversation?.id;
    setText(DRAFTS.get(conversation?.id) || "");
  }, [conversation?.id]);
  useEffect(() => {
    const id = draftConvRef.current;
    if (!id) return;
    if (text) DRAFTS.set(id, text); else DRAFTS.delete(id);
  }, [text]);
  // Dados do cliente só abrem quando o atendente clicar
  const [panelOpen, setPanelOpen] = useState(false);
  const [cannedResponses, setCannedResponses] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [team, setTeam] = useState([]);
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const cancelRecRef = useRef(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [newQr, setNewQr] = useState(null); // nova resposta rápida: { code, content }
  const [qrLib, setQrLib] = useState(false); // biblioteca de respostas rápidas
  const [pendingFile, setPendingFile] = useState(null);
  useEffect(() => { const t = inputRef.current; if (t && t.tagName === "TEXTAREA") { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 160) + "px"; } }, [text]);
  // Correção ortográfica enquanto digita (sugestões clicáveis acima do campo)
  const [spell, setSpell] = useState([]);
  useEffect(() => {
    const t0 = text;
    if (!t0 || t0.trim().length < 4 || t0.startsWith("/")) { setSpell([]); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch("https://api.languagetool.org/v2/check", {
          method: "POST", signal: ctrl.signal,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ text: t0, language: "pt-BR", enabledOnly: "false" })
        });
        const data = await r.json();
        setSpell((data.matches || [])
          .filter((m) => m.replacements?.length && /TYPOS|GRAMMAR|CASING|CONFUSED|TYPOGRAPHY/.test(m.rule?.category?.id || "") )
          .slice(0, 4)
          .map((m) => ({ offset: m.offset, length: m.length, wrong: t0.substr(m.offset, m.length), fix: m.replacements[0].value, base: t0 })));
      } catch {}
    }, 900);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [text]);
  const applySpell = (sp) => {
    if (text !== sp.base) return setSpell([]);
    handleTextChange(text.slice(0, sp.offset) + sp.fix + text.slice(sp.offset + sp.length));
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  // Começou a digitar no teclado com a conversa aberta → o texto vai direto para o campo
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (document.querySelector(".modal-backdrop, .modal-overlay")) return;
      const input = inputRef.current;
      if (!input || input.disabled) return;
      e.preventDefault();
      input.focus();
      handleTextChange((input.value || "") + e.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);
  // Negrito / itálico / riscado como no WhatsApp: envolve o texto selecionado com * _ ~
  const wrapSel = (mk) => {
    const el = inputRef.current;
    const st = el?.selectionStart ?? text.length, en = el?.selectionEnd ?? text.length;
    const sel = text.slice(st, en);
    // Tira espaços das pontas da seleção (o WhatsApp não formata "* texto *")
    const lead = sel.match(/^\s*/)[0], trail = sel.match(/\s*$/)[0];
    const core = sel.slice(lead.length, sel.length - trail.length);
    const next = core
      ? text.slice(0, st) + lead + mk + core + mk + trail + text.slice(en)
      : text.slice(0, st) + mk + mk + text.slice(en);
    handleTextChange(next);
    setTimeout(() => {
      if (!el) return; el.focus();
      if (core) { const a = st + lead.length + 1; el.setSelectionRange(a, a + core.length); }
      else el.setSelectionRange(st + 1, st + 1);
    }, 0);
  };
  const insertEmoji = (e) => {
    const el = inputRef.current;
    const pos = el?.selectionStart ?? text.length;
    handleTextChange(text.slice(0, pos) + e + text.slice(pos));
    setTimeout(() => { el?.focus(); el?.setSelectionRange(pos + e.length, pos + e.length); }, 0);
  };
  const [showTransfer, setShowTransfer] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [menuId, setMenuId] = useState(null);
  const [floatDay, setFloatDay] = useState(null); // data fixa no topo enquanto rola (uma só, como no WhatsApp)
  const floatTimer = useRef(null);
  const [replyTo, setReplyTo] = useState(null);
  const [forwarding, setForwarding] = useState(null);
  const [special, setSpecial] = useState(null); // "contact" | "location"
  const [cloudCh, setCloudCh] = useState(null);
  const [tplOpen, setTplOpen] = useState(false);
  useEffect(() => { setCloudCh(null); if (conversation?.id && conversation.platform === "whatsapp") waTemplates.convChannel(conversation.id).then((r) => setCloudCh(r?.channelId ? r : null)); }, [conversation?.id, messages?.length]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [chanStatus, setChanStatus] = useState("connected");
  const [showSchedule, setShowSchedule] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [clientTyping, setClientTyping] = useState(null); // null | "typing" | "recording"
  const typingSentAt = useRef(0);
  // Assinatura (*Nome:* no começo da mensagem): cada um liga e desliga; volta sozinha às 8h e às 13h (signature.js).
  const [signOn, setSignOn] = useState(() => isSignOn());
  useEffect(() => onSignChange(() => setSignOn(isSignOn())), []);
  const toggleSign = () => setSign(!signOn);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);

  useEffect(() => {
    getCannedResponses().then(setCannedResponses).catch(console.error);
    getDepartments().then(setDepartments).catch(console.error);
    getTeam().then(setTeam).catch(console.error);
  }, []);

  // Rola para o fim só quando chega mensagem nova (não ao carregar as antigas)
  const lastIdRef = useRef(null);
  const keepPos = useRef(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (keepPos.current != null) { el.scrollTop = el.scrollHeight - keepPos.current; keepPos.current = null; }
    const last = messages[messages.length - 1]?.id;
    if (last !== lastIdRef.current) { lastIdRef.current = last; el.scrollTop = el.scrollHeight; }
  }, [messages]);
  // Clique na resposta citada: vai até a mensagem original, buscando no histórico se ela ainda não estiver na tela.
  const [jumpId, setJumpId] = useState(null);
  const [jumpBusy, setJumpBusy] = useState(false);
  const convIdRef = useRef(null);
  convIdRef.current = conversation?.id;
  const goToMessage = async (id) => {
    if (!id) return notify("A mensagem original não está salva no Helora.");
    if (jumpBusy) return;
    if (document.getElementById(`msg-${id}`)) return setJumpId(id);
    const conv = conversation?.id;
    setJumpBusy(true);
    const found = await onLoadHistory?.(id);
    if (convIdRef.current !== conv) return;
    setJumpBusy(false);
    if (!found) return notify(found === null ? "Não foi possível buscar a mensagem. Tente de novo." : "A mensagem original não está no histórico desta conversa.", found === null ? "error" : undefined);
    onRevealMessage?.(id);
    setJumpId(id);
  };
  useEffect(() => { setJumpId(null); setJumpBusy(false); }, [conversation?.id]);
  useEffect(() => {
    const el = jumpId && document.getElementById(`msg-${jumpId}`);
    if (!el) return;
    setJumpId(null);
    keepPos.current = null;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("msg-flash"); void el.offsetWidth; el.classList.add("msg-flash");
    // As fotos do trecho recém-aberto empurram a tela enquanto carregam: acerta a posição mais uma vez
    setTimeout(() => { if (el.isConnected) el.scrollIntoView({ block: "center" }); }, 450);
    setTimeout(() => el.classList.remove("msg-flash"), 2400);
  }, [jumpId, messages]);
  const onListScroll = async (e) => {
    const el = e.currentTarget;
    // Data do trecho que está no topo da tela: o último separador que já passou do topo
    try {
      const top = el.getBoundingClientRect().top;
      let label = null;
      for (const sep of el.querySelectorAll(".msg-day-sep")) {
        if (sep.getBoundingClientRect().top - top <= 4) label = sep.textContent; else break;
      }
      setFloatDay(label);
      clearTimeout(floatTimer.current);
      floatTimer.current = setTimeout(() => setFloatDay(null), 1600);
    } catch {}
    if (!hasMore || !onLoadOlder || el.scrollTop > 120) return;
    keepPos.current = el.scrollHeight - el.scrollTop;
    const ok = await onLoadOlder();
    if (!ok) keepPos.current = null;
  };

  // Troca de conversa: limpa resposta/menu
  useEffect(() => {
    setReplyTo(null);
    setMenuId(null);
    setFloatDay(null);
  }, [conversation?.id]);

  // Fecha o menu da mensagem ao clicar fora
  useEffect(() => {
    if (!menuId) return;
    const close = (e) => !e.target.closest(".msg-menu") && !e.target.closest(".bubble") && setMenuId(null);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuId]);

  // WhatsApp do canal desconectado: bloqueia o campo de mensagem
  useEffect(() => {
    if (!conversation?.id || conversation.platform !== "whatsapp") {
      setChanStatus("connected");
      return;
    }
    let alive = true;
    const check = () =>
      getConversationChannelStatus(conversation.id)
        .then((r) => alive && setChanStatus(r.status || "disconnected"))
        .catch(() => {});
    check();
    const t = setInterval(check, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [conversation?.id, conversation?.platform]);

  // "Digitando…" do cliente (WhatsApp)
  useEffect(() => {
    setClientTyping(null);
    if (!conversation?.id || conversation.platform !== "whatsapp" || conversation.isGroup) return;
    let alive = true;
    const poll = () =>
      getPresenceApi(conversation.id)
        .then((p) => alive && setClientTyping(p.typing ? "typing" : p.recording ? "recording" : null))
        .catch(() => {});
    poll();
    const t = setInterval(poll, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [conversation?.id, conversation?.platform, conversation?.isGroup]);

  // Marcar pessoas no grupo: digite @ e escolha (ou @todos)
  const [members, setMembers] = useState(null);
  const picked = useRef(new Map()); // "@Nome" -> jid
  useEffect(() => { setMembers(null); picked.current = new Map(); }, [conversation?.id]);
  const mentionQuery = useMemo(() => {
    if (!conversation?.isGroup) return null;
    const m = /(?:^|\s)@([^\s@]{0,30})$/.exec(text);
    return m ? m[1].toLowerCase() : null;
  }, [text, conversation?.isGroup]);
  useEffect(() => {
    if (mentionQuery === null || members || !conversation?.id) return;
    getGroupMembersApi(conversation.id).then(setMembers).catch(() => setMembers([]));
  }, [mentionQuery, members, conversation?.id]);
  const mentionList = useMemo(() => {
    if (mentionQuery === null) return [];
    const nq = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const q = nq(mentionQuery);
    const all = [{ jid: "all", name: "todos", all: true }, ...(members || [])];
    return all.filter((m) => !q || nq(m.name).includes(q) || String(m.phone || "").includes(q)).slice(0, 30);
  }, [mentionQuery, members]);
  const pickMention = (m) => {
    const label = m.all ? "@todos" : `@${m.name || "+" + m.phone}`;
    picked.current.set(label, m.jid);
    handleTextChange(text.replace(/@([^\s@]{0,30})$/, label + " "));
    inputRef.current?.focus();
  };
  const buildMentions = (t) => {
    if (!conversation?.isGroup || !picked.current.size) return { text: t };
    let out = t; const jids = []; const names = [];
    for (const [label, jid] of picked.current) {
      if (!out.includes(label)) continue;
      if (jid === "all") { jids.push("all"); continue; }
      const tag = String(jid).split("@")[0].split(":")[0];
      out = out.split(label).join("@" + tag);
      jids.push(jid); names.push({ tag, name: label.slice(1) });
    }
    return jids.length ? { text: out, mentions: jids, mentionNames: names } : { text: t };
  };

  const cannedSuggestions = useMemo(() => {
    if (!text.startsWith("/") || text.length < 1) return [];
    const query = text.slice(1).toLowerCase();
    return cannedResponses.filter((c) => c.shortCode.toLowerCase().includes(query) || String(c.content || "").toLowerCase().includes(query)).slice(0, 40);
  }, [text, cannedResponses]);

  // Arrastar arquivo para a conversa (estado precisa ficar antes de qualquer retorno antecipado)
  const [dragOver, setDragOver] = useState(false);
  const moreFilesRef = useRef(null); // "Adicionar mais" na prévia de arquivos
  const [tplFill, setTplFill] = useState(null); // template com campos para preencher (antes do return antecipado)
  // Busca dentro da conversa (como no WhatsApp): destaca o termo e navega da mais recente para a mais antiga.
  const [findOpen, setFindOpen] = useState(false);
  const [findQ, setFindQ] = useState("");
  const [findIdx, setFindIdx] = useState(0);
  const normFind = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const findHits = React.useMemo(() => {
    const q = normFind(findQ.trim());
    if (!findOpen || q.length < 2) return [];
    // O que está na tela + o histórico buscado por trás, sem repetir
    const shown = new Set((messages || []).map((m) => m.id));
    const all = [...(history?.list || []).filter((m) => !shown.has(m.id)), ...(messages || [])];
    return all.filter((m) => (m.author !== "system" || (m.extra?.kind === "note" && !m.deletedAt)) && normFind(m.text).includes(q))
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).map((m) => m.id);
  }, [findOpen, findQ, messages, history]);
  const findReveal = useRef(null);
  const findTimer = useRef(null);
  const findBusy = !!hasMore && !history?.done && !history?.failed;
  const findOn = findOpen && findQ.trim().length > 1;
  useEffect(() => {
    if (!findOn || !hasMore) return;
    const t = setTimeout(() => onLoadHistory?.(), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findOn, conversation?.id]);
  const stepFind = (d) => setFindIdx((i) => (findHits.length ? (i + d + findHits.length) % findHits.length : 0));
  const closeFind = () => { setFindOpen(false); setFindQ(""); setFindIdx(0); };
  useEffect(() => { closeFind(); }, [conversation?.id]);
  useEffect(() => {
    const H = typeof CSS !== "undefined" && CSS.highlights;
    const root = listRef.current;
    if (H) { H.delete("helora-find"); H.delete("helora-find-cur"); }
    document.querySelectorAll(".find-cur").forEach((el) => el.classList.remove("find-cur"));
    const q = normFind(findQ.trim());
    if (!findOpen || q.length < 2 || !root) return;
    const curId = findHits[findIdx];
    const curEl = curId && document.getElementById(`msg-${curId}`);
    if (curEl) {
      curEl.classList.add("find-cur");
      const fresh = findReveal.current === curId;
      findReveal.current = null;
      keepPos.current = null;
      curEl.scrollIntoView({ block: "center", behavior: fresh ? "auto" : "smooth" });
      // Trecho recém-aberto: fotos e nova medida da lista podem empurrar a tela; centraliza mais uma vez
      clearTimeout(findTimer.current);
      findTimer.current = setTimeout(() => { if (curEl.isConnected && curEl.classList.contains("find-cur")) curEl.scrollIntoView({ block: "center" }); }, fresh ? 450 : 900);
    } else if (curId) { findReveal.current = curId; onRevealMessage?.(curId); return; } // está no histórico: traz para a tela e este efeito roda de novo
    if (!H || typeof Highlight === "undefined") return;
    const all = [], cur = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement?.closest(".bubble, .chat-note")) continue;
      const t = normFind(n.nodeValue);
      if (t.length !== n.nodeValue.length) continue;
      for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) {
        const r = new Range(); r.setStart(n, i); r.setEnd(n, i + q.length);
        (curEl && curEl.contains(n) ? cur : all).push(r);
      }
    }
    H.set("helora-find", new Highlight(...all));
    if (cur.length) H.set("helora-find-cur", new Highlight(...cur));
  }, [findOpen, findQ, findIdx, findHits]);
  const dragDepth = useRef(0);
  if (!conversation) {
    return (
      <div className={`main-area ${className}`}>
        <div className="cw-empty">
          <div className="cw-empty-art"><HeloraMascot size={92} /></div>
          <img src="/brand/helora-wordmark.png" alt="Helora" className="cw-empty-logo" />
          <h2>Suas conversas</h2>
          <p>Escolha uma conversa na lista ao lado para responder, ou comece uma nova pelo botão de nova conversa.</p>
        </div>
      </div>
    );
  }

  const offline = chanStatus !== "connected";

  const quotedOf = (m) => ({
    id: m.id,
    text: m.text || (m.mediaType ? "Anexo" : m.extra?.type === "contact" ? "Contato" : m.extra?.type === "location" ? "Localização" : ""),
    author: m.direction === "out" ? "Você" : conversation.name
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!text.trim() || offline) return;
    const mt = buildMentions(text.trim());
    onSend(mt.text, signOn, replyTo ? quotedOf(replyTo) : null, mt.mentions ? { mentions: mt.mentions, mentionNames: mt.mentionNames } : null);
    picked.current = new Map();
    setText("");
    typingSentAt.current = 0;
    setReplyTo(null);
  };

  const handleTextChange = (v) => {
    setText(v);
    if (conversation.platform !== "whatsapp" || conversation.isGroup) return;
    const now = Date.now();
    if (v && now - typingSentAt.current > 4000) {
      typingSentAt.current = now;
      sendTypingApi(conversation.id, true);
    } else if (!v && typingSentAt.current) {
      typingSentAt.current = 0;
      sendTypingApi(conversation.id, false);
    }
  };

  const sendSticker = async (payload) => {
    setShowStickers(false);
    try {
      await sendStickerApi(conversation.id, payload);
      onStickerSent?.();
    } catch (e) {
      alert(e.response?.data?.error || e.message);
    }
  };

  const handleAction = async (action, m, emoji) => {
    setMenuId(null);
    if (action === "react") return onReact(m.id, emoji);
    if (action === "reply") {
      if (closed) return notify("Conversa encerrada. Clique em Reabrir para responder.");
      setReplyTo(m);
      return inputRef.current?.focus();
    }
    if (action === "forward") return setForwarding(m);
    if (action === "copy") return navigator.clipboard?.writeText(m.text || "");
    if (action === "edit") {
      const sig = /^\*[^*\n]{1,60}:\*\n/.exec(m.text || "")?.[0] || "";
      const next = await askPrompt("Editar mensagem", (m.text || "").slice(sig.length), { okText: "Salvar edição", multiline: true });
      if (next != null && next.trim() && next.trim() !== (m.text || "").slice(sig.length).trim()) onEditMessage?.(m.id, next.trim());
      return;
    }
    if (action === "delete") {
      if (await askConfirm("Apagar esta mensagem para todos?")) onDeleteMessage?.(m.id);
    }
  };

  const applyCannedResponse = (canned) => {
    const base = fillVars(canned.content, conversation.name, conversation);
    const fields = [...new Set((base.match(/\{\{([^}]+)\}\}/g) || []).map((x) => x.slice(2, -2).trim()))];
    if (fields.length) {
      const first = String(conversation.name || "").split(/[\s|/]+/)[0] || "";
      const pre = {};
      for (const f of fields) if (/^(nome do cliente|nome|cliente)$/i.test(f)) pre[f] = first;
      setTplFill({ text: base, fields, values: pre, name: canned.shortCode, attachment: canned.attachment || null });
      return;
    }
    if (canned.attachment) return stageCannedFile(canned.attachment, base);
    setText(base);
    inputRef.current?.focus();
  };
  // Mensagem rápida com anexo: abre a prévia do arquivo com o texto como legenda, para conferir e enviar.
  const stageCannedFile = async (a, caption) => {
    try {
      const blob = await fetch(a.url).then((r) => { if (!r.ok) throw new Error(); return r.blob(); });
      const file = new File([blob], a.fileName || "arquivo", { type: a.contentType || blob.type || "application/octet-stream" });
      setText("");
      setPendingFile({ file, url: URL.createObjectURL(file), caption });
    } catch {
      setText(caption);
      notify("Não consegui carregar o anexo desta mensagem. O texto foi colocado; anexe o arquivo manualmente.");
    }
  };
  const finishTemplate = () => {
    let out = tplFill.text;
    for (const f of tplFill.fields) out = out.split(`{{${f}}}`).join(tplFill.values[f] || "");
    const a = tplFill.attachment, f = tplFill.file;
    setTplFill(null);
    if (f) { setText(""); return compressImage(f).then((file) => setPendingFile({ file, url: URL.createObjectURL(file), caption: out })); }
    if (a) return stageCannedFile(a, out);
    setText(out);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  // Vários arquivos de uma vez: o primeiro aparece na prévia (com a legenda) e os outros vão juntos, em sequência.
  const stageFiles = async (list) => {
    const raws = [...(list || [])].slice(0, 10);
    if (!raws.length || offline) return;
    if (closed) return notify("Conversa encerrada. Clique em Reabrir para enviar.");
    const files = await Promise.all(raws.map((r) => compressImage(r)));
    setPendingFile((cur) => {
      const add = files.map((f) => ({ file: f, url: URL.createObjectURL(f) }));
      if (cur) return { ...cur, more: [...(cur.more || []), ...add].slice(0, 9) };
      const [first, ...rest] = add;
      return { ...first, caption: "", more: rest };
    });
  };
  const handleFileChange = async (e) => {
    const list = [...(e.target.files || [])];
    e.target.value = "";
    await stageFiles(list);
  };
  const confirmPendingFile = async () => {
    const pf = pendingFile;
    if (!pf) return;
    setPendingFile(null);
    const q = replyTo ? quotedOf(replyTo) : null;
    setReplyTo(null);
    await onSendMedia(pf.file, pf.caption.trim() || undefined, q);
    URL.revokeObjectURL(pf.url);
    for (const x of pf.more || []) { await onSendMedia(x.file, undefined, null); URL.revokeObjectURL(x.url); }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => audioChunksRef.current.push(e.data);
      recorder.onstop = async () => {
        const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        stream.getTracks().forEach((t) => t.stop());
        if (cancelRecRef.current) { cancelRecRef.current = false; return; }
        await onSendAudio(blob);
      };
      cancelRecRef.current = false;
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecSecs(0);
      setRecording(true);
    } catch (err) {
      console.error("Não foi possível acessar o microfone:", err);
    }
  };

  const cancelRecording = () => {
    cancelRecRef.current = true;
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };
  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  // Arrastar arquivo para a conversa: abre a prévia de envio (igual ao clipe)
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  const dropHandlers = {
    onDragEnter: (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current++; setDragOver(true); },
    onDragOver: (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = offline ? "none" : "copy"; },
    onDragLeave: (e) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragOver(false); },
    onDrop: async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0; setDragOver(false);
      await stageFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className={`main-area ${className}`} {...dropHandlers}>
      {dragOver && <div className="chat-drop"><div><Paperclip size={22} /><b>Solte para enviar</b><span>{offline ? "Canal desconectado" : "O arquivo vai para esta conversa"}</span></div></div>}
      <div className="chat-header">
        <div className="chat-header-left">
          <button className="back-btn" onClick={onBack}>
            <ArrowLeft size={20} />
          </button>
          <button className="chat-who" onClick={() => setPanelOpen((v) => !v)} title="Abrir / fechar dados do cliente">
          <Avatar name={conversation.name} url={conversation.avatarUrl} size={40} zoomable group={conversation.isGroup} />
          <div>
            <div className="chat-header-name">{conversation.name}{(conversation.labels || []).slice(0, 3).map((l) => (
              <span key={l.id} className="cv-name-label head" style={{ "--tag": l.color }} title={l.title}>{l.title}</span>
            ))}{cloudCh && !cloudCh.windowOpen && <span className="wat-out">Fora da janela de 24h</span>}</div>
            <div className="chat-header-platform">
              {clientTyping && <span className="header-typing">{clientTyping === "recording" ? "gravando áudio…" : "digitando…"} · </span>}
              {conversation.isGroup && <><Users size={12} style={{ verticalAlign: -2 }} /> Grupo · </>}
              {conversation.platform === "whatsapp" && conversation.phone
                ? fmtPhone(conversation.phone)
                : PLATFORM_LABELS[conversation.platform]}
              {conversation.departmentName ? ` · ${conversation.departmentName}` : ""}
              {conversation.assignedAgentName ? ` · com ${conversation.assignedAgentName}` : " · pendente"}
              {conversation.code && <span className="att-code head" title="Código deste atendimento"> · #{conversation.code}</span>}
            </div>
          </div>
          </button>
        </div>

        <div className="chat-header-right">
          {conversation.status !== "resolved" && conversation.assignedAgentId !== currentUserId && (
            <button className="pill-btn primary" onClick={onTakeOver} title="Assumir este atendimento">
              <Hand size={15} /><span className="pb-lbl">Assumir</span>
            </button>
          )}
          {conversation.status !== "resolved" && (
            <button className="pill-btn" onClick={() => setShowTransfer(true)} title="Transferir para setor ou atendente">
              <ArrowRightLeft size={15} /><span className="pb-lbl">Transferir</span>
            </button>
          )}
          {conversation.status !== "resolved" && conversation.assignedAgentId && (
            <button className="cv-icon-btn" onClick={onReturnToQueue} title="Devolver para Pendentes">
              <Undo2 size={15} />
            </button>
          )}
          <button className="cv-icon-btn" onClick={() => setShowExport(true)} title="Exportar conversa (relatório para uso jurídico)">
            <FileDown size={15} />
          </button>
          <button className={`cv-icon-btn ${isMuted(conversation.id) ? "on" : ""}`} onClick={() => setMuted(conversation.id, !isMuted(conversation.id)).catch(() => {})} title={isMuted(conversation.id) ? `Reativar avisos ${conversation.isGroup ? "do grupo" : "da conversa"}` : `Silenciar ${conversation.isGroup ? "grupo" : "conversa"} (sem som e sem notificação)`}>
            {isMuted(conversation.id) ? <BellOff size={15} /> : <Bell size={15} />}
          </button>
          <button className="cv-icon-btn" onClick={onMarkUnread} title="Marcar como não lida">
            <MailOpen size={15} />
          </button>
          {conversation.status !== "resolved" ? (
            <button className="cv-icon-btn ok" onClick={() => onSetStatus("resolved")} title="Encerrar atendimento">
              <CheckCircle2 size={16} />
            </button>
          ) : (
            <button className="pill-btn" onClick={() => onSetStatus("open")} title="Reabrir atendimento">
              <RotateCcw size={15} /><span className="pb-lbl">Reabrir</span>
            </button>
          )}

          {!conversation.isGroup && <div className="mode-toggle">
            <button
              className={conversation.mode === "bot" ? "active" : ""}
              onClick={() => onSetMode("bot")}
              title="Bot responde"
            >
              <Bot size={14} className="mt-ico" /><span className="pb-lbl">Bot</span>
            </button>
            <button
              className={conversation.mode === "human" ? "active" : ""}
              onClick={() => onSetMode("human")}
              title="Atendente responde"
            >
              <Headset size={14} className="mt-ico" /><span className="pb-lbl">Atendente</span>
            </button>
          </div>}

          <button className={`icon-btn ${findOpen ? "active" : ""}`} title="Buscar na conversa" onClick={() => (findOpen ? closeFind() : setFindOpen(true))}>
            <Search size={16} />
          </button>
          <button
            className={`icon-btn ${panelOpen ? "active" : ""}`}
            title="Detalhes da conversa"
            onClick={() => setPanelOpen((v) => !v)}
          >
            <PanelRight size={16} />
          </button>
        </div>
      </div>

      {conversation.labels && conversation.labels.length > 3 && (
        <div className="chat-labels-row">
          {conversation.labels.map((l) => (
            <span key={l.id} className="label-chip" style={{ "--chip-color": l.color }}>
              {l.title}
            </span>
          ))}
        </div>
      )}

      {findOpen && (
        <div className="chat-find">
          <Search size={15} />
          <input autoFocus value={findQ} placeholder="Buscar mensagens nesta conversa" onChange={(e) => { setFindQ(e.target.value); setFindIdx(0); }}
            onKeyDown={(e) => { if (e.key === "Escape") closeFind(); if (e.key === "Enter") { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } }} />
          {findQ.trim() && <span className="chat-find-n">{findHits.length ? `${findIdx + 1} de ${findHits.length}` : findBusy ? "" : "Nenhuma"}</span>}
          {findOn && findBusy && <span className="chat-find-n chat-find-busy">Buscando no histórico…</span>}
          {findOn && history?.failed && !history.loading && <button type="button" className="chat-find-more" onClick={() => onLoadHistory?.()}>Buscar em mais antigas</button>}
          <button type="button" title="Mais antiga" disabled={findHits.length < 2} onClick={() => stepFind(1)}><ChevronUp size={16} /></button>
          <button type="button" title="Mais recente" disabled={findHits.length < 2} onClick={() => stepFind(-1)}><ChevronDown size={16} /></button>
          <button type="button" title="Fechar" onClick={closeFind}><X size={16} /></button>
        </div>
      )}

      <div className="chat-body">
        <div className="chat-column">
          {jumpBusy && <div className="msg-day-float"><span>Buscando a mensagem…</span></div>}
          {floatDay && !jumpBusy && <div className="msg-day-float"><span>{floatDay}</span></div>}
          <div className="message-list" ref={listRef} onScroll={onListScroll}>
            {hasMore && <div className="msg-older">Role para cima para ver mensagens anteriores</div>}
            {!hasMore && conversation.platform === "whatsapp" && <OlderFromWhatsApp conversationId={conversation.id} onLoaded={onReloadMessages} />}
            {conversation.isGroup && (GROUP_SENDERS.clear(), messages.forEach((x) => { const sd = x.extra?.sender; if (sd?.name) { const d = String(sd.id || "").split("@")[0].split(":")[0]; if (d) GROUP_SENDERS.set(d, sd.name); if (sd.phone) GROUP_SENDERS.set(sd.phone, sd.name); } }), null)}
            {loadingMessages && !messages.length && (
              <div className="msg-skeleton" aria-hidden="true">
                {["in w60", "out w45", "in w75", "out w55", "in w40"].map((c, i) => <div key={i} className={`msg-sk ${c}`} />)}
              </div>
            )}
            {messages.map((m, i) => {
              const day = dayKey(m.timestamp || m.createdAt);
              const prev = i > 0 ? dayKey(messages[i - 1].timestamp || messages[i - 1].createdAt) : null;
              return (
              <React.Fragment key={m.id}>
              {day && day !== prev && <div className="msg-day-sep"><span>{dayLabel(m.timestamp || m.createdAt)}</span></div>}
              <MessageBubble
                key={m.id}
                message={m}
                menuOpen={menuId === m.id}
                isGroup={conversation.isGroup}
                onDownload={onDownloadMedia}
                onToggleMenu={(id) => setMenuId((cur) => (cur === id ? null : id))}
                onAction={handleAction}
                onRetry={onRetry}
                onStartChat={onStartChat}
                onQuote={goToMessage}
                onDeleteNote={m.extra?.byId === currentUserId && !String(m.id).startsWith("tmp-") ? onDeleteNote : undefined}
                onButton={offline || closed ? null : (b, msg) => onSend(b.text, signOn, quotedOf(msg))}
              />
              </React.Fragment>
              );
            })}
            {clientTyping && (
              <div className="bubble-row in">
                <div className="bubble in typing-bubble" title={clientTyping === "recording" ? "gravando áudio…" : "digitando…"}>
                  <span className="typing-dots"><i /><i /><i /></span>
                </div>
              </div>
            )}
          </div>

          <div className="composer-wrap">
            {offline && (
              <Dock><div className="composer-offline">
                <WifiOff size={16} />
                <span>
                  {chanStatus === "connecting" ? "WhatsApp reconectando…" : "WhatsApp desconectado."} Não é possível enviar
                  mensagens até reconectar em <strong>Canais</strong>.
                </span>
              </div></Dock>
            )}
            {replyTo && !offline && (
              <div className="composer-reply">
                <Reply size={15} />
                <div>
                  <strong>{replyTo.direction === "out" ? "Respondendo você" : `Respondendo ${conversation.name}`}</strong>
                  <span><WaText text={quotedOf(replyTo).text} /></span>
                </div>
                <button type="button" className="icon-btn" onClick={() => setReplyTo(null)}><X size={14} /></button>
              </div>
            )}
            {/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/.test(text) && !/^\//.test(text) && (
              <div className="fmt-preview"><span>Como o cliente vai ver</span><p><WaText text={text} /></p></div>
            )}
            {mentionList.length > 0 && (
              <div className="canned-suggestions cs2 mention-pop">
                {mentionList.map((m) => (
                  <button type="button" key={m.jid} className="canned-suggestion-item" onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(m)}>
                    <span className="cs-main"><b>@{m.all ? "todos" : m.name || "Sem nome"}</b><span>{m.all ? "Avisa todos os participantes do grupo" : m.phone ? `+${m.phone}` : "Número oculto pelo WhatsApp"}</span></span>
                    {m.admin && <em className="qrt-vis team">Admin</em>}
                  </button>
                ))}
              </div>
            )}
            {(cannedSuggestions.length > 0 || /^\/\S+$/.test(text)) && (
              <div className="canned-suggestions cs2">
                {cannedSuggestions.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className="canned-suggestion-item"
                    onClick={() => applyCannedResponse(c)}
                  >
                    <span className="cs-main"><b>/{c.shortCode}</b><span>{fillVars(c.content, conversation.name, conversation)}</span></span>
                    <em className={`qrt-vis ${c.scope || (c.personal ? "personal" : "team")}`}>{c.scope === "department" ? "Setor" : c.personal ? "Minha" : "Equipe"}</em>
                  </button>
                ))}
                <button type="button" className="canned-suggestion-item" onClick={() => setNewQr({ shortCode: /^\/\S+$/.test(text) ? text.slice(1) : "", content: "", scope: "team" })}>
                  <span className="canned-shortcode"><Plus size={13} /> Nova</span>
                  <span className="canned-preview">{/^\/\S+$/.test(text) && !cannedSuggestions.length ? `Criar a resposta rápida /${text.slice(1)}` : "Criar uma resposta rápida"}</span>
                </button>
              </div>
            )}
            {qrLib && !newQr && (
              <QuickReplyLibrary
                list={cannedResponses}
                currentUserId={currentUserId}
                preview={(t) => fillVars(t, conversation.name, conversation)}
                onClose={() => setQrLib(false)}
                onUse={(c) => { applyCannedResponse(c); setQrLib(false); }}
                onNew={() => setNewQr({ shortCode: "", content: /^\/\S*$/.test(text) ? "" : text, scope: "team" })}
                onEdit={(c) => setNewQr(c)}
              />
            )}
            {newQr && (
              <QuickReplyEditor
                initial={newQr}
                onClose={() => setNewQr(null)}
                onSaved={(saved) => {
                  setCannedResponses((l) => [...l.filter((x) => x.id !== saved.id), saved].sort((a, b) => a.shortCode.localeCompare(b.shortCode)));
                  if (!newQr.id && /^\/\S*$/.test(text)) setText(fillVars(saved.content, conversation.name, conversation));
                  setNewQr(null);
                }}
              />
            )}
            {tplFill && (
              <Sheet title={`Template /${tplFill.name}`} subtitle="Preencha os campos e confira a mensagem antes de enviar." onClose={() => setTplFill(null)} width={560}
                footer={<><Button variant="secondary" onClick={() => setTplFill(null)}>Cancelar</Button><Button onClick={finishTemplate}>{tplFill.file ? "Continuar" : "Colocar na mensagem"}</Button></>}>
                <Group>
                  {tplFill.fields.map((f, i) => (
                    <Row key={f} label={f}>
                      <input autoFocus={i === 0} value={tplFill.values[f] || ""} placeholder={f}
                        onChange={(e) => setTplFill({ ...tplFill, values: { ...tplFill.values, [f]: e.target.value } })}
                        onKeyDown={(e) => { if (e.key === "Enter" && i === tplFill.fields.length - 1) finishTemplate(); }} />
                    </Row>
                  ))}
                </Group>
                <input id="tpl-file" type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setTplFill((t) => ({ ...t, file: f })); }} />
                {tplFill.file ? (
                  <div className="qre-att" style={{ marginTop: 12 }}><Paperclip size={15} /><b>{tplFill.file.name}</b>
                    <button type="button" className="qre-att-x" title="Tirar anexo" onClick={() => setTplFill((t) => ({ ...t, file: null }))}><X size={14} /></button></div>
                ) : (
                  <button type="button" className="qre-att-add" style={{ marginTop: 12 }} onClick={() => document.getElementById("tpl-file")?.click()}><Paperclip size={15} /> Anexar arquivo</button>
                )}
                <div className="tpl-preview">{tplFill.fields.reduce((t, f) => t.split(`{{${f}}}`).join(tplFill.values[f] || `[${f}]`), tplFill.text)}</div>
              </Sheet>
            )}
            {pendingFile && createPortal(
              <div className="modal-backdrop" onClick={() => setPendingFile(null)}>
                <div className="modal lg-modal media-preview" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-header"><h3>{pendingFile.more?.length ? `Enviar ${pendingFile.more.length + 1} arquivos` : "Enviar arquivo"}</h3><button type="button" className="icon-btn" onClick={() => setPendingFile(null)}><X size={16} /></button></div>
                  <div className="media-preview-body">
                    {pendingFile.file.type.startsWith("image/") ? <img src={pendingFile.url} alt="" />
                      : pendingFile.file.type.startsWith("video/") ? <video src={pendingFile.url} controls />
                      : pendingFile.file.type.startsWith("audio/") ? <audio src={pendingFile.url} controls />
                      : <div className="media-preview-doc"><FileText size={40} /><strong>{pendingFile.file.name}</strong><span className="cv-muted">{(pendingFile.file.size / 1024 / 1024).toFixed(2)} MB</span></div>}
                  </div>
                  <div className="mp-files">
                    {[{ file: pendingFile.file, main: true }, ...(pendingFile.more || [])].map((x, i) => (
                      <span key={i} className="qre-att mp-file"><FileText size={14} /><b>{x.file.name}</b>
                        {!x.main && <button type="button" className="qre-att-x" title="Tirar" onClick={() => setPendingFile((p) => ({ ...p, more: p.more.filter((_, j) => j !== i - 1) }))}><X size={13} /></button>}
                      </span>
                    ))}
                    {(pendingFile.more || []).length < 9 && <button type="button" className="qre-att-add" onClick={() => moreFilesRef.current?.click()}><Plus size={14} /> Adicionar mais</button>}
                    <input type="file" multiple hidden ref={moreFilesRef} onChange={(e) => { const l = [...(e.target.files || [])]; e.target.value = ""; stageFiles(l); }} />
                  </div>
                  {!pendingFile.file.type.startsWith("audio/") && (
                    <textarea className="response" rows={2} autoFocus placeholder={pendingFile.more?.length ? "Legenda do primeiro arquivo (opcional)" : "Legenda (opcional). Shift+Enter pula linha"} value={pendingFile.caption}
                      onChange={(e) => setPendingFile((p) => ({ ...p, caption: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); confirmPendingFile(); } }} />
                  )}
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
                    <button type="button" className="pill-btn" onClick={() => setPendingFile(null)}>Cancelar</button>
                    <button type="button" className="connect-btn" style={{ width: "auto", padding: "0 22px" }} onClick={confirmPendingFile}><Send size={15} /> Enviar</button>
                  </div>
                </div>
              </div>, document.body
            )}
            {spell.length > 0 && text === spell[0].base && (
              <div className="spell-bar">
                <span className="spell-label">Correção:</span>
                {spell.map((sp, i) => (
                  <button type="button" key={i} onClick={() => applySpell(sp)} title="Clique para corrigir">
                    <s>{sp.wrong}</s> → <strong>{sp.fix}</strong>
                  </button>
                ))}
                {spell.length > 1 && (
                  <button type="button" className="spell-all" onClick={() => {
                    let t = text;
                    [...spell].sort((a, b) => b.offset - a.offset).forEach((sp) => { t = t.slice(0, sp.offset) + sp.fix + t.slice(sp.offset + sp.length); });
                    handleTextChange(t);
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }}>Corrigir tudo</button>
                )}
              </div>
            )}
            {noteMode ? (
              <NoteComposer onSave={onAddNote} onClose={() => setNoteMode(false)} />
            ) : closed ? (
              <div className="closed-bar">
                <span>Conversa encerrada. Reabra para voltar a falar com o cliente.</span>
                <div>
                  <button type="button" className="pill-btn" onClick={() => setNoteMode(true)}><StickyNote size={15} /> Nota interna</button>
                  {conversation.platform === "whatsapp" && <button type="button" className="pill-btn" onClick={() => setShowSchedule(true)}><CalendarClock size={15} /> Agendar mensagem</button>}
                  <button type="button" className="pill-btn primary" onClick={() => onSetStatus("open")}><RotateCcw size={15} /> Reabrir</button>
                </div>
              </div>
            ) : cloudCh && !cloudCh.windowOpen ? (
              <button type="button" className="wat-window" onClick={() => setTplOpen(true)}>
                
                <span><b>Para continuar o atendimento, envie um template.</b><small>O cliente não respondeu nas últimas 24h. Clique para escolher.</small></span>
                <span className="wat-window-go">›</span>
              </button>
            ) : (
            <form className={`composer ${offline ? "disabled" : ""}`} onSubmit={handleSubmit}>
              <input type="file" multiple ref={fileInputRef} onChange={handleFileChange} style={{ display: "none" }} />
              <div className="attach-wrap">
                <button
                  type="button"
                  className="composer-icon-btn"
                  title="Mais opções"
                  disabled={offline}
                  onClick={() => setAttachOpen((v) => !v)}
                >
                  <span className="desk-only"><MoreHorizontal size={19} /></span>
                  <span className="mob-only"><Plus size={20} /></span>
                </button>
                {showStickers && (
                  <StickerPicker onClose={() => setShowStickers(false)} onPick={(url) => sendSticker({ url })} onUpload={(file) => sendSticker({ file })} />
                )}
                {emojiOpen && (
                  <div className="emoji-picker mob-only" onMouseLeave={() => setEmojiOpen(false)}>
                    {EMOJIS.map((e) => <button type="button" key={e} onClick={() => { insertEmoji(e); setEmojiOpen(false); }}>{e}</button>)}
                  </div>
                )}
                {attachOpen && (
                  <div className="attach-menu" onMouseLeave={() => setAttachOpen(false)}>
                    <button type="button" onClick={() => { setAttachOpen(false); fileInputRef.current?.click(); }}><FileText size={16} /> Foto, vídeo ou arquivo</button>
                    <button type="button" className="mob-only" onClick={() => { setAttachOpen(false); startRecording(); }}><Mic size={16} /> Gravar áudio</button>
                    <button type="button" className="mob-only" onClick={() => { setAttachOpen(false); setEmojiOpen(true); }}><Smile size={16} /> Emojis</button>
                    <button type="button" className="mob-only" onClick={() => { setAttachOpen(false); toggleSign(); }}><PenLine size={16} /> Assinatura: {signOn ? "ligada" : "desligada"}</button>
                    <button type="button" className="mob-only" onClick={() => { setAttachOpen(false); setNoteMode(true); }}><StickyNote size={16} /> Nota interna</button>
                    {conversation.platform === "whatsapp" && (
                      <>
                        <button type="button" onClick={() => { setAttachOpen(false); setSpecial("contact"); }}><UserRound size={16} /> Contato</button>
                        <button type="button" onClick={() => { setAttachOpen(false); setSpecial("location"); }}><MapPin size={16} /> Localização</button>
                        {cloudCh && <button type="button" onClick={() => { setAttachOpen(false); setTplOpen(true); }}><Forward size={16} /> Template</button>}
                        {!conversation.isGroup || true ? (
                          <button type="button" onClick={() => { setAttachOpen(false); setShowStickers(true); }}><Sticker size={16} /> Figurinha</button>
                        ) : null}
                        <button type="button" onClick={() => { setAttachOpen(false); setShowSchedule(true); }}><CalendarClock size={16} /> Agendar mensagem</button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`composer-icon-btn sign-btn desk-only ${signOn ? "on" : ""}`}
                title={signOn ? "Assinatura ligada: o cliente vê seu nome. Clique para desligar" : "Assinatura desligada. Clique para ligar"}
                onClick={toggleSign}
              >
                <PenLine size={17} />
              </button>
              <button type="button" className="composer-icon-btn desk-only" title="Nota interna: só a equipe vê" disabled={recording} onClick={() => setNoteMode(true)}>
                <StickyNote size={17} />
              </button>

              <div className="attach-wrap desk-only">
                <button type="button" className="composer-icon-btn" title="Emojis" disabled={offline || recording} onClick={() => setEmojiOpen((v) => !v)}>
                  <Smile size={18} />
                </button>
                <button type="button" className="composer-icon-btn" title="Respostas rápidas" disabled={recording}
                  onClick={() => setQrLib(true)}>
                  <Zap size={17} />
                </button>
                {emojiOpen && (
                  <div className="emoji-picker" onMouseLeave={() => setEmojiOpen(false)}>
                    {EMOJIS.map((e) => <button type="button" key={e} onClick={() => insertEmoji(e)}>{e}</button>)}
                  </div>
                )}
              </div>

              {recording ? (
                <div className="rec-bar">
                  <span className="rec-dot" /> Gravando áudio… <strong>{String(Math.floor(recSecs / 60)).padStart(2, "0")}:{String(recSecs % 60).padStart(2, "0")}</strong>
                  <button type="button" className="rec-cancel" title="Descartar áudio" onClick={cancelRecording}><Trash size={15} /> Descartar</button>
                </div>
              ) : (
              <textarea
                ref={inputRef}
                rows={1}
                className="composer-text"
                placeholder={offline ? "WhatsApp desconectado" : window.innerWidth < 700 ? "Mensagem" : "Mensagem  ·  / para respostas prontas"}
                value={text}
                onKeyDown={(e) => {
                  const mod = e.ctrlKey || e.metaKey;
                  if (mod && !e.shiftKey && (e.key === "b" || e.key === "B")) { e.preventDefault(); wrapSel("*"); return; }
                  if (mod && !e.shiftKey && (e.key === "i" || e.key === "I")) { e.preventDefault(); wrapSel("_"); return; }
                  if (mod && e.shiftKey && (e.key === "x" || e.key === "X")) { e.preventDefault(); wrapSel("~"); return; }
                  if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && mentionList.length) { e.preventDefault(); pickMention(mentionList[0]); return; }
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
                }}
                onInput={(e) => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 160) + "px"; }}
                onPaste={async (e) => {
                  const it = [...(e.clipboardData?.items || [])].find((x) => x.kind === "file");
                  if (!it || offline) return;
                  e.preventDefault();
                  const f = it.getAsFile(); if (!f) return;
                  const named = f.name && f.name !== "image.png" ? f : new File([f], `print-${Date.now()}.${(f.type.split("/")[1] || "png")}`, { type: f.type });
                  const file = f.type.startsWith("image/") ? await compressImage(named) : named;
                  setPendingFile({ file, url: URL.createObjectURL(file), caption: text });
                  if (text) handleTextChange("");
                }}
                disabled={offline}
                spellCheck
                lang="pt-BR"
                autoCorrect="on"
                autoCapitalize="sentences"
                autoComplete="on"
                onChange={(e) => handleTextChange(e.target.value)}
              />
              )}

              <button
                type="button"
                className={`composer-icon-btn ${recording ? "recording" : "desk-only"}`}
                disabled={offline}
                title={recording ? "Enviar áudio" : "Gravar áudio"}
                onClick={recording ? stopRecording : startRecording}
              >
                {recording ? <Send size={16} /> : <Mic size={18} />}
              </button>

              <button type="submit" className="composer-send" disabled={!text.trim() || offline} title="Enviar">
                <Send size={17} />
              </button>
            </form>
            )}
          </div>
        </div>

        {panelOpen && (
          <ClientPanel
            conversation={conversation}
            departments={departments}
            team={team}
            onSetPriority={onSetPriority}
            onToggleLabel={onToggleLabel}
            onSetDepartment={onSetDepartment}
            onAssign={onAssign}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>

      {forwarding && (
        <ForwardModal
          message={forwarding}
          conversations={conversations.filter((c) => c.id !== conversation.id)}
          onClose={() => setForwarding(null)}
          onSend={onForwardMessage}
        />
      )}
      {showSchedule && <ScheduleModal conversation={conversation} initialText={text} defaultSign={signOn} onClose={() => setShowSchedule(false)} />}
      {tplOpen && cloudCh && <SendTemplateSheet conversation={conversation} channelId={cloudCh.channelId} onClose={() => setTplOpen(false)} onSent={() => onReloadMessages?.()} />}
      {special && <SpecialModal kind={special} onClose={() => setSpecial(null)} onSend={onSendSpecial} />}

      {showExport && <ExportConversationModal conversation={conversation} onClose={() => setShowExport(false)} />}
      {showTransfer && (
        <TransferModal
          conversation={conversation}
          departments={departments}
          team={team}
          onClose={() => setShowTransfer(false)}
          onTransfer={onTransfer}
        />
      )}
    </div>
  );
}

/** Busca no WhatsApp mensagens mais antigas desta conversa (até 90 dias). */
function OlderFromWhatsApp({ conversationId, onLoaded }) {
  const [st, setSt] = useState("idle");
  useEffect(() => setSt("idle"), [conversationId]);
  const go = async () => {
    setSt("busy");
    try {
      const { loadOlderFromWhatsApp } = await import("../api.js");
      const r = await loadOlderFromWhatsApp(conversationId);
      if (r.reason === "limit") { setSt("limit"); return; }
      setTimeout(() => { onLoaded?.(); setSt("idle"); }, 6000);
    } catch (e) { setSt("err"); alert(e?.response?.data?.error || e.message); }
  };
  if (st === "limit") return <div className="msg-older">Histórico carregado até 90 dias atrás.</div>;
  return (
    <div className="msg-older">
      <button className="pill-btn" disabled={st === "busy"} onClick={go}>{st === "busy" ? "Buscando no WhatsApp…" : "Buscar mensagens antigas no WhatsApp"}</button>
    </div>
  );
}
