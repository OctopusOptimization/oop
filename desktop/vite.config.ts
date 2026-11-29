import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const directory = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: directory("./"),
  publicDir: directory("../public"),
  plugins: [react()],
  resolve: {
    conditions: ["onnxruntime-web-use-extern-wasm", "module", "browser", "development|production"],
    alias: [
      { find: /^next\/link$/, replacement: directory("./static-link.tsx") },
      { find: /^next\/image$/, replacement: directory("./static-image.tsx") },
    ],
  },
  build: {
    outDir: directory("../dist-tauri"),
    emptyOutDir: true,
    target: "chrome109",
  },
});
