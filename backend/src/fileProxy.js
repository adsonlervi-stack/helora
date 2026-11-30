// Arquivos com o endereço do Helora: /arquivos/<bucket>/<caminho> em vez do link do Supabase.
// Respostas da API trocam os links do Supabase por esse endereço; o que volta do navegador é destrocado.
import { Readable } from "stream";

const SB = () => String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
const BUCKETS = new Set(["media", "crm-files", "avatars"]);
// qualquer projeto *.supabase.co (inclui links antigos de antes da migração)
const SB_RE = /https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/(media|crm-files|avatars)\//g;

export const filesBase = (req) => (process.env.FILES_PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");

function mapDeep(v, fn, depth = 0) {
  if (depth > 12 || v == null) return v;
  if (typeof v === "string") return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapDeep(x, fn, depth + 1));
  if (typeof v === "object" && v.constructor === Object) { const o = {}; for (const k in v) o[k] = mapDeep(v[k], fn, depth + 1); return o; }
  return v;
}

/** Middleware: troca links nas respostas (Supabase -> Helora) e nos pedidos (Helora -> Supabase). */
export function rewriteFileUrls(req, res, next) {
  const base = filesBase(req);
  const toSb = new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/arquivos/(media|crm-files|avatars)/", "g");
  if (req.body && typeof req.body === "object") req.body = mapDeep(req.body, (s) => (s.includes("/arquivos/") ? s.replace(toSb, (_, b) => `${SB()}/storage/v1/object/public/${b}/`) : s));
  const json = res.json.bind(res);
  res.json = (body) => json(mapDeep(body, (s) => (s.includes(".supabase.co/storage/") ? s.replace(SB_RE, (_, b) => `${base}/arquivos/${b}/`) : s)));
  next();
}

/** GET /arquivos/:bucket/* — repassa o arquivo (com suporte a Range para vídeo/áudio). */
export async function serveFile(req, res) {
  const bucket = req.params.bucket, path = req.params[0];
  if (!BUCKETS.has(bucket) || !path || path.includes("..")) return res.status(404).end();
  try {
    const headers = {}; if (req.headers.range) headers.range = req.headers.range;
    const r = await fetch(`${SB()}/storage/v1/object/public/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, { headers });
    if (r.status === 404 || r.status === 400) return res.status(404).type("html").send("<meta charset=utf-8><body style=\"font-family:sans-serif;padding:40px;color:#555\"><h3>Arquivo não encontrado</h3>Este arquivo não está mais disponível.</body>");
    res.status(r.status);
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag"]) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
    res.setHeader("Cache-Control", "public, max-age=86400");
    if (req.query.nome) res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(String(req.query.nome).slice(0, 120))}`);
    if (!r.body) return res.end();
    Readable.fromWeb(r.body).pipe(res);
  } catch (e) { res.status(502).end(); }
}
