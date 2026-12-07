// Mensagens de ausência por atendente e por setor + presença (online/ausente).
import React, { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { api, getTeam, getDepartments } from "../api.js";
import { Switch, Sheet } from "./ui.jsx";
import BusinessHoursEditor, { DEFAULT_HOURS } from "./BusinessHoursEditor.jsx";
import { notify } from "../dialogs.js";

export const presenceApi = {
  ping: (idleMs) => api.post("/presence", { idleMs }).catch(() => {}),
  offline: () => api.post("/presence", { offline: true }).catch(() => {}),
  online: () => api.get("/presence").then((r) => r.data.online || []).catch(() => [])
};

/** Mantém a presença do usuário: ping a cada minuto com quanto tempo está sem mexer. */
export function usePresence(enabled) {
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    const act = () => { last = Date.now(); };
    const evs = ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "wheel"];
    evs.forEach((e) => window.addEventListener(e, act, { passive: true }));
    const tick = () => presenceApi.ping(Date.now() - last);
    tick();
    const id = setInterval(tick, 60000);
    const bye = () => { try { navigator.sendBeacon && presenceApi.offline(); } catch {} };
    window.addEventListener("pagehide", bye);
    return () => { clearInterval(id); evs.forEach((e) => window.removeEventListener(e, act)); window.removeEventListener("pagehide", bye); };
  }, [enabled]);
}

export function OnlineDot({ on, size = 9 }) {
  return <span title={on ? "Online" : "Ausente"} style={{ display: "inline-block", width: size, height: size, borderRadius: "50%", background: on ? "#34c759" : "#c7c7cc", flex: "none" }} />;
}

const DEF = "Olá! No momento estou ausente, mas já já retorno e continuo o seu atendimento. 🙂";

