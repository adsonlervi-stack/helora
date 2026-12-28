import React, { useEffect, useRef, useState } from "react";
import { Search, Paperclip, X, FileText, Check, MessageSquarePlus, ArrowLeft, ArrowRight, Send, CalendarClock } from "lucide-react";
import { askConfirm } from "../dialogs.js";
import { api, getContacts, startConversationApi, createScheduledMessageApi, getDepartments, getChannels } from "../api.js";
import { TemplateChooser, fillVars } from "./WaTemplates.jsx";
import { waTemplates } from "../api.js";
import Avatar from "./Avatar.jsx";

const fmtPhone = (d) => {
  const s = String(d || "");
  if (s.startsWith("55") && s.length >= 12) {
    const rest = s.slice(4);
    return `+55 (${s.slice(2, 4)}) ${rest.slice(0, rest.length - 4)}-${rest.slice(-4)}`;
  }
  return s ? `+${s}` : "";
};
/** Nome "de verdade": ignora nomes que são só pontos/símbolos (ex.: "+55•••••04"). */
const realName = (c) => {
  const n = String(c.name || c.pushName || "").trim();
  return n.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 2 ? n : "";
};

// DDI com bandeira (o número fica separado, sem precisar digitar o 55)
const DDIS = [
  ["55", "🇧🇷", "Brasil"], ["351", "🇵🇹", "Portugal"], ["1", "🇺🇸", "EUA / Canadá"], ["54", "🇦🇷", "Argentina"],
  ["595", "🇵🇾", "Paraguai"], ["598", "🇺🇾", "Uruguai"], ["56", "🇨🇱", "Chile"], ["57", "🇨🇴", "Colômbia"],
  ["51", "🇵🇪", "Peru"], ["591", "🇧🇴", "Bolívia"], ["52", "🇲🇽", "México"], ["34", "🇪🇸", "Espanha"],
  ["39", "🇮🇹", "Itália"], ["44", "🇬🇧", "Reino Unido"], ["49", "🇩🇪", "Alemanha"], ["33", "🇫🇷", "França"],
  ["244", "🇦🇴", "Angola"], ["258", "🇲🇿", "Moçambique"]
];
const splitPhone = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  const hit = [...DDIS].sort((a, b) => b[0].length - a[0].length).find(([c]) => d.startsWith(c) && d.length > c.length + 6);
  return hit ? [hit[0], d.slice(hit[0].length)] : ["55", d.startsWith("55") ? d.slice(2) : d];
};
const maskLocal = (ddi, d) => {
  if (ddi !== "55") return d;
  if (d.length <= 2) return d ? `(${d}` : "";
  const a = d.slice(0, 2), r = d.slice(2, 11);
  if (r.length <= 4) return `(${a}) ${r}`;
  const cut = r.length === 9 ? 5 : 4;
  return `(${a}) ${r.slice(0, cut)}-${r.slice(cut)}`;
};

