// 在后台调用 Claude Code（claude -p）处理批注或按制作单做片，并把进度实时报告给编辑器。
//
// · 处理批注：读 films/<id>/tasks.md，只改批注锚定的元素（流程见 skill/SKILL.md 的「流程 B」）
// · 按制作单做：读 films/<id>/brief.md（流程 A）
// 进度来自 claude 的 stream-json 输出：每次读文件、改文件、跑命令都会报一步；
// 另外每 1.5 秒看一眼 film.json，批注每变成 done 一条，进度就前进一格。
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { filmPath, readFilm } from "./films.mjs";

/** 从编辑器自己被 Claude Code 启动的环境里，去掉宿主会话注入的变量，让子进程用用户自己的登录 */
function cleanEnv() {
  const env = { ...process.env };
  if (!env.CLAUDECODE && !env.CLAUDE_CODE_ENTRYPOINT) return env;
  const hostAuth = env.CLAUDE_CODE_HOST_AUTH_ENV_VAR;
  for (const k of Object.keys(env)) {
    if (k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_") || k.startsWith("CLAUDE_AGENT_SDK_") || k === "CLAUDE_PID" || k === "CLAUDE_EFFORT" || k === "ANTHROPIC_BASE_URL" || k.startsWith("ANTHROPIC_DEFAULT_")) delete env[k];
  }
  if (hostAuth) delete env[hostAuth];
  return env;
}

const short = (s, n = 60) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };
const rel = (root, p) => { try { return path.relative(root, p).split(path.sep).join("/") || p; } catch { return p; } };

function describeTool(root, name, input = {}) {
  const f = input.file_path || input.path || input.notebook_path;
  if (name === "Read") return `读 ${rel(root, f)}`;
  if (name === "Edit" || name === "MultiEdit") return `改 ${rel(root, f)}`;
  if (name === "Write") return `写 ${rel(root, f)}`;
  if (name === "Glob" || name === "Grep") return `查找 ${short(input.pattern, 40)}`;
  if (name === "Bash") return `运行 ${short(input.command, 60)}`;
  if (name === "Skill") return `调用 skill ${input.skill || ""}`;
  if (name === "Task" || name === "Agent") return `派出子任务 ${short(input.description, 40)}`;
  return name;
}

export function promptFor(id, kind) {
  if (kind === "brief") return `用 Video Studio 按制作单做片子 ${id}。
先读 skill/SKILL.md 和 README.md，再读 films/${id}/brief.md 与 films/${id}/film.json，按 SKILL.md 的「流程 A」做。brief.md 里列了用户的素材（films/${id}/media/），能用就用，文字稿要读全文：写 films/${id}/scenes/ 下的场景，更新 film.json，运行 node studio/registry.mjs 和 npx tsc --noEmit，用 node studio/stills.mjs 抽帧检查。
不要导出成片（用户会在编辑器里预览后自己导出）。不要改 src/Film.tsx、src/lib/、风格库。结束时用两三句话说做了什么。`;
  return `用 Video Studio 处理片子 ${id} 的批注。
先读 skill/SKILL.md，再读 films/${id}/tasks.md 和 films/${id}/film.json，按 SKILL.md 的「流程 B」处理：只改每条批注锚定的元素或时间段，别的镜头、字幕、音效不动。批注提到素材时，素材在 films/${id}/media/（见 tasks.md 里的素材表和 SKILL.md 的「素材库」）。
每处理完一条，立刻在 film.json 里把它的 status 改成 "done"，reply 写一句做了什么（编辑器会实时显示进度）。改了场景代码就运行 npx tsc --noEmit 确认没错。
不要导出成片，不要改 src/Film.tsx、src/lib/、风格库。结束时用一两句话总结。`;
}

/**
 * 启动一次 Claude 任务。job 由调用方持有，这里只往里写状态。
 * cfg.claude = { command, model, permissionMode, maxBudgetUsd }
 */
