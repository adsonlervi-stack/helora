import { askConfirm, askPrompt } from "../dialogs.js";
import React, { useEffect, useState } from "react";
import { Attendants } from "./IaHeloraPage.jsx";
import {
  Trash2,
  Bot,
  ChevronRight,
  ArrowLeft,
  MessageSquareText,
  MessagesSquare,
  Tag,
  Building2,
  Users,
  Clock3,
  Smartphone,
  Pencil,
  Plus,
  KeyRound,
  Copy, Bell, ShieldCheck, History, CalendarClock, Plug, Target, Eye, EyeOff, Search, Moon, Database, Headphones, ShoppingCart, SlidersHorizontal, Settings as SettingsIcon, Zap, RefreshCw, MoreVertical, Flag } from "lucide-react";
import { SpecialHoursTab } from "./Away.jsx";
import ScheduledMessagesTab from "./ScheduledMessagesTab.jsx";
import KeywordRoutesTab from "./KeywordRoutesTab.jsx";
import IntegrationsHub from "./IntegrationsHub.jsx";
import CloseReasonsTab from "./CloseReasonsTab.jsx";
import { GoalsTab } from "./Goals.jsx";
import { AwayButton, OnlineDot, presenceApi } from "./Away.jsx";
import { Sheet, Group, Row, Button, Switch } from "./ui.jsx";
import { notify } from "../dialogs.js";
import { api } from "../api.js";
import { Star } from "lucide-react";
import { QuickReplyEditor, scopeLabel } from "./QuickReplies.jsx";
import { getAllCannedResponses, updateCannedResponseApi } from "../api.js";
import { getWebhooks, createWebhook, updateWebhook, deleteWebhook, testWebhook } from "../api.js";
import { AccessLogList } from "./AdminPage.jsx";
import { crm as crmApi } from "../api.js";
import {
  getAutoReplies,
  createAutoReply,
  removeAutoReply,
  getCannedResponses,
  createCannedResponseApi,
  removeCannedResponse,
  getLabels,
  createLabelApi,
  removeLabel,
  updateLabelApi,
  updateDepartmentApi,
  getDepartments,
  getAllDepartments,
  createDepartmentApi,
  removeDepartment,
  getTeam,
  setProfileDepartmentsApi,
  createTeamMemberApi,
  updateTeamMemberApi,
  setTeamMemberPasswordApi,
  removeTeamMemberApi,
  getChannels,
  getGroups,
  getMemberPermissions,
  getApiKeys,
  createApiKeyApi,
  revokeApiKeyApi,
  API_BASE,
  getAccountSettingsApi,
  updateAccountSettingsApi,
  getAccountTabsApi,
  getSignPolicy,
  saveSignPolicy,
  getAccessLogsApi,
  setAgentTabsApi
} from "../api.js";
import BusinessHoursEditor from "./BusinessHoursEditor.jsx";
import { SOUNDS, NOTIFY_EVENTS, getNotifyPrefs, setNotifyPrefs, playSound, enableNotify, notifyEnabled, mascotSoundsOn, setMascotSounds, playMascot, notifyStatus, testNotify } from "../notifications.js";

const CARDS = [
  { key: "aiagents", group: "adv", label: "Atendentes IA", desc: "IA que responde sozinha em cada canal", icon: Bot, ownerOnly: true },
  { key: "attendance", group: "cad", label: "Pesquisa de satisfação", desc: "Ligar, desligar e editar a pesquisa (nota de 1 a 5 ao encerrar)", icon: Star, ownerOnly: true },
  { key: "hours", group: "cad", label: "Horário de atendimento", desc: "Dias, horários e a mensagem automática fora do horário", icon: Clock3, ownerOnly: true },
  {
    key: "notify",
    group: "atd",
    label: "Notificações e sons",
    desc: "O que avisa e qual som toca para cada tipo",
    icon: Bell
  },
  {
    key: "auto",
    group: "atd",
    label: "Respostas automáticas",
    desc: "Palavra-chave → resposta pronta do bot",
    icon: MessageSquareText
  },
  {
    key: "canned",
    group: "atd",
    label: "Mensagens rápidas",
    desc: "Respostas prontas suas e da equipe para usar no chat",
    icon: MessagesSquare
  },
  { key: "perms", group: "cad", label: "Abas do atendente", desc: "O que o atendente pode ver no menu", icon: ShieldCheck },
  { key: "goals", group: "vnd", label: "Meta de vendas", desc: "Metas de vendas em valor e quantidade, medidas pelo CRM", icon: Target, ownerOnly: true },
  { key: "access", group: "adv", label: "Log de acessos", desc: "Quem entrou no sistema, quando e de onde (IP)", icon: History },
  { key: "labels", group: "atd", label: "Etiquetas", desc: "Configurar as etiquetas das conversas", icon: Tag },
  { key: "closereasons", group: "atd", label: "Motivos de fechamento", desc: "Motivo obrigatório ao encerrar e pesquisa de satisfação", icon: Flag },
  { key: "departments", group: "cad", label: "Setores", desc: "Cadastro de setores e filas de atendimento", icon: Building2 },
  {
    key: "team",
    group: "cad",
    label: "Usuários e equipe",
    desc: "Cadastrar usuários, permissões e setores de cada um",
    icon: Users
  },
  {
    key: "scheduled",
    group: "atd",
    label: "Mensagens agendadas",
    desc: "Programe um envio para data/hora futura",
    icon: CalendarClock
  },
  { key: "keywords", group: "atd", label: "Palavras-chave", desc: "Cliente digita um nome ou palavra e cai no atendente ou setor certo", icon: KeyRound, ownerOnly: true },
  { key: "special", group: "cad", label: "Horário especial e feriados", desc: "Fechar canais num dia ou período fora do normal", icon: CalendarClock },
  {
    key: "devices",
    group: "cad",
    label: "Canais",
    desc: "Gerenciar WhatsApp, Messenger e Instagram",
    icon: Smartphone,
    external: true
  },
  { key: "api", group: "adv", label: "API e integrações", desc: "Chave, webhooks e documentação da API", icon: Plug, ownerOnly: true }
];

const CFG_GROUPS = [
  { key: "cad", label: "Cadastros", icon: Database, order: ["devices", "departments", "team", "perms", "hours", "attendance", "special"] },
  { key: "atd", label: "Atendimento", icon: Headphones, order: ["canned", "auto", "labels", "closereasons", "keywords", "scheduled", "notify"] },
  { key: "vnd", label: "Vendas", icon: ShoppingCart, order: ["goals"] },
  { key: "adv", label: "Avançado", icon: SlidersHorizontal, order: ["aiagents", "api", "access"] }
];

const CFG_SLUGS = { aiagents: "atendentes-ia", attendance: "pesquisa-de-satisfacao", hours: "horario-de-atendimento", notify: "notificacoes", auto: "respostas-automaticas", canned: "respostas-rapidas", perms: "abas-do-atendente", goals: "metas", access: "log-de-acessos", labels: "etiquetas", departments: "setores", team: "equipe", scheduled: "mensagens-agendadas", special: "horario-especial", keywords: "palavras-chave", devices: "dispositivos", api: "api" };
const CFG_BY_SLUG = Object.fromEntries(Object.entries(CFG_SLUGS).map(([k, v]) => [v, k]));

