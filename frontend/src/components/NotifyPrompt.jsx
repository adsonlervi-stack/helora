import React, { useState } from "react";
import { Dock } from "../dock.js";
import { Bell, X } from "lucide-react";
import { notifySupported, notifyEnabled, enableNotify } from "../notifications.js";

/** Aparece sozinho quando as notificações estão desligadas (no 1º acesso e depois de novo a cada 3 dias se a pessoa disser "agora não").
 *  Convite discreto para ligar as notificações do navegador (aparecem no canto da tela). */
export default function NotifyPrompt() {
  const [hide, setHide] = useState(() => {
    try { return !notifySupported() || notifyEnabled() || Notification.permission === "denied" || Date.now() < Number(localStorage.getItem("helora_notify_snooze") || 0); } catch { return true; }
  });
  if (hide) return null;
  return (
    <Dock>
    <div className="notify-prompt">
      <Bell size={16} />
      <span>Receber aviso de mensagem nova no canto da tela?</span>
      <button className="pill-btn primary" onClick={async () => { await enableNotify(); setHide(true); }}>Ativar</button>
      <button className="icon-btn" title="Agora não" onClick={() => { try { localStorage.setItem("helora_notify_snooze", String(Date.now() + 3 * 86400e3)); } catch {} setHide(true); }}><X size={14} /></button>
    </div>
    </Dock>
  );
}
