import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Preserve the browser Host header so Django can validate the same-origin CSRF token.
const proxy = {
  "/ws/v1/": { target: "ws://127.0.0.1:8011", ws: true },
  "/health/ready/": { target: "http://127.0.0.1:8011" },
  "/api/v1/": { target: "http://127.0.0.1:8011" },
};

export default defineConfig({
  plugins: [tailwindcss()],
  build: { rollupOptions: { input: ["index.html", "design.html"] } },
  server: { host: "127.0.0.1", port: 5174, strictPort: true, proxy },
  preview: { host: "127.0.0.1", port: 4174, strictPort: true, proxy },
});
