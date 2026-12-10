// Vários servidores: cada um cuida só das empresas dele (accounts.server_id = SERVER_ID).
// - Tarefas que mandam WhatsApp (campanhas, agendadas, lembretes) só rodam para as empresas deste servidor,
//   porque a conexão do número vive no servidor da empresa.
// - Tarefas gerais (cobrança, limpeza, e-mails, renovações) rodam em um servidor só: RUN_JOBS=0 nos extras.
import { supabase } from "./config/db.js";

export const SERVER_ID = String(process.env.SERVER_ID || "1").replace(/^main$/, "1");
export const RUNS_GLOBAL_JOBS = process.env.RUN_JOBS !== "0";

const cache = new Map(); // accountId -> { mine, at }
const TTL = 60e3;

/** A empresa é deste servidor? (guarda a resposta por 1 min) */
export async function isMyAccount(accountId) {
  if (!accountId) return SERVER_ID === "1";
  const hit = cache.get(accountId);
  if (hit && Date.now() - hit.at < TTL) return hit.mine;
  const { data, error } = await supabase.from("accounts").select("server_id").eq("id", accountId).maybeSingle();
  // Em caso de erro, só o servidor 1 assume (nunca dois ao mesmo tempo)
  const mine = error ? SERVER_ID === "1" : String(data?.server_id || "1").replace(/^main$/, "1") === SERVER_ID;
  cache.set(accountId, { mine, at: Date.now() });
  return mine;
}
