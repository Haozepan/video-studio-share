// 只读地列出风格库与已安装的 skill。风格库不做任何写入。
import fs from "node:fs";
import path from "node:path";

const META = { "分类": "category", "长什么样": "look", "适合": "fit", "关键词": "keywords" };
const ID = /^([A-Z]+\d+)[_\s]/i;

let styleCache = null;
export function listStyles(libRoot) {
  if (styleCache) return styleCache;
  if (!libRoot) return { error: "还没配置风格库。在 studio/config.local.json 里设置 styleLibrary（目录下要有「风格提示词」子目录），重启编辑器即可。没有风格库也能正常使用编辑器的其他功能。", styles: [] };
  const base = path.join(libRoot, "风格提示词");
  const out = [];
  if (!fs.existsSync(base)) return { error: `找不到风格库：${base}`, styles: [] };
  for (const cat of fs.readdirSync(base, { withFileTypes: true })) {
    if (!cat.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(base, cat.name))) {
      if (!f.endsWith(".md")) continue;
      const stem = f.slice(0, -3), m = ID.exec(stem + "_");
      if (!m) continue;
      const text = fs.readFileSync(path.join(base, cat.name, f), "utf8").split(/\r?\n/).slice(0, 20);
      const meta = {};
      for (const line of text) {
        const mm = /^\s*-\s*([^：:]+)[：:]\s*(.+)$/.exec(line);
        if (mm && META[mm[1].trim()]) meta[META[mm[1].trim()]] = mm[2].trim();
      }
      const jpg = path.join(base, cat.name, stem + ".jpg");
      out.push({ id: m[1].toUpperCase(), name: stem.slice(m[1].length).replace(/^[_\s]+/, ""), group: cat.name, ...meta,
        img: fs.existsSync(jpg) ? `/library/${encodeURIComponent(cat.name)}/${encodeURIComponent(stem + ".jpg")}` : null });
    }
  }
  const order = (s) => [s.group, s.id.replace(/\d+/, ""), Number(s.id.replace(/\D+/g, ""))];
  out.sort((a, b) => { const x = order(a), y = order(b); return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : x[2] - y[2]; });
  return (styleCache = { styles: out });
}
export function styleImage(libRoot, group, file) {
  const base = path.resolve(libRoot, "风格提示词");
  const p = path.resolve(base, group, file);
  if (!p.startsWith(base + path.sep) || !p.endsWith(".jpg") || !fs.existsSync(p)) return null;
  return p;
}

export function listSkills(skillsDir) {
  const out = [];
  if (!skillsDir || !fs.existsSync(skillsDir)) return out;
  for (const d of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = path.join(skillsDir, d.name, "SKILL.md");
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, "utf8");
    const fm = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || "";
    const get = (k) => (new RegExp(`^${k}:\\s*(.+)$`, "m").exec(fm)?.[1] || "").trim();
    out.push({ id: get("name") || d.name, dir: d.name, description: get("description") });
  }
  return out;
}

/** 与视频制作相关的 skill：放在最前，默认展开 */
export const VIDEO_SKILLS = ["aliang-knowledge-video", "fy-code-animation", "motion-stack-director", "chatcut-create-motion-graphics", "chatcut-music", "chatcut-voice", "dreamina-canvas-cli"];