export default function SettingsPage({ onGoToChannels, canManage = false, apiEnabled = false, profile = null }) {
  // Subpágina no endereço: /configuracoes/equipe etc. (F5 volta para a mesma)
  const [tab, setTabState] = useState(() => { const p = window.location.pathname.split("/").filter(Boolean); return p[0] === "configuracoes" && p[1] ? (CFG_BY_SLUG[p[1]] || null) : null; });
  const setTab = (k) => { setTabState(k); try { const url = "/configuracoes" + (k ? "/" + (CFG_SLUGS[k] || k) : ""); if (window.location.pathname !== url) window.history.pushState(null, "", url); } catch {} };
  useEffect(() => { const on = () => { const p = window.location.pathname.split("/").filter(Boolean); if (p[0] === "configuracoes") setTabState(p[1] ? (CFG_BY_SLUG[p[1]] || null) : null); }; window.addEventListener("popstate", on); return () => window.removeEventListener("popstate", on); }, []);
  const [cfgQ, setCfgQ] = useState("");
  useEffect(() => {
    const on = (e) => e.detail === "settings" && setTab(null);
    window.addEventListener("helora:nav-reset", on);
    return () => window.removeEventListener("helora:nav-reset", on);
  }, []);

  if (tab === null) {
    const q = cfgQ.trim().toLowerCase();
    const visible = CARDS.filter((c) => (!c.ownerOnly || canManage) && (c.key !== "api" || apiEnabled) && (!q || (c.label + " " + c.desc).toLowerCase().includes(q)));
    const total = CARDS.filter((c) => (!c.ownerOnly || canManage) && (c.key !== "api" || apiEnabled)).length;
    return (
      <div className="page cfg-home">
        <div className="cfg-head">
          <div className="cfg-head-ic"><SettingsIcon size={22} /></div>
          <div className="cfg-head-tx">
            <h1>Configurações</h1>
            <p>Gerencie todas as configurações da sua conta e canais</p>
          </div>
          <span className="pg-sp" />
          <div className="cfg-search"><Search size={17} /><input placeholder="Buscar configuração" value={cfgQ} onChange={(e) => setCfgQ(e.target.value)} /></div>
          <span className="cfg-total" title="Configurações disponíveis"><SlidersHorizontal size={15} />{total}</span>
        </div>
        {CFG_GROUPS.map((g) => {
          const items = g.order.map((k) => visible.find((c) => c.key === k)).filter(Boolean);
          if (!items.length) return null;
          const GIcon = g.icon;
          return (
            <section key={g.key} className="cfg-sec">
              <div className="cfg-sec-h"><GIcon size={19} /><span>{g.label}</span><em>{items.length}</em></div>
              <div className="cfg-grid">
                {items.map(({ key, label, desc, icon: Icon, external }) => (
                  <button key={key} className="cfg-card" onClick={() => (external ? onGoToChannels?.() : setTab(key))}>
                    <span className="cfg-card-ic"><Icon size={20} /></span>
                    <span className="cfg-card-tx"><b>{label}</b><small>{desc}</small></span>
                    <ChevronRight size={18} className="cfg-card-go" />
                  </button>
                ))}
              </div>
            </section>
          );
        })}
        {!visible.length && <div className="cfg-empty">Nenhuma configuração encontrada para “{cfgQ}”.</div>}
      </div>
    );
  }

  const current = CARDS.find((c) => c.key === tab);

  return (
    <div className="page">
      <div className="set-crumb">
        <button onClick={() => setTab(null)}>Configurações</button>
        <ChevronRight size={18} />
        <h1>{current?.label}</h1>
      </div>

      {tab === "aiagents" && canManage && <Attendants isManager={canManage} />}
      {tab === "auto" && <AutoRepliesTab />}
      {tab === "canned" && <CannedResponsesTab canManage={canManage} profile={profile} />}
      {tab === "attendance" && canManage && <CsatTab />}
      {tab === "hours" && canManage && <AttendanceTab />}
      {tab === "notify" && <NotifyTab />}
      {tab === "labels" && <LabelsTab />}
      {tab === "closereasons" && <CloseReasonsTab canManage={canManage} />}
      {tab === "perms" && canManage && <AgentTabsTab />}
      {tab === "goals" && canManage && <GoalsTab />}
      {tab === "access" && canManage && <AccessTab />}
      {tab === "departments" && <DepartmentsTab />}
      {tab === "team" && <TeamTab canManage={canManage} profile={profile} />}
      {tab === "scheduled" && <ScheduledMessagesTab />}
      {tab === "special" && <SpecialHoursTab />}
      {tab === "keywords" && canManage && <KeywordRoutesTab />}
      {tab === "api" && canManage && apiEnabled && <ApiTab />}
    </div>
  );
}

function AutoRepliesTab() {
  const [replies, setReplies] = useState([]);
  const [keyword, setKeyword] = useState("");
  const [response, setResponse] = useState("");

  const load = () => getAutoReplies().then(setReplies).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!keyword.trim() || !response.trim()) return;
    await createAutoReply(keyword.trim(), response.trim());
    setKeyword("");
    setResponse("");
    load();
  };

  const handleDelete = async (id) => {
    await removeAutoReply(id);
    load();
  };

  return (
    <div className="card">
      <div className="card-title">Respostas automáticas por palavra-chave</div>
      <div className="card-subtitle">
        O bot responde sozinho quando a mensagem tiver a palavra-chave.
      </div>

      <form className="reply-form" onSubmit={handleAdd}>
        <input
          className="keyword"
          placeholder="palavra-chave"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
        <input
          className="response"
          placeholder="Resposta que o bot deve enviar..."
          value={response}
          onChange={(e) => setResponse(e.target.value)}
        />
        <button type="submit">Adicionar</button>
      </form>

      <div>
        {replies.map((r) => (
          <div className="reply-item" key={r.id}>
            <span className="reply-keyword">{r.keyword}</span>
            <span className="reply-response">{r.response}</span>
            <button className="reply-delete" onClick={() => handleDelete(r.id)}>
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        {replies.length === 0 && (
          <div style={{ color: "var(--text-muted)", fontSize: 13, padding: "8px 0" }}>
            Nenhuma resposta automática cadastrada ainda.
          </div>
        )}
      </div>
    </div>
  );
}

function NotifyStatus({ onChange }) {
  const [st, setSt] = useState(notifyStatus);
  const [tested, setTested] = useState(null);
  useEffect(() => {
    const r = () => setSt(notifyStatus());
    window.addEventListener("helora:sound-unlocked", r);
    const t = setInterval(r, 3000);
    return () => { window.removeEventListener("helora:sound-unlocked", r); clearInterval(t); };
  }, []);
  const row = (ok, label, text, action) => (
    <div className={`nst-row ${ok === true ? "ok" : ok === false ? "bad" : "warn"}`}>
      <span className="nst-dot" /><div><b>{label}</b><small>{text}</small></div>{action}
    </div>
  );
  return (
    <div className="nst">
      {row(st.perm === "granted" && st.on, "Avisos do sistema",
        st.perm === "granted" && st.on ? "Ligados: aparecem no canto da tela mesmo com o Helora minimizado."
          : st.perm === "denied" ? "Bloqueados no navegador. Clique no cadeado ao lado do endereço do site → Notificações → Permitir, e recarregue."
          : st.perm === "unsupported" ? "Este navegador não tem avisos do sistema."
          : "Desligados neste navegador.",
        st.perm !== "denied" && !(st.perm === "granted" && st.on) && st.perm !== "unsupported"
          ? <button className="pill-btn primary" onClick={async () => { await enableNotify(); setSt(notifyStatus()); onChange?.(); }}><Bell size={14} /> Ligar</button> : null)}
      {row(st.push ? true : null, "Aviso com o Helora fechado", st.push ? "Ligado: chega aviso mesmo com a aba fechada (navegador aberto)." : "Liga junto com os avisos do sistema.")}
      {row(!st.soundBlocked, "Som", st.soundBlocked ? "Aguardando o primeiro clique: o navegador só libera o som depois que você clica na página." : "Liberado.")}
      {row(true, "Contador na aba", "O título mostra (3) e o ícone ganha a bolinha vermelha com as não lidas.")}
      {!st.installed && <div className="nst-tip">Dica: instale o Helora como aplicativo (no Chrome, ícone de instalar na barra de endereço). Assim o som da abertura e dos avisos sai sempre, sem precisar de clique.</div>}
      <div className="nst-test">
        <button className="pill-btn primary" onClick={() => setTested(testNotify())}>Testar notificação completa</button>
        {tested !== null && <small>{tested ? "Enviado: você deve ter ouvido o som, visto o aviso no canto da tela e a bolinha na aba." : "Som e bolinha testados. Os avisos do sistema estão desligados: clique em Ligar acima."}</small>}
      </div>
    </div>
  );
}

function NotifyTab() {
  const [prefs, setPrefs] = useState(getNotifyPrefs);
  const [desk, setDesk] = useState(notifyEnabled());
  const update = (k, patch) => {
    const next = { ...prefs, [k]: { ...prefs[k], ...patch } };
    setPrefs(next);
    setNotifyPrefs(next);
  };
  return (
    <div className="card">
      <div className="card-title">Notificações e sons</div>
      <div className="card-subtitle">Escolha os avisos e o som de cada um neste aparelho.</div>
      <NotifyStatus onChange={() => setDesk(notifyEnabled())} />
      <div className="notify-list">
        {Object.entries(NOTIFY_EVENTS).map(([k, ev]) => (
          <div key={k} className="notify-row">
            <label className="bh-switch">
              <input type="checkbox" checked={prefs[k].on} onChange={(e) => update(k, { on: e.target.checked })} />
              <span>{ev.label}</span>
            </label>
            <div className="notify-sound">
              <select className="deal-stage-select" value={prefs[k].sound} disabled={!prefs[k].on} onChange={(e) => { update(k, { sound: e.target.value }); playSound(e.target.value); }}>
                {Object.entries(SOUNDS).map(([sk, sv]) => <option key={sk} value={sk}>{sv.label}</option>)}
              </select>
              <button className="pill-btn" disabled={!prefs[k].on} onClick={() => playSound(prefs[k].sound)} title="Ouvir">▶</button>
            </div>
          </div>
        ))}
        <MascotSoundRow />
      </div>
    </div>
  );
}

function MascotSoundRow() {
  const [on, setOn] = useState(mascotSoundsOn());
  return (
    <div className="notify-row">
      <label className="bh-switch">
        <input type="checkbox" checked={on} onChange={(e) => { setMascotSounds(e.target.checked); setOn(e.target.checked); if (e.target.checked) playMascot("hello", true); }} />
        <span>Sons do mascote (boas-vindas, comemorações e clique)</span>
      </label>
      <div className="notify-sound">
        <button className="pill-btn" onClick={() => playMascot("hello", true)}>Oi</button>
        <button className="pill-btn" onClick={() => playMascot("yay", true)}>Comemoração</button>
        <button className="pill-btn" onClick={() => playMascot("boop", true)}>Clique</button>
      </div>
    </div>
  );
}

function AttendanceTab() {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    getAccountSettingsApi().then(setSt).catch((e) => setMsg({ ok: false, text: e.response?.data?.error || e.message }));
  }, []);
  const save = async (patch) => {
    try {
      setSt(await updateAccountSettingsApi(patch));
      setMsg({ ok: true, text: "Salvo." });
      setTimeout(() => setMsg(null), 2000);
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || e.message });
    }
  };
  if (!st) return msg ? <div className="admin-feedback error">{msg.text}</div> : <div className="cv-muted">Carregando…</div>;
  return (
    <>
      <div className="card">
        <div className="card-title">Horário de atendimento da empresa</div>
        <div className="card-subtitle">
          Fora do horário, o cliente recebe o aviso automático.
        </div>
        <BusinessHoursEditor value={st.businessHours} onChange={(bh) => setSt({ ...st, businessHours: bh })} />
        <button className="connect-btn" style={{ marginTop: 12 }} onClick={() => save({ businessHours: st.businessHours })}>Salvar horário</button>
      </div>
      {msg && <div className={`admin-feedback ${msg.ok ? "success" : "error"}`} style={{ marginTop: 10 }}>{msg.text}</div>}
    </>
  );
}

