import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync } from "node:zlib";

/** 서버가 압축된 파일을 그대로 보내도록 빌드할 때 한 번만 압축한다. */
const compressed = {
  name: "taxflow-compressed",
  apply: "build" as const,
  writeBundle({ dir }: { dir?: string }) {
    const assets = path.join(dir!, "assets");
    for (const name of readdirSync(assets)) {
      if (/\.(js|css)$/.test(name)) writeFileSync(path.join(assets, `${name}.br`), brotliCompressSync(readFileSync(path.join(assets, name))));
    }
  },
};

export default defineConfig({
  plugins: [react(), compressed],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.TAXFLOW_API ?? "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
