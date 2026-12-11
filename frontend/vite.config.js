import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const d = new Date(Date.now() - 3 * 3600e3); // horário de Brasília
const p2 = (n) => String(n).padStart(2, "0");
const APP_VERSION = `v${String(d.getUTCFullYear()).slice(2)}.${d.getUTCMonth() + 1}.${d.getUTCDate()}.${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`;

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  server: {
    port: 5173
  }
});