/** Pesquisa de satisfação: liga/desliga e edita os textos. */
function CsatTab() {
  const [st, setSt] = useState(null);
  const [tx, setTx] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getAccountSettingsApi().then(setSt).catch((e) => notify(e.response?.data?.error || e.message, "error"));
    api.get("/csat-config").then((r) => setTx(r.data)).catch(() => setTx({ question: "", thanks: "", lowThanks: "" }));
  }, []);
  if (!st || !tx) return <div className="cv-muted">Carregando…</div>;
  const toggle = async (v) => {
    try { setSt(await updateAccountSettingsApi({ csatEnabled: v })); notify(v ? "Pesquisa ligada." : "Pesquisa desligada.", "success"); }
    catch (e) { notify(e.response?.data?.error || e.message, "error"); }
  };
  const saveTexts = async () => {
    setBusy(true);
    try { setTx({ ...tx, ...(await api.put("/csat-config", tx)).data }); notify("Pesquisa salva.", "success"); }
    catch (e) { notify(e.response?.data?.error || e.message, "error"); }
    setBusy(false);
  };
  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="csat-head">
          <div>
            <div className="card-title">Pesquisa de satisfação</div>
            <div className="card-subtitle">Ao encerrar um atendimento, o cliente recebe a pergunta e responde com uma nota de 1 a 5. As notas aparecem em Relatórios.</div>
          </div>
          <Switch checked={!!st.csatEnabled} onChange={toggle} />
        </div>
      </div>
      <div className={`card${st.csatEnabled ? "" : " csat-off"}`}>
        <div className="card-title">Mensagens da pesquisa</div>
        <div className="card-subtitle">Edite o que o cliente recebe. Deixe em branco para usar o texto padrão.</div>
        <label className="csat-field"><span>Pergunta (enviada ao encerrar)</span>
          <textarea rows={3} value={tx.question || ""} onChange={(e) => setTx({ ...tx, question: e.target.value })} placeholder={tx.defaults?.question} />
          <small>Peça para o cliente responder só com o número de 1 a 5.</small>
        </label>
        <label className="csat-field"><span>Agradecimento (depois da nota)</span>
          <textarea rows={2} value={tx.thanks || ""} onChange={(e) => setTx({ ...tx, thanks: e.target.value })} placeholder="Muito obrigado pela sua avaliação!" />
        </label>
        <label className="csat-field"><span>Resposta para nota baixa (1 ou 2) <em>opcional</em></span>
          <textarea rows={2} value={tx.lowThanks || ""} onChange={(e) => setTx({ ...tx, lowThanks: e.target.value })} placeholder="Sentimos muito. Um gestor vai entrar em contato para entender o que aconteceu." />
          <small>Em branco, a nota baixa recebe o mesmo agradecimento.</small>
        </label>
        <div className="csat-preview">
          <span>Como o cliente vê</span>
          <div className="csat-bubble out">{tx.question || tx.defaults?.question}</div>
          <div className="csat-bubble in">5</div>
          <div className="csat-bubble out">{tx.thanks || "Muito obrigado pela sua avaliação! 🙏"}</div>
        </div>
        <button className="connect-btn" style={{ marginTop: 14, width: "auto", padding: "0 22px", height: 38 }} disabled={busy} onClick={saveTexts}>{busy ? "Salvando…" : "Salvar pesquisa"}</button>
      </div>
      <p className="cv-muted" style={{ marginTop: 12 }}>Dá para não mandar a pesquisa em casos específicos em Motivos de fechamento (por motivo).</p>
    </>
  );
}

// Campos de template = {{...}} que não são variáveis automáticas ({{primeiro_nome}}, {{saudacao}}…)
const AUTO_VARS = /^(saudacao|primeiro_nome|firstname|nome|name|nome_completo|sobrenome|lastname|protocolo|dia|hora|atendente)$/i;
const tplFields = (t) => [...new Set((String(t || "").match(/\{\{\s*([^}]+?)\s*\}\}/g) || []).map((x) => x.slice(2, -2).trim()).filter((x) => !AUTO_VARS.test(x)))];

