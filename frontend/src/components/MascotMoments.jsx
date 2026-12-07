import React, { useEffect, useState } from "react";
import HeloraMascot from "./HeloraMascot.jsx";
import { playMascot } from "../notifications.js";

// Momentos do mascote: boas-vindas ao entrar (1x por dia), comemorações e telas vazias.
const greet = () => { const h = new Date().getHours(); return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite"; };
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

/** Tela de carregamento com o mascote (no lugar de "Carregando sua conta…"). */
export function MascotLoading({ text = "Preparando tudo para você…" }) {
  return (
    <div className="mm-loading">
      <div className="mm-bounce"><HeloraMascot size={84} /></div>
      <p>{text}</p>
    </div>
  );
}

/** Boas-vindas ao entrar: aparece uma vez por dia, por uns 2 segundos. */
export function MascotWelcome({ userId, name }) {
  const key = `helora:welcome:${userId}:${new Date().toLocaleDateString("sv-SE")}`;
  const [show, setShow] = useState(() => !!userId && !store.get(key));
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (!show) return;
    store.set(key, "1");
    playMascot("hello");
    const a = setTimeout(() => setOut(true), 2200), b = setTimeout(() => setShow(false), 2700);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [show]);
  if (!show) return null;
  const first = String(name || "").trim().split(/\s+/)[0];
  return (
    <div className={`mm-welcome ${out ? "out" : ""}`} onClick={() => setShow(false)}>
      <div className="mm-welcome-card">
        <div className="mm-wave"><HeloraMascot size={96} /></div>
        <h2>{greet()}{first ? `, ${first}` : ""}!</h2>
        <p>Que bom ter você por aqui.</p>
      </div>
    </div>
  );
}

/** Comemoração rápida no canto (negócio ganho, meta batida). Disparo: celebrate("Texto"). */
export const celebrate = (text, sub) => { try { window.dispatchEvent(new CustomEvent("helora:celebrate", { detail: { text, sub } })); } catch {} };
export function MascotCelebrate() {
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    let t;
    const on = (e) => { playMascot("yay"); setMsg({ ...e.detail, k: Date.now() }); clearTimeout(t); t = setTimeout(() => setMsg(null), 3200); };
    window.addEventListener("helora:celebrate", on);
    return () => { window.removeEventListener("helora:celebrate", on); clearTimeout(t); };
  }, []);
  if (!msg) return null;
  return (
    <div className="mm-cele" key={msg.k} onClick={() => setMsg(null)}>
      <div className="mm-jump"><HeloraMascot size={46} /></div>
      <div><strong>{msg.text}</strong>{msg.sub && <small>{msg.sub}</small>}</div>
    </div>
  );
}

/** Tela vazia com o mascote. */
export function MascotEmpty({ title, text, children, size = 64 }) {
  return (
    <div className="mm-empty">
      <HeloraMascot size={size} />
      {title && <h3>{title}</h3>}
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
