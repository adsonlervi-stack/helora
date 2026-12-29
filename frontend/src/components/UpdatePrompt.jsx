import React, { useEffect, useState } from "react";
import { Dock } from "../dock.js";
import { RotateCw, X } from "lucide-react";

const CURRENT = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : null;

/** Aviso no canto inferior direito quando sai uma versão nova do Helora. */
export default function UpdatePrompt() {
  const [newVersion, setNewVersion] = useState(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!CURRENT) return;
    let alive = true;
    const check = async () => {
      try {
        const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) return;
        const { version } = await r.json();
        if (alive && version && version !== CURRENT) setNewVersion(version);
      } catch {}
    };
    const t = setInterval(check, 60000);
    const onFocus = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    setTimeout(check, 15000);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", onFocus); window.removeEventListener("focus", onFocus); };
  }, []);
  // "Depois": some e volta em 10 minutos
  useEffect(() => { if (!hidden) return; const t = setTimeout(() => setHidden(false), 10 * 60000); return () => clearTimeout(t); }, [hidden]);
  if (!newVersion || hidden) return null;
  return (
    <Dock>
    <div className="upd-toast" role="status">
      <span className="upd-ico"><RotateCw size={16} /></span>
      <div className="upd-txt">
        <b>Nova atualização disponível</b>
        <span>Clique para atualizar o Helora.</span>
      </div>
      <button className="upd-go" onClick={() => window.location.reload()}>Atualizar</button>
      <button className="upd-x" title="Depois" onClick={() => setHidden(true)}><X size={14} /></button>
    </div>
    </Dock>
  );
}