function CannedResponsesTab({ canManage, profile }) {
  const [items, setItems] = useState([]);
  const [team, setTeam] = useState([]);
  const [deps, setDeps] = useState([]);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [err, setErr] = useState(null);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  const me = profile?.id;

  const load = () => (canManage ? getAllCannedResponses() : getCannedResponses()).then(setItems).catch((e) => setErr(e.response?.data?.error || e.message));
  useEffect(() => {
    load();
    getTeam().then((t) => setTeam(Array.isArray(t) ? t : t?.members || [])).catch(() => {});
    getDepartments().then(setDeps).catch(() => {});
  }, []);
  useEffect(() => { if (!menu) return; const h = () => setMenu(null); setTimeout(() => document.addEventListener("click", h, { once: true }), 0); return () => document.removeEventListener("click", h); }, [menu]);
  const nameOf = (id) => (id === me ? "você" : team.find((m) => m.id === id)?.name || "");
  const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();

  const setScope = async (r, scope, departmentId) => {
    try { await updateCannedResponseApi(r.id, { scope, departmentId }); load(); } catch (e) { setErr(e.response?.data?.error || e.message); }
  };
  const del = async (r) => {
    if (!(await askConfirm(`Apagar a mensagem rápida /${r.shortCode}?`))) return;
    try { await removeCannedResponse(r.id); load(); } catch (e) { setErr(e.response?.data?.error || e.message); }
  };

  const isMine = (r) => r.scope === "personal" && r.ownerId === me;
  const counts = {
    all: items.length,
    team: items.filter((r) => r.scope === "team").length,
    department: items.filter((r) => r.scope === "department").length,
    mine: items.filter(isMine).length,
    others: items.filter((r) => r.scope === "personal" && r.ownerId !== me).length,
    templates: items.filter((r) => tplFields(r.content).length).length
  };
  const list = items.filter((r) =>
    (filter === "all" || (filter === "templates" ? tplFields(r.content).length > 0 : filter === "mine" ? isMine(r) : filter === "others" ? r.scope === "personal" && r.ownerId !== me : r.scope === filter)) &&
    (!q || (r.shortCode + " " + r.content).toLowerCase().includes(q.toLowerCase())));

  return (
    <div className="qrt">
      <div className="qrt-head">
        <span className="qrt-ic"><Zap size={20} /></span>
        <div className="qrt-ht"><b>Mensagens rápidas</b><small>Atalhos de resposta para usar no atendimento. Na conversa, digite <code>/</code> e o atalho.</small></div>
        <span className="pg-sp" />
        <span className="qrt-stat">{counts.all} no total</span>
        {counts.others + counts.mine > 0 && <span className="qrt-stat warn">{counts.others + counts.mine} pessoais</span>}
        <button className="qrt-refresh" title="Atualizar" onClick={load}><RefreshCw size={16} /></button>
        <button className="qrt-add" onClick={() => setEditing({})}><Plus size={16} /> Adicionar</button>
      </div>
      <div className="qrt-bar">
        <div className="qrt-search"><Search size={16} /><input placeholder="Buscar por atalho ou mensagem" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="qrt-seg">
          {[["all", "Todas"], ["templates", "Templates"], ["team", "Equipe"], ["department", "Setor"], ["mine", "Minhas"], ...(canManage && counts.others ? [["others", "De outros"]] : [])].map(([k, l]) => (
            <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}<em>{counts[k]}</em></button>
          ))}
        </div>
      </div>
      {err && <div className="admin-feedback error">{err}</div>}

      <div className="qrt-table">
        <div className="qrt-tr qrt-th"><span>Atalho</span><span>Mensagem</span><span>Criado por</span><span>Visibilidade</span><span>Ações</span></div>
        {list.map((r) => {
          const creator = nameOf(r.createdBy);
          const canEdit = r.scope !== "personal" || isMine(r) || canManage;
          const canDel = r.scope === "personal" ? isMine(r) || canManage : canManage || r.createdBy === me;
          return (
            <div className="qrt-tr" key={r.id}>
              <span className="qrt-code"><i><Zap size={14} /></i><b>/{r.shortCode}</b></span>
              <span className="qrt-msg" title={r.content}>{tplFields(r.content).length > 0 && <em className="qrt-tpl">Template · {tplFields(r.content).length} {tplFields(r.content).length === 1 ? "campo" : "campos"}</em>}{r.attachment && <em className="qrt-tpl">Anexo</em>}{r.content}</span>
              <span className="qrt-by">{creator ? <><i>{initials(creator === "você" ? profile?.name : creator)}</i>{creator === "você" ? "Você" : creator}</> : <small>—</small>}</span>
              <span><em className={`qrt-vis ${r.scope}`}>{scopeLabel(r, deps, nameOf)}</em></span>
              <span className="qrt-act">
                {canEdit && <button title="Editar" onClick={() => setEditing(r)}><Pencil size={15} /></button>}
                {(canEdit || canDel) && (
                  <span className="qrt-more">
                    <button title="Mais" onClick={(e) => { e.stopPropagation(); setMenu(menu === r.id ? null : r.id); }}><MoreVertical size={16} /></button>
                    {menu === r.id && (
                      <div className="qrt-menu" onClick={(e) => e.stopPropagation()}>
                        {r.scope !== "team" && canEdit && <button onClick={() => { setMenu(null); setScope(r, "team"); }}><Users size={14} /> Liberar para a equipe</button>}
                        {canEdit && deps.map((d) => (r.scope !== "department" || r.departmentId !== d.id) && (
                          <button key={d.id} onClick={() => { setMenu(null); setScope(r, "department", d.id); }}><Building2 size={14} /> Só o setor {d.name}</button>
                        ))}
                        {canDel && <button className="del" onClick={() => { setMenu(null); del(r); }}><Trash2 size={14} /> Apagar</button>}
                      </div>
                    )}
                  </span>
                )}
              </span>
            </div>
          );
        })}
        {!list.length && <div className="qrt-empty">{items.length ? "Nenhuma mensagem com esse filtro." : "Nenhuma mensagem rápida ainda. Clique em Adicionar."}</div>}
      </div>
      <div className="qrt-foot">Exibindo {list.length} de {items.length}</div>

      {editing && <QuickReplyEditor initial={editing} agentName={profile?.name} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

// Paleta de cores das etiquetas (6 tons × 5 famílias) + cor livre
const PRESET_COLORS = [
  "#2b82ea", "#0a84ff", "#5ac8fa", "#64d2ff", "#1e5aa8", "#0b3d91",
  "#1f9d6b", "#34c759", "#30d158", "#00a884", "#0f766e", "#65a30d",
  "#dd8a1f", "#ff9f0a", "#ffcc00", "#f59e0b", "#b45309", "#a16207",
  "#d94f4f", "#ff3b30", "#ff2d55", "#e11d48", "#be185d", "#9f1239",
  "#6228d7", "#af52de", "#bf5af2", "#5e5ce6", "#8e8e93", "#3a3a3c"
];

function LabelsTab() {
  const [labels, setLabels] = useState([]);
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState(null); // { id?, title, color }
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = () => getLabels().then(setLabels).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  const save = async () => {
    const title = String(edit?.title || "").trim();
    if (!title) return setErr("Dê um nome para a etiqueta.");
    setSaving(true);
    setErr(null);
    try {
      if (edit.id) await updateLabelApi(edit.id, { title, color: edit.color });
      else await createLabelApi(title, edit.color);
      setEdit(null);
      load();
    } catch (e) {
      setErr(e.response?.data?.error || e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (l) => {
    if (!(await askConfirm(`Apagar a etiqueta "${l.title}"? Ela sai de todas as conversas.`))) return;
    await removeLabel(l.id);
    load();
  };

  const term = q.trim().toLowerCase();
  const shown = labels.filter((l) => !term || l.title.toLowerCase().includes(term));

  return (
    <div className="card lb-page">
      <div className="lb-head">
        <div>
          <div className="card-title">Etiquetas</div>
          <div className="card-subtitle">Organize e filtre as conversas por assunto. O nome fica do jeito que você escrever.</div>
        </div>
        <Button onClick={() => { setErr(null); setEdit({ title: "", color: PRESET_COLORS[0] }); }}><Plus size={15} /> Nova etiqueta</Button>
      </div>

      {labels.length > 6 && (
        <div className="pg-search" style={{ margin: "4px 0 12px" }}><Search size={15} /><input placeholder="Buscar etiqueta" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      )}

      <div className="lb-list">
        {shown.map((l) => (
          <div className="lb-row" key={l.id}>
            <span className="lb-dot" style={{ background: l.color }} />
            <span className="label-chip" style={{ "--chip-color": l.color }}>{l.title}</span>
            <span className="lb-sp" />
            <button className="cv-icon-btn" title="Editar" onClick={() => { setErr(null); setEdit({ id: l.id, title: l.title, color: l.color || PRESET_COLORS[0] }); }}><Pencil size={15} /></button>
            <button className="cv-icon-btn" title="Apagar" onClick={() => handleDelete(l)}><Trash2 size={15} /></button>
          </div>
        ))}
        {labels.length === 0 && <div className="lb-empty">Nenhuma etiqueta ainda. Clique em <strong>Nova etiqueta</strong> para criar a primeira.</div>}
        {labels.length > 0 && shown.length === 0 && <div className="lb-empty">Nenhuma etiqueta com esse nome.</div>}
      </div>

      {edit && (
        <Sheet
          title={edit.id ? "Editar etiqueta" : "Nova etiqueta"}
          subtitle="Escolha o nome e a cor."
          onClose={() => !saving && setEdit(null)}
          width={520}
          footer={<><Button variant="secondary" onClick={() => setEdit(null)} disabled={saving}>Cancelar</Button><Button onClick={save} disabled={saving}>{saving ? "Salvando…" : edit.id ? "Salvar" : "Criar etiqueta"}</Button></>}
        >
          {err && <div className="admin-feedback error" style={{ marginBottom: 12 }}>{err}</div>}
          <Group>
            <Row label="Nome">
              <input value={edit.title} autoFocus maxLength={40} placeholder="Ex.: Cliente VIP" onChange={(e) => setEdit((x) => ({ ...x, title: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && save()} />
            </Row>
          </Group>
          <Group title="Cor">
            <div className="lb-palette">
              {PRESET_COLORS.map((c) => (
                <button type="button" key={c} title={c} className={`lb-swatch ${edit.color?.toLowerCase() === c ? "on" : ""}`} style={{ background: c }} onClick={() => setEdit((x) => ({ ...x, color: c }))} />
              ))}
              <label className={`lb-swatch lb-custom ${!PRESET_COLORS.includes(edit.color?.toLowerCase()) ? "on" : ""}`} title="Outra cor" style={{ background: !PRESET_COLORS.includes(edit.color?.toLowerCase()) ? edit.color : undefined }}>
                <input type="color" value={edit.color || "#2b82ea"} onChange={(e) => setEdit((x) => ({ ...x, color: e.target.value }))} />
                {PRESET_COLORS.includes(edit.color?.toLowerCase()) && <Plus size={14} />}
              </label>
            </div>
          </Group>
          <Group title="Prévia">
            <div style={{ padding: "12px 14px" }}>
              <span className="label-chip" style={{ "--chip-color": edit.color }}>{edit.title.trim() || "Nome da etiqueta"}</span>
            </div>
          </Group>
        </Sheet>
      )}
    </div>
  );
}

function DepartmentsTab() {
  const [departments, setDepartments] = useState([]);
  const [name, setName] = useState("");

  const load = () => getAllDepartments().then(setDepartments).catch(console.error);
  useEffect(() => {
    load();
  }, []);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    await createDepartmentApi(name.trim());
    setName("");
    load();
  };

  const handleDelete = async (id) => {
    await removeDepartment(id);
    load();
  };

  return (
    <div className="card">
      <div className="card-title">Setores</div>
      <div className="card-subtitle">
        Atendentes veem só as conversas do próprio setor.
      </div>

      <form className="reply-form" onSubmit={handleAdd}>
        <input
          className="response"
          placeholder="Nome do setor..."
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit">Adicionar</button>
      </form>

      <div>
        {departments.map((d) => (
          <div className="reply-item" key={d.id}>
            <span className="reply-response" style={{ opacity: d.active === false ? 0.45 : 1 }}>{d.name}{d.active === false ? " (desativado)" : ""}</span>
            <AwayButton kind="departments" id={d.id} name={d.name} label="Horário/ausência" />
            <button className="reply-delete" title="Editar nome" onClick={async () => {
              const n = await askPrompt("Novo nome do setor:", d.name);
              if (n && n.trim()) { await updateDepartmentApi(d.id, { name: n.trim() }); load(); }
            }}><Pencil size={15} /></button>
            <button className="reply-delete" title={d.active === false ? "Ativar" : "Desativar"} onClick={async () => { await updateDepartmentApi(d.id, { active: d.active === false }); load(); }}>
              {d.active === false ? <Eye size={15} /> : <EyeOff size={15} />}
            </button>
            <button className="reply-delete" title="Excluir" onClick={async () => (await askConfirm(`Excluir o setor "${d.name}"?`)) && handleDelete(d.id)}>
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        {departments.length === 0 && (
          <div style={{ color: "var(--text-muted)", fontSize: 13, padding: "8px 0" }}>
            Nenhum setor cadastrado ainda.
          </div>
        )}
      </div>
    </div>
  );
}

const ROLE_LABEL = { owner: "Gestor", agent: "Atendente" };

/** Escolha de canais, setores e grupos que o usuário vê. */
function usePermissionOptions() {
  const [opts, setOpts] = useState({ channels: [], departments: [], groups: [] });
  useEffect(() => {
    Promise.all([getChannels().catch(() => []), getDepartments().catch(() => []), getGroups().catch(() => [])]).then(([channels, departments, groups]) =>
      setOpts({ channels, departments, groups })
    );
  }, []);
  return opts;
}

function PermissionPicker({ value, onChange, opts, role }) {
  const toggle = (key, id) => {
    const cur = value[key] || [];
    onChange({ ...value, [key]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };
  const Block = ({ title, hint, items, k, label }) => (
    <div className="perm-block">
      <div className="perm-title">{title}</div>
      <div className="perm-hint">{hint}</div>
      <div className="cv-chip-row">
        {items.map((it) => (
          <button type="button" key={it.id} className={`cv-chip ${(value[k] || []).includes(it.id) ? "active" : ""}`} onClick={() => toggle(k, it.id)}>
            {label(it)}
          </button>
        ))}
        {!items.length && <span className="cv-muted">Nenhum cadastrado ainda.</span>}
      </div>
    </div>
  );
  if (role === "owner") {
    return (
      <div className="perm-picker">
        <div className="perm-owner">Gestor vê todos os setores da empresa e pode criar canais e usuários. Abaixo, escolha os canais e os grupos de WhatsApp que ele vê.</div>
        <Block title="Canais" hint="Nenhum marcado = vê as conversas de todos os canais. Marcando, vê só as dos canais marcados." items={opts.channels} k="channelIds" label={(c) => c.name || c.platform} />
        <Block title="Grupos de WhatsApp" hint="Nenhum marcado = vê todos os grupos. Marcando, vê só os grupos marcados." items={opts.groups} k="groupIds" label={(g) => g.name || "Grupo"} />
      </div>
    );
  }
  return (
    <div className="perm-picker">
      <Block title="Canais" hint="Nenhum marcado = vê todos os canais" items={opts.channels} k="channelIds" label={(c) => c.name || c.platform} />
      <Block title="Setores" hint="Vê os atendimentos destes setores (e os atribuídos a ele)" items={opts.departments} k="departmentIds" label={(d) => d.name} />
      <Block title="Grupos de WhatsApp" hint="Só vê os grupos marcados" items={opts.groups} k="groupIds" label={(g) => g.name || "Grupo"} />
    </div>
  );
}

function NewMemberForm({ onCreated }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "agent" });
  const [perms, setPerms] = useState({ channelIds: [], departmentIds: [], groupIds: [] });
  const opts = usePermissionOptions();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e?.preventDefault?.();
    setBusy(true);
    setMsg(null);
    try {
      const r = await createTeamMemberApi({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password || undefined,
        role: form.role,
        ...(form.role === "agent" ? perms : { channelIds: perms.channelIds || [], groupIds: perms.groupIds || [] })
      });
      setPerms({ channelIds: [], departmentIds: [], groupIds: [] });
      setMsg({
        type: "success",
        text: r.invited
          ? `Convite enviado para ${form.email}.`
          : `${form.name} criado. Já pode entrar com ${form.email} e a senha definida.`
      });
      setForm({ name: "", email: "", password: "", role: "agent" });
      setOpen(false);
      onCreated();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.error || err.message });
    }
    setBusy(false);
  };

  return (
    <>
      <div className="team-top">
        {msg?.type === "success" && !open && <div className="admin-feedback success" style={{ margin: 0 }}>{msg.text}</div>}
        <Button onClick={() => { setMsg(null); setOpen(true); }}><Plus size={15} /> Novo usuário</Button>
      </div>
      {open && (
        <Sheet title="Novo usuário" subtitle="Com senha, a pessoa já entra direto. Sem senha, recebe um convite por e-mail." onClose={() => setOpen(false)} width={600}
          footer={<>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button disabled={busy || !form.name.trim() || !form.email.trim()} onClick={async (e) => { await submit(e); }}>{busy ? "Criando…" : "Criar usuário"}</Button>
          </>}>
          {msg?.type === "error" && <div className="admin-feedback error" style={{ marginBottom: 12 }}>{msg.text}</div>}
          <Group title="Dados">
            <Row label="Nome"><input value={form.name} onChange={set("name")} placeholder="Obrigatório" /></Row>
            <Row label="E-mail de login"><input type="email" value={form.email} onChange={set("email")} placeholder="Obrigatório" /></Row>
            <Row label="Senha"><input type="password" value={form.password} onChange={set("password")} placeholder="Opcional (mín. 6)" autoComplete="new-password" /></Row>
            <Row label="Papel">
              <select value={form.role} onChange={set("role")}>
                <option value="agent">Atendente (vê só os setores dele)</option>
                <option value="owner">Gestor (vê tudo e administra a empresa)</option>
              </select>
            </Row>
          </Group>
          <div className="me-section"><div className="me-label">O que ele vê</div><div className="me-perms"><PermissionPicker value={perms} onChange={setPerms} opts={opts} role={form.role} /></div></div>
        </Sheet>
      )}
    </>
  );
}

function MemberEditor({ member, onClose, onSaved }) {
  const [name, setName] = useState(member.name || "");
  const [role, setRole] = useState(member.role);
  const [perms, setPerms] = useState({ channelIds: [], departmentIds: [], groupIds: [] });
  const opts = usePermissionOptions();
  useEffect(() => {
    getMemberPermissions(member.id).then(setPerms).catch(() => {});
  }, [member.id]);
  const [password, setPassword] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const run = async (fn, okText, close) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      onSaved();
      if (close) return onClose();
      setMsg({ type: "success", text: okText });
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.error || err.message });
    }
    setBusy(false);
  };

  return (
    <Sheet
      title="Editar usuário"
      subtitle={member.email ? `Login: ${member.email}` : undefined}
      onClose={onClose}
      width={600}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Fechar</Button>
        <Button disabled={busy || !name.trim()} onClick={() => run(() => updateTeamMemberApi(member.id, { name, role, ...(role === "agent" ? perms : { channelIds: perms.channelIds || [], groupIds: perms.groupIds || [] }) }), "Dados salvos.", true)}>{busy ? "Salvando…" : "Salvar"}</Button>
      </>}
    >
      {msg && msg.text && <div className={`admin-feedback ${msg.type}`} style={{ marginBottom: 12 }}>{msg.text}</div>}
      <Group title="Dados">
        <Row label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} /></Row>
        <Row label="Papel">
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="agent">Atendente (vê só os setores dele)</option>
            <option value="owner">Gestor (vê tudo e administra a empresa)</option>
          </select>
        </Row>
      </Group>
      <div className="me-section"><div className="me-label">O que ele vê</div><div className="me-perms"><PermissionPicker value={perms} onChange={setPerms} opts={opts} role={role} /></div></div>
      <div className="me-section">
        <div className="me-label">Trocar senha</div>
        <div className="me-inline">
          <input className="me-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Nova senha (mín. 6 caracteres)" autoComplete="new-password" />
          <Button variant="secondary" disabled={busy || password.length < 6} onClick={() => run(() => setTeamMemberPasswordApi(member.id, password), "Senha alterada.").then(() => setPassword(""))}>Definir senha</Button>
        </div>
      </div>
      <div className="me-section me-danger">
        {!confirmRemove
          ? <><div><b>Remover usuário</b><small>Ele perde o acesso; as conversas continuam na empresa.</small></div>
              <Button variant="danger" disabled={busy} onClick={() => setConfirmRemove(true)}><Trash2 size={14} /> Remover</Button></>
          : <><div><b>Remover {member.name}?</b><small>Essa ação tira o acesso dele agora.</small></div>
              <div className="me-inline" style={{ flex: "none" }}><Button variant="secondary" onClick={() => setConfirmRemove(false)}>Cancelar</Button>
                <Button variant="danger" disabled={busy} onClick={() => run(() => removeTeamMemberApi(member.id), "", true)}>Sim, remover</Button></div></>}
      </div>
    </Sheet>
  );
}

function TeamTab({ canManage, profile }) {
  const [team, setTeam] = useState([]);
  const [online, setOnline] = useState([]);
  useEffect(() => { const f = () => presenceApi.online().then(setOnline); f(); const i = setInterval(f, 30000); return () => clearInterval(i); }, []);
  const [departments, setDepartments] = useState([]);
  const [editing, setEditing] = useState(null);
  const [channels, setChannels] = useState([]);
  useEffect(() => { getChannels().then((l) => setChannels(Array.isArray(l) ? l : [])).catch(() => {}); }, []);
  const chName = (id) => channels.find((c) => c.id === id)?.name || "Canal";

  const load = () => {
    getTeam().then(setTeam).catch(console.error);
    getDepartments().then(setDepartments).catch(console.error);
  };

  useEffect(() => {
    load();
  }, []);

  const toggleDept = async (member, deptId) => {
    const current = member.departments.map((d) => d.id);
    const next = current.includes(deptId) ? current.filter((id) => id !== deptId) : [...current, deptId];
    await setProfileDepartmentsApi(member.id, next);
    load();
  };

  return (
    <>
      {canManage && <NewMemberForm onCreated={load} />}

      <div className="card">
        <div className="card-title">Equipe ({team.length})</div>
        <div className="card-subtitle">
          Escolha os setores de cada atendente. Quem é <strong>Gestor</strong> vê tudo e pode criar e
          editar usuários.
        </div>

        <div>
          {team.map((member) => (
            <div className="team-member-row" key={member.id}>
              <div className="team-member-info">
                <span className="team-member-name"><OnlineDot on={online.includes(member.id)} /> <span>{member.name || "Sem nome"}</span> <small className="muted team-presence">{online.includes(member.id) ? "online" : "ausente"}</small></span>
                <span className={`team-role-badge ${member.role}`}>
                  {member.isSuperAdmin ? "Admin do sistema" : ROLE_LABEL[member.role]}
                </span>
                {member.email && <span className="team-member-email">{member.email}</span>}
                <span className="team-channels" title="Canais que esta pessoa acessa">
                  {!(member.channelIds || []).length
                    ? <span className="team-ch all">Todos os canais</span>
                    : member.channelIds.map((id) => <span key={id} className="team-ch">{chName(id)}</span>)}
                </span>
              </div>
              {member.role === "agent" ? (
                <div className="team-dept-chips">
                  {member.departments.length
                    ? member.departments.map((d) => <span key={d.id} className="team-dept">{d.name}</span>)
                    : <span style={{ color: "var(--text-muted)", fontSize: 12 }}>Sem setor</span>}
                </div>
              ) : (
                <span style={{ color: "var(--text-muted)", fontSize: 12 }}>Acesso total à empresa</span>
              )}
              <div className="team-actions">
                {(canManage || member.id === profile?.id) && !member.isSuperAdmin && <AwayButton kind="users" id={member.id} name={member.name} />}
                {canManage && !member.isSuperAdmin && (
                  <button className="resolve-btn team-edit-btn" onClick={() => setEditing(member)}>
                    <Pencil size={13} style={{ marginRight: 5, verticalAlign: -2 }} />
                    Editar
                  </button>
                )}
              </div>
            </div>
          ))}
          {team.length === 0 && (
            <div style={{ color: "var(--text-muted)", fontSize: 13, padding: "8px 0" }}>
              Nenhum usuário cadastrado ainda.
            </div>
          )}
        </div>
      </div>

      {editing && <MemberEditor member={editing} onClose={() => setEditing(null)} onSaved={load} />}
    </>
  );
}


function ApiTab() {
  const [keys, setKeys] = useState([]);
  const [name, setName] = useState("");
  const [created, setCreated] = useState(null);
  const [error, setError] = useState(null);
  const [channels, setChannels] = useState([]);
  useEffect(() => {
    getChannels().then((l) => setChannels(l.filter((c) => c.platform === "whatsapp"))).catch(() => {});
  }, []);
  const base = API_BASE.replace(/\/$/, "") + "/public/v1";

  const load = () => getApiKeys().then(setKeys).catch((e) => setError(e.response?.data?.error || e.message));
  useEffect(() => {
    load();
  }, []);

  const create = async (e) => {
    e.preventDefault();
    try {
      setCreated(await createApiKeyApi(name.trim() || "Site"));
      setName("");
      load();
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    }
  };

  const copy = (t) => navigator.clipboard?.writeText(t);
  const key = created?.key || "SUA_CHAVE";
  const exLead = `curl -X POST ${base}/leads \\
  -H "X-API-Key: ${key}" -H "Content-Type: application/json" \\
  -d '{"name":"Maria Souza","phone":"5584999998888","email":"maria@email.com","title":"Seguro auto","value":1500,"source":"site","message":"Olá Maria! Recebemos seu pedido 😊"}'`;
  const exMsg = `curl -X POST ${base}/messages \\
  -H "X-API-Key: ${key}" -H "Content-Type: application/json" \\
  -d '{"phone":"5584999998888","text":"Sua apólice foi emitida!"}'`;
  const exAtend = `curl -X POST ${base}/atendimentos \\
  -H "X-API-Key: ${key}" -H "Content-Type: application/json" \\
  -d '{"telefone":"5584999998888","nome":"Maria","departamentoId":"ID_DO_SETOR","mensagem":"Olá! Vamos continuar seu atendimento."}'`;
  const exCamp = `curl -X POST ${base}/campaigns \\
  -H "X-API-Key: ${key}" -H "Content-Type: application/json" \\
  -d '{"name":"Black Friday","message":"Olá {nome}! ...","recipients":[{"phone":"5584999998888","name":"Maria"}]}'`;
  const exForm = `<form id="lead">
  <input name="name" placeholder="Nome" required>
  <input name="phone" placeholder="WhatsApp com DDD" required>
  <button>Quero uma cotação</button>
</form>
<script>
document.getElementById("lead").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  await fetch("${base}/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": "${key}" },
    body: JSON.stringify({ name: f.get("name"), phone: "55" + f.get("phone").replace(/\\D/g, ""), source: "landing page" })
  });
  alert("Recebemos! Em instantes falamos com você no WhatsApp.");
};
</script>`;

  const [docs, setDocs] = useState(false);
  return (
    <>
      <IntegrationsHub onOpenDocs={() => setDocs((v) => !v)} />
      {docs && <>
      <div className="card" style={{ marginBottom: 16, marginTop: 16 }}>
        <div className="card-title">Chaves de API</div>
        <div className="card-subtitle">
          Use em sites, landing pages e sistemas para: criar leads no pipeline, enviar mensagem e disparar campanha.
          Mensagens enviadas pela API usam 1 crédito cada.
        </div>
        <form className="admin-create-grid" onSubmit={create}>
          <input className="response" placeholder="Nome da chave (ex: Site, Landing page)" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="connect-btn">Gerar nova chave</button>
        </form>
        {created && (
          <div className="api-key-new">
            <strong>Copie agora, ela não aparece de novo:</strong>
            <code>{created.key}</code>
            <button className="pill-btn" onClick={() => copy(created.key)}><Copy size={14} /> Copiar</button>
          </div>
        )}
        {error && <div className="admin-feedback error">{error}</div>}
        {keys.map((k) => (
          <div key={k.id} className="reply-item">
            <span className="reply-response">
              <strong>{k.name}</strong>
              <span className="gestao-muted"> · {k.prefix}… · criada {new Date(k.createdAt).toLocaleDateString("pt-BR")}{k.lastUsedAt ? ` · último uso ${new Date(k.lastUsedAt).toLocaleString("pt-BR")}` : " · nunca usada"}</span>
            </span>
            {k.revoked ? <span className="invoice-badge canceled">Revogada</span> : (
              <button className="resolve-btn" onClick={async () => { await revokeApiKeyApi(k.id); load(); }}>Revogar</button>
            )}
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-title">Como usar</div>
        <div className="card-subtitle">Endereço base: <code>{base}</code> · cabeçalho <code>X-API-Key</code></div>
        <a className="connect-btn" style={{ display: "inline-flex", margin: "8px 0 12px", textDecoration: "none" }} href={API_BASE.replace(/\/$/, "") + "/public/docs"} target="_blank" rel="noreferrer">Abrir documentação completa (testar ao vivo)</a>
        {[["Abrir atendimento num setor", exAtend], ["Criar lead no pipeline (e mandar boas-vindas no WhatsApp)", exLead], ["Enviar mensagem", exMsg], ["Disparar campanha", exCamp], ["Formulário de landing page (HTML)", exForm]].map(([t, code]) => (
          <div key={t} className="api-example">
            <div className="api-example-head"><strong>{t}</strong><button className="pill-btn" onClick={() => copy(code)}><Copy size={13} /> Copiar</button></div>
            <pre>{code}</pre>
          </div>
        ))}
        <div className="fe-field-label" style={{ marginTop: 12 }}>Escolher o número que envia (channelId)</div>
        <p className="cv-muted" style={{ marginTop: 0 }}>
          Com mais de um WhatsApp, mande <code>"channelId"</code> em /messages, /leads e /campaigns. Sem ele, usa o primeiro número.
        </p>
        {channels.map((c) => (
          <div key={c.id} className="reply-item">
            <span className="reply-response"><strong>{c.name || "WhatsApp"}</strong>{c.phone ? ` · +${c.phone}` : ""}</span>
            <code style={{ fontSize: 12 }}>{c.id}</code>
            <button className="pill-btn" onClick={() => copy(c.id)}><Copy size={13} /></button>
          </div>
        ))}
        <p className="cv-muted">Etapas aceitas em "stage": novo_lead, contato, negociacao, proposta, fechado, perdido. Respostas de erro: 401 chave inválida, 402 sem créditos, 429 muitas chamadas.</p>
      </div>
      <CrmApiCard base={base} apiKey={key} copy={copy} />
      <WebhooksCard />
      </>}
    </>
  );
}

/** Código pronto para mandar lead para um funil do CRM: escolhe o funil e a etapa. */
function CrmApiCard({ base, apiKey, copy }) {
  const [pipes, setPipes] = useState(null);
  const [pid, setPid] = useState("");
  const [stage, setStage] = useState("");
  useEffect(() => {
    crmApi.pipelines().then((l) => { setPipes(l || []); if (l?.[0]) { setPid(l[0].id); setStage(l[0].stages?.[0]?.id || ""); } }).catch(() => setPipes([]));
  }, []);
  if (!pipes) return null;
  if (!pipes.length) return <div className="card" style={{ marginTop: 16 }}><div className="card-title">CRM</div><div className="card-subtitle">Crie um funil no CRM para gerar o código de integração.</div></div>;
  const pipe = pipes.find((p) => p.id === pid) || pipes[0];
  const fields = (pipe.fields || []).slice(0, 4);
  const body = { funilId: pipe.id, etapa: stage || undefined, nome: "Maria Souza", telefone: "61999998888", email: "maria@email.com", origem: "Site" };
  if (fields.length) body.campos = Object.fromEntries(fields.map((f) => [f.label, "..."]));
  const curl = `curl -X POST ${base}/crm/leads \\
  -H "X-API-Key: ${apiKey}" -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'`;
  const form = `<form id="lead-crm">
  <input name="nome" placeholder="Nome" required>
  <input name="telefone" placeholder="WhatsApp com DDD" required>
  <input name="email" placeholder="E-mail">
  <button>Enviar</button>
</form>
<script>
document.getElementById("lead-crm").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  await fetch("${base}/crm/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": "${apiKey}" },
    body: JSON.stringify({ funilId: "${pipe.id}", etapa: "${stage}", nome: f.get("nome"), telefone: f.get("telefone"), email: f.get("email"), origem: "Site" })
  });
  alert("Recebemos! Em instantes falamos com você.");
};
</script>`;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-title">Enviar leads para o CRM</div>
      <div className="card-subtitle">Escolha o funil e a etapa onde o lead vai cair.</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "10px 0 14px" }}>
        <label className="api-pick"><span>Funil</span>
          <select value={pipe.id} onChange={(e) => { const p = pipes.find((x) => x.id === e.target.value); setPid(e.target.value); setStage(p?.stages?.[0]?.id || ""); }}>
            {pipes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="api-pick"><span>Etapa de entrada</span>
          <select value={stage} onChange={(e) => setStage(e.target.value)}>
            {(pipe.stages || []).map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
          </select>
        </label>
      </div>
      {[["Criar lead neste funil", curl], ["Formulário de site (HTML) para este funil", form]].map(([t, code]) => (
        <div key={t} className="api-example">
          <div className="api-example-head"><strong>{t}</strong><button className="pill-btn" onClick={() => copy(code)}><Copy size={13} /> Copiar</button></div>
          <pre>{code}</pre>
        </div>
      ))}
      <p className="cv-muted">Campos do funil (envie em "campos" pelo nome): {(pipe.fields || []).map((f) => f.label).join(", ") || "nenhum"}.</p>
    </div>
  );
}


const AGENT_TAB_OPTIONS = [
  ["home", "Início"], ["overview", "Painel"], ["deals", "Pipeline"], ["crm", "CRM"], ["tasks", "Tarefas"],
  ["contacts", "Contatos"], ["campaigns", "Campanhas"], ["reports", "Relatórios"], ["ia", "Helora IA"]
];

/** Gestor escolhe quais abas o atendente vê. Config., Fluxos, Canais e Financeiro são só do gestor. */
function AgentTabsTab() {
  const [sel, setSel] = useState(null);
  const [enabled, setEnabled] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    getAccountTabsApi().then((t) => { setSel(t.agentTabs || []); setEnabled(t.enabledTabs); }).catch(() => setSel([]));
  }, []);
  if (!sel) return <div className="cv-muted">Carregando…</div>;
  const toggle = (k) => setSel((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]));
  const save = async () => {
    try {
      await setAgentTabsApi(sel);
      setMsg({ type: "success", text: "Salvo. Os atendentes veem as novas abas ao recarregar a página." });
    } catch (e) {
      setMsg({ type: "error", text: e.response?.data?.error || e.message });
    }
  };
  return (
    <>
    <div className="card">
      <div className="card-subtitle">
        <strong>Conversas</strong> está sempre liberada. <strong>Config., Fluxos, Canais e Financeiro</strong> são só do gestor.
        Abas que a sua empresa não contratou não aparecem.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, margin: "12px 0" }}>
        {AGENT_TAB_OPTIONS.filter(([k]) => !enabled || ["home", "ia"].includes(k) || enabled.includes(k)).map(([k, label]) => (
          <label key={k} className="bh-switch"><input type="checkbox" checked={sel.includes(k)} onChange={() => toggle(k)} /> {label}</label>
        ))}
      </div>
      <button className="pill-btn primary" onClick={save}>Salvar</button>
      {msg && <div className={`admin-feedback ${msg.type}`} style={{ marginTop: 10 }}>{msg.text}</div>}
    </div>
    <SignPolicyCard />
    </>
  );
}

