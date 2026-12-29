import { notify } from "./dialogs.js";

// Assinatura (*Nome:*): cada um liga e desliga, mas ela volta a ligar sozinha às 8h e às 13h, com aviso.
const KEY = "helora_sign_off_at";
const HOURS = [8, 13];
const EVT = "helora:sign";
const get = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

/** Próxima vez (depois de `from`) em que a assinatura volta sozinha. */
export function nextSignSlot(from) {
  const d = new Date(from);
  for (const h of HOURS) { const s = new Date(d); s.setHours(h, 0, 0, 0); if (s > d) return s; }
  const s = new Date(d); s.setDate(s.getDate() + 1); s.setHours(HOURS[0], 0, 0, 0);
  return s;
}

export function isSignOn(now = Date.now()) {
  const at = Number(get() || 0);
  return !at || now >= nextSignSlot(at).getTime();
}

export function setSign(on) {
  try {
    if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, String(Date.now()));
    localStorage.removeItem("helora_sign"); // formato antigo
  } catch {}
  window.dispatchEvent(new Event(EVT));
  const back = nextSignSlot(Date.now());
  notify(on ? "Assinatura ligada." : `Assinatura desligada: o cliente não vê seu nome. Ela volta sozinha ${back.toDateString() === new Date().toDateString() ? "hoje" : "amanhã"} às ${back.getHours()}h.`, on ? "success" : "info");
}

export function onSignChange(fn) {
  window.addEventListener(EVT, fn);
  window.addEventListener("storage", fn);
  return () => { window.removeEventListener(EVT, fn); window.removeEventListener("storage", fn); };
}

/** Confere a cada 30 s (e ao abrir o sistema) se já é hora de religar. */
export function startSignWatch() {
  const check = () => {
    if (!get() || !isSignOn()) return;
    try { localStorage.removeItem(KEY); } catch {}
    window.dispatchEvent(new Event(EVT));
    notify("Sua assinatura estava desligada e foi ligada de novo.", "success");
  };
  check();
  const t = setInterval(check, 30000);
  return () => clearInterval(t);
}
