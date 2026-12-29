import React, { useEffect, useState } from "react";
import { Dock } from "../dock.js";
import { WifiOff, X } from "lucide-react";
import { getChannels } from "../api.js";

/** Aviso no canto inferior direito para o gestor: número de WhatsApp (QR Code) desconectado. */
export default function ChannelAlert({ onOpen }) {
  const [down, setDown] = useState([]);
  const [hidden, setHidden] = useState(() => { try { return JSON.parse(sessionStorage.getItem("helora_ch_alert_off") || "[]"); } catch { return []; } });
  useEffect(() => {
    let alive = true;
    const load = () => getChannels()
      .then((l) => { if (alive) setDown(l.filter((c) => c.platform === "whatsapp" && c.provider !== "cloud" && c.status === "disconnected")); })
      .catch(() => {});
    load();
    const t = setInterval(load, 120000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const list = down.filter((c) => !hidden.includes(c.id));
  if (!list.length) return null;
  const close = () => {
    const next = [...hidden, ...list.map((c) => c.id)];
    setHidden(next);
    try { sessionStorage.setItem("helora_ch_alert_off", JSON.stringify(next)); } catch {}
  };
  const names = list.map((c) => c.name).join(", ");
  return (
    <Dock>
    <div className="ch-alert" role="alert">
      <span className="ch-alert-ico"><WifiOff size={17} /></span>
      <div className="ch-alert-b"><b>{list.length === 1 ? `O número ${names} está desconectado.` : `${list.length} números desconectados: ${names}.`}</b><span>As mensagens não chegam ao Helora até reconectar.</span>
        <button type="button" className="ch-alert-go" onClick={onOpen}>Reconectar</button></div>
      <button type="button" className="ch-alert-x" onClick={close} aria-label="Fechar aviso"><X size={15} /></button>
    </div>
    </Dock>
  );
}
