import React, { useEffect, useState } from "react";
import { Dock } from "../dock.js";
import { X, MessageCircle, ArrowRightLeft, LifeBuoy, Bell } from "lucide-react";

const iconOf = (t = "") => (/transfer/.test(t) ? ArrowRightLeft : /support/.test(t) ? LifeBuoy : /msg|message|new|pending|group/.test(t) ? MessageCircle : Bell);

/** Avisos no canto inferior direito (nova mensagem, transferência, suporte). */
export default function NotifyToasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    const on = (e) => {
      const id = Math.random().toString(36).slice(2);
      const d = e.detail || {};
      // Mesma conversa: troca o aviso anterior em vez de empilhar
      setList((l) => [...l.filter((x) => !d.tag || x.tag !== d.tag).slice(-3), { ...d, id }]);
      // Cliente novo fica mais tempo na tela
      setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), /_new$/.test(d.type || "") ? 20000 : 8000);
    };
    window.addEventListener("helora:toast-notify", on);
    return () => window.removeEventListener("helora:toast-notify", on);
  }, []);
  if (!list.length) return null;
  return (
    <Dock>
    <div className="ntf-stack">
      {list.map((n) => {
        const I = iconOf(n.type);
        return (
          <div key={n.id} className="ntf" onClick={() => { n.onClick?.(); setList((l) => l.filter((x) => x.id !== n.id)); }}>
            {n.icon ? <img className="ntf-pic" src={n.icon} alt="" onError={(e) => { e.currentTarget.src = "/icon-192.png"; }} /> : <span className="ntf-ico"><I size={18} /></span>}
            <div className="ntf-b"><strong>{n.title}</strong><span>{String(n.body || "").replace(/^\*([^*\n]{1,60}):\*\s*/, "$1: ").replace(/\*([^*\n]+)\*/g, "$1")}</span></div>
            <button onClick={(e) => { e.stopPropagation(); setList((l) => l.filter((x) => x.id !== n.id)); }}><X size={14} /></button>
          </div>
        );
      })}
    </div>
    </Dock>
  );
}
