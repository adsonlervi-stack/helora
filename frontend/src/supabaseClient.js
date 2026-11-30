import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn(
    "VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY não configurados. Veja o .env.example"
  );
}

// Chave "anon": só consegue LER (as policies de RLS no Supabase não
// permitem escrita para esse papel). Toda escrita acontece através da
// API REST do backend, que usa a service_role key.
// Sem a trava entre abas do navegador: com o Helora aberto em várias abas, essa trava
// podia segurar o login e deixar a tela presa em "Carregando sua conta…".
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { lock: async (_name, _timeout, fn) => await fn() }
});