// Assinatura obrigatória: só o administrador desliga; ele pode liberar atendentes específicos.
function SignPolicyCard() {
  const [team, setTeam] = useState(null);
  const [unlocked, setUnlocked] = useState([]);
  useEffect(() => {
    getTeam().then((t) => setTeam((Array.isArray(t) ? t : t?.members || []).filter((m) => m.role !== "owner" && !m.is_super_admin))).catch(() => setTeam([]));
    getSignPolicy().then((p) => setUnlocked(p.unlocked || [])).catch(() => {});
  }, []);
  const toggle = async (id) => {
    const next = unlocked.includes(id) ? unlocked.filter((x) => x !== id) : [...unlocked, id];
    setUnlocked(next);
    try { await saveSignPolicy(next); notify("Salvo."); } catch (e) { notify(e.response?.data?.error || e.message, "error"); }
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div style={{ fontSize: 15, fontWeight: 600 }}>Assinatura nas mensagens</div>
      <div style={{ fontSize: 13, color: "var(--muted, #6e6e73)", marginTop: 4 }}>A assinatura é obrigatória para os atendentes. Só o administrador pode desligar. Marque quem também pode.</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
        {team === null ? <div className="cv-muted">Carregando…</div> : !team.length ? <div className="cv-muted">Nenhum atendente cadastrado.</div> :
          team.map((m) => <label key={m.id} className="bh-switch"><input type="checkbox" checked={unlocked.includes(m.id)} onChange={() => toggle(m.id)} /> {m.name || m.email} pode desligar a assinatura</label>)}
      </div>
    </div>
  );
}


