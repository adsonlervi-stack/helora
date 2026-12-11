import React, { useEffect, useRef, useState } from "react";
import { X, UserCog, KeyRound, Mail, CalendarDays, Inbox, IdCard, ShieldCheck, Phone, MessageSquareText, Bell, BellRing, Clock, ChevronDown, Ticket, TicketCheck, MessageSquare, MessageSquareWarning, Users, LifeBuoy, Plug } from "lucide-react";
import { updateMyProfileApi, changeMyPasswordApi, integrations, googleStatusApi, googleAuthUrlApi, googleDisconnectApi, api } from "../api.js";
import { AwayForm } from "./Away.jsx";
import MailBox from "./MailBox.jsx";
import { NOTIFY_EVENTS, SOUNDS, getNotifyPrefs, setNotifyPrefs, getNotifyMaster, setNotifyMaster, playSound } from "../notifications.js";

const ROLE = { owner: "Administrador", admin: "Administrador", manager: "Gestor", supervisor: "Supervisor", agent: "Atendente" };
const EV_ICON = { pending_new: [Ticket, "#e8862a"], active_new: [TicketCheck, "#2e9b55"], active_msg: [MessageSquare, "#2f6fe0"], pending_msg: [MessageSquareWarning, "#e0a21f"], group: [Users, "#e0457b"], support: [LifeBuoy, "#7c5cff"] };

