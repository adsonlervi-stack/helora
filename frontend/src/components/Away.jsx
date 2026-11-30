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
      <div className="away-line"><div><b>Mensagem de ausência</b><small>{kind === "users" ? `Vai para o cliente quando esta pessoa está fora do horário dela ou ${v.idleMinutes || 15} min sem mexer no Helora.` : "Vai quando a conversa está no setor, sem atendente, e ninguém do setor está disponível."}</small></div><Switch checked={!!v.enabled} onChange={(x) => setV({ ...v, enabled: x })} /></div>
      {v.enabled && <>
        <textarea rows={3} value={v.text || ""} placeholder={DEF} onChange={(e) => setV({ ...v, text: e.target.value })} />
        <div className="away-sub">Horário de atendimento {kind === "users" ? "dele(a)" : "do setor"}</div>
        <BusinessHoursEditor value={v.hours || { ...DEFAULT_HOURS, enabled: false }} onChange={(h) => setV({ ...v, hours: h })} enableLabel="Definir horário próprio (fora dele, conta como ausente)" hideMessage />
        <small className="muted">A mensagem vai no máximo uma vez a cada 2 horas por conversa.</small>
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
