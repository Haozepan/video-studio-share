// 片子（草稿）的读写与场景注册表生成。
// 每支片：films/<id>/film.json（数据）+ films/<id>/scenes/*.tsx（这支片自己的场景代码）+ films/<id>/brief.md（制作单）。
// src/registry.ts 由 writeRegistry() 自动生成：扫描所有 films/*/scenes/*.tsx，按片子分组导出。不要手改。
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.mjs";

export const FILMS = path.join(ROOT, "films");
export const safeId = (id) => {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("片子 id 只能用字母、数字、- 和 _（最多 64 个字符）");
  return id;
};
export const filmDir = (id) => path.join(FILMS, safeId(id));
export const filmPath = (id) => path.join(filmDir(id), "film.json");
export const readFilm = (id) => JSON.parse(fs.readFileSync(filmPath(id), "utf8"));
export function writeFilm(id, film) {
  const p = filmPath(id), t = p + ".tmp";
  fs.mkdirSync(path.dirname(p), { recursive: true });
  film.updatedAt = new Date().toISOString();
  fs.writeFileSync(t, JSON.stringify(film, null, 2) + "\n");
  fs.renameSync(t, p);
}

export const RATIOS = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:3": [1440, 1080], "3:4": [1080, 1440], "21:9": [2520, 1080] };
export const RESOLUTIONS = { "720p": 720, "1080p": 1080, "1440p": 1440, "4K": 2160 };
/** 比例 + 分辨率 → 宽高（短边 = 分辨率），保证偶数 */
export function sizeFor(ratio, res) {
  const [w, h] = RATIOS[ratio] || RATIOS["16:9"];
  const short = RESOLUTIONS[res] || 1080, k = short / Math.min(w, h);
  const even = (n) => Math.round(n / 2) * 2;
  return { width: even(w * k), height: even(h * k) };
}

/** 新片：完全空白。没有镜头、字幕、音效，也没有场景代码。 */
export function blankFilm({ title = "未命名", ratio = "16:9", resolution = "1080p", fps = 30, duration = 60, styles = [], skills = [], motions = [], topic = "" } = {}) {
  const { width, height } = sizeFor(ratio, resolution);
  return {
    version: 2, title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    fps, width, height, palette: {},
    brief: { topic, duration, ratio, resolution, fps, audience: "", platform: "", narration: "none", subtitles: "bottom", music: "synth", sfx: "synth", pace: "medium", language: "zh", extra: "" },
    styles, skills, motions, shots: [], captions: [], sfx: [], bgm: [], notes: [],
    mix: { bgm: 1, sfx: 1, muteBgm: false, muteSfx: false },
  };
}

export function listFilms() {
  if (!fs.existsSync(FILMS)) return [];
  return fs.readdirSync(FILMS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(FILMS, d.name, "film.json")))
    .map((d) => {
      const f = JSON.parse(fs.readFileSync(path.join(FILMS, d.name, "film.json"), "utf8"));
      const dur = (f.shots || []).reduce((a, s) => a + s.dur, 0);
      const out = path.join(ROOT, "out", d.name);
      const latest = path.join(out, "latest.mp4");
      const thumb = path.join(out, "thumb.jpg");
      const st = fs.statSync(path.join(FILMS, d.name, "film.json"));
      return {
        id: d.name, title: f.title || d.name, width: f.width, height: f.height, fps: f.fps, duration: dur,
        shots: (f.shots || []).length, todo: (f.shots || []).filter((s) => !s.scene).length,
        notes: (f.notes || []).filter((n) => n.status !== "done" && !n.done).length,
        styles: f.styles || [], updatedAt: f.updatedAt || st.mtime.toISOString(),
        exported: fs.existsSync(latest), size: fs.existsSync(latest) ? fs.statSync(latest).size : 0,
        thumb: fs.existsSync(thumb) ? `/out/${d.name}/thumb.jpg?v=${fs.statSync(thumb).mtimeMs | 0}` : null,
      };
    })
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/** 扫描 films/*\/scenes/*.tsx，生成 src/registry.ts。内容没变就不写（避免无谓的缓存失效） */
export function writeRegistry() {
  const films = fs.existsSync(FILMS) ? fs.readdirSync(FILMS, { withFileTypes: true }).filter((d) => d.isDirectory()) : [];
  const imports = [], groups = [];
  let n = 0;
  for (const d of films.sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = path.join(FILMS, d.name, "scenes");
    if (!fs.existsSync(dir)) continue;
    const entries = [];
    for (const f of fs.readdirSync(dir).filter((f) => /^[A-Za-z][A-Za-z0-9_]*\.tsx$/.test(f)).sort()) {
      const name = f.slice(0, -4), alias = `S${n++}`;
      imports.push(`import * as ${alias} from "../films/${d.name}/scenes/${name}";`);
      entries.push(`    ${JSON.stringify(name)}: pick(${alias}, ${JSON.stringify(name)}),`);
    }
    groups.push(`  ${JSON.stringify(d.name)}: {\n${entries.join("\n")}\n  },`);
  }
  const src = `// 自动生成：studio/lib/films.mjs 的 writeRegistry()。不要手改。
// 每支片的场景在 films/<id>/scenes/<场景名>.tsx，导出同名组件（或 default）。
import React from "react";
${imports.join("\n")}

const pick = (m: any, name: string): React.FC => m[name] || m.default || (() => null);

export const SceneRegistry: Record<string, Record<string, React.FC>> = {
${groups.join("\n")}
};
`;
  const p = path.join(ROOT, "src", "registry.ts");
  if (!fs.existsSync(p) || fs.readFileSync(p, "utf8") !== src) fs.writeFileSync(p, src);
  return p;
}

/** 某支片的场景名列表 */
export const filmScenes = (id) => {
  const dir = path.join(filmDir(id), "scenes");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^[A-Za-z][A-Za-z0-9_]*\.tsx$/.test(f)).map((f) => f.slice(0, -4)).sort() : [];
};