export function runClaude(root, id, kind, cfg, job, opts = {}) {
  const c = { ...(cfg.claude || {}), ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v)) };
  const args = ["-p", "--output-format", "stream-json", "--verbose",
    "--permission-mode", c.permissionMode || "acceptEdits",
    "--allowedTools", "Read", "Edit", "Write", "Glob", "Grep", "Skill",
    "Bash(node studio/*)", "Bash(node studio/*:*)", "Bash(npx tsc*)", "Bash(npx tsc:*)", "Bash(ffmpeg *)", "Bash(ffprobe *)"];
  if (c.model) args.push("--model", c.model);
  if (c.effort) args.push("--effort", c.effort);
  if (c.maxBudgetUsd) args.push("--max-budget-usd", String(c.maxBudgetUsd));
  if (cfg.styleLibrary) args.push("--add-dir", cfg.styleLibrary);

  const film0 = readFilm(id);
  const targets = kind === "tasks" ? (film0.notes || []).filter((n) => n.status === "queued").map((n) => n.id) : [];
  job.total = targets.length; job.done = 0; job.steps = 0; job.startedAt = Date.now();
  const log = (s) => { job.lines.push(s); if (job.lines.length > 200) job.lines.shift(); };

  // claude 在 Windows 上是 claude.cmd，需要 shell；参数都是固定字符串，提示词走 stdin
  const win = process.platform === "win32";
  const cmd = c.command || "claude";
  const child = spawn(win ? `"${cmd}"` : cmd, win ? args.map((a) => (/[\s*()]/.test(a) ? `"${a}"` : a)) : args,
    { cwd: root, env: cleanEnv(), shell: win, windowsHide: true });
  job.child = child;
  child.stdin.end(promptFor(id, kind));

  const progress = () => {
    // 有批注时按完成条数算；没有时按步数缓慢逼近 90%
    const byNotes = job.total ? job.done / job.total : 0;
    const bySteps = 1 - Math.exp(-job.steps / 14);
    job.p = Math.min(0.97, job.total ? 0.08 + 0.85 * byNotes + 0.07 * bySteps : 0.9 * bySteps);
  };
  const watch = setInterval(() => {
    if (!targets.length) return;
    try {
      const f = JSON.parse(fs.readFileSync(filmPath(id), "utf8"));
      const d = (f.notes || []).filter((n) => targets.includes(n.id) && n.status === "done").length;
      if (d !== job.done) { job.done = d; progress(); }
    } catch {}
  }, 1500);

  let buf = "", errBuf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === "system" && ev.subtype === "init") { job.phase = "Claude 已启动"; log(`模型 ${ev.model || ""}`); }
      if (ev.type === "assistant") {
        for (const b of ev.message?.content || []) {
          if (b.type === "tool_use") { job.steps++; job.phase = describeTool(root, b.name, b.input); log("· " + job.phase); progress(); }
          if (b.type === "text" && b.text.trim()) log(short(b.text, 200));
        }
      }
      if (ev.type === "result") {
        job.cost = ev.total_cost_usd; job.summary = ev.result;
        if (ev.is_error) job.error = short(ev.result || ev.subtype, 300);
      }
    }
  });
  child.stderr.on("data", (d) => { errBuf += d; if (errBuf.length > 4000) errBuf = errBuf.slice(-4000); });

  return new Promise((resolve) => {
    child.on("error", (e) => { job.error = `启动 claude 失败：${e.message}。确认装了 Claude Code 并登录过（终端里运行 claude），或在 studio/config.local.json 的 claude.command 里写它的路径。`; });
    child.on("close", (code) => {
      clearInterval(watch);
      job.child = null;
      if (job.cancelled) { job.status = "cancelled"; job.phase = "已取消"; }
      else if (job.error || code !== 0) {
        job.status = "failed"; job.phase = "失败";
        const e = job.error || short(errBuf, 300) || `claude 退出码 ${code}`;
        job.error = /not logged in|\/login/i.test(e) ? "Claude Code 还没登录。在终端里运行 claude 并登录一次，再回来点「交给 Claude」。" : e;
      } else {
        // Claude 漏标的批注：标回 open，方便用户看出哪条没处理
        if (targets.length) {
          try {
            const f = readFilm(id); let missed = 0;
            for (const n of f.notes || []) if (targets.includes(n.id) && n.status === "queued") { n.status = "open"; n.reply = n.reply || "Claude 这次没有处理这条，可以再交一次"; missed++; }
            if (missed) fs.writeFileSync(filmPath(id), JSON.stringify({ ...f, updatedAt: new Date().toISOString() }, null, 2) + "\n");
            job.done = targets.length - missed;
          } catch {}
        }
        job.status = "building"; job.phase = "更新预览…"; job.p = 0.98;
      }
      resolve();
    });
  });
}
