// Novidades liberadas só para algumas empresas (por enquanto, a Parcer). O servidor tem a mesma lista em backend/src/pilot.js.
const PILOT = new Set(["e2498f1e-d3aa-46d7-83fb-fb1119358672"]);
let on = false;
export const setPilotAccount = (accountId) => { on = PILOT.has(String(accountId || "")); };
export const pilotOn = () => on;
