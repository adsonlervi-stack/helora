// Notificações do navegador + som (sem arquivo de áudio: gerado na hora).
const KEY = "helora_notify";

export const notifySupported = () => typeof window !== "undefined" && "Notification" in window;

export function notifyEnabled() {
  try {
    return localStorage.getItem(KEY) === "on" && notifySupported() && Notification.permission === "granted";
  } catch {
    return false;
  }
}

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent || "");
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
export async function enableNotify() {
  if (isIOS() && !isStandalone()) {
    import("./dialogs.js").then((d) => d.notify("No iPhone, as notificações só funcionam com o Helora na Tela de Início: toque em Compartilhar → “Adicionar à Tela de Início” e abra por lá.", "info")).catch(() => {});
    if (!notifySupported()) return false;
  }
  if (!notifySupported()) return false;
  const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  const ok = perm === "granted";
  try {
    localStorage.setItem(KEY, ok ? "on" : "off");
  } catch {}
  if (ok) {
    playPing();
    subscribePush().then(async (subOk) => {
      if (!subOk) return;
      try { const { api } = await import("./api.js"); await api.post("/push/test"); } catch {}
    });
  }
  return ok;
}

const pushActive = () => { try { return localStorage.getItem("helora_push") === "1"; } catch { return false; } };

/** Inscreve este aparelho para receber push com o Helora fechado. */
export async function subscribePush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || Notification.permission !== "granted") return false;
    const reg = await navigator.serviceWorker.ready;
    const { api } = await import("./api.js");
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { data } = await api.get("/push/key");
      const raw = atob(data.publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (data.publicKey.length % 4)) % 4));
      const key = Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
    await api.post("/push/subscribe", { subscription: sub.toJSON() });
    try { localStorage.setItem("helora_push", "1"); } catch {}
    return true;
  } catch (err) {
    console.warn("[Push]", err.message);
    return false;
  }
}

export function disableNotify() {
  try {
    localStorage.setItem(KEY, "off");
  } catch {}
}

let ctx;
const audio = () => (ctx = ctx || new (window.AudioContext || window.webkitAudioContext)());

// ---- Liberação do som ----
// O navegador só deixa tocar som depois do primeiro clique/tecla na página (regra do Chrome/Safari).
// Ao recarregar, o som fica "preso": guardamos o que devia tocar e tocamos no primeiro clique/tecla.
let pendingIntroAt = 0;
let pendingSound = null; // { name, at }
const hasActivation = () => !!navigator.userActivation?.hasBeenActive;
export const soundBlocked = () => { try { return audio().state === "suspended" && !hasActivation(); } catch { return false; } };
function unlockAudio() {
  try {
    const c = audio();
    const run = () => {
      if (pendingIntroAt && Date.now() - pendingIntroAt < 15000) { pendingIntroAt = 0; playIntro(); }
      else if (pendingSound && Date.now() - pendingSound.at < 15000) { const n = pendingSound.name; pendingSound = null; playSound(n); }
      pendingIntroAt = 0; pendingSound = null;
      try { window.dispatchEvent(new CustomEvent("helora:sound-unlocked")); } catch {}
    };
    if (c.state === "suspended") c.resume().then(run).catch(() => {}); else run();
  } catch {}
}
if (typeof window !== "undefined") {
  ["pointerdown", "keydown", "touchstart"].forEach((ev) => window.addEventListener(ev, unlockAudio, { capture: true, passive: true }));
}

// 5 sons gerados na hora (sem arquivos): [frequência, início(s), duração(s), tipo]
export const SOUNDS = {
  ping: { label: "Ping", notes: [[880, 0, 0.25], [1320, 0.12, 0.3]] },
  gota: { label: "Gota", notes: [[1400, 0, 0.12, "sine", 600]] },
  sino: { label: "Sino", notes: [[1046, 0, 0.9], [1568, 0, 0.6], [2093, 0, 0.4]] },
  pop: { label: "Pop", notes: [[520, 0, 0.08, "triangle"], [780, 0.07, 0.1, "triangle"]] },
  alerta: { label: "Alerta", notes: [[740, 0, 0.14, "square"], [740, 0.2, 0.14, "square"], [988, 0.4, 0.22, "square"]] },
  nenhum: { label: "Sem som", notes: [] }
};

