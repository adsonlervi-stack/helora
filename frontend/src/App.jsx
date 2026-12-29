import { startSignWatch } from "./signature.js";
import PageLoader from "./components/PageLoader.jsx";
import React, { useEffect, useState, useCallback, useRef } from "react";
import { loadMuted, isMuted, useMuted } from "./muted.js";
import IconRail from "./components/IconRail.jsx";
import BottomTabBar from "./components/BottomTabBar.jsx";
import TopBar from "./components/TopBar.jsx";
import LoginPage from "./components/LoginPage.jsx";
import HomePage from "./components/HomePage.jsx";
import OverviewPage from "./components/OverviewPage.jsx";
import AgentsPage from "./components/AgentsPage.jsx";
import ConversationsPage from "./components/ConversationsPage.jsx";
import DealsPage from "./components/DealsPage.jsx";
import SettingsPage from "./components/SettingsPage.jsx";
import AdminPage from "./components/AdminPage.jsx";
import ChannelsPage from "./components/ChannelsPage.jsx";
import WhatsAppConnectModal from "./components/WhatsAppConnectModal.jsx";
import FooterBar from "./components/FooterBar.jsx";
import ContactsPage from "./components/ContactsPage.jsx";
import FlowsPage from "./components/FlowsPage.jsx";
import ResetPasswordPage from "./components/ResetPasswordPage.jsx";
import CampaignsPage from "./components/CampaignsPage.jsx";
import SupportChat from "./components/SupportChat.jsx";
import HelpPage from "./components/HelpPage.jsx";
import AgendaPage from "./components/AgendaPage.jsx";
import { MascotLoading, MascotWelcome, MascotCelebrate } from "./components/MascotMoments.jsx";
import FloatingChat from "./components/FloatingChat.jsx";
import NotifyToasts from "./components/NotifyToasts.jsx";
import { notifyEvent, applyServerNotifyPrefs, playSoft } from "./notifications.js";
import { api, getConversations, getConversationSummary, getWhatsAppStatus, getAccount, getActingAccount, leaveAccount } from "./api.js";
import { supabase } from "./supabaseClient.js";
import { getAccountTabsApi, logSessionApi } from "./api.js";
import { subscribePush } from "./notifications.js";
import { NAV_ITEMS, ADMIN_NAV_ITEM, GESTAO_NAV_ITEMS, MOBILE_NAV_KEYS } from "./navConfig.js";
import ProfileModal from "./components/ProfileModal.jsx";
import ReportsPage from "./components/ReportsPage.jsx";
import LivePage from "./components/LivePage.jsx";
import TasksPage from "./components/TasksPage.jsx";
import CrmPage from "./components/CrmPage.jsx";
import FinancePage from "./components/FinancePage.jsx";
import TermsGate from "./components/TermsGate.jsx";
import InstallPrompt from "./components/InstallPrompt.jsx";
import NotifyPrompt from "./components/NotifyPrompt.jsx";
import UpdatePrompt from "./components/UpdatePrompt.jsx";
import ConnectionsPage from "./components/ConnectionsPage.jsx";
import { usePresence } from "./components/Away.jsx";
import { sectionFromUrl, subIdFromUrl, pathFor, SLUGS } from "./routes.js";
import IaHeloraPage from "./components/IaHeloraPage.jsx";
import ChannelAlert from "./components/ChannelAlert.jsx";

// Qual site é este: "admin" (admin.heloracrm.com.br, só gestão) ou "app" (app1, app2…, empresas)
const APP_MODE = import.meta.env.VITE_APP_MODE === "admin" ? "admin" : "app";

