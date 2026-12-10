// 风格库、动效库的增删。
// - 风格库（cfg.styleLibrary）只读：新加的风格写进工程里的 cfg.userStyles；删除原库里的风格只是「隐藏」（存在 prefs.hiddenStyles），
//   删除自己加的风格则把文件移进工程的 .trash/。
// - 动效库（cfg.motionLibrary）是用户自己的参考目录：新加的动效写进去（<名称>.md + <名称>.mp4），删除时移进工程的 .trash/motions/，不直接删。
// 上传分两步：先把大文件（视频 / 图片）原样传到暂存区，再提交 md 文本，两样都齐了才写进库里。
import fs from "node:fs";
import path from "node:path";
import { listAllStyles, listMotions, motionVideo, nextUserStyleId, safeMotionName } from "./library.mjs";

const VIDEO_EXT = [".mp4", ".mov", ".webm"], IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp"];

function moveFile(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try { fs.renameSync(src, dst); } catch (e) { if (e.code !== "EXDEV") throw e; fs.copyFileSync(src, dst); fs.unlinkSync(src); }
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

/** 暂存区：.cache/tmp/library-staging/<token><ext> */
export function stagingPath(root, token, ext) {
  if (!/^[a-z0-9-]{8,64}$/.test(token)) throw new Error("上传编号不对");
  return path.join(root, ".cache", "tmp", "library-staging", token + ext.toLowerCase());
}
export function checkUploadExt(kind, name) {
  const ext = path.extname(name || "").toLowerCase();
  const ok = kind === "video" ? VIDEO_EXT : IMAGE_EXT;
  if (!ok.includes(ext)) throw new Error(`${kind === "video" ? "参考视频要 mp4 / mov / webm" : "示意图要 jpg / png / webp"}，收到的是「${ext || name || "没有文件名"}」`);
  return ext;
}
function staged(root, token) {
  if (!token) return null;
  const dir = path.join(root, ".cache", "tmp", "library-staging");
  const f = fs.existsSync(dir) ? fs.readdirSync(dir).find((x) => x.startsWith(token + ".")) : null;
  if (!f) throw new Error("上传的文件找不到了，请重新选择文件");
  return path.join(dir, f);
}

/** 从 md 文本里取标题（第一行 # 后面的字） */
const mdTitle = (md) => /^﻿?#\s+(.+)$/m.exec(md || "")?.[1].trim() || "";

// ---------------------------------------------------------------- 动效

export function addMotion(root, cfg, { name, md, video, replace }) {
  const lib = cfg.motionLibrary;
  if (!lib) throw new Error("还没配置动效库（studio/config.local.json 的 motionLibrary）");
  if (typeof md !== "string" || !md.trim()) throw new Error("要有 md 文档");
  const n = safeMotionName(name || mdTitle(md));
  for (const h of ["使用说明", "合适场景", "提示词参考"]) if (!new RegExp(`^##\\s*${h}`, "m").test(md)) throw new Error(`md 里缺少「## ${h}」这一节（格式：# 名称 / ## 使用说明 / ## 合适场景 / ## 提示词参考）`);
  const mdFile = path.join(lib, n + ".md"), old = motionVideo(lib, n);
  const exists = fs.existsSync(mdFile);
  if (exists && !replace) throw new Error(`动效库里已经有「${n}」了。要替换就勾选「替换同名」`);
  const v = staged(root, video);
  if (!v && !old) throw new Error("要有参考视频");
  fs.mkdirSync(lib, { recursive: true });
  const trash = path.join(root, ".trash", "motions", `${n}-${stamp()}`);
  if (exists) moveFile(mdFile, path.join(trash, n + ".md"));          // 替换时旧文件也不删，进 .trash
  if (v && old) moveFile(old, path.join(trash, path.basename(old)));
  fs.writeFileSync(mdFile, md.replace(/^﻿/, ""));
  if (v) moveFile(v, path.join(lib, n + path.extname(v)));
  fs.rmSync(thumbPath(root, n), { force: true });
  return { ok: true, name: n, replaced: exists };
}
export function deleteMotion(root, cfg, name) {
  const lib = cfg.motionLibrary, n = safeMotionName(name);
  const files = [path.join(lib, n + ".md"), motionVideo(lib, n)].filter((f) => f && fs.existsSync(f));
  if (!files.length) throw new Error(`动效库里没有「${n}」`);
  const trash = path.join(root, ".trash", "motions", `${n}-${stamp()}`);
  for (const f of files) moveFile(f, path.join(trash, path.basename(f)));
  fs.rmSync(thumbPath(root, n), { force: true });
  return { ok: true, trash: path.relative(root, trash).split(path.sep).join("/") };
}
export const thumbPath = (root, name) => path.join(root, ".cache", "motion-thumbs", safeMotionName(name) + ".jpg");

// ---------------------------------------------------------------- 风格

export function addStyle(root, cfg, prefs, { md, image, group, id }) {
  if (!cfg.userStyles) throw new Error("没有配置 userStyles 目录");
  if (typeof md !== "string" || !md.trim()) throw new Error("要有 md 文档");
  if (!/^##\s*风格提示词/m.test(md)) throw new Error("md 里缺少「## 风格提示词」这一节");
  const g = String(group || "").trim() || "我加的风格";
  if (/[\\/:*?"<>|]/.test(g) || g.startsWith(".")) throw new Error("分类名不能包含 \\ / : * ? \" < > |");
  const all = listAllStyles(cfg.styleLibrary, cfg.userStyles, prefs.hiddenStyles || []);
  const title = mdTitle(md).replace(/^[A-Z]+\d+[_\s]*/i, "");
  let sid = String(id || "").trim().toUpperCase() || /^#\s*([A-Z]+\d+)[_\s]/im.exec(md)?.[1].toUpperCase() || nextUserStyleId(cfg.styleLibrary, cfg.userStyles);
  if (!/^[A-Z]+\d+$/.test(sid)) throw new Error("编号要是字母加数字，比如 U3");
  const clash = [...all.styles, ...all.hidden].find((s) => s.id === sid);
  if (clash && !clash.user) throw new Error(`编号 ${sid} 和风格库里的「${clash.name}」重了，换一个编号（留空会自动编 U1、U2…）`);
  if (clash && clash.user) throw new Error(`你已经加过 ${sid}「${clash.name}」，先删掉它再加，或换一个编号`);
  const name = (title || "未命名").replace(/[\\/:*?"<>|]/g, "").slice(0, 60);
  const dir = path.join(cfg.userStyles, "风格提示词", g), stem = `${sid}_${name}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, stem + ".md"), md.replace(/^﻿/, ""));
  const img = staged(root, image);
  if (img) {
    // 列表只认 .jpg：其他格式先存原图，再交给调用方转换
    moveFile(img, path.join(dir, stem + path.extname(img).toLowerCase()));
  }
  return { ok: true, id: sid, name, group: g, image: img ? path.join(dir, stem + path.extname(img).toLowerCase()) : null };
}
export function deleteStyle(root, cfg, prefs, id) {
  const sid = String(id || "").toUpperCase();
  const all = listAllStyles(cfg.styleLibrary, cfg.userStyles, []);
  const s = all.styles.find((x) => x.id === sid);
  if (!s) throw new Error(`没有风格 ${sid}`);
  if (!s.user) {
    // 原风格库只读：只是不再显示，可以在「已隐藏」里恢复
    return { ok: true, hidden: true, hiddenStyles: [...new Set([...(prefs.hiddenStyles || []), sid])] };
  }
  const dir = path.join(cfg.userStyles, "风格提示词", s.group);
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(`${sid}_`) || f.startsWith(`${sid}.`) || f === `${sid}.md`);
  const trash = path.join(root, ".trash", "styles", `${sid}-${stamp()}`);
  for (const f of files) moveFile(path.join(dir, f), path.join(trash, f));
  return { ok: true, trash: path.relative(root, trash).split(path.sep).join("/") };
}
