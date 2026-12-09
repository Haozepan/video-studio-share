// 实时预览：盯着 films/<id>/，场景代码一变就只打包这支片的场景（不到一秒），编辑器热替换进播放器；
// film.json 一变编辑器就重新载入时间线。不管是点「交给 Claude」，还是你自己在 Claude Code 里让它改，做到哪都能看到。
//
// 场景包是一个 IIFE：window.__VS_SCENES[<id>] = { 场景名: 组件 }。
// react、remotion、src/Film（useShot / useFilm 的 context）必须和编辑器用同一份，所以这些导入都映射到 window.__VS.mods。
import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import { filmDir } from "./films.mjs";

const SHARED = { react: "react", "react/jsx-runtime": "react/jsx-runtime", "react-dom": "react-dom", remotion: "remotion" };
const state = new Map(); // id -> { v, error, filmV, watcher, timer }

function sharedPlugin(root) {
  const srcFilm = path.join(root, "src", "Film");
  const srcLib = path.join(root, "src", "lib");
  return {
    name: "vs-shared",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (SHARED[a.path]) return { path: SHARED[a.path], namespace: "vs" };
        if (a.path.startsWith(".") && a.importer) {
          const abs = path.resolve(path.dirname(a.importer), a.path).replace(/\.(tsx?|jsx?)$/, "");
          if (abs === srcFilm) return { path: "src/Film", namespace: "vs" };
          if (abs.startsWith(srcLib + path.sep)) return { path: "src/lib/" + path.relative(srcLib, abs).split(path.sep).join("/"), namespace: "vs" };
        }
        return undefined;
      });
      b.onLoad({ filter: /.*/, namespace: "vs" }, (a) => ({
        contents: `const m = (window.__VS && window.__VS.mods[${JSON.stringify(a.path)}]); if (!m) throw new Error("编辑器没有提供 ${a.path}"); module.exports = m;`,
        loader: "js",
      }));
    },
  };
}

export async function buildLive(root, id) {
  const dir = path.join(filmDir(id), "scenes");
  const outDir = path.join(root, ".cache", "live"); fs.mkdirSync(outDir, { recursive: true });
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^[A-Za-z][A-Za-z0-9_]*\.tsx$/.test(f)).sort() : [];
  const entry = files.map((f, i) => `import * as S${i} from ${JSON.stringify("./" + f.slice(0, -4))};`).join("\n")
    + `\nconst pick = (m, n) => m[n] || m.default;\n(window.__VS_SCENES ||= {})[${JSON.stringify(id)}] = {${files.map((f, i) => `${JSON.stringify(f.slice(0, -4))}: pick(S${i}, ${JSON.stringify(f.slice(0, -4))})`).join(", ")}};`;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: dir, sourcefile: "live-entry.js", loader: "js" },
    outfile: path.join(outDir, `${id}.js`), bundle: true, format: "iife", target: "es2020", jsx: "automatic",
    plugins: [sharedPlugin(root)], loader: { ".css": "empty", ".woff2": "empty", ".woff": "empty" }, logLevel: "silent",
    define: { "process.env.NODE_ENV": '"development"' },
  });
}

/** 编辑器每秒问一次；第一次问的时候开始盯这支片 */
export function liveStatus(root, id) {
  let s = state.get(id);
  if (!s) {
    s = { v: 0, error: null, filmV: 0, sceneV: 0, mediaV: 0 };
    state.set(id, s);
    const dir = filmDir(id);
    const rebuild = async () => {
      try { await buildLive(root, id); s.error = null; s.v = Date.now(); }
      catch (e) { s.error = (e.errors || []).map((x) => `${x.location ? path.basename(x.location.file) + ":" + x.location.line + " " : ""}${x.text}`).join("\n") || String(e.message || e); }
    };
    rebuild();
    try {
      s.watcher = fs.watch(dir, { recursive: true }, (_ev, f) => {
        const name = String(f || "").split(path.sep).join("/");
        if (name === "film.json") { s.filmV = Date.now(); return; }
        if (name === "media/index.json") { s.mediaV = Date.now(); return; }
        if (!name.startsWith("scenes/")) return;
        s.sceneV = Date.now();
        clearTimeout(s.timer); s.timer = setTimeout(rebuild, 300);
      });
    } catch (e) { s.error = "无法监视文件变化：" + e.message; }
  }
  return { v: s.v, error: s.error, filmV: s.filmV, mediaV: s.mediaV, url: s.v ? `/live/${id}.js?v=${s.v}` : null };
}

/** 不再盯这支片（删除、改名前调用：Windows 上被监视的目录不能移动） */
export function stopLive(id) {
  const s = state.get(id);
  if (!s) return;
  try { s.watcher?.close(); } catch {}
  clearTimeout(s.timer);
  state.delete(id);
}
