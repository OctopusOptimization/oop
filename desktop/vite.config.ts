import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { markdownAssets } from "./markdown-assets";

const directory = (path: string) => fileURLToPath(new URL(path, import.meta.url));

function localMarkdownAssets(): Plugin {
  const bundled = [
    "css/content-theme/light.css", "js/i18n/zh_CN.js", "js/icons/ant.js", "js/lute/lute.min.js",
    "js/highlight.js/highlight.min.js", "js/highlight.js/third-languages.js", "js/highlight.js/styles/github.min.css",
  ].map(file => [file, "vditor/dist/" + file]);
  const katexFiles = ["katex.min.css", "katex.min.js", "contrib/mhchem.min.js",
    ...readdirSync(directory("../node_modules/katex/dist/fonts")).filter(file => file.endsWith(".woff2"))
      .map(file => "fonts/" + file)];
  for (const file of katexFiles) bundled.push(["js/katex/" + file.replace(/^contrib\//, ""), "katex/dist/" + file]);
  const assets = new Map(bundled.map(([target, source]) => [
    `${markdownAssets}/dist/${target}`, directory("../node_modules/" + source),
  ]));
  return {
    name: "local-markdown-assets",
    generateBundle() {
      for (const [url, source] of assets) {
        this.emitFile({ type: "asset", fileName: url.slice(1), source: readFileSync(source) });
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split("?")[0] ?? "";
        const source = assets.get(url);
        if (!source) return next();
        response.setHeader("Content-Type", url.endsWith(".css") ? "text/css" :
          url.endsWith(".woff2") ? "font/woff2" : "text/javascript");
        response.end(readFileSync(source));
      });
    },
  };
}

export default defineConfig({
  root: directory("./"),
  publicDir: directory("../public"),
  plugins: [react(), localMarkdownAssets()],
  preview: {
    proxy: { "/api/lookup": "http://127.0.0.1:3600", "/api/journals": "http://127.0.0.1:3600" },
  },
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
    rolldownOptions: { input: [directory("index.html"), directory("todo-widget.html")] },
  },
});