/** Iniciar atendimento: escolhe um contato (ou digita o número). Mensagem e anexos são opcionais. */
export default function NewConversationModal({ onClose, onStarted, initialContact }) {
  const [search, setSearch] = useState("");
  const [contacts, setContacts] = useState([]);
  const [[ddi, local], setParts] = useState(() => splitPhone(initialContact?.phone || ""));
  const phone = `${ddi}${local}`;
  const setPhone = (p) => setParts(splitPhone(p));
  const [name, setName] = useState(initialContact ? realName(initialContact) : "");
  const [text, setText] = useState(initialContact?.text || "");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [away, setAway] = useState(false); // some da tela e termina em segundo plano; volta preenchida se der erro
  const [error, setError] = useState(null);
  const fileRef = useRef(null);
  const [departments, setDepartments] = useState([]);
  const [departmentId, setDepartmentId] = useState("");
  const [chans, setChans] = useState([]);
  const [channelId, setChannelId] = useState("");
  const [tplV, setTplV] = useState(null);
  useEffect(() => { getChannels().then((l) => { const w = l.filter((c) => c.platform === "whatsapp"); setChans(w); if (w.length === 1) setChannelId(w[0].id); }).catch(() => {}); }, []);
  const isCloud = chans.find((c) => c.id === channelId)?.provider === "cloud";
  // Proteção do número: em aquecimento, mostra quanto ainda pode iniciar conversa nova hoje
  const [guard, setGuard] = useState(null);
  useEffect(() => {
    setGuard(null);
    if (!channelId || isCloud) return;
    api.get(`/channels/${channelId}/guard`).then((r) => setGuard(r.data)).catch(() => {});
  }, [channelId, isCloud]);
  useEffect(() => { getDepartments().then((l) => { setDepartments(l); if (l.length === 1) setDepartmentId(l[0].id); }).catch(() => {}); }, []);

  useEffect(() => {
    const t = setTimeout(() => getContacts(search).then((l) => setContacts(l.slice(0, 30))).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [search]);

  const pick = (c) => {
    setPhone(c.phone);
    setName(realName(c));
  };

  // Se o cliente já está com outro atendente, pergunta se quer assumir
  const startOrAsk = async (body) => {
    try {
      return await startConversationApi(body);
    } catch (err) {
      const d = err.response?.data;
      if (err.response?.status !== 409 || d?.code !== "assigned") throw err;
      const take = await askConfirm(`Este atendimento já está com ${d.agentName}. Deseja assumir?`, { title: "Cliente em atendimento", okText: "Assumir atendimento", cancelText: "Só abrir a conversa" });
      if (!take) { onStarted({ id: d.conversationId }); return null; }
      return await startConversationApi({ ...body, takeOver: true });
    }
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    setAway(true);
    try {
      const who = { name, phone };
      const template = isCloud && tplV ? { name: tplV.tpl.name, language: tplV.tpl.language, vars: fillVars(tplV.map, who, tplV.headerMedia && { ...tplV.headerMedia, kind: tplV.kind }) } : undefined;
      if (isCloud && !template) throw new Error("Escolha o template para iniciar a conversa.");
      const conv = await startOrAsk({ phone, name, text: "", departmentId, channelId: channelId || undefined, template });
      if (!conv) { setBusy(false); return; }
      if (template) waTemplates.saveMap(tplV.key, tplV.map).catch(() => {});
      // A conversa abre já; a mensagem e os anexos saem dela, com o reloginho até confirmar.
      onStarted(conv, isCloud ? {} : { text: text.trim(), files });
      return;
    } catch (err) {
      setAway(false);
      setError(err.response?.data?.error || err.message);
    }
    setBusy(false);
  };
  const [step, setStep] = useState(1);
  // Enviar agora ou agendar a primeira mensagem
  const [mode, setMode] = useState("now");
  const pad = (n) => String(n).padStart(2, "0");
  const toLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const [when, setWhen] = useState(() => toLocal(new Date(Date.now() + 3600e3)));
  const whenDate = new Date(when);
  const whenOk = whenDate.getTime() > Date.now();
  const quick = (() => {
    const at = (days, h) => { const x = new Date(); x.setDate(x.getDate() + days); x.setHours(h, 0, 0, 0); return x; };
    return [["Em 1 hora", new Date(Date.now() + 3600e3)], ["Amanhã, 9h", at(1, 9)], ["Amanhã, 14h", at(1, 14)]];
  })();
  const schedule = async () => {
    setBusy(true); setError(null);
    try {
      if (!text.trim() && !files.length) throw new Error("Escreva a mensagem que vai ser agendada.");
      if (!whenOk) throw new Error("Escolha um horário no futuro.");
      const conv = await startOrAsk({ phone, name, text: "", departmentId, channelId: channelId || undefined });
      if (!conv) { setBusy(false); return; }
      await createScheduledMessageApi({ conversationId: conv.id, text: text.trim(), sendAt: whenDate.toISOString(), sign: false, recurrence: "none" }, files[0] || null);
      onClose();
    } catch (err) { setError(err.response?.data?.error || err.message); }
    setBusy(false);
  };
  const canNext = channelId && local.length >= 8 && !(departments.length > 0 && !departmentId);
  const label = isCloud ? "Escolher template" : text.trim() || files.length ? "Iniciar e enviar" : "Abrir conversa";
  const chan = chans.find((c) => c.id === channelId);

  if (away) return null;
  return (
    <div className="nc-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`nc-modal ${step === 2 ? "wide" : ""}`} role="dialog" aria-label="Nova conversa">
        {step === 1 ? (
          <div className="nc-head">
            <span className="nc-ico"><MessageSquarePlus size={18} /></span>
            <div><b>Nova conversa</b><small>Escolha um contato ou digite o número</small></div>
            <button type="button" className="nc-x" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
          </div>
        ) : (
          <div className="nc-head">
            <button type="button" className="nc-back" onClick={() => setStep(1)}><ArrowLeft size={15} /> Voltar</button>
            <div><b>Escolha o template</b><small>Para <strong>{name || fmtPhone(phone)}</strong> · {chan?.name} (API oficial)</small></div>
            <span className="nc-step">Passo 2 de 2</span>
            <button type="button" className="nc-x" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
          </div>
        )}

        {step === 1 ? (
          <div className="nc-body">
            <div className="nc-left">
              <div className="nc-search"><Search size={15} /><input placeholder="Buscar nos contatos" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus /></div>
              <div className="nc-k">{search ? "Resultados" : "Contatos"}</div>
              <div className="nc-list">
                {contacts.map((c) => {
                  const n = realName(c);
                  return (
                    <button key={c.id} type="button" className={`nc-row ${phone === c.phone ? "on" : ""}`} onClick={() => pick(c)}>
                      <Avatar name={n || "?"} size={34} />
                      <span><strong>{n || fmtPhone(c.phone)}</strong><small>{n ? fmtPhone(c.phone) : "Sem nome salvo"}</small></span>
                      {phone === c.phone && <Check size={15} />}
                    </button>
                  );
                })}
                {contacts.length === 0 && <div className="nc-empty">Nenhum contato encontrado. Digite o número ao lado.</div>}
              </div>
            </div>
            <div className="nc-right">
              <div className="nc-two">
                <label className="nc-f nc-phone"><span>WhatsApp <i>*</i></span>
                  <div className="nc-phone-row">
                    <select value={ddi} onChange={(e) => setParts([e.target.value, local])} aria-label="DDI do país">
                      {DDIS.map(([c, f, n]) => <option key={c} value={c}>{f} +{c} {n}</option>)}
                    </select>
                    <input value={maskLocal(ddi, local)} onChange={(e) => setParts([ddi, e.target.value.replace(/\D/g, "").slice(0, 13)])} inputMode="numeric" placeholder={ddi === "55" ? "(84) 99999-8888" : "Número com DDD"} />
                  </div>
                </label>
                <label className="nc-f"><span>Nome</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Opcional" /></label>
              </div>
              <div className="nc-two">
                {departments.length > 0 && (
                  <label className="nc-f"><span>Setor <i>*</i></span>
                    <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                      <option value="">Escolha o setor</option>
                      {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                )}
                <label className="nc-f"><span>Enviar por <i>*</i></span>
                  <select value={channelId} onChange={(e) => { setChannelId(e.target.value); setTplV(null); }}>
                    <option value="">Escolha o número…</option>
                    {chans.map((c) => <option key={c.id} value={c.id}>{c.name}{c.provider === "cloud" ? " · API oficial" : " · QR Code"}</option>)}
                  </select>
                </label>
              </div>
              {!isCloud && guard?.warmup && (
                guard.humanColdLimit === 0
                  ? <div className="nc-warm bad">Este número acabou de ser conectado: em alguns minutos já pode iniciar conversa. Por enquanto ele só responde quem chamar.</div>
                  : <div className={`nc-warm ${guard.humanColdToday >= guard.humanColdLimit ? "bad" : ""}`}>Número em aquecimento (dia {guard.ageDays + 1} de 21): hoje {guard.humanColdToday} de {guard.humanColdLimit} conversas novas. Contatos que já falaram com este número não contam.</div>
              )}
              {isCloud ? (
                <div className="nc-note">Este número é da API oficial: a conversa começa com um template aprovado. No próximo passo você escolhe e vê como o cliente vai receber.</div>
              ) : (
                <>
                  <label className="nc-f"><span>Primeira mensagem <em>(opcional)</em></span>
                    <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Olá! Aqui é da ..." />
                  </label>
                  {files.map((f, i) => (
                    <div key={i} className="nc-file"><FileText size={15} /><span>{f.name}</span><button type="button" onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}><X size={14} /></button></div>
                  ))}
                  <button type="button" className="nc-attach" onClick={() => fileRef.current?.click()}><Paperclip size={14} /> Anexar arquivo</button>
                  <div className="nc-mode">
                    <button type="button" className={mode === "now" ? "on" : ""} onClick={() => setMode("now")}><Send size={14} /> Enviar agora</button>
                    <button type="button" className={mode === "later" ? "on" : ""} onClick={() => setMode("later")}><CalendarClock size={14} /> Agendar</button>
                  </div>
                  {mode === "later" && (
                    <div className="nc-sched">
                      <div className="nc-sched-chips">
                        {quick.map(([l, d]) => <button type="button" key={l} className={toLocal(d) === when ? "on" : ""} onClick={() => setWhen(toLocal(d))}>{l}</button>)}
                        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
                      </div>
                      <small className={whenOk ? "" : "bad"}>{whenOk ? `A mensagem sai ${whenDate.toLocaleString("pt-BR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).toLowerCase()}.` : "Escolha um horário no futuro."}{files.length > 1 ? " No agendamento vai só o primeiro anexo." : ""}</small>
                    </div>
                  )}
                  <input ref={fileRef} type="file" multiple style={{ display: "none" }} onChange={(e) => { const l = [...(e.target.files || [])]; e.target.value = ""; setFiles((c) => [...c, ...l].slice(0, 10)); }} />
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="nc-tpl"><TemplateChooser wide channelId={channelId} who={{ name, phone }} value={tplV} onChange={setTplV} /></div>
        )}

        {error && <div className="admin-feedback error" style={{ margin: "0 22px 12px" }}>{error}</div>}
        <div className="nc-foot">
          <button type="button" className="nc-btn" onClick={onClose}>Cancelar</button>
          {step === 1 && isCloud
            ? <button type="button" className="nc-btn p" disabled={!canNext} onClick={() => setStep(2)}>{label} <ArrowRight size={15} /></button>
            : !isCloud && mode === "later"
              ? <button type="button" className="nc-btn p" disabled={busy || !canNext || !whenOk || (!text.trim() && !files.length)} onClick={schedule}><CalendarClock size={15} /> {busy ? "Agendando…" : "Agendar mensagem"}</button>
              : <button type="button" className="nc-btn p" disabled={busy || !canNext || (isCloud && !tplV)} onClick={submit}><Send size={15} /> {busy ? "Abrindo…" : isCloud ? "Enviar template" : label}</button>}
        </div>
      </div>
    </div>
  );
}
