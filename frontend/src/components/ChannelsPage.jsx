import { askConfirm } from "../dialogs.js";
import { AwayButton } from "./Away.jsx";
import React, { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Smartphone, QrCode, Pencil, Workflow, ChevronDown, ChevronRight, Wifi, WifiOff, RotateCw, Power, Users, Clock, Instagram, Facebook, Mail, MessageCircle , History, Phone , Shield } from "lucide-react";
import {
  getChannels,
  createChannelApi,
  removeChannel,
  getDepartments,
  getTeam,
  getChannelPermissionsApi,
  setChannelPermissionsApi,
  getFlows,
  updateChannelApi,
  logoutWhatsAppApi,
  resetWhatsAppApi,
  historyImportApi,
  historyStatusApi,
  API_BASE
} from "../api.js";
import WhatsAppConnectModal from "./WhatsAppConnectModal.jsx";
import WaTemplatesSheet from "./WaTemplates.jsx";
import { meta as metaApi, instagramApi, api } from "../api.js";
import { notify } from "../dialogs.js";
import { Sheet, Group, Row, Button } from "./ui.jsx";

const PLATFORM_LABELS = { whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram" };

function PermissionsPanel({ channel, team, onClose }) {
  const [selected, setSelected] = useState([]);

  useEffect(() => {
    getChannelPermissionsApi(channel.id).then(setSelected).catch(console.error);
  }, [channel.id]);

  const toggle = (profileId) => {
    setSelected((prev) =>
      prev.includes(profileId) ? prev.filter((id) => id !== profileId) : [...prev, profileId]
    );
  };

  const save = async () => {
    await setChannelPermissionsApi(channel.id, selected);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card deal-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Quem vê "{channel.name}"</h3>
        <p>
          Sem ninguém marcado, toda a equipe vê este canal.
        </p>
        <div className="permissions-list">
          {team
            .filter((m) => m.role === "agent")
            .map((m) => (
              <label key={m.id} className="col-toggle-row">
                <input
                  type="checkbox"
                  checked={selected.includes(m.id)}
                  onChange={() => toggle(m.id)}
                />
                {m.name || "Sem nome"}
              </label>
            ))}
          {team.filter((m) => m.role === "agent").length === 0 && (
            <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
              Nenhum atendente cadastrado ainda.
            </div>
          )}
        </div>
        <button className="connect-btn" style={{ marginTop: 14 }} onClick={save}>
          Salvar
        </button>
        <button className="modal-close" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

// Cadastro incorporado da Meta: abre um popup no domínio fixo do Helora (funciona em qualquer domínio de cliente)
async function waEmbeddedSignup() {
  const w = window.open("about:blank", "helora-wa", "width=620,height=760");
  let url;
  try { url = await metaApi.waSignupUrl(); } catch (e) { w?.close(); throw e; }
  if (!w) { window.open(url, "_blank"); return new Promise(() => {}); }
  w.location.href = url;
  return new Promise((resolve, reject) => {
    const onMsg = (ev) => {
      if (ev.data?.type !== "helora-wa") return;
      if (ev.data.ok) { cleanup(); resolve(ev.data); }
    };
    const t = setInterval(() => { if (w.closed) { cleanup(); resolve({ closed: true }); } }, 700);
    const cleanup = () => { clearInterval(t); window.removeEventListener("message", onMsg); };
    window.addEventListener("message", onMsg);
  });
}


const CALL_MSG = "Oi! No momento não conseguimos atender ligações por aqui. Mande sua mensagem que respondemos rapidinho. 😊";
/** Pergunta se o número aceita ligações; se não, oferece mensagem automática. */
function CallsSheet({ channel, onClose }) {
  const [accept, setAccept] = useState(true);
  const [send, setSend] = useState(true);
  const [msg, setMsg] = useState(CALL_MSG);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get(`/channels/${channel.id}/calls`).then((r) => { setAccept(r.data.accept !== false); if (r.data.message) { setMsg(r.data.message); setSend(true); } else if (r.data.accept === false) setSend(false); }).catch(() => {}); }, [channel.id]);
  const save = async () => { setBusy(true); await api.put(`/channels/${channel.id}/calls`, { accept, message: !accept && send ? msg : "" }).catch(() => {}); setBusy(false); onClose(); };
  return (
    <div className="nc-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="nc-modal" style={{ width: "min(520px,100%)" }}>
        <div className="nc-head"><span className="nc-ico"><Phone size={18} /></span><div><b>Ligações no WhatsApp</b><small>{channel.name}</small></div></div>
        <div style={{ padding: "18px 22px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="nc-f"><span>Este número vai receber ligações?</span></div>
          <div className="call-opts">
            <button type="button" className={accept ? "on" : ""} onClick={() => setAccept(true)}><b>Sim, deixar ativadas</b><small>As ligações tocam normalmente no celular.</small></button>
            <button type="button" className={!accept ? "on" : ""} onClick={() => setAccept(false)}><b>Não, recusar ligações</b><small>A Helora recusa a chamada automaticamente.</small></button>
          </div>
          {!accept && (
            <>
              <div className="nc-f"><span>Deseja enviar uma mensagem para quem ligou?</span></div>
              <div className="call-opts">
                <button type="button" className={send ? "on" : ""} onClick={() => setSend(true)}><b>Sim, enviar mensagem</b></button>
                <button type="button" className={!send ? "on" : ""} onClick={() => setSend(false)}><b>Não enviar</b></button>
              </div>
              {send && <label className="nc-f"><span>Mensagem</span><textarea rows={4} value={msg} onChange={(e) => setMsg(e.target.value)} /></label>}
            </>
          )}
        </div>
        <div className="nc-foot"><button type="button" className="nc-btn" onClick={onClose}>Agora não</button><button type="button" className="nc-btn p" disabled={busy || (!accept && send && !msg.trim())} onClick={save}>{busy ? "Salvando…" : "Salvar"}</button></div>
      </div>
    </div>
  );
}

function NewChannelModal({ departments, flows, initial, preset, onClose, onCreate }) {
  const editing = !!initial;
  const [platform, setPlatform] = useState(initial?.platform || preset?.platform || "whatsapp");
  const [name, setName] = useState(initial?.name || "");
  const [departmentId, setDepartmentId] = useState(initial?.departmentId || "");
  const [flowId, setFlowId] = useState(initial?.flowId || "");
  const [provider, setProvider] = useState(initial?.provider || preset?.provider || "baileys");
  const [externalPageId, setExternalPageId] = useState(initial?.externalPageId || "");
  const [phoneNumberId, setPhoneNumberId] = useState(initial?.phoneNumberId || "");
  const [wabaId, setWabaId] = useState(initial?.wabaId || "");
  const [accessToken, setAccessToken] = useState("");
  const [color, setColor] = useState(initial?.color || "");
  const isMeta = platform !== "whatsapp";
  const isCloud = platform === "whatsapp" && provider === "cloud";
  const webhookUrl = `${API_BASE.replace(/\/$/, "")}/webhook/meta`;
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (!name.trim()) return setError("Dê um apelido para o canal.");
    try {
      await onCreate({
        platform,
        name: name.trim(),
        departmentId: departmentId || null,
        flowId: flowId || null,
        provider: isCloud ? "cloud" : undefined,
        externalPageId: isMeta ? externalPageId.trim() : undefined,
        phoneNumberId: isCloud ? phoneNumberId.trim() : undefined,
        wabaId: isCloud ? wabaId.trim() : undefined,
        accessToken: accessToken.trim() || undefined,
        color: color || null
      });
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    }
  };

  return (
    <Sheet
      title={editing ? "Editar canal" : "Novo canal"}
      subtitle="WhatsApp, Facebook ou Instagram da empresa."
      onClose={onClose}
      width={560}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={handleSubmit}>{editing ? "Salvar" : "Criar canal"}</Button></>}
    >
      <Group title="Conexão">
        <Row label="Plataforma">
          <select value={platform} disabled={editing} onChange={(e) => setPlatform(e.target.value)}>
            <option value="whatsapp">WhatsApp</option>
            <option value="messenger">Facebook Messenger</option>
            <option value="instagram">Instagram Direct</option>
          </select>
        </Row>
        {platform === "whatsapp" && (
          <Row label="Tipo">
            <select value={provider} disabled={editing} onChange={(e) => setProvider(e.target.value)}>
              <option value="baileys">QR Code (celular)</option>
              <option value="cloud">API oficial da Meta</option>
            </select>
          </Row>
        )}
        <Row label="Apelido"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Comercial 2" autoFocus /></Row>
      </Group>
      {isCloud && (
        <Group title="API oficial">
          <Row label="Phone Number ID"><input value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} placeholder="123456789012345" /></Row>
          <Row label="WABA ID"><input value={wabaId} onChange={(e) => setWabaId(e.target.value)} placeholder="Opcional" /></Row>
        </Group>
      )}
      {isMeta && (
        <Group title={platform === "instagram" ? "Instagram" : "Facebook"}>
          <Row label={platform === "instagram" ? "ID da conta" : "ID da página"}><input value={externalPageId} onChange={(e) => setExternalPageId(e.target.value)} placeholder="1029384756" /></Row>
        </Group>
      )}
      {(isMeta || isCloud) && (
        <Group title="Token da Meta" hint={`Webhook: ${webhookUrl} · Token de verificação: META_VERIFY_TOKEN do servidor · Assinar: ${isCloud ? "messages" : platform === "instagram" ? "messages (Instagram)" : "messages, messaging_postbacks"}`}>
          <Row label="Token de acesso"><input type="password" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} placeholder={editing && initial?.hasToken ? "Vazio = manter o atual" : "Token permanente"} autoComplete="off" /></Row>
        </Group>
      )}
      <Group title="Atendimento" hint="Conversas novas entram neste setor e seguem este fluxo.">
        <Row label="Setor">
          <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">Sem setor (Pendentes)</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Row>
        <Row label="Fluxo do robô">
          <select value={flowId} onChange={(e) => setFlowId(e.target.value)}>
            <option value="">Fluxo padrão (ativo sem canal)</option>
            {flows.map((f) => <option key={f.id} value={f.id}>{f.name}{f.active ? " (ativo)" : ""}</option>)}
          </select>
        </Row>
      </Group>
      <Group title="Cor na lista de conversas" hint="Ajuda a reconhecer de qual canal é cada conversa.">
        <div className="ch-colors">
          <button type="button" className={`ch-sw auto ${!color ? "on" : ""}`} title="Automática" onClick={() => setColor("")}>Auto</button>
          {CHANNEL_PALETTE.map((c) => (
            <button type="button" key={c} className={`ch-sw ${color === c ? "on" : ""}`} style={{ "--c": c }} title={c} onClick={() => setColor(c)} />
          ))}
        </div>
      </Group>
      {error && <div className="admin-feedback error" style={{ marginTop: 12 }}>{error}</div>}
    </Sheet>
  );
}

