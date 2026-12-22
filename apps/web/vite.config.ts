import { defineConfig } from "vite";

const proxy = { "/health/ready/": { target: "http://127.0.0.1:8011", changeOrigin: true } };

export default defineConfig({
  server: { host: "127.0.0.1", port: 5174, strictPort: true, proxy },
  preview: { host: "127.0.0.1", port: 4174, strictPort: true, proxy },
});
