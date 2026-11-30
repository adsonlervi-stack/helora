// Mensagens de ausência por atendente e por setor + presença (online/ausente).
import React, { useEffect, useState } from "react";
import { api, getTeam, getDepartments } from "../api.js";
import { Switch } from "./ui.jsx";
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

function AwayRow({ name, sub, online, value, onSave, disabled }) {
  const [text, setText] = useState(value?.text || "");
  useEffect(() => setText(value?.text || ""), [value?.text]);
  const enabled = !!value?.enabled;
  return (
    <div className="away-row">
      <div className="away-head">
        <OnlineDot on={online} />
        <div style={{ flex: 1, minWidth: 0 }}><b>{name}</b>{sub && <small>{sub}</small>}</div>
        <span className="away-state">{online ? "Online" : "Ausente"}</span>
        <Switch checked={enabled} disabled={disabled} onChange={(v) => onSave({ enabled: v, text })} />
      </div>
      {enabled && (
        <textarea rows={2} value={text} disabled={disabled} placeholder={DEF} onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (text !== (value?.text || "")) onSave({ enabled, text }); }} />
      )}
    </div>
  );
}

export function AwayTab({ canManage, profile }) {
  const [cfg, setCfg] = useState({ users: {}, departments: {} });
  const [team, setTeam] = useState([]);
  const [deps, setDeps] = useState([]);
  const [online, setOnline] = useState([]);
  useEffect(() => {
    api.get("/away-messages").then((r) => setCfg({ users: {}, departments: {}, ...r.data })).catch(() => {});
    getTeam().then((t) => setTeam(Array.isArray(t) ? t : t?.members || [])).catch(() => {});
    getDepartments().then(setDeps).catch(() => {});
    const load = () => presenceApi.online().then(setOnline);
    load(); const id = setInterval(load, 30000); return () => clearInterval(id);
  }, []);
  const save = async (kind, id, v) => {
    try { const r = await api.put("/away-messages", { [kind]: { [id]: v } }); setCfg({ users: {}, departments: {}, ...r.data }); notify("Mensagem de ausência salva.", "success"); }
    catch (e) { notify(e?.response?.data?.error || "Erro ao salvar", "error"); }
  };
  const members = canManage ? team : team.filter((m) => m.id === profile?.id);
  const depOnline = (d) => team.some((m) => online.includes(m.id) && (m.departments || []).some((x) => x.id === d.id));
  return (
    <div className="away-tab">
      <p className="away-intro">Quem fica <b>15 minutos sem mexer</b> no Helora (ou fecha o painel) aparece como <b>ausente</b>. Se o cliente mandar mensagem nessa hora, recebe a mensagem de ausência, no máximo uma vez a cada 2 horas por conversa. Vale para conversas que já estão com um atendente ou num setor.</p>
      <div className="away-sec">Atendentes</div>
      <div className="away-list">{members.map((m) => <AwayRow key={m.id} name={m.name || m.email} sub={(m.departments || []).map((d) => d.name).join(", ")} online={online.includes(m.id)} value={cfg.users[m.id]} onSave={(v) => save("users", m.id, v)} />)}</div>
      {canManage && deps.length > 0 && <>
        <div className="away-sec">Setores <small>quando a conversa está no setor sem atendente definido e ninguém do setor está online</small></div>
        <div className="away-list">{deps.map((d) => <AwayRow key={d.id} name={d.name} online={depOnline(d)} value={cfg.departments[d.id]} onSave={(v) => save("departments", d.id, v)} />)}</div>
      </>}
    </div>
  );
}