/** Horário + mensagem de ausência de um atendente (kind="users") ou setor (kind="departments"). */
export function AwayForm({ kind, id, onSaved }) {
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get("/away-messages").then((r) => setV(r.data?.[kind]?.[id] || { enabled: false, text: "", hours: null })).catch(() => setV({ enabled: false, text: "" })); }, [kind, id]);
  if (!v) return <div className="away-form muted">Carregando…</div>;
  const save = async () => {
    setBusy(true);
    try { await api.put("/away-messages", { [kind]: { [id]: v } }); notify("Horário e ausência salvos.", "success"); onSaved?.(); }
    catch (e) { notify(e?.response?.data?.error || "Erro ao salvar", "error"); }
    setBusy(false);
  };
  return (
    <div className="away-form">
      {kind === "users" && (
        <div className="away-line"><div><b>Ficar ausente depois de</b><small>Tempo sem mexer no Helora (mouse ou teclado) para aparecer como ausente.</small></div>
          <select className="away-select" value={v.idleMinutes || 15} onChange={(e) => setV({ ...v, idleMinutes: Number(e.target.value) })}>
            {[5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutos` : `${m / 60} hora${m > 60 ? "s" : ""}`}</option>)}
          </select></div>
      )}
      <div className="away-line"><div><b>Mensagem de ausência</b><small>{kind === "users" ? `Vai para o cliente quando esta pessoa está fora do horário dela ou ${v.idleMinutes || 15} min sem mexer no Helora.` : kind === "channels" ? "Vai para quem escrever para este número fora do horário abaixo. Vale só para este canal; sem horário aqui, vale o horário da empresa." : "Vai quando a conversa está no setor, sem atendente, e ninguém do setor está disponível."}</small></div><Switch checked={!!v.enabled} onChange={(x) => setV({ ...v, enabled: x })} /></div>
      {v.enabled && <>
        <div className="away-versions">
          <small className="muted">Escreva até 3 versões. O Helora sorteia uma a cada envio, para o WhatsApp não ver sempre o mesmo texto como spam.</small>
          <textarea rows={2} value={v.text || ""} placeholder={`Versão 1 — ${DEF}`} onChange={(e) => setV({ ...v, text: e.target.value })} />
          {[0, 1].map((i) => <textarea key={i} rows={2} value={(v.texts || [])[i] || ""} placeholder={`Versão ${i + 2} (opcional)`} onChange={(e) => { const t = [...(v.texts || ["", ""])]; t[i] = e.target.value; setV({ ...v, texts: t }); }} />)}
        </div>
        <div className="away-sub">Horário de atendimento {kind === "users" ? "dele(a)" : kind === "channels" ? "deste número" : "do setor"}</div>
        <BusinessHoursEditor value={v.hours || { ...DEFAULT_HOURS, enabled: false }} onChange={(h) => setV({ ...v, hours: h })} enableLabel={kind === "channels" ? "Usar horário próprio neste número" : "Definir horário próprio (fora dele, conta como ausente)"} hideMessage />
        <small className="muted">Para o WhatsApp não bloquear o número: cada cliente recebe no máximo uma mensagem automática a cada 12 horas, nunca repetida em sequência, e nada é enviado se a equipe falou com ele nas últimas 12 horas.</small>
      </>}
      <div><button className="connect-btn" disabled={busy} onClick={save}>Salvar</button></div>
    </div>
  );
}

/** Botão que abre o horário/ausência numa janela. */
export function AwayButton({ kind, id, name, label = "Ausência" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="resolve-btn team-edit-btn" onClick={() => setOpen(true)} title="Horário e mensagem de ausência"><Clock size={13} style={{ marginRight: 5, verticalAlign: -2 }} />{label}</button>
      {open && <Sheet title="Horário e ausência" subtitle={name} onClose={() => setOpen(false)} width={640}><AwayForm kind={kind} id={id} onSaved={() => setOpen(false)} /></Sheet>}
    </>
  );
}


/** Horário especial: fechar canais num período fora do normal (ex.: hoje a partir das 12h). */
export function SpecialHoursButton({ channels }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ch2-special-btn" onClick={() => setOpen(true)}><Clock size={15} /> Horário especial</button>
      {open && <Sheet title="Horário especial" subtitle="Feche um ou mais números por um período fora do normal. Nesse período o fluxo não roda: o cliente recebe só a mensagem de ausência." onClose={() => setOpen(false)} width={680}><SpecialHours channels={channels} /></Sheet>}
    </>
  );
}

const toLocal = (d) => { const x = new Date(d); const p = (n) => String(n).padStart(2, "0"); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };
const fmtWhen = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const SP_TEXTS = [
  "Olá! Hoje estamos com horário especial e já encerramos o atendimento. Retornamos no próximo dia útil.",
  "Oi! Nosso atendimento está fechado hoje em horário especial. Assim que voltarmos, respondemos você por aqui.",
  "Olá, tudo bem? Hoje encerramos mais cedo. Sua mensagem ficou registrada e retornamos no próximo horário de atendimento."
];

/** Aba de Configurações › Horário especial. */
export function SpecialHoursTab() {
  const [channels, setChannels] = useState(null);
  useEffect(() => { api.get("/channels").then((r) => setChannels(r.data || [])).catch(() => setChannels([])); }, []);
  return (
    <div className="card sp-card">
      <p className="sp-desc">Feche um ou mais canais por um período fora do normal (ex.: hoje a partir das 12h, feriado, confraternização). Nesse período o fluxo não roda: o cliente recebe só a mensagem de ausência, uma das 3 versões.</p>
      {channels ? <SpecialHours channels={channels} /> : <div className="muted">Carregando…</div>}
    </div>
  );
}

function SpecialHours({ channels }) {
  const [list, setList] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.get("/away-messages").then((r) => setList(r.data?.specials || [])).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const persist = async (next) => {
    setBusy(true);
    try { const r = await api.put("/away-messages", { specials: next }); setList(r.data?.specials || next); notify("Horário especial salvo.", "success"); setForm(null); }
    catch (e) { notify(e?.response?.data?.error || "Erro ao salvar", "error"); }
    setBusy(false);
  };
  const startNew = (from, to, name) => setForm({ id: "", name: name || "", from: toLocal(from), to: toLocal(to), channels: channels.map((c) => c.id), texts: [...SP_TEXTS] });
  const today = (h) => { const a = new Date(); a.setHours(h, 0, 0, 0); const b = new Date(); b.setHours(23, 59, 0, 0); return [a < new Date() ? new Date() : a, b]; };
  const save = () => {
    if (!form.from || !form.to || new Date(form.to) <= new Date(form.from)) return notify("Informe o início e o fim (o fim depois do início).", "error");
    if (!form.channels.length) return notify("Marque pelo menos um canal.", "error");
    const item = { ...form, from: new Date(form.from).toISOString(), to: new Date(form.to).toISOString() };
    persist(form.id ? list.map((x) => (x.id === form.id ? item : x)) : [...list, item]);
  };
  if (!list) return <div className="away-form muted">Carregando…</div>;
  const now = Date.now();
  const sorted = [...list].sort((a, b) => new Date(a.from) - new Date(b.from));
  const nameOf = (id) => channels.find((c) => c.id === id)?.name || "Canal removido";

  if (form) return (
    <div className="sp-form">
      <label className="sp-f"><span>Nome (para você se achar)</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Confraternização, feriado municipal" /></label>
      <div className="sp-row">
        <label className="sp-f"><span>Fechado a partir de</span><input type="datetime-local" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
        <label className="sp-f"><span>Até</span><input type="datetime-local" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
      </div>
      <div className="sp-f"><span>Canais fechados <button type="button" className="sp-link" onClick={() => setForm({ ...form, channels: form.channels.length === channels.length ? [] : channels.map((c) => c.id) })}>{form.channels.length === channels.length ? "Desmarcar todos" : "Marcar todos"}</button></span>
        <div className="sp-chs">{channels.map((c) => (
          <label key={c.id} className={form.channels.includes(c.id) ? "on" : ""}><input type="checkbox" checked={form.channels.includes(c.id)} onChange={(e) => setForm({ ...form, channels: e.target.checked ? [...form.channels, c.id] : form.channels.filter((x) => x !== c.id) })} />{c.name}<small>{c.platform === "whatsapp" ? "WhatsApp" : c.platform === "instagram" ? "Instagram" : c.platform === "messenger" ? "Facebook" : c.platform}</small></label>
        ))}</div>
      </div>
      <div className="sp-f"><span>Mensagem de ausência — 3 versões</span>
        <small className="muted">O Helora sorteia uma a cada cliente, para o WhatsApp não ver sempre o mesmo texto. Cada cliente recebe no máximo uma.</small>
        {[0, 1, 2].map((i) => <textarea key={i} rows={2} value={form.texts[i] || ""} placeholder={`Versão ${i + 1}`} onChange={(e) => { const t = [...form.texts]; t[i] = e.target.value; setForm({ ...form, texts: t }); }} />)}
      </div>
      <div className="sp-actions"><button className="ag-ghost" onClick={() => setForm(null)}>Voltar</button><button className="connect-btn" disabled={busy} onClick={save}>{busy ? "Salvando…" : "Salvar horário especial"}</button></div>
    </div>
  );

  return (
    <div className="sp-list">
      <div className="sp-quick">
        <span>Fechar hoje a partir de:</span>
        {[12, 14, 16, 18].map((h) => <button key={h} onClick={() => { const [a, b] = today(h); startNew(a, b, `Fechado hoje às ${h}h`); }}>{h}h</button>)}
        <button onClick={() => { const a = new Date(); a.setDate(a.getDate() + 1); a.setHours(0, 0, 0, 0); const b = new Date(a); b.setHours(23, 59, 0, 0); startNew(a, b, "Fechado amanhã"); }}>Amanhã inteiro</button>
        <button className="sp-new" onClick={() => { const a = new Date(); const b = new Date(); b.setHours(23, 59, 0, 0); startNew(a, b); }}>Outro período</button>
      </div>
      {!sorted.length && <div className="muted sp-empty">Nenhum horário especial marcado.</div>}
      {sorted.map((x) => {
        const live = new Date(x.from).getTime() <= now && now < new Date(x.to).getTime(), past = new Date(x.to).getTime() <= now;
        return (
          <div key={x.id} className={`sp-item ${live ? "live" : past ? "past" : ""}`}>
            <div className="sp-item-h"><b>{x.name || "Horário especial"}</b><em>{live ? "Em vigor agora" : past ? "Encerrado" : "Agendado"}</em></div>
            <div className="sp-when">{fmtWhen(x.from)} até {fmtWhen(x.to)}</div>
            <div className="sp-chips">{(x.channels.length ? x.channels : channels.map((c) => c.id)).map((id) => <span key={id}>{nameOf(id)}</span>)}</div>
            <div className="sp-item-a">
              {!past && <button onClick={() => setForm({ ...x, from: toLocal(x.from), to: toLocal(x.to), texts: [...x.texts, "", "", ""].slice(0, 3) })}>Editar</button>}
              {live && <button onClick={() => persist(list.map((y) => (y.id === x.id ? { ...y, to: new Date().toISOString() } : y)))}>Reabrir agora</button>}
              <button className="danger" onClick={() => persist(list.filter((y) => y.id !== x.id))}>Excluir</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
