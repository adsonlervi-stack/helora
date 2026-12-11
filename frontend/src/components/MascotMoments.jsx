import React, { useEffect, useState } from "react";
import HeloraMascot from "./HeloraMascot.jsx";
import { playMascot, playIntro, soundBlocked, mascotSoundsOn } from "../notifications.js";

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

/** Abertura: bolinhas caem quicando, se juntam no mascote com um brilho e o nome aparece letra a letra. Toda vez que abre. */
export function MascotWelcome({ userId, name }) {
  const [show, setShow] = useState(() => !!userId);
  const [out, setOut] = useState(false);
  // Som bloqueado (acabou de recarregar): espera um clique para tocar a abertura junto com o som.
  const [waiting, setWaiting] = useState(() => !!userId && mascotSoundsOn() && soundBlocked());
  useEffect(() => {
    if (!show) return;
    if (waiting) {
      const skip = setTimeout(() => { setWaiting(false); }, 6000); // ninguém clicou: segue sem som
      return () => clearTimeout(skip);
    }
    playIntro();
    const a = setTimeout(() => setOut(true), 3300), b = setTimeout(() => setShow(false), 3800);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [show, waiting]);
  if (!show) return null;
  if (waiting) {
    return (
      <div className="mi-intro mi-wait" onClick={() => setWaiting(false)} onKeyDown={() => setWaiting(false)} tabIndex={0} role="button" aria-label="Entrar no Helora">
        <div className="mi-main"><HeloraMascot size={110} /></div>
        <p className="mi-hi">Clique para entrar</p>
      </div>
    );
  }
  const first = String(name || "").trim().split(/\s+/)[0];
  const balls = ["#4a9bff", "#1b7cff", "#7c5cff", "#22c3ee"];
  return (
    <div className={`mi-intro ${out ? "out" : ""}`} onClick={() => { setOut(true); setTimeout(() => setShow(false), 300); }}>
      <div className="mi-stage">
        {balls.map((c, i) => (
          <span key={i} className="mi-ball" style={{ "--c": c, "--i": i, "--x": `${(i - 1.5) * 64}px` }}><i /><i /></span>
        ))}
        <span className="mi-ring" />
        {Array.from({ length: 14 }).map((_, i) => <span key={i} className="mi-spark" style={{ "--a": `${i * 25.7}deg`, "--d": `${70 + (i % 3) * 26}px` }} />)}
        <div className="mi-main"><HeloraMascot size={110} /></div>
      </div>
      <div className="mi-word">{"Helora".split("").map((ch, i) => <span key={i} style={{ "--i": i }}>{ch}</span>)}</div>
      <p className="mi-hi">{greet()}{first ? `, ${first}` : ""}!</p>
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
