import { supabase, getProfileDepartmentIds } from "../config/db.js";
import { onAuthDataChanged } from "../config/authCacheBus.js";

const SERVER_ID = String(process.env.SERVER_ID || "1").replace(/^main$/, "1");

/**
 * Verifica o token do Supabase Auth enviado pelo frontend
 * (Authorization: Bearer <token>) e descobre a conta (account_id) do
 * usuário logado através da tabela profiles.
 *
 * Usa a service_role key (o mesmo client exportado por config/db.js),
 * então ignora RLS de propósito — é o próprio backend confirmando quem
 * é o usuário, não um acesso direto do navegador.
 */
// Cache curto da sessão: cada tela faz várias chamadas ao mesmo tempo e cada uma refazia
// 3–4 consultas (validar login, perfil, empresa, setores) antes de responder — ~0,5 s a mais por chamada.
// Guarda por 5 min (nunca além do vencimento do login). Mudança de papel/setor vale em até 5 minutos.
const AUTH_TTL = 5 * 60e3;
const authCache = new Map();
const accCache = new Map();
const cachedAccount = async (id) => {
  const hit = accCache.get(id);
  if (hit && hit.exp > Date.now()) return hit.v;
  const { data } = await supabase.from("accounts").select("id, status, blocked_reason, server_id").eq("id", id).maybeSingle();
  accCache.set(id, { v: data || null, exp: Date.now() + AUTH_TTL });
  return data || null;
};
onAuthDataChanged(() => { authCache.clear(); accCache.clear(); });
setInterval(() => { const n = Date.now(); for (const [k, v] of authCache) if (v.exp <= n) authCache.delete(k); for (const [k, v] of accCache) if (v.exp <= n) accCache.delete(k); }, 5 * 60e3).unref?.();
const jwtExp = (t) => { try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).exp * 1000 || 0; } catch { return 0; } };

export async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Token de autenticação ausente." });
  }

  const hit = authCache.get(token);
  if (hit && hit.exp > Date.now()) return finishAuth(req, res, next, hit.user, hit.profile, hit.depts);

  // Falha de rede/instabilidade do Supabase NÃO é sessão expirada: tenta de
  // novo e, se continuar, responde 503 (o app tenta outra vez sem deslogar).
  let userData = null, userError = null;
  for (let i = 0; i < 2; i++) {
    ({ data: userData, error: userError } = await supabase.auth.getUser(token).catch((e) => ({ data: null, error: e })));
    const transient = userError && (!userError.status || userError.status >= 500 || userError.status === 429);
    if (!transient) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  if (userError && (!userError.status || userError.status >= 500 || userError.status === 429)) {
    console.warn("[auth] Supabase instável ao validar sessão:", userError.message);
    return res.status(503).json({ error: "Instabilidade momentânea. Tentando de novo…", transient: true });
  }
  if (userError || !userData?.user) {
    return res.status(401).json({ error: "Sessão inválida ou expirada." });
  }

  let { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("account_id, role, is_super_admin, name, admin_level")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError && /admin_level/.test(profileError.message)) {
    // banco ainda sem a migration 024
    ({ data: profile, error: profileError } = await supabase
      .from("profiles").select("account_id, role, is_super_admin, name").eq("id", userData.user.id).maybeSingle());
  }

  if (profileError || !profile) {
    return res.status(403).json({ error: "Usuário sem conta associada." });
  }
  const depts = profile.role === "agent" ? await getProfileDepartmentIds(userData.user.id) : [];
  const exp = Math.min(Date.now() + AUTH_TTL, jwtExp(token) || Date.now() + AUTH_TTL);
  if (authCache.size > 5000) authCache.clear();
  authCache.set(token, { user: userData.user, profile, depts, exp });
  return finishAuth(req, res, next, userData.user, profile, depts);
}

async function finishAuth(req, res, next, user, profile, depts) {
  const userData = { user };
  req.userId = userData.user.id;
  req.accountId = profile.account_id;
  req.role = profile.role;
  req.isSuperAdmin = profile.is_super_admin;
  req.adminLevel = profile.is_super_admin ? profile.admin_level || "master" : null;
  req.userName = profile.name || (userData.user.email || "").split("@")[0] || "Atendente";
  req.actingAsAccount = false;

  // O administrador da Helora NÃO entra nas empresas (só administra pelo admin.heloracrm.com.br).
  // O antigo "entrar na empresa" (cabeçalho X-Account-Id) foi desligado de propósito:
  // quando o suporte precisar ver algo, usa um usuário criado dentro da própria empresa.

  if (!profile.is_super_admin) {
    const acc = await cachedAccount(profile.account_id);
    // Cada empresa só existe no servidor dela (app1, app2…). No endereço errado: "não encontrada".
    const accServer = String(acc?.server_id || "1").replace(/^main$/, "1");
    if (acc && accServer !== SERVER_ID) {
      return res.status(403).json({ error: "Empresa não encontrada neste endereço.", wrongServer: true });
    }
    if (acc?.status === "suspended") {
      // Bloqueio por falta de pagamento: deixa abrir só o Financeiro (para pagar o PIX) e o perfil.
      const path = req.path || "";
      const allowed = /^\/(billing|profile|legal|support)/.test(path);
      if (acc.blocked_reason === "billing") {
        if (!allowed) return res.status(402).json({ error: "Acesso bloqueado por falta de pagamento. Pague o PIX em Financeiro para liberar.", billingBlocked: true });
      } else {
        return res.status(403).json({ error: "Esta empresa está suspensa. Fale com o administrador." });
      }
    }
  }
  // "Visão de túnel": um atendente (role 'agent') só enxerga os tickets do
  // próprio setor ou atribuídos a ele. Gestor (role 'owner') vê tudo.
  req.departmentIds = req.role === "agent" ? depts : [];

  next();
}

/**
 * Usa depois de requireAuth — bloqueia rotas que só o super admin
 * (dono da Helora) pode acessar, como criar contas novas.
 */
export function requireSuperAdmin(req, res, next) {
  if (!req.isSuperAdmin) {
    return res.status(403).json({ error: "Acesso restrito ao administrador do sistema." });
  }
  // Usuário "Suporte" da Gestora: sem financeiro, planos, créditos e usuários master
  if (req.adminLevel === "support" && /^\/(invoices|billing|plans|credits|masters|accounts\/[^/]+\/plan|email|migrate)/.test(req.path || "")) {
    return res.status(403).json({ error: "Seu usuário de suporte não tem acesso a esta área." });
  }
  next();
}

/**
 * Usa depois de requireAuth — bloqueia rotas que só o Gestor (dono da
 * conta) pode acessar, como gerenciar setores, equipe e canais.
 */
export function requireOwner(req, res, next) {
  if (req.role !== "owner" && !req.isSuperAdmin) {
    return res.status(403).json({ error: "Acesso restrito ao gestor da conta." });
  }
  next();
}
