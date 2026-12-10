// 读取配置：studio/config.json（随仓库分发的通用默认值）+ studio/config.local.json（本机覆盖，不进 git）。
// 路径里的 ~ 展开成用户主目录；相对路径相对工程根目录。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {});
const expand = (p) => {
  if (typeof p !== "string" || !p) return p;
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = path.join(os.homedir(), p.slice(2));
  return p;
};

export function loadConfig() {
  const base = read(path.join(ROOT, "studio/config.json"));
  const local = read(path.join(ROOT, "studio/config.local.json"));
  const env = {
    ...(process.env.VIDEO_STUDIO_PYTHON ? { python: process.env.VIDEO_STUDIO_PYTHON } : {}),
    ...(process.env.VIDEO_STUDIO_STYLES ? { styleLibrary: process.env.VIDEO_STUDIO_STYLES } : {}),
    ...(process.env.VIDEO_STUDIO_SKILLS ? { skillsDir: process.env.VIDEO_STUDIO_SKILLS } : {}),
    ...(process.env.VIDEO_STUDIO_MOTIONS ? { motionLibrary: process.env.VIDEO_STUDIO_MOTIONS } : {}),
    ...(process.env.VIDEO_STUDIO_PORT ? { port: +process.env.VIDEO_STUDIO_PORT } : {}),
  };
  const c = { port: 4310, python: "python", styleLibrary: "", userStyles: "library/styles", motionLibrary: "", skillsDir: "~/.claude/skills", concurrency: 4, ...base, ...local, ...env };
  c.claude = { command: "claude", model: "", effort: "", permissionMode: "acceptEdits", maxBudgetUsd: 0, ...(base.claude || {}), ...(local.claude || {}) };
  if (process.env.VIDEO_STUDIO_CLAUDE) c.claude.command = process.env.VIDEO_STUDIO_CLAUDE;
  for (const k of ["python", "styleLibrary", "userStyles", "motionLibrary", "skillsDir"]) {
    const v = expand(c[k]);
    // 只把看起来像路径的值做相对解析；"python" / "python3" 这种命令名保持原样
    c[k] = v && (v.includes("/") || v.includes("\\")) && !path.isAbsolute(v) ? path.resolve(ROOT, v) : v;
  }
  return c;
}
