import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Le proxy redirige /api vers FastAPI (port 8000, ou variable PFA_API_URL) : pas de problème de CORS en développement.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@i18n": fileURLToPath(new URL("./src/i18n", import.meta.url)) } },      // traduction de l'espace patient
  esbuild: { jsxImportSource: "@i18n" },      // réglé ici et non dans react() : le dictionnaire reste modifiable sans relancer Vite
  server: { port: 5173, proxy: { "/api": process.env.PFA_API_URL || "http://localhost:8000" } },
});
