import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  const { API_PROXY_TARGET: target = "http://localhost:3000" } = loadEnv(mode, import.meta.dirname, "API_");
  // The API compares Origin with Host, so the proxy must not change the Host header.
  const proxy = { "/api": { target, changeOrigin: false } };
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": `${import.meta.dirname}/src` } },
    server: { proxy },
    preview: { proxy },
    test: {
      environment: "jsdom",
      setupFiles: ["./test/setup.ts"],
      css: false,
      restoreMocks: true,
      unstubGlobals: true,
      testTimeout: 15_000,
    },
  };
});
