import { defineConfig } from "vite";

// Preserve the browser Host header so Django can validate the same-origin CSRF token.
const proxy = {
  "/health/ready/": { target: "http://127.0.0.1:8011" },
  "/api/v1/": { target: "http://127.0.0.1:8011" },
};

export default defineConfig({
  server: { host: "127.0.0.1", port: 5174, strictPort: true, proxy },
  preview: { host: "127.0.0.1", port: 4174, strictPort: true, proxy },
});