const CHANNEL_PALETTE = ["#2b82ea", "#0b3d91", "#0f9fb3", "#1f9d6b", "#6b8e23", "#dd8a1f", "#b8860b", "#d94f4f", "#c2418a", "#8e5cd9", "#5e5ce6", "#8e8e93"];

/** Último sinal recebido do WhatsApp: "Último sinal há 12 s" ou "Sem sinal desde 10/12 17:23". */
function SignalLine({ channel: c }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 10000); return () => clearInterval(t); }, []);
  if (!c.lastSignalAt) return null;
  const at = new Date(c.lastSignalAt);
  const secs = Math.max(0, Math.round((Date.now() - at.getTime()) / 1000));
  const rel = secs < 60 ? `há ${secs} s` : secs < 3600 ? `há ${Math.round(secs / 60)} min` : at.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const full = at.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const ok = c.status === "connected";
  return (
    <div className={`ch3-signal ${ok ? "ok" : "bad"}`} title={`Último sinal recebido do WhatsApp: ${full}`}>
      <i /> {ok ? `Último sinal ${rel}` : `Sem sinal desde ${at.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
      {!ok && c.lastDrop?.reason && <small className="ch3-drop">{c.lastDrop.reason}</small>}
    </div>
  );
}

export default function ChannelsPage() {
  const [channels, setChannels] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [team, setTeam] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [metaOpen, setMetaOpen] = useState(() => new URLSearchParams(window.location.search).get("meta") || null);
  const [metaOn, setMetaOn] = useState(false);
  const [metaCfg, setMetaCfg] = useState({});
  useEffect(() => { metaApi.status().then((s) => { setMetaOn(!!s.configured); setMetaCfg(s || {}); }); }, []);
  const connectWa = async () => {
    try {
      const r = await waEmbeddedSignup();
      if (r?.ok) notify("WhatsApp conectado pela API oficial!", "success");
      load();
    } catch (e) { if (e?.message !== "cancel") notify(e?.response?.data?.error || e.message, "error"); }
  };
  const [igOn, setIgOn] = useState(false);
  useEffect(() => {
    instagramApi.status().then((s) => setIgOn(!!s.configured));
    const q = new URLSearchParams(window.location.search);
    if (q.get("ig")) {
      if (q.get("ig") === "ok") notify("Instagram conectado! As mensagens do Direct já chegam em Conversas.", "success");
      else notify(q.get("msg") || "Não foi possível conectar o Instagram.", "error");
      q.delete("ig"); q.delete("msg"); window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
    }
  }, []);
  const connectIg = async () => { try { { const t = window.open("about:blank", "_blank"); const u = await instagramApi.authUrl(); t ? (t.location.href = u) : window.open(u, "_blank"); } } catch (e) { notify(e?.response?.data?.error || e.message, "error"); } };
  const [qrChannel, setQrChannel] = useState(null);
  const [callsChannel, setCallsChannel] = useState(null);
  const [permChannel, setPermChannel] = useState(null);
  const [editChannel, setEditChannel] = useState(null);
  const [tplChannel, setTplChannel] = useState(null);
  const [flows, setFlows] = useState([]);

  const load = () => {
    getFlows().then((f) => setFlows(Array.isArray(f) ? f : f?.flows || [])).catch(() => {});
    getChannels().then(setChannels).catch(console.error);
    getDepartments().then(setDepartments).catch(console.error);
    getTeam().then(setTeam).catch(console.error);
  };

  useEffect(() => {
    load();
    const interval = setInterval(() => {
      getChannels().then(setChannels).catch(console.error);
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  const handleCreate = async (data) => {
    const { platform, name, departmentId, flowId, ...extra } = data;
    const created = await createChannelApi(platform, name, departmentId, flowId, extra);
    setShowNew(false);
    load();
    // WhatsApp novo: já abre o QR Code, sem precisar procurar o botão.
    if (created?.platform === "whatsapp" && created.provider !== "cloud") { setCallsChannel({ ...created, __thenQr: true }); }
  };

  const handleEdit = async (data) => {
    await updateChannelApi(editChannel.id, data);
    setEditChannel(null);
    load();
  };

  const handleDelete = async (id) => {
    const ch = (channels || []).find?.((x) => x.id === id);
    if (!await askConfirm(`Remover o canal${ch?.name ? ` "${ch.name}"` : ""}? O número será desconectado e as mensagens dele param de chegar no Helora.`, { okText: "Sim, remover", danger: true })) return;
    await removeChannel(id);
    load();
  };

  const [menu, setMenu] = useState(false);
  const [hideOff, setHideOff] = useState(() => { try { return localStorage.getItem("helora_ch_hide") === "1"; } catch { return false; } });
  const isOn = (c) => c.status === "connected";
  const shown = channels.filter((c) => !hideOff || isOn(c));
  const ADD = [
    { k: "wa", icon: QrCode, color: "#25D366", title: "WhatsApp (QR Code)", sub: "Conecte lendo o QR Code no celular", preset: { platform: "whatsapp", provider: "baileys" } },
    { k: "cloud", icon: MessageCircle, color: "#128C7E", title: "WhatsApp Cloud API", sub: "API oficial da Meta", preset: { platform: "whatsapp", provider: "cloud" } },
    { k: "ig", icon: Instagram, color: "#C13584", title: "Instagram Direct", sub: "Entre com a conta Profissional do Instagram", preset: { platform: "instagram" } },
    { k: "fb", icon: Facebook, color: "#1877F2", title: "Facebook Page", sub: "Messenger da sua página", preset: { platform: "messenger" } },
    { k: "mail", icon: Mail, color: "#EA4335", title: "E-mail", sub: "Gmail, Outlook ou e-mail próprio", go: "connections" }
  ];
  const typeLabel = (c) => (c.platform === "whatsapp" ? (c.provider === "cloud" ? "Cloud API" : "WhatsApp QR") : PLATFORM_LABELS[c.platform]);
  const when = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
  const recover = async (c) => {
    if (!await askConfirm(`Recuperar as mensagens das últimas 48 h de "${c.name}"?\n\nO Helora pede ao celular as mensagens que não chegaram (por exemplo, durante uma queda). O número continua conectado e nada é enviado ao cliente. Pode levar alguns minutos: as mensagens aparecem nas conversas aos poucos.`, { okText: "Recuperar" })) return;
    try { await api.post(`/channels/${c.id}/whatsapp/recover`, { hours: 48 }); alert("Pedido enviado. As mensagens que faltavam vão aparecer nas conversas em alguns minutos."); } catch (e) { alert(e?.response?.data?.error || e.message); }
  };
  const disconnect = async (c) => {
    if (!await askConfirm(`Desconectar o WhatsApp do canal "${c.name}"? Para voltar será preciso ler o QR Code de novo.`, { okText: "Desconectar", danger: true })) return;
    await logoutWhatsAppApi(c.id).catch(() => {}); load();
  };
  const restart = async (c) => { await resetWhatsAppApi(c.id).catch(() => {}); load(); };
  const importHistory = async (c, st) => {
    if (st?.needQr) {
      const again = await askConfirm(`O Helora ainda não tem conversas de "${c.name}", então o histórico precisa vir do celular na conexão.\n\nO número vai ser desconectado e aparece um QR Code novo. Leia com o mesmo celular: as conversas dos últimos 15 dias entram aos poucos, sem notificar ninguém e sem acionar o bot ou a IA.`);
      if (!again) return;
      try { await historyImportApi(c.id, { reconnect: true }); setQrChannel(c); load(); } catch (e) { alert(e?.response?.data?.error || e.message); }
      return;
    }
    const ok = await askConfirm(`Importar as mensagens dos últimos 15 dias de "${c.name}"?\n\nO número continua conectado. O Helora pede ao celular o histórico de cada conversa, aos poucos, e as mensagens antigas entram sem notificar ninguém e sem acionar o bot ou a IA. Pode levar alguns minutos. Fotos e áudios antigos aparecem só como aviso.\n\nMantenha o celular ligado e com internet durante a importação.`);
    if (!ok) return;
    try { await historyImportApi(c.id, {}); load(); } catch (e) { alert(e?.response?.data?.error || e.message); }
  };

  return (
    <div className="page ch2">
      <div className="ch2-head">
        <h2>Canais</h2>
        <span className="ch2-count">{channels.filter(isOn).length}/{channels.length}</span>
        <span className="ch2-sp" />
        <label className="ch2-hide"><input type="checkbox" checked={hideOff} onChange={(e) => { setHideOff(e.target.checked); try { localStorage.setItem("helora_ch_hide", e.target.checked ? "1" : "0"); } catch {} }} /> Ocultar desconectados</label>
                <div className="ch2-add-wrap">
          <button className="ch2-add" onClick={() => setMenu((v) => !v)}><Plus size={16} /> Adicionar canal <ChevronDown size={15} /></button>
          {menu && (
            <div className="ch2-menu" onMouseLeave={() => setMenu(false)}>
              <div className="ch2-menu-t">Adicionar novo canal</div>
              {ADD.map((o) => (
                <button key={o.k} onClick={() => { setMenu(false); if (o.go) { window.history.replaceState(null, "", `/${({ connections: "conexoes", channels: "canais" })[o.go] || o.go}`); window.location.reload(); } else if (o.k === "cloud" && metaCfg.waConfigId) connectWa(); else if (o.k === "ig" && igOn) connectIg(); else if ((o.k === "ig" || o.k === "fb") && metaOn) setMetaOpen("start"); else setShowNew(o.preset); }}>
                  <span className="ch2-mi" style={{ background: o.color }}><o.icon size={18} /></span>
                  <span><strong>{o.title}</strong><small>{o.sub}</small></span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="ch2-grid">
        {shown.map((c) => {
          const on = isOn(c);
          const wa = c.platform === "whatsapp";
          const Ico = c.platform === "instagram" ? Instagram : c.platform === "messenger" ? Facebook : wa ? MessageCircle : Smartphone;
          return (
            <div className={`ch3-card ${on ? "on" : wa && c.status === "connecting" ? "wait" : "off"}`} key={c.id}>
              <div className="ch3-top">
                <span className={`ch2-ico ${c.platform}`}><Ico size={18} /></span>
                <div className="ch3-id">
                  <strong title={c.name}>{c.name || PLATFORM_LABELS[c.platform]}</strong>
                  <small>{c.phone ? `+${c.phone}` : typeLabel(c)} · {c.departmentName || "Sem setor"} · {flows.find((f) => f.id === c.flowId)?.name || "Fluxo padrão"}</small>
                </div>
                {wa ? (on ? <span className="ch3-pill ok"><i />Conectado</span>
                  : c.status === "unstable" ? <span className="ch3-pill warn" title="Conectado, mas sem sinal do WhatsApp há mais de 3 minutos. O Helora tenta reconectar sozinho."><i />Sinal instável</span>
                  : c.status === "connecting" && !c.qr && !c.pairingCode && c.lastSignalAt ? <span className="ch3-pill warn"><i />Reconectando…</span>
                  : c.status === "connecting" ? <span className="ch3-pill warn"><i />Aguardando QR Code</span>
                  : c.status === "duplicate" ? <span className="ch3-pill bad" title="O mesmo número não pode ficar em dois canais. Este canal foi parado; o outro continua funcionando."><i />Número em outro canal</span>
                  : <span className="ch3-pill bad"><i />Desconectado</span>)
                  : on ? <span className="ch3-pill ok"><i />Ativo</span> : <span className="ch3-pill bad"><i />Falta configurar</span>}
              </div>
              {wa && c.provider !== "cloud" && <SignalLine channel={c} />}
              {wa && c.provider !== "cloud" && on && <GuardPanel channel={c} />}
              <div className="ch3-foot">
                <AwayButton kind="channels" id={c.id} name={c.name} label="Horário e ausência" />
                {wa && c.provider !== "cloud" && <button className="ch3-btn" onClick={() => setCallsChannel(c)}><Phone size={14} /> Ligações</button>}
                {wa && c.provider === "cloud" && <button className="ch3-btn" onClick={() => setTplChannel(c)}>Templates</button>}
                <button className="ch3-btn" onClick={() => setPermChannel(c)}><Shield size={14} /> Permissões</button>
                <MoreMenu>
                  <button onClick={() => setEditChannel(c)}><Pencil size={14} /> Editar setor e fluxo</button>
                  {wa && c.provider !== "cloud" && <HistoryButton channel={c} onImport={(st) => importHistory(c, st)} />}
                  {wa && c.provider !== "cloud" && on && <button title="Busca no celular as mensagens das últimas 48 h que não chegaram no Helora" onClick={() => recover(c)}><RotateCw size={14} /> Recuperar mensagens</button>}
                  {wa && c.provider !== "cloud" && <button onClick={() => restart(c)}><RotateCw size={14} /> Reiniciar conexão</button>}
                  <button className="del" onClick={() => handleDelete(c.id)}><Trash2 size={14} /> Remover canal</button>
                </MoreMenu>
                <span className="ch2-sp" />
                {wa && c.provider !== "cloud" && (on
                  ? <button className="ch3-btn danger" onClick={() => disconnect(c)}><Power size={14} /> Desconectar</button>
                  : <button className="ch3-btn primary" onClick={() => setQrChannel(c)}><QrCode size={14} /> Conectar</button>)}
              </div>
            </div>
          );
        })}
        {channels.length === 0 && <div className="ch2-empty">Nenhum canal ainda. Clique em <b>Adicionar canal</b>.</div>}
      </div>

      {metaOpen && <MetaConnect state={metaOpen} onManual={(platform) => { setMetaOpen(null); setShowNew({ platform }); }} onClose={() => { setMetaOpen(null); const q = new URLSearchParams(window.location.search); q.delete("meta"); q.delete("msg"); window.history.replaceState(null, "", `${window.location.pathname}?${q}`); }} onDone={() => load()} />}
      {tplChannel && <WaTemplatesSheet channel={tplChannel} onClose={() => setTplChannel(null)} />}
      {showNew && (
        <NewChannelModal departments={departments} flows={flows} preset={typeof showNew === "object" ? showNew : null} onClose={() => setShowNew(false)} onCreate={handleCreate} />
      )}
      {editChannel && (
        <NewChannelModal departments={departments} flows={flows} initial={editChannel} onClose={() => setEditChannel(null)} onCreate={handleEdit} />
      )}

      {callsChannel && <CallsSheet channel={callsChannel} onClose={() => { const c = callsChannel; setCallsChannel(null); if (c.__thenQr) setQrChannel(c); }} />}
      {qrChannel && (
        <WhatsAppConnectModal
          channelId={qrChannel.id}
          channelName={qrChannel.name}
          onClose={() => {
            setQrChannel(null);
            load();
          }}
        />
      )}

      {permChannel && (
        <PermissionsPanel channel={permChannel} team={team} onClose={() => setPermChannel(null)} />
      )}
    </div>
  );
}

/** Botão "Importar histórico" com o andamento da importação. */
function HistoryButton({ channel, onImport }) {
  const [st, setSt] = useState(null);
  useEffect(() => {
    let alive = true;
    const tick = () => historyStatusApi(channel.id).then((r) => alive && setSt(r)).catch(() => {});
    tick();
    // Só fica perguntando enquanto a importação está em andamento
    const t = setInterval(() => { if (!stRef.current || stRef.current.status === "running" || stRef.current.status === "pending") tick(); }, 8000);
    return () => { alive = false; clearInterval(t); };
  }, [channel.id]);
  const stRef = useRef(null);
  stRef.current = st;
  const label = !st ? "Importar histórico" :
    st.status === "pending" && st.needQr ? "Histórico: reconectar o número" :
    st.status === "pending" ? "Histórico: aguardando conectar" :
    st.status === "running" ? `Importando… ${st.done || 0}/${st.total || "?"} conversas · ${st.imported || 0} msgs` :
    st.status === "done" ? `Histórico: ${st.imported || 0} msgs` : "Importar histórico";
  return <button className="ch2-btn ghost" title="Trazer as mensagens dos últimos 15 dias (o número continua conectado)" onClick={() => onImport(st)}><History size={14} /> {label}</button>;
}

/** Conectar Messenger e Instagram entrando com o Facebook, sem colar token. */
function MetaConnect({ state, onClose, onManual, onDone }) {
  const [pages, setPages] = useState(null);
  const [busy, setBusy] = useState(null);
  const errMsg = state === "erro" ? new URLSearchParams(window.location.search).get("msg") : null;
  const load = () => metaApi.pages().then(setPages).catch(() => setPages([]));
  useEffect(() => { if (state === "ok") load(); else setPages([]); }, [state]);
  const go = async () => { try { { const t = window.open("about:blank", "_blank"); const u = await metaApi.authUrl(); t ? (t.location.href = u) : window.open(u, "_blank"); } } catch (e) { alert(e?.response?.data?.error || e.message); } };
  const connect = async (p) => {
    setBusy(p.id);
    try { await metaApi.connect({ id: p.id, platform: p.platform }); await load(); onDone(); }
    catch (e) { alert(e?.response?.data?.error || e.message); }
    setBusy(null);
  };
  return (
    <Sheet title="Facebook e Instagram" subtitle="Entre com o Facebook e escolha a Página ou o Instagram que vai atender pelo Helora." onClose={onClose} width={560}
      footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
      {errMsg && <div className="admin-feedback error" style={{ marginBottom: 12 }}>{errMsg}</div>}
      {pages && pages.length > 0 ? (
        <Group title="Escolha o que conectar">
          {pages.map((p) => (
            <Row key={p.platform + p.id} label={<span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>{p.platform === "instagram" ? <Instagram size={16} color="#C13584" /> : <Facebook size={16} color="#1877F2" />}{p.name}</span>}>
              {p.connected ? <span style={{ color: "#34c759", fontWeight: 600, fontSize: 14 }}>Conectado</span>
                : <Button disabled={busy === p.id} onClick={() => connect(p)}>{busy === p.id ? "Conectando…" : "Conectar"}</Button>}
            </Row>
          ))}
        </Group>
      ) : (
        <div style={{ textAlign: "center", padding: "20px 0" }}>
          <button className="meta-btn" onClick={go}><Facebook size={18} /> Continuar com o Facebook</button>
          <p style={{ color: "#6e6e73", fontSize: 13, marginTop: 14 }}>Você precisa ser administrador da Página. Para o Instagram, a conta tem que ser Profissional e estar ligada à Página.</p>
        </div>
      )}
      <div style={{ textAlign: "center", marginTop: 8 }}>
        <button className="lp-link sm" onClick={() => onManual("messenger")}>Prefiro configurar com token (avançado)</button>
      </div>
    </Sheet>
  );
}


/** Proteção anti-bloqueio: aviso de pausa + faixa com saúde e uso do dia. */
function GuardPanel({ channel }) {
  const [g, setG] = useState(null);
  const load = () => api.get(`/channels/${channel.id}/guard`).then((r) => setG(r.data)).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [channel.id]);
  if (!g) return null;
  const color = (a, b) => (a >= b ? "#d70015" : a / Math.max(1, b) > 0.75 ? "#ff9f0a" : "#34c759");
  const health = g.pausedUntil ? 0 : g.deliveredPct != null ? g.deliveredPct : Math.max(0, 100 - Math.round(Math.max(g.coldToday / g.coldLimit, g.autoToday / g.autoLimit) * 100));
  const ringC = g.pausedUntil ? "#d70015" : health >= 85 ? "#34c759" : health >= 60 ? "#ff9f0a" : "#d70015";
  const stat = (label, a, b) => (
    <div className="ch3-st"><small>{label}</small><b>{a}</b><span> /{b}</span><span className="gd-bar"><i style={{ width: `${Math.min(100, (a / Math.max(1, b)) * 100)}%`, background: color(a, b) }} /></span></div>
  );
  const resume = async () => { try { const r = await api.post(`/channels/${channel.id}/guard/resume`); setG(r.data); } catch (e) { notify(e.response?.data?.error || "Não foi possível retomar."); } };
  return (
    <>
      {g.pausedUntil && (
        <div className="ch3-pause">
          <span>Automáticas e campanhas em pausa até {new Date(g.pausedUntil).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}. {g.pauseReason}.</span>
          <button onClick={resume}>Retomar</button>
        </div>
      )}
      <div className="ch3-stats" title="Proteção anti-bloqueio: limites do dia para este número">
        <div className="ch3-ring" style={{ background: `conic-gradient(${ringC} ${g.pausedUntil ? 100 : health}%, #e5e5ea 0)` }}><b>{g.pausedUntil ? "Pausa" : `${health}%`}</b></div>
        {stat("Conversas novas", g.coldToday, g.coldLimit)}
        {stat("Automáticas", g.autoToday, g.autoLimit)}
        {stat("Disparos/hora", g.bulkLastHour, g.bulkPerHour)}
        {g.warmup && <span className="ch3-warm">Aquecendo · dia {g.ageDays + 1} de 21</span>}
      </div>
    </>
  );
}

function MoreMenu({ children }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!e.target.closest?.(".ch3-more")) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="ch3-more">
      <button className="ch3-btn" onClick={() => setOpen((v) => !v)}>Mais <ChevronDown size={14} /></button>
      {open && <div className="ch3-menu" onClick={(e) => { if (e.target.closest("button")) setTimeout(() => setOpen(false), 0); }}>{children}</div>}
    </div>
  );
}
