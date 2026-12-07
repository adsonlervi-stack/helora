// Avisa o cache de login (middleware/auth.js) que perfil, setor ou empresa mudaram.
// Fica num arquivo próprio para não criar import circular entre db.js e auth.js.
const listeners = new Set();
export function onAuthDataChanged(fn) { listeners.add(fn); }
export function authDataChanged() { for (const fn of listeners) { try { fn(); } catch {} } }
