// Avisos por e-mail para o SUPORTE do Helora (não para os clientes):
//  - o servidor caiu e voltou (com o último erro registrado antes da queda);
//  - erro grave que o servidor segurou sem cair (no máximo 1 e-mail por hora por tipo);
//  - WhatsApp: números sem conectar há mais de 5 minutos (ex.: WhatsApp recusando a versão, código 405) e quando voltam.
// Destino: SUPPORT_ALERT_EMAIL (vírgulas para vários); padrão adsonlervi@gmail.com.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { sendMail, emailConfigured } from "./email.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TO = "adsonlervi@gmail.com";
const recipients = () => {
  const list = String(process.env.SUPPORT_ALERT_EMAIL || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.length ? list : [DEFAULT_TO];
};

const lastSent = new Map();
/** Manda o aviso ao suporte. key + throttleMs evitam encher a caixa com o mesmo problema. */
export async function alertSupport(key, { subject, title, message, throttleMs = 3600e3 }) {
  if (Date.now() - (lastSent.get(key) || 0) < throttleMs) return false;
  lastSent.set(key, Date.now());
  console.warn(`[Alerta suporte] ${subject}`);
  if (!emailConfigured()) { console.warn("[Alerta suporte] e-mail não configurado (EmailJS)."); return false; }
  const when = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  for (const to of recipients()) {
    await sendMail({
      to, name: "Suporte", label: "Alerta do servidor", subject: `[Helora] ${subject}`, title: title || subject,
      message: `${message}\n\nQuando: ${when} (Brasília)`, buttonText: "Abrir o Helora"
    }).catch((e) => console.warn("[Alerta suporte] envio falhou:", e.message));
  }
  return true;
}

// ---------- Estado do servidor (no volume, sobrevive à queda) ----------
// Ao subir grava "running"; ao desligar normal (deploy) grava "clean". Se ao subir encontrar "running",
// o processo anterior morreu sem desligar direito = queda.
const STATE_DIR = process.env.SESSIONS_DIR ? path.dirname(process.env.SESSIONS_DIR) : path.join(__dirname, "..");
const STATE_FILE = path.join(STATE_DIR, ".helora-server-state.json");
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return null; } };
const writeState = (s) => { try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s)); } catch {} };
let state = null;

export function recordError(where, detail) {
  if (!state) return;
  state.lastError = { where, detail: String(detail || "").slice(0, 2000), at: new Date().toISOString() };
  writeState(state);
}

const describe = (r) => { try { return r instanceof Error ? (r.stack || r.message) : JSON.stringify(r); } catch { return String(r); } };

export function startServerWatch() {
  const prev = readState();
  state = { status: "running", startedAt: new Date().toISOString(), pid: process.pid };
  writeState(state);
  if (prev?.status === "running") {
    const err = prev.lastError ? `Último erro registrado antes da queda (${new Date(prev.lastError.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}, ${prev.lastError.where}):\n${prev.lastError.detail}` : "Nenhum erro foi registrado antes da queda (pode ter sido falta de memória ou reinício forçado pelo Railway).";
    alertSupport("crash", {
      subject: "O servidor caiu e voltou sozinho",
      message: `O servidor do Helora parou sem desligar normalmente e foi reiniciado.\nNo ar desde: ${new Date(prev.startedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} até a queda.\n\n${err}\n\nOs WhatsApps estão reconectando. Confira o log no Railway.`,
      throttleMs: 10 * 60e3
    }).catch(() => {});
  }
  const clean = () => { if (state) { state.status = "clean"; writeState(state); } };
  process.once("SIGTERM", clean);
  process.once("SIGINT", clean);

  process.on("unhandledRejection", (r) => {
    const d = describe(r);
    console.error("[Erro não tratado]", d);
    recordError("promessa sem tratamento", d);
    alertSupport("unhandled", { subject: "Erro grave no servidor (não caiu)", message: `O servidor registrou um erro sem tratamento, mas continuou no ar.\n\n${d}` }).catch(() => {});
  });
  process.on("uncaughtException", (e) => {
    const d = describe(e);
    console.error("[Exceção não tratada]", d);
    recordError("exceção sem tratamento", d);
    alertSupport("uncaught", { subject: "Erro grave no servidor (não caiu)", message: `O servidor registrou uma exceção sem tratamento, mas continuou no ar.\n\n${d}` }).catch(() => {});
  });
}

// ---------- WhatsApp: números que não conectam ----------
const DOWN_MS = 5 * 60e3;
const health = new Map(); // channelId -> { label, downSince, lastCode, alerted }
export function waUp(channelId, label) {
  const h = health.get(channelId);
  health.set(channelId, { label: label || h?.label || channelId, downSince: null, lastCode: null, alerted: false, recovered: h?.alerted || false });
}
export function waDown(channelId, code, label) {
  const h = health.get(channelId) || { label: label || channelId };
  if (!h.downSince) h.downSince = Date.now();
  h.lastCode = code ?? h.lastCode;
  if (label) h.label = label;
  health.set(channelId, h);
}
/** Número desligado de propósito (logout, excluído, QR não lido): sai da vigilância. */
export function waForget(channelId) { health.delete(channelId); }

const codeText = (c) => c === 405 ? "405 — o WhatsApp recusou a versão do cliente (precisa versão nova)"
  : c === 401 ? "401 — desconectado pelo celular" : c === 408 ? "408 — sem resposta (rede)" : c === 428 ? "428 — conexão encerrada"
  : c === 440 ? "440 — sessão aberta em outro lugar" : c === 503 ? "503 — WhatsApp fora do ar" : `${c ?? "desconhecido"}`;

export function startWhatsAppWatch() {
  setInterval(() => {
    const now = Date.now();
    const down = [...health.entries()].filter(([, h]) => h.downSince && now - h.downSince >= DOWN_MS && !h.alerted);
    if (down.length) {
      const all = [...health.values()];
      const total = all.length, off = all.filter((h) => h.downSince).length;
      const lines = down.map(([, h]) => `• ${h.label}: fora há ${Math.round((now - h.downSince) / 60e3)} min — código ${codeText(h.lastCode)}`).join("\n");
      for (const [, h] of down) h.alerted = true;
      alertSupport(`wa-down-${down.map(([id]) => id).join(",")}`, {
        subject: off === total ? "Nenhum WhatsApp conectado" : `${down.length} WhatsApp(s) sem conectar`,
        message: `${off} de ${total} número(s) estão sem conexão há mais de 5 minutos. O servidor continua tentando reconectar sozinho.\n\n${lines}`,
        throttleMs: 30 * 60e3
      }).catch(() => {});
    }
    const back = [...health.entries()].filter(([, h]) => h.recovered);
    if (back.length) {
      for (const [, h] of back) h.recovered = false;
      alertSupport(`wa-up-${back.map(([id]) => id).join(",")}`, {
        subject: "WhatsApp voltou a conectar",
        message: `Voltaram a conectar:\n${back.map(([, h]) => `• ${h.label}`).join("\n")}`,
        throttleMs: 0
      }).catch(() => {});
    }
  }, 60e3).unref?.();
}
