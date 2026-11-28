import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("../..", import.meta.url));
export default defineConfig({
  root,
  logLevel: "warn",
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  resolve: { alias: { "@": root } },
  build: {
    target: "es2019",
    minify: true,
    emptyOutDir: true,
    outDir: "scripts/export-runtime/dist",
    lib: { entry: "scripts/export-runtime/entry.ts", formats: ["iife"], name: "VizoraRuntimeBundle", fileName: () => "runtime.js" },
  },
});
