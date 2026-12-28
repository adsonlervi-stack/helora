// Endereços bonitos de cada página: /conversas, /crm, /painel… (o antigo ?aba= continua funcionando)
export const SLUGS = {
  home: "inicio", conversations: "conversas", live: "ao-vivo", overview: "painel", crm: "crm", agenda: "agenda", deals: "negocios", contacts: "contatos",
  campaigns: "campanhas", tasks: "tarefas", ia: "ia", reports: "relatorios", channels: "canais", connections: "conexoes",
  finance: "financeiro", settings: "configuracoes", agents: "agentes", help: "ajuda"
};
const BY_SLUG = Object.fromEntries(Object.entries(SLUGS).map(([k, v]) => [v, k]));
const parts = () => window.location.pathname.split("/").filter(Boolean);

/** Seção a partir do endereço atual (caminho novo ou ?aba= antigo). */
export function sectionFromUrl() {
  const p = parts();
  if (p[0] && BY_SLUG[p[0]]) return BY_SLUG[p[0]];
  const q = new URLSearchParams(window.location.search);
  if (q.get("aba")) return q.get("aba");
  return null;
}
/** Id depois da seção: /crm/<id>, /conversas/<id> */
export const subIdFromUrl = () => parts()[1] || null;

export const pathFor = (section, sub = null) => `/${SLUGS[section] || section}${sub ? "/" + sub : ""}`;

/** Monta o endereço da seção mantendo os outros parâmetros (tirando o aba antigo). */
export function urlFor(section, extra = {}, sub = null) {
  const q = new URLSearchParams(window.location.search);
  q.delete("aba");
  for (const [k, v] of Object.entries(extra)) v == null ? q.delete(k) : q.set(k, v);
  const s = q.toString();
  return pathFor(section, sub) + (s ? "?" + s : "");
}