function AccessTab() {
  const [logs, setLogs] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { getAccessLogsApi().then(setLogs).catch((e) => { setErr(e.response?.data?.error || e.message); setLogs([]); }); }, []);
  return (
    <>
      {err && <div className="admin-feedback error" style={{ marginBottom: 12 }}>{err}</div>}
      <AccessLogList logs={logs} />
    </>
  );
}

function WebhooksCard() {
  const [data, setData] = useState({ events: [], items: [] });
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState([]);
  const [msg, setMsg] = useState(null);
  const load = () => getWebhooks().then(setData).catch((e) => setMsg(e.response?.data?.error || e.message));
  useEffect(() => { load(); }, []);
  const toggle = (list, ev) => (list.includes(ev) ? list.filter((x) => x !== ev) : [...list, ev]);
  const add = async (e) => {
    e.preventDefault();
    try { await createWebhook({ url: url.trim(), events }); setUrl(""); setEvents([]); setMsg(null); load(); } catch (err) { setMsg(err.response?.data?.error || err.message); }
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-title">Webhooks</div>
      <div className="card-subtitle">A Helora avisa seu sistema (POST JSON) quando algo acontece. Sem eventos marcados = recebe todos. Valide com o header <code>X-Helora-Signature</code> (HMAC-SHA256 do corpo com o segredo).</div>
      <form className="admin-create-grid" onSubmit={add}>
        <input className="response" placeholder="https://seusistema.com/webhook/helora" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="connect-btn">Adicionar</button>
      </form>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "8px 0" }}>
        {data.events.map((ev) => (
          <button type="button" key={ev} className={`pill-btn ${events.includes(ev) ? "active" : ""}`} style={events.includes(ev) ? { background: "#0071e3", color: "#fff" } : undefined} onClick={() => setEvents((l) => toggle(l, ev))}>{ev}</button>
        ))}
      </div>
      {msg && <div className="admin-feedback error">{msg}</div>}
      {data.items.map((w) => (
        <div key={w.id} className="reply-item" style={{ flexWrap: "wrap", gap: 8 }}>
          <span className="reply-response" style={{ minWidth: 0, flex: 1 }}>
            <strong style={{ wordBreak: "break-all" }}>{w.url}</strong>
            <small className="cv-muted" style={{ display: "block" }}>
              {w.events.length ? w.events.join(", ") : "todos os eventos"} · segredo <code>{w.secret}</code>
              {w.lastAt ? ` · último envio ${new Date(w.lastAt).toLocaleString("pt-BR")} (${w.lastStatus || "erro"}${w.lastError ? `: ${w.lastError}` : ""})` : ""}
            </small>
          </span>
          <button className="pill-btn" onClick={() => updateWebhook(w.id, { active: !w.active }).then(load)}>{w.active ? "Pausar" : "Ativar"}</button>
          <button className="pill-btn" onClick={() => testWebhook(w.id).then(() => { setMsg(null); setTimeout(load, 1500); })}>Testar</button>
          <button className="pill-btn" onClick={() => deleteWebhook(w.id).then(load)}>Remover</button>
        </div>
      ))}
    </div>
  );
}
