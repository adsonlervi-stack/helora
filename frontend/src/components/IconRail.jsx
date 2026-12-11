import HeloraMascot from "./HeloraMascot.jsx";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HelpCircle, LogOut, Camera, UserRound, Moon, Sun, Pencil, KeyRound, Bell, Clock } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { uploadAvatar, API_BASE } from "../api.js";
import { pathFor } from "../routes.js";
import Avatar from "./Avatar.jsx";

function roleLabel(profile) {
  if (!profile) return "";
  if (profile.isSuperAdmin) return "Super Admin";
  return profile.role === "owner" ? "Gestor" : "Atendente";
}

// Sidebar principal do painel — ícone + texto, colapsável com duplo clique
// (como no sistema de referência). No mobile ela some e quem assume a
// navegação é o BottomTabBar.
export default function IconRail({ items, section, onChange, unreadTotal, profile, onAvatarUpdated, onHelp, onOpenProfile }) {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try { localStorage.setItem("helora:theme", next ? "dark" : "light"); } catch {}
  };
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem("helora_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [footerMenuOpen, setFooterMenuOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const footerRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem("helora_sidebar_collapsed", collapsed ? "1" : "0");
    } catch {
      // localStorage indisponível (modo privado etc.) — sem problema, só não persiste
    }
  }, [collapsed]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (footerRef.current && !footerRef.current.contains(e.target) && !e.target.closest?.(".rail-usermenu")) setFooterMenuOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const toggleCollapse = () => setCollapsed((v) => !v);

  const handlePickPhoto = (e) => {
    e.stopPropagation();
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const { avatarUrl } = await uploadAvatar(file);
      onAvatarUpdated(avatarUrl);
    } catch (err) {
      console.error("Falha ao enviar foto de perfil:", err);
    } finally {
      setUploading(false);
    }
  };

  return (
    <nav
      className={`nav-sidebar ${collapsed ? "collapsed" : ""}`}
      onDoubleClick={toggleCollapse}
      title="Clique duas vezes para recolher/expandir o menu"
    >
      <div className="nav-sidebar-brand">
        {collapsed ? <HeloraMascot size={34} dark={dark} /> : <img className="nav-sidebar-logo-img" src="/brand/helora-wordmark.png" alt="Helora" />}
        {!collapsed && <div className="nav-sidebar-brand-account">{profile?.accountName || "Sua conta"}</div>}
      </div>

      <div className="nav-sidebar-nav">
        {items.map(({ key, label, icon: Icon }) => (
          <a
            key={key}
            href={pathFor(key)}
            className={`nav-sidebar-item ${section === key ? "active" : ""}`}
            onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return; e.preventDefault(); onChange(key); }}
            title={label}
          >
            <Icon size={18} strokeWidth={2} />
            <span>{label}</span>
            {key === "conversations" && unreadTotal > 0 && (
              <span className="nav-sidebar-badge">{unreadTotal > 9 ? "9+" : unreadTotal}</span>
            )}
          </a>
        ))}
      </div>


      <button className="nav-sidebar-item nav-sidebar-help" title="Falar com o suporte" onClick={onHelp}>
        <HelpCircle size={18} strokeWidth={2} />
        <span>Ajuda</span>
      </button>

      <div className="nav-sidebar-footer sf-clickable" ref={footerRef} onClick={() => setFooterMenuOpen((v) => !v)}>
        <input type="file" accept="image/*" ref={fileInputRef} onChange={handleFileChange} style={{ display: "none" }} />

        <div className="avatar-upload-wrap">
          <Avatar name={profile?.name} url={profile?.avatarUrl} size={32} className="nav-sidebar-avatar" />
        </div>

        <div className="nav-sidebar-who">
          <div className="who">{profile?.name || "Usuário"}</div>
          <div className="role">{roleLabel(profile)}</div>
        </div>

        {footerMenuOpen && createPortal(
          // Menu do usuário fora do menu lateral: não fica cortado nem transparente por cima dos ícones
          <div className="nav-sidebar-footer-menu rail-usermenu um2" onClick={(e) => e.stopPropagation()}>
            <div className="um2-main">
              <div className="um2-left">
                <button className="um2-av" onClick={handlePickPhoto} disabled={uploading} title="Trocar foto">
                  <Avatar name={profile?.name} url={profile?.avatarUrl} size={96} />
                  <span className="um2-pen"><Pencil size={13} /></span>
                </button>
                {uploading && <small className="um2-up">Enviando…</small>}
                <div className="um2-theme">
                  <button className={dark ? "on" : ""} onClick={() => { if (!dark) toggleTheme(); }} title="Tema escuro"><Moon size={16} /></button>
                  <button className={!dark ? "on" : ""} onClick={() => { if (dark) toggleTheme(); }} title="Tema claro"><Sun size={16} /></button>
                </div>
              </div>
              <div className="um2-right">
                <div className="um2-hi">Olá! <b>{profile?.name || "Usuário"}</b></div>
                <div className="um2-acc">{roleLabel(profile)}{profile?.accountName ? ` · ${profile.accountName}` : ""}</div>
                <div className="um2-sep" />
                <button className="um2-item" onClick={() => { setFooterMenuOpen(false); onOpenProfile?.(); }}><UserRound size={18} /> Perfil</button>
                <button className="um2-item" onClick={() => { setFooterMenuOpen(false); onOpenProfile?.("notify"); }}><Bell size={18} /> Notificações</button>
                <button className="um2-item" onClick={() => { setFooterMenuOpen(false); onOpenProfile?.("away"); }}><Clock size={18} /> Horário e ausência</button>
                <div className="um2-label">Segurança</div>
                <button className="um2-item" onClick={() => { setFooterMenuOpen(false); onOpenProfile?.("pass"); }}><KeyRound size={18} /> Alterar senha</button>
                <div className="um2-sep" />
                <button className="um2-item" onClick={() => supabase.auth.signOut()}><LogOut size={18} /> Sair</button>
              </div>
            </div>
            <ServerStatus />
          </div>, document.body
        )}
      </div>
    </nav>
  );
}

/** Rodapé do menu do usuário: versões e como os servidores estão agora. */
function ServerStatus() {
  const [st, setSt] = useState(null); // null = verificando
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const t0 = performance.now();
      try {
        const r = await fetch(`${API_BASE}/status`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
        const j = await r.json();
        if (alive) setSt({ up: true, db: j.db !== false, version: j.version, ms: Math.round(performance.now() - t0) });
      } catch { if (alive) setSt({ up: false }); }
    };
    check();
    const a = setInterval(check, 30000), b = setInterval(() => setNow(new Date()), 1000);
    return () => { alive = false; clearInterval(a); clearInterval(b); };
  }, []);
  const lvl = !st ? "wait" : !st.up ? "down" : (!st.db || st.ms > 2500) ? "slow" : "ok";
  const msg = { wait: "Verificando servidores…", ok: "Servidor disponível!", slow: !st?.db ? "Banco de dados instável" : "Servidor lento no momento", down: "Servidor indisponível" }[lvl];
  return (
    <div className="um2-foot um2-status">
      <div className="um2-ver">
        <span>APP {typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev"}</span>
        <span>API {st?.version || "—"}</span>
      </div>
      <div className={`um2-srv ${lvl}`}><i />{msg}{st?.up && st.ms != null ? <em>{st.ms} ms</em> : null}</div>
      <small>{now.toLocaleString("pt-BR")}</small>
    </div>
  );
}
