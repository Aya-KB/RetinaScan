import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Le proxy redirige /api vers FastAPI (port 8000, ou variable PFA_API_URL) : pas de problème de CORS en développement.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": process.env.PFA_API_URL || "http://localhost:8000" } },
});
