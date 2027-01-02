// Novidades liberadas só para algumas empresas (por enquanto, a Parcer): atendimentos com código e funil Indicações.
// Para liberar outra empresa, acrescente o id dela aqui e em frontend/src/pilot.js.
const PILOT = new Set(["e2498f1e-d3aa-46d7-83fb-fb1119358672"]);
export const isPilot = (accountId) => PILOT.has(String(accountId || ""));