export function playSound(name = "ping", gainMul = 1) {
  const snd = SOUNDS[name] || SOUNDS.ping;
  if (!snd.notes.length) return;
  try {
    const c = audio();
    if (c.state === "suspended") {
      if (!hasActivation()) { pendingSound = { name, at: Date.now() }; return; } // toca no primeiro clique
      c.resume().catch(() => {});
    }
    const t0 = c.currentTime + 0.01;
    for (const [freq, start, dur, type = "sine", glideTo] of snd.notes) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0 + start);
      if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + start + dur);
      const vol = (type === "square" ? 0.06 : 0.18) * gainMul;
      gain.gain.setValueAtTime(0.0001, t0 + start);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t0 + start);
      osc.stop(t0 + start + dur + 0.05);
    }
  } catch {}
}
export const playPing = () => playSound("ping");
// Mensagem chegando na conversa que está aberta na tela: um "pop" baixinho, como no WhatsApp.
let lastSoft = 0;
export function playSoft() {
  if (!getNotifyMaster()) return;
  const now = Date.now();
  if (now - lastSoft < 1200) return;
  lastSoft = now;
  playSound("gota", 0.35);
}

// O que notificar e com qual som. Cada usuário escolhe os seus (fica salvo no perfil dele, vale em qualquer aparelho).
export const NOTIFY_EVENTS = {
  pending_new: { label: "Novos atendimentos no pendente", hint: "Conversa nova chegando na fila", sound: "sino" },
  active_new: { label: "Novos atendimentos no ativo", hint: "Conversa transferida ou atribuída a você", sound: "alerta" },
  active_msg: { label: "Novas mensagens no ativo", hint: "Cliente respondeu numa conversa sua", sound: "ping" },
  pending_msg: { label: "Novas mensagens no pendente", hint: "Mensagem nova em conversa da fila", sound: "pop" },
  group: { label: "Novas mensagens de grupo", hint: "Grupos do WhatsApp", sound: "nenhum" },
  support: { label: "Resposta do suporte Helora", hint: "Quando o suporte responder você", sound: "gota" }
};
// Nomes antigos (antes de 11/12) → novos
const OLD = { message: "active_msg", transfer: "active_new", pending: "pending_new" };
const PREFS_KEY = "helora_notify_prefs";
const MASTER_KEY = "helora_notify_master";
export function getNotifyMaster() { try { return localStorage.getItem(MASTER_KEY) !== "off"; } catch { return true; } }
export function getNotifyPrefs() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}"); } catch {}
  for (const [o, n] of Object.entries(OLD)) if (saved[o] && !saved[n]) saved[n] = saved[o];
  if (saved.pending && !saved.pending_msg) saved.pending_msg = { ...saved.pending, sound: "pop" };
  const out = {};
  for (const [k, d] of Object.entries(NOTIFY_EVENTS)) out[k] = { on: saved[k]?.on ?? d.sound !== "nenhum", sound: saved[k]?.sound || d.sound };
  return out;
}
let syncTimer;
function syncToServer() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try { const { api } = await import("./api.js"); await api.patch("/profile", { notifyPrefs: { all: getNotifyMaster(), events: getNotifyPrefs() } }); } catch {}
  }, 600);
}
export function setNotifyPrefs(prefs, { sync = true } = {}) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  if (sync) syncToServer();
}
export function setNotifyMaster(on, { sync = true } = {}) {
  try { localStorage.setItem(MASTER_KEY, on ? "on" : "off"); } catch {}
  if (sync) syncToServer();
}
/** Ao entrar: aplica as escolhas salvas no perfil do usuário (servidor) neste aparelho. */
export function applyServerNotifyPrefs(np) {
  if (!np || typeof np !== "object" || !Object.keys(np).length) { syncToServer(); return; } // primeira vez: salva as daqui
  if (np.events) setNotifyPrefs({ ...getNotifyPrefs(), ...np.events }, { sync: false });
  if (np.all !== undefined) setNotifyMaster(!!np.all, { sync: false });
}

