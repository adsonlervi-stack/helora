import React, { useEffect, useMemo, useState } from "react";
import { Megaphone, Check, Plus, Play, Pause, XCircle, Trash2, Coins, X, Search, ArrowLeft, AlertTriangle } from "lucide-react";
import { TemplateChooser } from "./WaTemplates.jsx";
import { getCampaigns, getCampaignApi, createCampaignApi, campaignActionApi, deleteCampaignApi, getCredits, getContacts, getLabels, getChannels } from "../api.js";

const STATUS = {
  draft: ["Rascunho", "#8e8e93"], scheduled: ["Agendada", "#0a84ff"], running: ["Enviando", "#30d158"],
  paused: ["Pausada", "#ff9f0a"], done: ["Concluída", "#248a3d"], canceled: ["Cancelada", "#ff453a"]
};
const R_STATUS = { pending: "Na fila", sent: "Enviada", failed: "Falhou", skipped: "Pulada" };
const errText = (e) => e?.response?.data?.error || e?.message || "Erro";
const when = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");

function parsePasted(text) {
  return text
    .split(/\n|;(?=\s*\d{10,})/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [a, b] = l.split(/[;,\t]/).map((x) => x.trim());
      const aDigits = (a || "").replace(/\D/g, "");
      if (aDigits.length >= 10) return { phone: aDigits, name: b || "" };
      return { phone: (b || "").replace(/\D/g, ""), name: a || "" };
    })
    .filter((r) => r.phone.length >= 10);
}

