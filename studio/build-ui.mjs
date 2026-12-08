// 打包编辑器界面：用 Remotion 自带的 esbuild（不另装依赖）。
// node studio/build-ui.mjs [--watch]
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "studio/ui/dist");
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(root, "studio/ui/index.html"), path.join(out, "index.html"));
fs.copyFileSync(path.join(root, "studio/ui/studio.css"), path.join(out, "studio.css"));
const opts = {
  entryPoints: { app: path.join(root, "studio/ui/App.tsx") },
  outdir: out, bundle: true, format: "iife", target: "es2020", jsx: "automatic", sourcemap: true, minify: false,
  loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" }, assetNames: "fonts/[name]-[hash]", publicPath: "/ui",
  define: { "process.env.NODE_ENV": '"development"' }, logLevel: "info",
};
if (process.argv.includes("--watch")) { const ctx = await esbuild.context(opts); await ctx.watch(); console.log("watching…"); }
else await esbuild.build(opts);
