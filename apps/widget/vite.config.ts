import { defineConfig } from "vitest/config";

// Builds two self-contained files:
// - dist/widget.js, the small loader a business adds to its website with a <script> tag;
// - dist/frame.js, the chat itself, loaded by the frame page the API serves.
// IIFE builds take one entry each, so `pnpm build` runs Vite once per file (--mode).
export default defineConfig(({ mode }) => {
  const loader = mode === "loader";
  return {
    oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
    server: { port: 5174, strictPort: true },
    preview: { port: 5174, strictPort: true },
    build: {
      target: "es2020",
      // The frame build runs first and clears dist/; the loader build adds to it.
      emptyOutDir: !loader,
      lib: {
        entry: loader ? "src/loader.ts" : "src/frame.tsx",
        formats: ["iife"],
        name: loader ? "SupportDeskWidget" : "SupportDeskChat",
        fileName: () => (loader ? "widget.js" : "frame.js"),
      },
    },
    test: {
      environment: "happy-dom",
    },
  };
});