/** Notifica um tipo de evento respeitando as escolhas do usuário. */
// Várias abas do Helora abertas: só uma avisa (senão o som e o aviso saem repetidos).
function claimOnce(key) {
  try {
    const k = "helora_ntf_" + key, now = Date.now();
    const last = Number(localStorage.getItem(k) || 0);
    if (now - last < 4000) return false;
    localStorage.setItem(k, String(now));
    return true;
  } catch { return true; }
}

export function notifyEvent(type, title, body, onClick, opts = {}) {
  type = OLD[type] || type;
  if (!getNotifyMaster()) return; // usuário desligou todas as notificações
  const p = getNotifyPrefs()[type];
  if (!p?.on) return;
  if (!claimOnce(`${type}|${opts.tag || title}|${String(body || "").slice(0, 60)}`)) return;
  // Conversa que a pessoa está olhando agora: só um som discreto (igual WhatsApp), sem janela de aviso.
  if (opts.quiet) { playSoft(); return; }
  playSound(p.sound);
  // Notificação do próprio sistema (Windows: canto inferior direito; Mac: canto superior direito), mesmo com o Helora aberto.
  // Sem permissão do navegador, mostra o aviso dentro do Helora.
  if (!notifyEnabled()) {
    if (!document.hidden) { try { window.dispatchEvent(new CustomEvent("helora:toast-notify", { detail: { type, title, body, onClick } })); } catch {} }
    return;
  }
  // Sempre mostra a notificação do sistema (aparece por cima de qualquer programa, mesmo com o Helora
  // minimizado). Usa a mesma "etiqueta" do push (id da conversa): o sistema substitui em vez de duplicar.
  const tag = opts.tag || `${type}-${title}`;
  const show = (renotify) => {
    try {
      // Foto do cliente (ou do grupo) no aviso, como no WhatsApp; sem foto, o ícone do Helora.
      const n = new Notification(title, { body, icon: opts.icon || "/icon-192.png", badge: "/icon-192.png", tag, renotify, requireInteraction: type === "active_new" || type === "pending_new" });
      n.onclick = () => { window.focus(); onClick?.(); n.close(); };
    } catch {}
  };
  // O push (Helora fechado/escondido) pode já ter mostrado este aviso: substitui sem tocar de novo.
  try {
    if (navigator.serviceWorker?.getRegistration) {
      navigator.serviceWorker.getRegistration().then((reg) => (reg ? reg.getNotifications({ tag }) : [])).then((l) => show(!(l && l.length))).catch(() => show(true));
      return;
    }
  } catch {}
  show(true);
}

export function showNotification(title, body, onClick) {
  playPing();
  if (!notifyEnabled() || (!document.hidden && document.hasFocus()) || pushActive()) return;
  try {
    const n = new Notification(title, { body, icon: "/favicon.png", tag: title });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {}
}

// ---- Sons do mascote (curtos e baixos; dá para desligar em Notificações) ----
const MASCOT_KEY = "helora:mascotSounds";
export const mascotSoundsOn = () => { try { return localStorage.getItem(MASCOT_KEY) !== "off"; } catch { return true; } };
export const setMascotSounds = (on) => { try { localStorage.setItem(MASCOT_KEY, on ? "on" : "off"); } catch {} };
const MASCOT = {
  // "blip" de oi: duas notas subindo, com deslize
  hello: [[660, 0, 0.12, "sine", 990], [990, 0.11, 0.16, "sine", 1320]],
  // comemoração: arpejo alegre
  yay: [[784, 0, 0.12, "triangle"], [988, 0.09, 0.12, "triangle"], [1175, 0.18, 0.12, "triangle"], [1568, 0.27, 0.32, "sine"]],
  // clique: "boop" que desce
  boop: [[900, 0, 0.14, "sine", 420]]
};
let pendingMascot = null;
function unlockAndPlay() {
  window.removeEventListener("pointerdown", unlockAndPlay, true);
  window.removeEventListener("keydown", unlockAndPlay, true);
  const k = pendingMascot; pendingMascot = null;
  if (k) audio().resume().then(() => playMascot(k)).catch(() => {});
}
export function playMascot(kind = "boop", force = false) {
  if (!force && !mascotSoundsOn()) return;
  const notes = MASCOT[kind]; if (!notes) return;
  try {
    const c = audio();
    // Navegador bloqueia som antes do primeiro clique: guarda e toca no primeiro clique/tecla.
    if (c.state === "suspended" && kind === "hello" && !navigator.userActivation?.hasBeenActive) {
      pendingMascot = kind;
      window.addEventListener("pointerdown", unlockAndPlay, true);
      window.addEventListener("keydown", unlockAndPlay, true);
      return;
    }
    if (c.state === "suspended") c.resume().catch(() => {});
    const t0 = c.currentTime + 0.01;
    for (const [freq, start, dur, type = "sine", glideTo] of notes) {
      const osc = c.createOscillator(), gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0 + start);
      if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + start + dur);
      gain.gain.setValueAtTime(0.0001, t0 + start);
      gain.gain.exponentialRampToValueAtTime(0.09, t0 + start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t0 + start); osc.stop(t0 + start + dur + 0.05);
    }
  } catch {}
}

