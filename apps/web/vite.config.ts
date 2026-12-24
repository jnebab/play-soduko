/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@sudoku/engine": fileURLToPath(
        new URL("../../packages/engine-ts/src/index.ts", import.meta.url),
      ),
    },
  },
  server: {
    port: 5173,
  },
  build: {
    // three.js is ~550 kB, but it is its own lazy chunk (see src/ui/lazy3d.tsx).
    chunkSizeWarningLimit: 600,
  },
  optimizeDeps: {
    // Lazily imported, so Vite would only discover these mid-game and reload the page.
    include: ["three", "three/addons/geometries/RoundedBoxGeometry.js"],
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
