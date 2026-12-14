import React from "react";
import { SECTION_TITLES } from "../navConfig.js";

// Topo: só o título da seção.
// (A conexão do WhatsApp fica na aba Canais.)
export default function TopBar({ section, hideNotifications }) {
  // As notificações são ligadas no perfil (Configurações → Notificações) ou pelo aviso que aparece
  // quando o sistema percebe que estão desligadas; não ficam mais aqui no topo.
  return (
    <header className="page-head">
      <h1 className="topbar-title">{SECTION_TITLES[section]}</h1>
      <div className="topbar-right">
      </div>
    </header>
  );
}
