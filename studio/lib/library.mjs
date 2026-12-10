// 只读地列出风格库与已安装的 skill。风格库不做任何写入。
import fs from "node:fs";
import path from "node:path";

const META = { "分类": "category", "长什么样": "look", "适合": "fit", "关键词": "keywords" };
const ID = /^([A-Z]+\d+)[_\s]/i;

export function listStyles(libRoot) {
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
      const source = fs.readFileSync(path.join(base, cat.name, f), "utf8");
      const name = stem.slice(m[1].length).replace(/^[_\s]+/, "");
      const prompt = /## 风格提示词\s*\r?\n([\s\S]*?)(?=\r?\n## |$)/.exec(source)?.[1].trim() || "";
      // 未命名且没有提示词的预留条目暂不参与预选；保留原始文件。
      if (!name && !prompt) continue;
      const text = source.split(/\r?\n/).slice(0, 20);
      const meta = {};
      for (const line of text) {
        const mm = /^\s*-\s*([^：:]+)[：:]\s*(.+)$/.exec(line);
        if (mm && META[mm[1].trim()]) meta[META[mm[1].trim()]] = mm[2].trim();
      }
      const jpg = path.join(base, cat.name, stem + ".jpg");
      out.push({ id: m[1].toUpperCase(), name, group: cat.name, ...meta,
        img: fs.existsSync(jpg) ? `/library/${encodeURIComponent(cat.name)}/${encodeURIComponent(stem + ".jpg")}` : null });
    }
  }
  const order = (s) => [s.group, s.id.replace(/\d+/, ""), Number(s.id.replace(/\D+/g, ""))];
  out.sort((a, b) => { const x = order(a), y = order(b); return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : x[2] - y[2]; });
  return { styles: out };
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

// ---------------------------------------------------------------- 用户自己加的风格（风格库本身只读，新加的放在工程里）
// 目录结构与风格库相同：<userStyles>/风格提示词/<分类>/<编号>_<名称>.md + .jpg
export function listAllStyles(libRoot, userRoot, hidden = []) {
  const base = listStyles(libRoot);
  const user = userRoot && fs.existsSync(path.join(userRoot, "风格提示词")) ? listStyles(userRoot).styles.map((s) => ({ ...s, user: true, img: s.img && s.img.replace(/^\/library\//, "/library-user/") })) : [];
  const ids = new Set(user.map((s) => s.id));
  const all = [...(base.styles || []).filter((s) => !ids.has(s.id)), ...user];
  return { ...(base.error && !user.length ? { error: base.error } : {}), styles: all.filter((s) => !hidden.includes(s.id)), hidden: all.filter((s) => hidden.includes(s.id)) };
}
/** 用户加的风格的下一个编号：U1、U2… */
export function nextUserStyleId(libRoot, userRoot) {
  const ids = new Set(listAllStyles(libRoot, userRoot).styles.map((s) => s.id));
  for (let i = 1; ; i++) if (!ids.has("U" + i)) return "U" + i;
}

// ---------------------------------------------------------------- 动效库：根目录下一对对 <名称>.md + <名称>.mp4
const VIDEO_EXT = [".mp4", ".mov", ".webm"];
const section = (text, head) => { const parts = text.split(/^##[ 	]*/m); const p = parts.find((x) => x.startsWith(head)); return p ? p.slice(head.length).trim() : ""; };
export const motionVideo = (root, name) => VIDEO_EXT.map((e) => path.join(root, name + e)).find((f) => fs.existsSync(f)) || null;
export function listMotions(root) {
  if (!root) return { error: "还没配置动效库。在 studio/config.local.json 里设置 motionLibrary（一个放着 <名称>.md + <名称>.mp4 的目录），重启编辑器即可。", motions: [] };
  if (!fs.existsSync(root)) return { error: `找不到动效库：${root}`, motions: [] };
  const out = [];
  for (const f of fs.readdirSync(root)) {
    if (!f.endsWith(".md") || f.startsWith(".") || /^readme\.md$/i.test(f)) continue;
    const name = f.slice(0, -3), text = fs.readFileSync(path.join(root, f), "utf8").replace(/^\uFEFF/, "");
    const scenes = section(text, "合适场景").split(/\r?\n/).map((l) => l.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean);
    const v = motionVideo(root, name);
    out.push({ name, title: /^#\s+(.+)$/m.exec(text)?.[1].trim() || name, usage: section(text, "使用说明"), scenes, prompt: section(text, "提示词参考"),
      video: v ? `/motion/${encodeURIComponent(path.basename(v))}` : null, thumb: v ? `/motion-thumb/${encodeURIComponent(name)}.jpg` : null,
      mtime: fs.statSync(path.join(root, f)).mtimeMs });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "zh"));
  return { motions: out };
}
/** 动效名称只能是普通文件名 */
export function safeMotionName(n) {
  const s = String(n || "").trim().replace(/\.(md|mp4|mov|webm)$/i, "");
  if (!s || s.startsWith(".") || /[\/:*?"<>|\x00-\x1f]/.test(s) || s.length > 80) throw new Error("名称不能为空，也不能包含 \ / : * ? \" < > | 这些字符");
  return s;
}