function NewCampaign({ balance, onClose, onCreated }) {
  const [f, setF] = useState({ name: "", message: "", mediaUrl: "", mediaType: "image", scheduledAt: "", minDelay: 15, maxDelay: 45, hourlyLimit: 120 });
  const [source, setSource] = useState("contacts"); // contacts | all | paste
  const [contacts, setContacts] = useState([]);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(new Set());
  const [pasted, setPasted] = useState("");
  const [showAdv, setShowAdv] = useState(true);
  const [variants, setVariants] = useState(["", ""]);
  const [channels, setChannels] = useState([]);
  const [channelId, setChannelId] = useState("");
  const [tplV, setTplV] = useState(null);
  const cloudSel = channels.find((c) => c.id === channelId)?.provider === "cloud";
  const [labels, setLabels] = useState([]);
  const [pickedLabels, setPickedLabels] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => {
    getContacts("").then(setContacts).catch(() => {});
    getLabels().then(setLabels).catch(() => {});
    getChannels().then((l) => setChannels(l.filter((c) => c.platform === "whatsapp"))).catch(() => {});
  }, []);

  const visible = useMemo(
    () => contacts.filter((c) => `${c.name || ""} ${c.pushName || ""} ${c.phone}`.toLowerCase().includes(search.toLowerCase())),
    [contacts, search]
  );
  const pastedList = useMemo(() => parsePasted(pasted), [pasted]);
  const count = source === "all" ? contacts.length : source === "contacts" ? picked.size : source === "labels" ? null : pastedList.length;

  const toggle = (id) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const submit = async (start) => {
    setBusy(true);
    setError(null);
    try {
      const tplMsg = cloudSel && tplV ? "@@TPL@@" + JSON.stringify({ name: tplV.tpl.name, language: tplV.tpl.language, map: tplV.map, headerMedia: tplV.headerMedia }) : null;
      if (cloudSel && !tplMsg) throw new Error("Escolha o template. No WhatsApp oficial, campanhas só podem usar templates aprovados.");
      const body = {
        ...f,
        ...(tplMsg ? { message: tplMsg, mediaUrl: null } : {}),
        mediaUrl: f.mediaUrl.trim() || null,
        scheduledAt: f.scheduledAt ? new Date(f.scheduledAt).toISOString() : null,
        allContacts: source === "all",
        contactIds: source === "contacts" ? [...picked] : [],
        recipients: source === "paste" ? pastedList : [],
        labelIds: source === "labels" ? [...pickedLabels] : [],
        variants: variants.map((v) => v.trim()).filter(Boolean),
        channelId: channelId || null
      };
      const c = await createCampaignApi(body);
      if (start && !f.scheduledAt) await campaignActionApi(c.id, "start");
      onCreated();
      onClose();
    } catch (e) {
      setError(errText(e));
    }
    setBusy(false);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card lg-sheet camp-new" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h3>Nova campanha</h3>
          <button className="cv-icon-btn" onClick={onClose}><X size={16} /></button>
        </div>

        <label className="login-field"><span>Nome da campanha</span><input value={f.name} onChange={set("name")} placeholder="Ex: Renovação de seguro auto - outubro" autoFocus /></label>
        {cloudSel ? (
          <div className="camp-tpl"><TemplateChooser channelId={channelId} value={tplV} onChange={setTplV} campaign /></div>
        ) : (<>
        <label className="login-field">
          <span>Mensagem</span>
          <textarea rows={5} value={f.message} onChange={set("message")} placeholder="Olá {nome}! ..." />
          <small className="fe-hint">Use {"{nome}"} para o primeiro nome do contato. *negrito* e _itálico_ funcionam no WhatsApp.</small>
        </label>
        {variants.map((v, i) => (
          <label className="login-field" key={i}>
            <span>Versão {i + 2} da mensagem (recomendado)</span>
            <textarea rows={3} value={v} onChange={(e) => setVariants((arr) => arr.map((x, j) => (j === i ? e.target.value : x)))} placeholder="Mesmo assunto, com outras palavras" />
          </label>
        ))}
        <small className="fe-hint">Cada contato recebe uma das versões, sorteada. Textos diferentes reduzem o risco de bloqueio do número.</small>
        </>)}
        <div className="client-two">
          <label className="login-field"><span>Imagem/vídeo/PDF (link, opcional)</span><input value={f.mediaUrl} onChange={set("mediaUrl")} placeholder="https://..." /></label>
          <label className="login-field"><span>Tipo do anexo</span>
            <select className="deal-stage-select" value={f.mediaType} onChange={set("mediaType")}>
              <option value="image">Imagem</option><option value="video">Vídeo</option><option value="document">Documento</option>
            </select>
          </label>
        </div>

        <div className="fe-field-label">Para quem</div>
        <div className="cv-segment" style={{ width: "100%" }}>
          <button className={source === "contacts" ? "active" : ""} onClick={() => setSource("contacts")}>Escolher contatos</button>
          <button className={source === "labels" ? "active" : ""} onClick={() => setSource("labels")}>Por etiqueta</button>
          <button className={source === "all" ? "active" : ""} onClick={() => setSource("all")}>Todos os contatos</button>
          <button className={source === "paste" ? "active" : ""} onClick={() => setSource("paste")}>Colar lista</button>
        </div>

        {source === "contacts" && (
          <div className="camp-pick">
            <div className="cv-search"><Search size={14} /><input placeholder="Buscar contato" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <div className="gestao-row" style={{ margin: "6px 0" }}>
              <button className="pill-btn" onClick={() => setPicked(new Set(visible.map((c) => c.id)))}>Marcar visíveis</button>
              <button className="pill-btn" onClick={() => setPicked(new Set())}>Limpar</button>
            </div>
            <div className="camp-pick-list">
              {visible.map((c) => (
                <label key={c.id} className="col-toggle-row">
                  <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
                  <span>{c.name || c.pushName || "Sem nome"}</span>
                  <small className="cv-muted">+{c.phone}</small>
                </label>
              ))}
              {!visible.length && <div className="cv-muted">Nenhum contato. Importe em Contatos ou use "Colar lista".</div>}
            </div>
          </div>
        )}
        {source === "labels" && (
          <div className="camp-labels">
            {labels.map((l) => (
              <button
                type="button"
                key={l.id}
                className={`label-chip pick ${pickedLabels.has(l.id) ? "on" : ""}`}
                style={{ "--chip-color": l.color }}
                onClick={() => setPickedLabels((p) => { const n = new Set(p); n.has(l.id) ? n.delete(l.id) : n.add(l.id); return n; })}
              >
                {pickedLabels.has(l.id) && <Check size={13} style={{ marginRight: 4, verticalAlign: -2 }} />}{l.title}
              </button>
            ))}
            {!labels.length && <div className="cv-muted">Nenhuma etiqueta criada ainda (Configurações → Etiquetas).</div>}
            <p className="cv-muted" style={{ width: "100%" }}>Vão receber os contatos das conversas marcadas com {pickedLabels.size > 1 ? "qualquer uma dessas etiquetas" : "essa etiqueta"} (números repetidos são enviados uma vez só).</p>
          </div>
        )}
        {source === "all" && <p className="cv-muted">{contacts.length} contato(s) cadastrados vão receber.</p>}
        {source === "paste" && (
          <label className="login-field">
            <span>Um por linha: número;nome (ex: 5584999998888;Maria)</span>
            <textarea rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)} />
            <small className="fe-hint">{pastedList.length} número(s) válido(s)</small>
          </label>
        )}

        {channels.length > 0 && (
          <label className="login-field">
            <span>Número que vai disparar</span>
            <select className="deal-stage-select" value={channelId} onChange={(e) => setChannelId(e.target.value)}>
              <option value="">Padrão (primeiro número)</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || "WhatsApp"}{c.phone ? ` · +${c.phone}` : ""}{c.status !== "connected" ? " (desconectado)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="login-field"><span>Agendar para (opcional)</span><input type="datetime-local" value={f.scheduledAt} onChange={set("scheduledAt")} /></label>

        <button className="cv-viewall" onClick={() => setShowAdv((v) => !v)}>{showAdv ? "▾" : "▸"} Intervalo entre mensagens</button>
        {showAdv && (
          <div className="client-two">
            <label className="login-field"><span>Intervalo mínimo (s)</span><input type="number" min="5" value={f.minDelay} onChange={set("minDelay")} /></label>
            <label className="login-field"><span>Intervalo máximo (s)</span><input type="number" min="5" value={f.maxDelay} onChange={set("maxDelay")} /></label>
            <label className="login-field"><span>Máximo por hora</span><input type="number" min="10" max="300" value={f.hourlyLimit} onChange={set("hourlyLimit")} /></label>
          </div>
        )}

        <div className={`camp-cost ${count > balance ? "warn" : ""}`}>
          <Coins size={16} /> Custo: <strong>{count ?? "1 por contato"}</strong>{count != null ? " crédito(s)" : ""} · Saldo: <strong>{balance}</strong>
          {count > balance && <span>, a campanha pausa quando o saldo acabar</span>}
        </div>
        <div className="camp-risk"><AlertTriangle size={14} /> Disparo em massa pode bloquear o número. Envie só para quem autorizou e use intervalos longos.</div>

        {error && <div className="admin-feedback error">{error}</div>}
        <div className="gestao-row" style={{ justifyContent: "flex-end" }}>
          <button className="pill-btn" disabled={busy || !(cloudSel ? tplV : f.message.trim()) || !(count ?? pickedLabels.size)} onClick={() => submit(false)}>Salvar rascunho</button>
          <button className="pill-btn primary" disabled={busy || !(cloudSel ? tplV : f.message.trim()) || !(count ?? pickedLabels.size)} onClick={() => submit(true)}>
            {f.scheduledAt ? "Agendar" : "Salvar e enviar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CampaignDetail({ id, onBack }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    const load = () => getCampaignApi(id).then(setC).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [id]);
  if (!c) return <div className="cv-muted">Carregando…</div>;
  const [label, color] = STATUS[c.status] || [c.status, "#8e8e93"];
  return (
    <div>
      <button className="pill-btn" onClick={onBack}><ArrowLeft size={14} /> Campanhas</button>
      <div className="lg-card camp-detail">
        <h2>{c.name}</h2>
        <span className="cv-tag" style={{ "--tag": color }}>{label}</span>
        {c.pauseReason && <div className="fe-insp-warn">{c.pauseReason}</div>}
        <div className="camp-msg">{String(c.message || "").startsWith("@@TPL@@") ? `Template: ${(() => { try { return JSON.parse(c.message.slice(7)).name; } catch { return ""; } })()}` : c.message}</div>
        <div className="fe-insp-stats">
          <div><strong>{c.total}</strong><span>destinatários</span></div>
          <div><strong>{c.sent}</strong><span>enviadas</span></div>
          <div><strong>{c.failed}</strong><span>falharam</span></div>
          <div><strong>{Math.max(0, c.total - c.sent - c.failed)}</strong><span>na fila</span></div>
        </div>
      </div>
      <div className="lg-card contacts-list" style={{ marginTop: 12 }}>
        {c.recipients.map((r) => (
          <div key={r.id} className="contact-row">
            <div className="contact-info"><strong>{r.name || "—"}</strong><span>+{r.phone}{r.error ? ` · ${r.error}` : ""}</span></div>
            <span className={`invoice-badge ${r.status === "sent" ? "paid" : r.status === "failed" ? "overdue" : ""}`}>{R_STATUS[r.status]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CampaignsPage({ canEdit }) {
  const [list, setList] = useState([]);
  const [balance, setBalance] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    getCampaigns().then(setList).catch((e) => setError(errText(e)));
    getCredits().then((d) => setBalance(d.balance)).catch(() => {});
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);

  const [cFilter, setCFilter] = useState("all");
  if (openId) return <div className="page"><CampaignDetail id={openId} onBack={() => setOpenId(null)} /></div>;

  const act = async (id, action) => {
    setError(null);
    try {
      await campaignActionApi(id, action);
    } catch (e) {
      setError(errText(e));
    }
    load();
  };

  return (
    <div className="page">
      <div className="pg-top">
        <h1>Campanhas</h1>
        <div className="pg-tabs">
          {[["all", "Todas"], ["scheduled", "Agendadas"], ["done", "Enviadas"]].map(([k, l]) => (
            <button key={k} className={cFilter === k ? "on" : ""} onClick={() => setCFilter(k)}>{l}</button>
          ))}
        </div>
        <span className="pg-sp" />
        <span className="pg-credit"><Coins size={15} /> <b>{balance}</b> créditos</span>
        {canEdit && <button className="pg-btn p" onClick={() => setShowNew(true)}><Plus size={15} /> Nova campanha</button>}
      </div>
      {error && <div className="admin-feedback error" style={{ margin: "12px 0" }}>{error}</div>}

      <div className="cp-kpis">
        <div className="cp-kpi"><small>Mensagens enviadas</small><b>{list.reduce((n, c) => n + (c.sent || 0), 0).toLocaleString("pt-BR")}</b></div>
        <div className="cp-kpi"><small>Em andamento</small><b>{list.filter((c) => ["running", "scheduled"].includes(c.status)).length}</b></div>
        <div className="cp-kpi"><small>Falhas</small><b>{list.reduce((n, c) => n + (c.failed || 0), 0).toLocaleString("pt-BR")}</b></div>
        <div className="cp-kpi"><small>Créditos disponíveis</small><b>{balance}</b></div>
      </div>

      <div className="ct-table cp-table">
        <div className="ct-tr ct-th"><span>Campanha</span><span>Tipo</span><span>Público</span><span>Progresso</span><span>Status</span><span /></div>
        {list.filter((c) => cFilter === "all" || (cFilter === "scheduled" ? c.status === "scheduled" : c.status === "done")).map((c) => {
          const [label, color] = STATUS[c.status] || [c.status, "#8e8e93"];
          const pct = c.total ? Math.round(((c.sent + c.failed) / c.total) * 100) : 0;
          const tpl = String(c.message || "").startsWith("@@TPL@@");
          return (
            <div className="ct-tr" key={c.id}>
              <span className="cp-name" onClick={() => setOpenId(c.id)}>
                <strong>{c.name}</strong>
                <small>{c.status === "scheduled" ? `Agendada para ${when(c.scheduledAt)}` : `Criada em ${when(c.createdAt)}`}</small>
                {c.pauseReason && c.status === "paused" && <small className="camp-pause">{c.pauseReason}</small>}
              </span>
              <span className="ct-phone">{tpl ? "Template oficial" : c.mediaUrl ? "Texto + anexo" : "Texto"}</span>
              <span className="ct-phone">{c.total} contato(s)</span>
              <span className="cp-prog"><span className="cp-bar"><i style={{ width: `${pct}%`, background: color }} /></span><small>{c.sent}/{c.total}{c.failed ? ` · ${c.failed} falhas` : ""}</small></span>
              <span><span className="cp-st" style={{ "--c": color }}>{label}</span></span>
              <span className="ct-r ct-acts">
                {canEdit && ["draft", "paused", "scheduled"].includes(c.status) && (
                  <button className="ct-btn icon" title="Enviar agora" onClick={() => act(c.id, "start")}><Play size={14} /></button>
                )}
                {canEdit && c.status === "running" && <button className="ct-btn icon" title="Pausar" onClick={() => act(c.id, "pause")}><Pause size={14} /></button>}
                {canEdit && ["running", "paused", "scheduled"].includes(c.status) && (
                  <button className="ct-btn icon" title="Cancelar" onClick={() => act(c.id, "cancel")}><XCircle size={14} /></button>
                )}
                {canEdit && !["running"].includes(c.status) && (
                  <button className="ct-btn icon" title="Apagar" onClick={async () => { await deleteCampaignApi(c.id).catch(() => {}); load(); }}><Trash2 size={14} /></button>
                )}
              </span>
            </div>
          );
        })}
        {!list.length && !error && <div className="cv-empty">Nenhuma campanha ainda.</div>}
      </div>

      {showNew && <NewCampaign balance={balance} onClose={() => setShowNew(false)} onCreated={load} />}
    </div>
  );
}