/** Meu Perfil: dados, WhatsApp, ausência, notificações (de cada usuário) e segurança. */
export default function ProfileModal({ profile, email, onClose, onSaved, section }) {
  const [name, setName] = useState(profile?.name || "");
  const [phone, setPhone] = useState(profile?.phone || "");
  const [master, setMaster] = useState(getNotifyMaster());
  const [prefs, setPrefs] = useState(getNotifyPrefs);
  const [open, setOpen] = useState(section || null); // away | pass | int
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef(null);
  const err = (e) => e.response?.data?.error || e.message;
  useEffect(() => { if (!profile?.phone) api.get("/profile").then((r) => setPhone(r.data?.phone || "")).catch(() => {}); }, []);
  useEffect(() => {
    if (!section) return;
    setTimeout(() => bodyRef.current?.querySelector(`[data-sec="${section}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }, [section]);

  const toggleEv = (k) => setPrefs((p) => ({ ...p, [k]: { ...p[k], on: !p[k].on } }));
  const soundEv = (k, sound) => { setPrefs((p) => ({ ...p, [k]: { ...p[k], sound } })); playSound(sound); };

  const save = async () => {
    if (name.trim().length < 2) return setMsg({ ok: false, text: "Informe seu nome." });
    setBusy(true); setMsg(null);
    try {
      setNotifyPrefs(prefs, { sync: false }); setNotifyMaster(master, { sync: false });
      await api.patch("/profile", { name: name.trim(), phone, notifyPrefs: { all: master, events: prefs } });
      if (pass) {
        if (pass.length < 6) throw new Error("A senha precisa ter pelo menos 6 caracteres.");
        if (pass !== pass2) throw new Error("As senhas não conferem.");
        await changeMyPasswordApi(pass); setPass(""); setPass2("");
      }
      onSaved?.(name.trim(), { phone });
      setMsg({ ok: true, text: "Tudo salvo." });
      setTimeout(onClose, 700);
    } catch (e2) { setMsg({ ok: false, text: err(e2) }); }
    setBusy(false);
  };

  const sec = (I, title, id) => <div className="mp-sec" data-sec={id}><I size={18} /><span>{title}</span></div>;
  const expand = (id, I, label, children) => (
    <div className={`mp-exp ${open === id ? "on" : ""}`}>
      <button type="button" className="mp-exp-h" onClick={() => setOpen(open === id ? null : id)}><I size={19} /><span>{label}</span><ChevronDown size={18} className="mp-chev" /></button>
      {open === id && <div className="mp-exp-b">{children}</div>}
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="mp" onClick={(e) => e.stopPropagation()}>
        <div className="mp-head">
          <span className="mp-ic"><UserCog size={24} /></span>
          <div><h3>Meu Perfil</h3><p>Atualize seus dados pessoais e preferências</p></div>
          <button className="mp-x" onClick={onClose} aria-label="Fechar"><X size={22} /></button>
        </div>

        <div className="mp-body" ref={bodyRef}>
          {sec(IdCard, "Identidade")}
          <div className="mp-grid2">
            <label className="mp-f"><span>Nome</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="mp-f"><span>E-mail</span><input value={email || ""} disabled /></label>
          </div>

          {sec(ShieldCheck, "Acesso")}
          <div className="mp-grid2">
            <label className="mp-f mp-ico"><ShieldCheck size={20} /><span>Perfil</span><input value={profile?.isSuperAdmin ? "Super administrador" : ROLE[profile?.role] || "Atendente"} disabled /></label>
            <label className="mp-f mp-ico"><Phone size={20} /><span>Seu WhatsApp (com DDI e DDD)</span><input inputMode="tel" placeholder="55 61 99999-8888" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d +()-]/g, ""))} /></label>
          </div>

          {sec(MessageSquareText, "Mensagens automáticas", "away")}
          {expand("away", Clock, "Horário e mensagem de ausência", <AwayForm kind="users" id={profile?.id} />)}

          {sec(Bell, "Notificações", "notify")}
          <button type="button" className={`mp-master ${master ? "on" : ""}`} onClick={() => setMaster(!master)}>
            <span className="mp-sw"><i /></span>
            <span><b>Notificações</b><small>{master ? "Ligadas · clique para desativar todas" : "Desligadas · clique para ativar"}</small></span>
          </button>

          {sec(BellRing, "Configuração das notificações")}
          <div className={`mp-evs ${master ? "" : "off"}`}>
            {Object.entries(NOTIFY_EVENTS).map(([k, ev]) => {
              const [I, color] = EV_ICON[k] || [Bell, "#2f6fe0"];
              const on = prefs[k]?.on;
              return (
                <div key={k} className={`mp-ev ${on ? "on" : ""}`}>
                  <button type="button" className="mp-ev-t" onClick={() => toggleEv(k)} disabled={!master}>
                    <span className="mp-sw"><i /></span>
                    <I size={22} style={{ color }} />
                    <span className="mp-ev-l"><b>{ev.label}</b><small>{ev.hint}</small></span>
                  </button>
                  <select className="mp-ev-s" value={prefs[k]?.sound} disabled={!master || !on} onChange={(e) => soundEv(k, e.target.value)} title="Som">
                    {Object.entries(SOUNDS).map(([sk, sv]) => <option key={sk} value={sk}>{sv.label}</option>)}
                  </select>
                </div>
              );
            })}
          </div>

          {sec(KeyRound, "Segurança e integrações", "pass")}
          {expand("pass", KeyRound, "Alterar senha", <>
            <div className="mp-grid2">
              <label className="mp-f"><span>Nova senha</span><input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" /></label>
              <label className="mp-f"><span>Repita a nova senha</span><input type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} autoComplete="new-password" /></label>
            </div>
            <small className="mp-note">A senha nova vale a partir do próximo login.</small>
          </>)}
          {expand("int", Plug, "E-mail e Google Agenda", <Integrations />)}
        </div>

        <div className="mp-foot">
          {msg && <span className={`mp-msg ${msg.ok ? "ok" : "bad"}`}>{msg.text}</span>}
          <button className="mp-close" onClick={onClose}>Fechar</button>
          <button className="mp-save" onClick={save} disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

function Integrations() {
  const [mail, setMail] = useState(null);
  const [g, setG] = useState(null);
  const [f, setF] = useState({ email: "", password: "", fromName: "", imapHost: "", smtpHost: "", imapPort: "", smtpPort: "" });
  const [adv, setAdv] = useState(false);
  const [hint, setHint] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState(false);
  const err = (e) => e.response?.data?.error || e.message;
  const load = () => { integrations.myEmail().then(setMail).catch(() => setMail({ connected: false })); googleStatusApi().then(setG); };
  useEffect(load, []);
  const checkPreset = async () => {
    if (!f.email.includes("@")) return;
    const p = await integrations.emailPreset(f.email).catch(() => ({}));
    setAdv(!p.imapHost); setHint(p.note || (p.imapHost ? "" : "Não reconhecemos o provedor: preencha os servidores (o seu provedor de e-mail informa)."));
  };
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await integrations.saveMyEmail(f); setMsg({ ok: true, text: "E-mail conectado." }); setF({ ...f, password: "" }); load(); }
    catch (e2) { setMsg({ ok: false, text: err(e2) }); }
    setBusy(false);
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <div className="profile-block">
        <div className="fe-field-label"><Mail size={14} /> Conta de e-mail</div>
        {mail?.connected ? (
          <>
            <div className="pf-conn"><span className="pf-ok" /> <div><strong>{mail.email}</strong><small>Enviar e receber e-mails dentro do Helora</small></div></div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="connect-btn" onClick={() => setBox(true)}><Inbox size={15} style={{ verticalAlign: -3, marginRight: 6 }} />Abrir caixa de entrada</button>
              <button className="pill-btn" onClick={async () => { await integrations.removeMyEmail(); load(); }}>Desconectar</button>
            </div>
          </>
        ) : (
          <form onSubmit={save}>
            <label className="login-field"><span>Seu e-mail</span><input type="email" value={f.email} onChange={set("email")} onBlur={checkPreset} placeholder="voce@empresa.com.br" /></label>
            <label className="login-field"><span>Senha (Gmail e Outlook: senha de app)</span><input type="password" value={f.password} onChange={set("password")} autoComplete="new-password" /></label>
            <label className="login-field"><span>Nome que aparece para quem recebe</span><input value={f.fromName} onChange={set("fromName")} placeholder="Ex.: Carlos · Corretora Exemplo" /></label>
            {hint && <div className="pf-hint">{hint}</div>}
            {adv && (
              <div className="pf-grid">
                <label className="login-field"><span>Servidor IMAP</span><input value={f.imapHost} onChange={set("imapHost")} placeholder="imap.seudominio.com.br" /></label>
                <label className="login-field"><span>Porta</span><input value={f.imapPort} onChange={set("imapPort")} placeholder="993" /></label>
                <label className="login-field"><span>Servidor SMTP</span><input value={f.smtpHost} onChange={set("smtpHost")} placeholder="smtp.seudominio.com.br" /></label>
                <label className="login-field"><span>Porta</span><input value={f.smtpPort} onChange={set("smtpPort")} placeholder="465" /></label>
              </div>
            )}
            {!adv && <button type="button" className="lp-link sm" onClick={() => setAdv(true)}>Preencher servidores manualmente</button>}
            <button className="connect-btn" disabled={busy || !f.email || !f.password}>{busy ? "Testando conexão…" : "Conectar e-mail"}</button>
          </form>
        )}
        {msg && <div className={`admin-feedback ${msg.ok ? "success" : "error"}`}>{msg.text}</div>}
      </div>
      <div className="profile-block">
        <div className="fe-field-label"><CalendarDays size={14} /> Agenda</div>
        <div className="pf-conn">
          <span className={g?.connected ? "pf-ok" : "pf-off"} />
          <div><strong>Google Agenda</strong><small>{g?.connected ? "Conectada: reuniões do CRM entram na sua agenda com link do Meet" : g?.configured === false ? "Ainda não disponível nesta instalação" : "Reuniões do CRM vão para a sua agenda, com link do Meet"}</small></div>
          {g?.configured !== false && (g?.connected
            ? <button className="pill-btn" onClick={async () => { await googleDisconnectApi(); load(); }}>Desconectar</button>
            : <button className="connect-btn" onClick={async () => { window.location.href = await googleAuthUrlApi(); }}>Conectar</button>)}
        </div>
      </div>
      {box && <MailBox onClose={() => setBox(false)} />}
    </>
  );
}
