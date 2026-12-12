/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built into web/static/app/ and served by FastAPI when UI=react (see web/app/main.py).
export default defineConfig({
  plugins: [react()],
  base: "/static/app/",
  build: { outDir: "../static/app", emptyOutDir: true },
  server: { port: 5173,
    // Tests read the clip list from web/static; without this the import is refused on a cache hit.
    fs: { allow: [".", "../static/audio"] }, proxy: { "/api": "http://127.0.0.1:8093", "/static/audio": "http://127.0.0.1:8093", "/static/assets": "http://127.0.0.1:8093" } },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"] },
});
