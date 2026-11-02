import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the API is reached through this server (/api → localhost:4000), so the
// dashboard and API share one origin and login cookies just work. In production set
// VITE_API_URL to the API's address (api.<domain>).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // VITE_ variables come from the repository's one .env file.
  envDir: "../..",
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: process.env.API_URL ?? "http://localhost:4000", changeOrigin: false },
    },
  },
});