// Abertura do sistema: 4 "pops" (bolinhas caindo), "whoosh" (juntando), brilho e "ticks" das letras.
export function playIntro() {
  if (!mascotSoundsOn()) return;
  try {
    const c = audio();
    // Recarregou a página: o navegador ainda não deixa tocar. Toca no primeiro clique/tecla.
    if (c.state === "suspended" && !hasActivation()) { pendingIntroAt = Date.now(); return; }
    if (c.state === "suspended") c.resume().catch(() => {});
    const t0 = c.currentTime + 0.02;
    const tone = (f, at, dur, type = "sine", vol = 0.09, glide) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t0 + at);
      if (glide) o.frequency.exponentialRampToValueAtTime(glide, t0 + at + dur);
      g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      o.connect(g).connect(c.destination); o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
    };
    // pops das bolinhas caindo (subindo de tom)
    [0.15, 0.32, 0.49, 0.66].forEach((at, i) => { tone(380 + i * 120, at, 0.09, "sine", 0.11, 900 + i * 160); tone(220, at + 0.02, 0.06, "triangle", 0.05); });
    // whoosh: ruído filtrado subindo
    const len = Math.floor(c.sampleRate * 0.5), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    n.buffer = buf; f.type = "bandpass"; f.Q.value = 1.2; f.frequency.setValueAtTime(400, t0 + 1.0); f.frequency.exponentialRampToValueAtTime(3200, t0 + 1.45);
    g.gain.setValueAtTime(0.0001, t0 + 1.0); g.gain.exponentialRampToValueAtTime(0.12, t0 + 1.3); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.5);
    n.connect(f).connect(g).connect(c.destination); n.start(t0 + 1.0); n.stop(t0 + 1.55);
    // brilho (junta em um só)
    [[1047, 0], [1319, 0.05], [1568, 0.1], [2093, 0.16]].forEach(([fr, dt]) => tone(fr, 1.48 + dt, 0.7, "sine", 0.06));
    tone(130, 1.48, 0.35, "sine", 0.14, 60);
    // ticks das letras
    for (let i = 0; i < 6; i++) tone(1800 + i * 90, 1.9 + i * 0.07, 0.04, "square", 0.025);
  } catch {}
}


/** Estado das notificações neste aparelho (para a tela de configurações). */
export function notifyStatus() {
  const perm = notifySupported() ? Notification.permission : "unsupported";
  return { perm, on: notifyEnabled(), push: pushActive(), soundBlocked: soundBlocked(), installed: isStandalone() };
}

/** Teste completo: som, aviso do sistema e contador na aba. */
export function testNotify() {
  playSound(getNotifyPrefs().active_msg?.sound || "ping");
  try { window.dispatchEvent(new CustomEvent("helora:unread-test")); } catch {}
  if (notifyEnabled()) {
    try { const n = new Notification("Teste do Helora", { body: "Se você está vendo isto, os avisos estão funcionando.", icon: "/icon-192.png", tag: "helora-test" }); n.onclick = () => { window.focus(); n.close(); }; return true; } catch { return false; }
  }
  try { window.dispatchEvent(new CustomEvent("helora:toast-notify", { detail: { type: "message", title: "Teste do Helora", body: "Os avisos do sistema estão desligados neste navegador." } })); } catch {}
  return false;
}
