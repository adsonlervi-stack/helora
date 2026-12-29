import { askConfirm, notify } from "../dialogs.js";
import React, { useEffect, useMemo, useState } from "react";
import { loadQuickReplies } from "./QuickReplies.jsx";
import { Clock3, X, Search, Phone, CalendarClock, Cake } from "lucide-react";
import {
  getScheduledMessages,
  createScheduledMessageApi,
  cancelScheduledMessageApi,
  retryScheduledMessageApi,
  getConversations,
  getContacts,
  startConversationApi,
  crm
} from "../api.js";


function formatDateTime(iso) {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

// Data/hora mínima pro input datetime-local: agora + 2 minutos, formatada
// no formato que o input espera (sem timezone, "YYYY-MM-DDTHH:mm").
function minDateTimeLocal() {
  const d = new Date(Date.now() + 2 * 60 * 1000);
  d.setSeconds(0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const norm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const digits = (x) => String(x || "").replace(/\D/g, "");
/** Número digitado → formato do WhatsApp (com 55 se faltar o DDI). */
const toPhone = (x) => { let d = digits(x); if (d.length === 10 || d.length === 11) d = "55" + d; return d.length >= 12 && d.length <= 13 ? d : ""; };
const fmtPhone = (d) => { d = digits(d); return d.length >= 12 ? `+${d.slice(0, 2)} (${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}` : d; };
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

export default function ScheduledMessagesTab() {
  const [items, setItems] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [picked, setPicked] = useState([]); // { key, name, phone, conversationId }
  const [q, setQ] = useState("");
  const [text, setText] = useState("");
  const [sendAt, setSendAt] = useState(minDateTimeLocal());
  const [feedback, setFeedback] = useState(null);
  const [sending, setSending] = useState(false);
  const [canned, setCanned] = useState([]);
  const [bday, setBday] = useState(null);
  const [view, setView] = useState("pending");

  const load = () => getScheduledMessages().then(setItems).catch(console.error);
  useEffect(() => {
    load();
    getConversations().then(setConversations).catch(console.error);
    loadQuickReplies().then(setCanned);
  }, []);
  // contatos da agenda (inclui quem ainda não tem conversa aberta)
  useEffect(() => {
    if (q.trim().length < 2) { setContacts([]); return; }
    const t = setTimeout(() => getContacts(q.trim()).then((l) => setContacts(Array.isArray(l) ? l : l?.items || [])).catch(() => setContacts([])), 250);
    return () => clearTimeout(t);
  }, [q]);

  const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "";
  const fillName = (t, n) => String(t).replace(/\{nome\}/g, firstName(n)).replace(/\{nome_completo\}/g, n || "");

  // Resultados da busca: conversas + contatos, sem acento e por número (ignora espaços, traços e parênteses)
  const results = useMemo(() => {
    const t = norm(q.trim()), d = digits(q);
    if (!t) return [];
    const out = [], seen = new Set();
    const add = (r) => { const k = digits(r.phone).slice(-8) || r.key; if (seen.has(k)) return; seen.add(k); out.push(r); };
    for (const c of conversations) {
      if (c.isGroup) continue;
      const hay = norm(c.name), ph = digits(c.phone);
      if (hay.includes(t) || (d.length >= 4 && ph.includes(d.replace(/^55/, "")))) add({ key: `c:${c.id}`, name: c.name || "Sem nome", phone: ph, conversationId: c.id });
    }
    for (const c of contacts) add({ key: `p:${digits(c.phone)}`, name: c.name || c.pushName || "Sem nome", phone: digits(c.phone) });
    const typed = toPhone(q);
    if (typed && !out.some((r) => digits(r.phone).endsWith(typed.slice(-8)))) out.unshift({ key: `n:${typed}`, name: fmtPhone(typed), phone: typed, isNumber: true });
    return out.slice(0, 12);
  }, [q, conversations, contacts]);

  const pick = (r) => { if (!picked.some((x) => x.key === r.key)) setPicked((l) => [...l, r]); setQ(""); };
  const unpick = (k) => setPicked((l) => l.filter((x) => x.key !== k));

  const handleCreate = async (e) => {
    e.preventDefault();
    setFeedback(null);
    if (!picked.length) return setFeedback({ type: "error", text: "Escolha pelo menos um destinatário: busque pelo nome ou digite o número com DDD." });
    if (!text.trim()) return setFeedback({ type: "error", text: "Escreva a mensagem." });
    if (new Date(sendAt) < new Date()) return setFeedback({ type: "error", text: "Escolha uma data e hora no futuro." });
    setSending(true);
    const fails = [];
    let ok = 0;
    for (const r of picked) {
      try {
        let convId = r.conversationId;
        // número sem conversa: abre a conversa (sem enviar nada agora) para poder agendar
        if (!convId) convId = (await startConversationApi({ phone: r.phone, name: r.isNumber ? "" : r.name, text: "" }))?.id;
        await createScheduledMessageApi({ conversationId: convId, text: fillName(text.trim(), r.isNumber ? "" : r.name), sendAt: new Date(sendAt).toISOString() });
        ok++;
      } catch (err) { fails.push(`${r.name}: ${err?.response?.data?.error || err.message}`); }
    }
    setSending(false);
    if (ok) { setPicked((l) => l.filter((r) => fails.some((f) => f.startsWith(r.name + ":")))); setText(""); setSendAt(minDateTimeLocal()); load(); getConversations().then(setConversations).catch(() => {}); }
    setFeedback({ type: fails.length ? (ok ? "warn" : "error") : "success", text: `${ok ? `${ok} mensagem(ns) agendada(s) para ${formatDateTime(new Date(sendAt).toISOString())}.` : ""}${fails.length ? ` Não deu para agendar: ${fails.join(" · ")}` : ""}`.trim() });
  };

  // Aniversariantes do mês: busca no CRM um campo de data de nascimento e agenda no dia, às 9h
  const loadBirthdays = async (month) => {
    setBday({ month, loading: true, list: [] });
    try {
      const [pipes, leads] = await Promise.all([crm.pipelines(), crm.leads({ include: "all", light: "1" })]);
      const fieldIds = new Set(pipes.flatMap((p) => (p.fields || []).filter((f) => f.type === "date" && /nasc|anivers/i.test(f.label)).map((f) => f.id)));
      const seen = new Set(), list = [];
      for (const l of leads) {
        const k = Object.keys(l.custom || {}).find((id) => fieldIds.has(id) && l.custom[id]);
        if (!k || !l.phone) continue;
        const d = String(l.custom[k]).slice(0, 10);
        if (Number(d.slice(5, 7)) !== month || seen.has(l.phone)) continue;
        seen.add(l.phone);
        list.push({ id: l.id, name: l.name, phone: l.phone, day: Number(d.slice(8, 10)), on: true });
      }
      list.sort((a, b) => a.day - b.day);
      setBday({ month, list, fieldsFound: fieldIds.size });
    } catch (e) { setBday({ month, list: [], error: e?.response?.data?.error || e.message }); }
  };
  const scheduleBirthdays = async () => {
    if (!text.trim()) return setFeedback({ type: "error", text: "Escreva a mensagem de parabéns no campo Mensagem (use {nome} para o primeiro nome)." });
    setSending(true); setFeedback(null);
    const year = new Date().getFullYear();
    let ok = 0, fail = 0;
    for (const p of bday.list.filter((x) => x.on)) {
      try {
        const when = new Date(year, bday.month - 1, p.day, 9, 0, 0);
        if (when < new Date()) { fail++; continue; }
        const r = await crm.openLeadConversation(p.id);
        await createScheduledMessageApi({ conversationId: r.conversationId, text: fillName(text.trim(), p.name), sendAt: when.toISOString() });
        ok++;
      } catch { fail++; }
    }
    setSending(false);
    setFeedback({ type: ok ? "success" : "error", text: `${ok} parabéns agendado(s)${fail ? `, ${fail} não agendado(s) (data já passou ou sem WhatsApp)` : ""}.` });
    load();
  };

  const handleRetry = async (m) => {
    if (!(await askConfirm(`Enviar agora para ${m.conversationName || "o cliente"}?`, { okText: "Enviar" }))) return;
    try { await retryScheduledMessageApi(m.id); load(); setTimeout(load, 25000); }
    catch (e) { notify(e.response?.data?.error || e.message, "error"); }
  };
  const handleCancel = async (id) => { await cancelScheduledMessageApi(id); load(); };
  const counts = { pending: 0, sent: 0, failed: 0, canceled: 0 };
  items.forEach((m) => { counts[m.status] = (counts[m.status] || 0) + 1; });
  const shown = items.filter((m) => m.status === view).sort((a, b) => view === "pending" ? new Date(a.sendAt) - new Date(b.sendAt) : new Date(b.sendAt) - new Date(a.sendAt));
  const preview = text.trim() ? fillName(text.trim(), picked.length === 1 && !picked[0].isNumber ? picked[0].name : "Maria") : "";

  return (
    <div className="sch2">
      <p className="sch2-intro">Escreva uma mensagem e escolha o dia e a hora. O Helora envia sozinho pelo WhatsApp, mesmo que ninguém esteja no sistema. Serve para parabéns, lembretes, retornos e avisos.</p>
      <div className="sch2-grid">
        <div className="sch2-col">
          <form className="card sch2-card" onSubmit={handleCreate}>
            <div className="sch2-h"><CalendarClock size={18} /> Agendar mensagem</div>

            <div className="sch2-field">
              <span>Para quem</span>
              {picked.length > 0 && (
                <div className="sch2-chips">
                  {picked.map((r) => <span key={r.key} className="sch2-chip">{r.name}{!r.isNumber && r.phone ? <small>{fmtPhone(r.phone)}</small> : null}<button type="button" onClick={() => unpick(r.key)} aria-label="Remover"><X size={12} /></button></span>)}
                </div>
              )}
              <div className="sch2-search">
                <Search size={15} />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do cliente ou número com DDD" />
              </div>
              {q.trim() && (
                <div className="sch2-results">
                  {results.map((r) => (
                    <button type="button" key={r.key} onClick={() => pick(r)}>
                      {r.isNumber ? <><Phone size={14} /> <span>Usar o número <b>{fmtPhone(r.phone)}</b><small>Não precisa ter conversa aberta</small></span></> : <span><b>{r.name}</b><small>{r.phone ? fmtPhone(r.phone) : "Sem número"}{r.conversationId ? "" : " · contato da agenda"}</small></span>}
                    </button>
                  ))}
                  {!results.length && <div className="sch2-none">Ninguém encontrado. Digite o número com DDD (ex.: 84 99999-8888) para agendar mesmo sem conversa.</div>}
                </div>
              )}
            </div>

            {canned.length > 0 && (
              <label className="sch2-field">
                <span>Usar uma resposta pronta</span>
                <select value="" onChange={(e) => { const m = canned.find((x) => x.id === e.target.value); if (m) setText(m.text); }}>
                  <option value="">Escolher…</option>
                  {canned.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                </select>
              </label>
            )}

            <label className="sch2-field">
              <span>Mensagem</span>
              <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex.: Parabéns pelo seu dia, {nome}! A equipe deseja muitas viagens incríveis." />
              <small className="sch2-hint">Use {"{nome}"} para o primeiro nome do cliente.</small>
            </label>
            {preview && <div className="sch2-preview"><span>Como o cliente vai receber</span><p>{preview}</p></div>}

            <label className="sch2-field">
              <span>Enviar em</span>
              <input type="datetime-local" value={sendAt} min={minDateTimeLocal()} onChange={(e) => setSendAt(e.target.value)} />
            </label>

            {feedback && <div className={`admin-feedback ${feedback.type === "warn" ? "error" : feedback.type}`}>{feedback.text}</div>}
            <button type="submit" className="sch2-btn" disabled={sending}>{sending ? "Agendando…" : picked.length > 1 ? `Agendar para ${picked.length} pessoas` : "Agendar"}</button>
          </form>

          <div className="card sch2-card">
            <div className="sch2-h"><Cake size={18} /> Aniversariantes do mês</div>
            <p className="sch2-sub">Agenda a mensagem acima para cada aniversariante, no dia do aniversário, às 9h. Usa o campo de data de nascimento dos clientes no CRM.</p>
            <div className="sch-bd-bar">
              <select value={bday?.month || ""} onChange={(e) => e.target.value && loadBirthdays(Number(e.target.value))}>
                <option value="">Escolher o mês…</option>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
              {bday?.list?.some((x) => x.on) && <button type="button" className="sch2-btn sm" disabled={sending} onClick={scheduleBirthdays}>{sending ? "Agendando…" : `Agendar ${bday.list.filter((x) => x.on).length} parabéns`}</button>}
            </div>
            {bday?.loading && <div className="cv-muted">Procurando…</div>}
            {bday?.error && <div className="admin-feedback error">{bday.error}</div>}
            {bday && !bday.loading && bday.fieldsFound === 0 && <div className="cv-muted">Nenhum funil do CRM tem um campo de data com "nascimento" ou "aniversário" no nome. Crie esse campo no funil para usar.</div>}
            {bday && !bday.loading && bday.fieldsFound > 0 && !bday.list.length && <div className="cv-muted">Nenhum aniversariante neste mês.</div>}
            <div className="sch-pick">
              {(bday?.list || []).map((p, i) => (
                <label key={p.id} className={p.on ? "on" : ""}>
                  <input type="checkbox" checked={p.on} onChange={(e) => setBday((b) => ({ ...b, list: b.list.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) }))} />
                  <b>{String(p.day).padStart(2, "0")}</b> {p.name}
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="card sch2-card sch2-list">
          <div className="sch2-tabs">
            {[["pending", "Agendadas"], ["sent", "Enviadas"], ["failed", "Com falha"], ["canceled", "Canceladas"]].map(([k, l]) => (
              <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}{counts[k] ? <em>{counts[k]}</em> : null}</button>
            ))}
          </div>
          {shown.map((m) => (
            <div className="sch2-item" key={m.id}>
              <div className="sch2-when"><Clock3 size={14} /> {formatDateTime(m.sendAt)}</div>
              <strong>{m.conversationName || "Conversa removida"}</strong>
              <p>{m.text?.startsWith("::nota::") ? `Lembrete (nota interna): ${m.text.slice(8)}` : m.text}</p>
              {m.status === "failed" && (
                <div className="sch2-fail">
                  {m.error && <small className="sch2-err">{/^connection closed$/i.test(m.error) ? "O WhatsApp do canal estava desconectado." : m.error}</small>}
                  {m.conversationName && <button className="sch2-retry" onClick={() => handleRetry(m)}>Enviar agora</button>}
                </div>
              )}
              {m.status === "pending" && <button className="sch2-cancel" onClick={() => handleCancel(m.id)}>Cancelar</button>}
            </div>
          ))}
          {!shown.length && <div className="sch2-none">{view === "pending" ? "Nenhuma mensagem agendada." : "Nada por aqui."}</div>}
        </div>
      </div>
    </div>
  );
}