// Arquivo solto fora de uma área de envio não abre o arquivo numa nova guia
if (typeof window !== "undefined" && !window.__heloraDropGuard) {
  window.__heloraDropGuard = true;
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  window.addEventListener("dragover", (e) => { if (isFiles(e)) e.preventDefault(); });
  window.addEventListener("drop", (e) => { if (isFiles(e)) e.preventDefault(); });
}

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = ainda não sabemos
  const [profile, setProfile] = useState(null);

  const [section, setSection] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    const fromUrl = sectionFromUrl();
    if (fromUrl) return fromUrl;
    return q.get("secao") === "financeiro" ? "finance" : q.get("c") ? "conversations" : "home";
  });
  // Acabou de entrar com login e senha: sempre começa na página Início
  useEffect(() => (session?.user?.id ? startSignWatch() : undefined), [session?.user?.id]);
  useEffect(() => {
    if (!session?.user?.id) return;
    try {
      const t = Number(localStorage.getItem("helora_go_home") || 0);
      if (t && Date.now() - t < 120000) {
        localStorage.removeItem("helora_go_home");
        setSection("home");
        window.history.replaceState(null, "", pathFor("home"));
      }
    } catch {}
  }, [session?.user?.id]);
  // Cada aba tem seu endereço (?aba=crm): dá para abrir em nova guia e usar o voltar do navegador
  useEffect(() => {
    const on = () => { const a = sectionFromUrl(); if (a) setSection(a); };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  // Presença: online enquanto o painel está aberto e a pessoa mexe nele (15 min parado = ausente)
  usePresence(!!profile?.id && !profile?.isSuperAdmin);
  const [billingBlocked, setBillingBlocked] = useState(false);
  const [tabs, setTabs] = useState({ enabledTabs: null, agentTabs: null });
  useEffect(() => {
    if (!profile?.id) return;
    try {
      const k = `helora_logged_${profile.id}`;
      if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, "1"); logSessionApi(); }
    } catch { logSessionApi(); }
    subscribePush();
  }, [profile?.id]);
  useEffect(() => {
    if (!profile || (profile.isSuperAdmin && !profile.acting)) return;
    getAccountTabsApi().then(setTabs).catch(() => {});
  }, [profile?.accountId, profile?.acting?.id, profile?.role]);
  // Clicar de novo na aba em que já está → volta para o topo
  const navTo = (key) => {
    if (key === section) {
      document.querySelectorAll(".shell-content, .shell-content *").forEach((el) => {
        if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) el.scrollTo({ top: 0, behavior: "smooth" });
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
      window.dispatchEvent(new CustomEvent("helora:nav-reset", { detail: key }));
      return;
    }
    setSection(key);
  };
  useEffect(() => {
    const on = () => { setBillingBlocked(true); setSection("finance"); };
    window.addEventListener("helora:billing-blocked", on);
    return () => window.removeEventListener("helora:billing-blocked", on);
  }, []);
  const [showProfile, setShowProfile] = useState(false);
  // Celular = modo app (só Conversas e Pipeline)
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 760px)");
    const on = () => setIsMobile(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  const [whatsappStatus, setWhatsappStatus] = useState("disconnected");
  const [qr, setQr] = useState(null);
  const [whatsappChannelId, setWhatsappChannelId] = useState(null);
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [conversations, setConversations] = useState([]);
  const conversationsRef = useRef([]);
  const assignSeenRef = useRef(new Map());
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);
  const [statsVersion, setStatsVersion] = useState(0);
  const [footerNote, setFooterNote] = useState(null);
  const [profileError, setProfileError] = useState(null);
  const [profileRetryKey, setProfileRetryKey] = useState(0);
  const [pendingConversationId, setPendingConversationId] = useState(() => { try { const c = new URLSearchParams(window.location.search).get("c") || (sectionFromUrl() === "conversations" ? subIdFromUrl() : null); if (c) window.history.replaceState(null, "", pathFor("conversations")); return c || null; } catch { return null; } });
  const [newConversationContact, setNewConversationContact] = useState(null);
  const [floatOpen, setFloatOpen] = useState(null);
  useEffect(() => { const on = (e) => setFloatOpen(e.detail ? `${e.detail}` : null); window.addEventListener("helora:float-chat", on); return () => window.removeEventListener("helora:float-chat", on); }, []);
  const [showSupport, setShowSupport] = useState(false);
  // Veio do link "recuperar senha" do e-mail?
  const [recovery, setRecovery] = useState(
    () => typeof window !== "undefined" && /type=recovery|reset=1/.test(window.location.hash + window.location.search)
  );
  const [recoveryError, setRecoveryError] = useState(() => {
    try { const h = new URLSearchParams(window.location.hash.slice(1)); return h.get("error_code") === "otp_expired" || /expired|invalid/i.test(h.get("error_description") || "") ? "expired" : null; } catch { return null; }
  });
  // Link do e-mail: valida o token aqui mesmo (funciona em qualquer domínio do Helora)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const th = q.get("token_hash");
    if (!th) return;
    supabase.auth.verifyOtp({ token_hash: th, type: "recovery" }).then(({ error }) => {
      if (error) { setRecoveryError("expired"); setRecovery(true); }
      window.history.replaceState(null, "", `${window.location.pathname}?reset=1`);
    });
  }, []);

  const openConversation = useCallback((conversationId) => {
    setSection("conversations");
    setPendingConversationId(conversationId);
  }, []);

  // ---------- Sessão (login) ----------
  useEffect(() => {
    // O Supabase avisa "logado" de novo a cada volta para a aba. Mesmo usuário = mantém o mesmo objeto,
    // senão perfil, conta e lista inteira eram baixados outra vez (as chamadas pegam o token atual sozinhas).
    const apply = (next) => setSession((cur) => (cur && next && cur.user?.id === next.user?.id ? cur : next));
    supabase.auth.getSession().then(({ data }) => apply(data.session));

    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      apply(newSession);
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  // ---------- Perfil (conta, papel, super admin) ----------
  useEffect(() => {
    if (!session) {
      setProfile(null);
      setProfileError(null);
      return;
    }

    let cancelled = false;
    setProfileError(null);

    // Perfil pelo servidor da Helora (rápido); se ele falhar, tenta direto no banco.
    const viaApi = api.get("/profile").then((r) => ({ data: { account_id: r.data.accountId, role: r.data.role, is_super_admin: r.data.isSuperAdmin, name: r.data.name, avatar_url: r.data.avatarUrl, accounts: { name: r.data.accountName } }, error: null }));
    const viaDb = () => supabase.from("profiles").select("account_id, role, is_super_admin, name, avatar_url, accounts!profiles_account_id_fkey(name)").eq("id", session.user.id).maybeSingle();
    viaApi.catch((e) => (e?.response?.data?.wrongServer ? { data: null, error: null, wrongServer: true } : e?.response?.status === 404 ? { data: null, error: null } : viaDb()))
      .then(({ data, error, wrongServer }) => {
        if (cancelled) return;
        if (wrongServer) {
          setProfileError("WRONG_SERVER");
          return;
        }

        if (error) {
          // Antes isso ficava carregando pra sempre em silêncio (ex: quando
          // uma migration nova ainda não tinha rodado no banco). Agora
          // mostramos o erro de verdade, com opção de tentar de novo.
          console.error("[Helora] Falha ao carregar o perfil:", error);
          setProfileError(error.message || "Não foi possível carregar seu perfil.");
          return;
        }

        if (!data) {
          setProfileError("Perfil não encontrado para este usuário. Fale com quem administra sua conta.");
          return;
        }

        // Super admin "dentro" de uma empresa: age como gestor dela.
        const acting = data.is_super_admin ? getActingAccount() : null;
        setProfile({
          id: session.user.id,
          accountId: acting?.id || data.account_id,
          role: acting ? "owner" : data.role,
          isSuperAdmin: data.is_super_admin,
          name: data.name,
          avatarUrl: data.avatar_url,
          accountName: acting?.name || data.accounts?.name,
          acting: !!acting
        });
        // Notificações e WhatsApp do usuário (salvos no perfil dele, valem em qualquer aparelho)
        import("./api.js").then(({ getMyProfile }) => getMyProfile()).then((full) => {
          if (cancelled || !full) return;
          applyServerNotifyPrefs(full.notifyPrefs);
          setProfile((p) => (p ? { ...p, phone: full.phone || "", notifyPrefs: full.notifyPrefs } : p));
        }).catch(() => {});
      });

    return () => {
      cancelled = true;
    };
  }, [session, profileRetryKey]);

  // ---------- Dados do painel (só depois de logado) ----------
  // Recarrega a lista juntando vários pedidos seguidos num só (evita travadas)
  const refreshTimer = useRef(null);
  // Mudança já mostrada na tela mas ainda sendo gravada (ex.: transferência): uma lista que chegue
  // nesse meio-tempo com o dado antigo não pode desfazer o que a pessoa acabou de ver.
  const heldPatches = useRef(new Map());
  const withHeld = useCallback((list) => (heldPatches.current.size && Array.isArray(list) ? list.map((c) => (heldPatches.current.has(c.id) ? { ...c, ...heldPatches.current.get(c.id) } : c)) : list), []);
  const holdConversation = useCallback((id, patch) => { if (patch) heldPatches.current.set(id, patch); else heldPatches.current.delete(id); }, []);
  const refreshConversations = useCallback(() => {
    if (!session) return;
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => getConversations().then((l) => setConversations(withHeld(l))).catch(console.error), 350);
  }, [session]);
  // Mensagem nova numa conversa que já está na lista: busca só ela (não a lista inteira).
  // Junta várias mensagens seguidas num pedido por conversa. Conversa nova ou erro: recarrega a lista.
  const pendingIds = useRef(new Set());
  const oneTimer = useRef(null);
  const refreshOneConversation = useCallback((id) => {
    if (!session) return;
    if (!id || !conversationsRef.current.some((c) => c.id === id)) return refreshConversations();
    pendingIds.current.add(id);
    clearTimeout(oneTimer.current);
    oneTimer.current = setTimeout(async () => {
      const ids = [...pendingIds.current];
      pendingIds.current.clear();
      try {
        const fresh = (await Promise.all(ids.map((cid) => getConversationSummary(cid).catch((e) => (e?.response?.status === 404 ? { __gone: cid } : Promise.reject(e)))))).filter(Boolean);
        setConversations((list) => {
          let next = list.slice();
          for (const c of fresh) {
            if (c.__gone) { next = next.filter((x) => x.id !== c.__gone); continue; }
            const i = next.findIndex((x) => x.id === c.id);
            if (i >= 0) next[i] = c; else next.push(c);
          }
          // Mesma ordem do servidor: última mensagem primeiro
          return withHeld(next).sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));
        });
      } catch {
        refreshConversations();
      }
    }, 350);
  }, [session, refreshConversations]);
  // Atualiza uma conversa na tela na hora (antes do servidor responder)
  const patchConversation = useCallback((id, patch) => {
    setConversations((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  useEffect(() => {
    if (!session || !profile) return;
    // Administrador no app, ou alguém de empresa no admin: não carrega nada da empresa
    if (APP_MODE === "admin" || profile.isSuperAdmin) return;

    loadMuted();
    refreshConversations();
    getWhatsAppStatus().then((s) => {
      setWhatsappStatus(s.status);
      setQr(s.qr);
      setWhatsappChannelId(s.channelId);
    });
    getAccount().then((a) => setFooterNote(a?.footer_note || null)).catch(console.error);

    const statusChannel = supabase
      .channel("channel_status_changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "channel_status" },
        (payload) => {
          // Só reage à mudança se for do dispositivo principal que o topbar
          // mostra (as outras contas/dispositivos já são filtrados por RLS).
          setWhatsappChannelId((currentId) => {
            if (currentId && payload.new.channel_id === currentId) {
              setWhatsappStatus(payload.new.status);
              setQr(payload.new.qr);
            }
            return currentId;
          });
        }
      )
      .subscribe();

    const messagesChannel = supabase
      .channel("messages_changes_global")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        async (payload) => {
          const m = payload.new || {};
          // Mensagem de outra empresa (o super admin recebe de todas): não mexe na lista desta
          if (profile.accountId && m.account_id && m.account_id !== profile.accountId) return;
          refreshOneConversation(m.conversation_id);
          setStatsVersion((v) => v + 1);
          // Só avisa mensagem de cliente, da empresa que está aberta no painel.
          if (m.direction === "in" && (!profile.accountId || m.account_id === profile.accountId)) {
            let conv = conversationsRef.current.find((c) => c.id === m.conversation_id);
            // Conversa que ainda não está na lista: só avisa se a pessoa puder vê-la
            // (canal escondido para ela ou setor de outra equipe não gera aviso).
            if (!conv) {
              conv = await getConversationSummary(m.conversation_id).catch(() => null);
              if (!conv) return;
            }
            const isNewHere = !conversationsRef.current.some((c) => c.id === m.conversation_id);
            const type = conv?.isGroup ? "group" : isNewHere ? "pending_new" : !conv.assignedAgentId ? "pending_msg" : conv.assignedAgentId === session.user.id ? "active_msg" : null;
            const openNow = window.__heloraOpenConv === m.conversation_id && document.visibilityState === "visible" && document.hasFocus();
            // Conversa aberta na tela, mesmo sendo de outro atendente: som discreto, sem aviso.
            if (!type && openNow && !isMuted(m.conversation_id)) playSoft();
            if (type && !isMuted(m.conversation_id))
              notifyEvent(type, conv?.isGroup ? `Grupo ${conv.name}` : `${conv?.name || "Novo cliente"}${type.startsWith("pending") ? " · na fila" : ""}`, String(m.text || " Arquivo recebido").replace(/^\*([^*\n]{1,60})(?::\*|\*:)\s*/, "$1: ").replace(/\*([^*\n]+)\*/g, "$1"), () => {
                setSection("conversations");
                setPendingConversationId(m.conversation_id);
              }, { tag: m.conversation_id, quiet: openNow, icon: conv?.avatarUrl });
          }
        }
      )
      .subscribe();

    // Conversa transferida para mim
    const transferChannel = supabase
      .channel("conversations_assign")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "conversations" }, (payload) => {
        const n = payload.new || {};
        if (profile.accountId && n.account_id && n.account_id !== profile.accountId) return;
        const before = conversationsRef.current.find((c) => c.id === n.id);
        // Último responsável já visto desta conversa: a lista só é atualizada quando chega
        // mensagem, então sem isto cada UPDATE (nova mensagem, etiqueta…) repetia o aviso.
        const seen = assignSeenRef.current;
        const prev = seen.has(n.id) ? seen.get(n.id) : before?.assignedAgentId ?? null;
        const now = n.assigned_agent_id ?? null;
        seen.set(n.id, now);
        if (prev === now) return;
        refreshOneConversation(n.id);
        if (now === session.user.id && before) {
          notifyEvent("active_new", "Conversa para você", n.name || "Atendimento transferido", () => {
            setSection("conversations");
            setPendingConversationId(n.id);
          }, { tag: `transfer-${n.id}`, icon: conversationsRef.current.find((c) => c.id === n.id)?.avatarUrl || n.avatar_url });
        }
      })
      .subscribe();
    // Resposta do suporte Helora
    const supportChannel = supabase
      .channel("support_replies")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages" }, (payload) => {
        const m = payload.new || {};
        if (m.from_admin && !m.is_bot && !profile.isSuperAdmin) notifyEvent("support", "Suporte Helora", m.text, () => setShowSupport(true));
      })
      .subscribe();

    return () => {
      supabase.removeChannel(statusChannel);
      supabase.removeChannel(messagesChannel);
      supabase.removeChannel(transferChannel);
      supabase.removeChannel(supportChannel);
    };
  }, [session, profile?.id, profile?.accountId, profile?.role, profile?.isSuperAdmin, refreshConversations, refreshOneConversation]);

  // Aba ficou escondida mais de 5 min (ou o computador dormiu): ao voltar, atualiza a lista uma vez.
  useEffect(() => {
    if (!session) return;
    let hiddenAt = document.hidden ? Date.now() : 0;
    const on = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 5 * 60e3) refreshConversations();
      hiddenAt = 0;
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [session, refreshConversations]);

  // Contador de não lidas: só o que aparece nas abas (Ativos, Pendentes, Grupos).
  // Conversa fechada, silenciada ou de outro atendente (sem "Ver de todos") não conta.
  useMuted();
  const unreadTotal = conversations.reduce((sum, c) => {
    if (!c.unread || c.status === "resolved" || isMuted(c.id)) return sum;
    let viewAll = false;
    try { viewAll = localStorage.getItem("helora_view_all") === "1"; } catch {}
    const mgr = profile?.role === "owner" || profile?.isSuperAdmin;
    const visible = c.isGroup || !c.assignedAgentId || c.assignedAgentId === session?.user?.id || (mgr && viewAll);
    return visible ? sum + c.unread : sum;
  }, 0);
  // Contador na aba do navegador: "(3) Helora" e bolinha vermelha no ícone
  useEffect(() => {
    try { window.dispatchEvent(new CustomEvent("helora:unread", { detail: unreadTotal })); } catch {}
    const base = document.title.replace(/^\(\d+\+?\)\s*/, "");
    document.title = unreadTotal > 0 ? `(${unreadTotal > 99 ? "99+" : unreadTotal}) ${base}` : base;
  }, [unreadTotal]);
  // Qualquer tela pode abrir o chat com o suporte (ex.: "Quero a Helora IA")
  useEffect(() => {
    const on = () => setShowSupport(true);
    window.addEventListener("helora:support", on);
    return () => window.removeEventListener("helora:support", on);
  }, []);

  // ---------- Telas de carregamento / login ----------
  if (session === undefined) {
    return <div className="auth-loading">Carregando...</div>;
  }

  if (!session) {
    return <LoginPage />;
  }

  if (recovery && (session || recoveryError)) {
    return <ResetPasswordPage expired={!session && !!recoveryError} onDone={() => { setRecovery(false); setRecoveryError(null); window.history.replaceState(null, "", window.location.pathname); }} />;
  }

  if (!profile && profileError === "WRONG_SERVER") {
    return <AccessBlocked title="Empresa não encontrada" text="Não existe nenhuma empresa com este acesso neste endereço. Confira o endereço que a sua empresa recebeu da Helora." />;
  }

  if (!profile) {
    if (profileError) {
      return (
        <div className="auth-loading auth-error">
          <p>Não deu pra carregar sua conta.</p>
          <p className="auth-error-detail">{profileError}</p>
          <div className="auth-error-actions">
            <button onClick={() => setProfileRetryKey((k) => k + 1)}>Tentar de novo</button>
            <button className="auth-error-secondary" onClick={() => supabase.auth.signOut()}>
              Sair
            </button>
          </div>
        </div>
      );
    }
    return <MascotLoading />;
  }

  // Cada login só entra no seu lugar:
  //  - admin.heloracrm.com.br: só administradores da Helora (gestão de todas as empresas, sem entrar nelas)
  //  - app1, app2…: só usuários das empresas (o administrador não entra)
  if (APP_MODE === "admin" && !profile.isSuperAdmin) {
    return <AccessBlocked title="Acesso restrito" text="Este endereço é só para a administração da Helora. Use o endereço que a sua empresa recebeu." />;
  }
  if (APP_MODE === "app" && profile.isSuperAdmin) {
    return <AccessBlocked title="Login de administrador" text="Administradores da Helora acessam pelo painel de gestão." link="https://admin.heloracrm.com.br" linkText="Abrir admin.heloracrm.com.br" />;
  }

  // Super admin = Painel Helora (só gestão).
  const isHeloraPanel = profile.isSuperAdmin;
  const isManager = profile.role === "owner" || profile.isSuperAdmin;
  // Abas: a Gestora define as da empresa; o Gestor define as dos atendentes
  const tabAllowed = (key) => {
    if (profile.isSuperAdmin) return true;
    if (key === "help") return true;
    if (key === "agenda") return tabAllowed("crm");
    if (tabs.enabledTabs && !["home", "conversations", "live", "settings", "finance", "ia", "connections"].includes(key) && !tabs.enabledTabs.includes(key)) return false;
    if (!isManager) return key === "conversations" || (tabs.agentTabs || []).includes(key);
    return true;
  };
  // Quem tem CRM não usa mais o Pipeline antigo (o CRM substitui)
  const crmOn = tabAllowed("crm");
  const visibleTab = (key) => tabAllowed(key) && !(key === "deals" && crmOn);
  const navItems = isHeloraPanel ? GESTAO_NAV_ITEMS : NAV_ITEMS.filter((i) => (!i.ownerOnly || isManager) && visibleTab(i.key));
  const mobileApp = isMobile && !isHeloraPanel;
  const mobileItems = mobileApp
    ? MOBILE_NAV_KEYS.map((k) => NAV_ITEMS.find((i) => i.key === k)).filter((i) => i && visibleTab(i.key))
    : navItems;
  let activeSection = isHeloraPanel
    ? (section.startsWith("g_") ? section : "g_dashboard")
    : section.startsWith("g_") || section === "admin" ? "home" : section;
  if (!isHeloraPanel && activeSection === "deals" && crmOn) activeSection = "crm";
  if (mobileApp && !MOBILE_NAV_KEYS.includes(activeSection) && activeSection !== "help") activeSection = "conversations";
  if (!isHeloraPanel && !tabAllowed(activeSection)) activeSection = "conversations";
  if (billingBlocked && !isHeloraPanel) activeSection = "finance";
  // Endereço da página: /conversas, /crm, /painel… (troca o ?aba= antigo pelo caminho)
  {
    const cur = sectionFromUrl();
    const legacy = new URLSearchParams(window.location.search).has("aba") || window.location.pathname === "/";
    if (cur !== activeSection || legacy) {
      setTimeout(() => {
        if (sectionFromUrl() === activeSection && !new URLSearchParams(window.location.search).has("aba") && window.location.pathname !== "/") return;
        const q = new URLSearchParams(window.location.search); q.delete("aba"); q.delete("c");
        const keepSub = sectionFromUrl() === activeSection && window.location.pathname.split("/").filter(Boolean).length > 1;
        const next = (keepSub ? window.location.pathname.replace(/^\/[^/]+/, "/" + (SLUGS[activeSection] || activeSection)) : pathFor(activeSection)) + (q.toString() ? "?" + q : "");
        if (cur && cur !== activeSection && !legacy) window.history.pushState(null, "", next); else window.history.replaceState(null, "", next);
      }, 0);
    }
  }
  const canEditFooter = profile.role === "owner" || profile.isSuperAdmin;
  const handleAvatarUpdated = (avatarUrl) => setProfile((p) => ({ ...p, avatarUrl }));

  return (
    <div className="shell">
      <IconRail
        items={navItems}
        section={activeSection}
        onChange={navTo}
        unreadTotal={unreadTotal}
        profile={profile}
        onAvatarUpdated={handleAvatarUpdated}
        onHelp={() => (isHeloraPanel ? setSection("g_support") : setSection("help"))}
        onOpenProfile={(sec) => setShowProfile(typeof sec === "string" ? sec : true)}
      />

      <div className="shell-main">
        {profile.acting && (
          <div className="acting-banner">
            <span>
              Você está dentro da empresa <strong>{profile.accountName}</strong> como administrador.
            </span>
            <button onClick={leaveAccount}>Sair da empresa</button>
          </div>
        )}
        {!["home", "live", "channels", "campaigns", "agents", "connections", "ia", "conversations", "settings", "contacts", "help", "agenda"].includes(activeSection) && <TopBar section={activeSection} hideNotifications={isHeloraPanel} />}

        <div className="shell-content">
          {!isHeloraPanel && isManager && activeSection !== "channels" && <ChannelAlert onOpen={() => setSection("channels")} />}
          <PageLoader section={activeSection} />
          {activeSection === "home" && (
            <HomePage profile={profile} conversations={conversations} onNavigate={setSection} onOpenConversation={openConversation} />
          )}
          {activeSection === "overview" && <OverviewPage refreshKey={statsVersion} isManager={isManager} />}
          {activeSection === "agents" && <FlowsPage canEdit={profile.role === "owner" || profile.isSuperAdmin} />}
          {activeSection === "conversations" && (
            <ConversationsPage
              conversations={conversations}
              refreshConversations={refreshConversations}
              patchConversation={patchConversation}
              holdConversation={holdConversation}
              whatsappStatus={whatsappStatus}
              onOpenConnect={() => setShowConnectModal(true)}
              openConversationId={pendingConversationId}
              onOpenConversationHandled={() => setPendingConversationId(null)}
              currentUserId={session.user.id}
              currentUserName={profile.name || (session.user.email || "").split("@")[0]}
              canSeeAll={profile.role === "owner" || profile.isSuperAdmin}
              newConversationContact={newConversationContact}
              onNewConversationHandled={() => setNewConversationContact(null)}
            />
          )}
          {activeSection === "deals" && <DealsPage onOpenConversation={openConversation} />}
          {activeSection === "settings" && (
            <SettingsPage profile={profile} onGoToChannels={() => setSection("channels")} canManage={profile.role === "owner" || profile.isSuperAdmin} apiEnabled={!!profile.isSuperAdmin || !!tabs.enabledTabs?.includes("api")} />
          )}
          {activeSection === "channels" && <ChannelsPage />}
          {!isHeloraPanel && <MascotWelcome userId={session?.user?.id} name={profile?.name} />}
          <MascotCelebrate />
          {activeSection === "agenda" && <AgendaPage profile={profile} onOpenConversation={openConversation} />}
          {activeSection === "help" && <HelpPage onOpenSupport={() => setShowSupport(true)} />}
          {activeSection === "reports" && <ReportsPage />}
          {activeSection === "live" && isManager && <LivePage conversations={conversations} refreshConversations={refreshConversations} onOpenConversation={openConversation} />}
          {activeSection === "tasks" && <TasksPage profile={profile} onOpenConversation={openConversation} />}
          {activeSection === "crm" && <CrmPage profile={profile} onOpenConversation={openConversation} />}
          {activeSection === "ia" && <IaHeloraPage isManager={isManager} onGo={navTo} />}
          {activeSection === "connections" && <ConnectionsPage isManager={isManager} />}
          {activeSection === "finance" && (isManager ? <FinancePage /> : (
            <div className="page"><div className="admin-feedback error">O acesso da empresa está pausado por pendência financeira. Fale com o responsável pela conta.</div></div>
          ))}
          {activeSection === "campaigns" && <CampaignsPage canEdit={profile.role === "owner" || profile.isSuperAdmin} />}
          {activeSection === "contacts" && (
            <ContactsPage
              canDelete={profile.role === "owner" || profile.isSuperAdmin}
              onStartConversation={(c) => {
                setNewConversationContact(c);
                setSection("conversations");
              }}
            />
          )}
          {activeSection.startsWith("g_") && profile.isSuperAdmin && <AdminPage tab={activeSection.slice(2)} />}
        </div>
      </div>

      <BottomTabBar
        items={mobileItems}
        onOpenProfile={(sec) => setShowProfile(typeof sec === "string" ? sec : true)}
        onHelp={isHeloraPanel ? undefined : () => setSection("help")}
        section={activeSection}
        onChange={navTo}
        unreadTotal={unreadTotal}
        profile={profile}
        onAvatarUpdated={handleAvatarUpdated}
      />

      {/* Aviso de rodapé ("versão / atualização") escondido: estava poluindo a tela. */}

      {!isHeloraPanel && <TermsGate />}
      <InstallPrompt />
      <NotifyPrompt />
      <UpdatePrompt />

      {showProfile && (
        <ProfileModal
          profile={profile}
          email={session.user.email}
          onClose={() => setShowProfile(false)}
          section={typeof showProfile === "string" ? showProfile : null}
          onSaved={(name, extra) => setProfile((p) => ({ ...p, name, ...(extra || {}) }))}
        />
      )}

      {showSupport && !isHeloraPanel && <SupportChat onClose={() => setShowSupport(false)} />}
      <NotifyToasts />
      {!isHeloraPanel && <FloatingChat conversations={conversations} onOpenFull={openConversation} openId={floatOpen} />}

      {showConnectModal && (
        <WhatsAppConnectModal
          channelId={whatsappChannelId}
          onClose={() => setShowConnectModal(false)}
        />
      )}
    </div>
  );
}

/** Tela de acesso recusado (login certo no endereço errado). Só oferece sair. */
function AccessBlocked({ title, text, link, linkText }) {
  return (
    <div className="auth-loading auth-error">
      <p>{title}</p>
      <p className="auth-error-detail">{text}</p>
      <div className="auth-error-actions">
        {link && <button onClick={() => { supabase.auth.signOut().finally(() => { window.location.href = link; }); }}>{linkText}</button>}
        <button className={link ? "auth-error-secondary" : ""} onClick={() => supabase.auth.signOut()}>Sair</button>
      </div>
    </div>
  );
}
