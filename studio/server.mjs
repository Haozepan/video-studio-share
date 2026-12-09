// Video Studio 本机服务：node studio/server.mjs
// 页面：/（主页：开始创作、本地草稿、风格/skill 预选）、/?film=<id>（编辑器）
// API：
//   GET  /api/films                  草稿列表
//   POST /api/films                  新建空白草稿 {title, ratio, resolution, fps, duration, topic, styles?, skills?}
//   POST /api/films/<id>/rename      {title}；/duplicate {title}；/delete
//   GET/POST /api/film/<id>          读写 film.json
//   GET  /api/status/<id>            各镜头缓存状态
//   GET  /api/scenes/<id>            这支片已有的场景名
//   POST /api/audio/<id>             重新合成声音（几秒）
//   POST /api/export/<id>            分段缓存导出（后台任务）；GET /api/job；POST /api/job/cancel
//   POST /api/brief/<id>             写制作单 brief.md；POST /api/tasks/<id> 写修改单 tasks.md
//   POST /api/claude/<id> {kind:"tasks"|"brief"}  在后台调用 Claude Code 处理批注 / 按制作单做；GET /api/claude 进度；POST /api/claude/cancel
//   GET  /api/live/<id>              实时预览：场景代码一变就重新打包这支片的场景（编辑器热替换），并报告 film.json 是否变了
//   桌面模式（让正在对话的 Claude Desktop 接活）：
//   GET  /api/desktop/next           desktop.mjs wait 轮询：取走排队的任务（同时报告「有 Claude 在等」）
//   POST /api/desktop/report         desktop.mjs step/done/fail 报告进度
//   GET  /api/desktop                编辑器查看：有没有 Claude 在等、最近一次心跳
//   GET/POST /api/prefs              用户偏好：预选风格、预选 skill（studio/prefs.json，不进 git）
//   GET  /api/library, /api/skills   风格库与 skill 列表（只读）
//   素材库（films/<id>/media/）：
//   GET  /api/media/<id>                         素材清单（含用到它的地方）
//   POST /api/media/<id>/upload?name=<文件名>     上传一个文件（请求体就是文件内容，复制进素材库）
//   POST /api/media/<id>/import {paths:[…]}       从本机路径导入（复制，不动原文件）
//   POST /api/media/<id>/text {text, name}       粘贴一段文字稿
//   GET  /api/media/<id>/<素材id>/text            文字稿全文；POST /api/media/<id>/<素材id> {name, note} 改名、写备注
//   POST /api/media/<id>/<素材id>/delete          移出素材库（文件进 .trash）
//   GET  /media/<id>/<文件>                       素材文件本身（支持 Range，视频可拖动）
// 只监听 127.0.0.1。
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cacheStatus, exportFilm } from "./lib/export.mjs";
import { listSkills, listStyles, styleImage, VIDEO_SKILLS } from "./lib/library.mjs";
import { loadConfig, ROOT } from "./lib/config.mjs";
import { blankFilm, filmDir, filmPath, filmScenes, listFilms, readFilm, safeId, sizeFor, writeFilm, writeRegistry } from "./lib/films.mjs";
import { writeBrief, writeTasks } from "./lib/brief.mjs";
import { runClaude } from "./lib/agent.mjs";
import { liveStatus, stopLive } from "./lib/live.mjs";
import { addFile, addText, editAsset, getAsset, kindOf, listAssets, MEDIA_MIME, mediaDir, removeAsset, resumeProxies, usagesOf } from "./lib/media.mjs";

const run = promisify(execFile);
const root = ROOT;
const cfg = loadConfig();
const tmp = path.join(root, ".cache", "tmp"); fs.mkdirSync(tmp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;
fs.mkdirSync(path.join(root, "films"), { recursive: true });
writeRegistry();


const PREFS = path.join(root, "studio", "prefs.json");
const readPrefs = () => { try { return JSON.parse(fs.readFileSync(PREFS, "utf8")); } catch { return { styles: [], skills: [] }; } };
const writePrefs = (p) => { const o = { ...readPrefs(), ...p }; fs.writeFileSync(PREFS, JSON.stringify({ styles: o.styles || [], skills: o.skills || [], worker: o.worker || { via: "desktop", model: "", effort: "" } }, null, 2) + "\n"); };

const MIME = { ...MEDIA_MIME, ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wav": "audio/wav", ".mp4": "video/mp4", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json" };
const send = (res, code, data) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); };
async function body(req) { let s = ""; for await (const c of req) { s += c; if (s.length > 4e6) throw new Error("请求太大"); } return s ? JSON.parse(s) : {}; }
function serveFile(req, res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: "Not found" });
  const size = fs.statSync(file).size; let start = 0, end = size - 1, code = 200;
  const h = { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store", "Accept-Ranges": "bytes" };
  const m = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (m) { start = m[1] ? +m[1] : Math.max(0, size - +m[2]); end = m[1] && m[2] ? Math.min(size - 1, +m[2]) : size - 1; h["Content-Range"] = `bytes ${start}-${end}/${size}`; code = 206; }
  h["Content-Length"] = end - start + 1; res.writeHead(code, h);
  fs.createReadStream(file, { start, end }).pipe(res);
}
const inside = (base, p) => { const r = path.resolve(base, p); if (!r.startsWith(path.resolve(base) + path.sep)) throw new Error("路径越界"); return r; };
/** 从标题生成一个不重复的 id */
function newId(title) {
  const base = (title || "film").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "film";
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  let id = `${stamp}-${base}`, n = 2;
  while (fs.existsSync(filmPath(id))) id = `${stamp}-${base}-${n++}`;
  return id;
}

const proxiesResumed = new Set();
let job = null;
let agent = null;
// 桌面模式：任务排队，等 desktop.mjs wait 来取
let desktopQueue = null, desktopSeen = 0;
const desktopOnline = () => Date.now() - desktopSeen < 4000;
const publicAgent = (a) => a && { via: a.via, id: a.id, film: a.film, kind: a.kind, status: a.status, phase: a.phase, progress: a.p, done: a.done, total: a.total, steps: a.steps, startedAt: a.startedAt, log: a.lines.slice(-30), error: a.error, summary: a.summary, cost: a.cost };
const publicJob = (j) => j && { id: j.id, film: j.film, status: j.status, phase: j.phase, progress: j.p, log: j.lines.slice(-40), result: j.result, error: j.error };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x"), p = decodeURIComponent(url.pathname);
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || "")) return send(res, 403, { error: "只允许本机访问" });
    if (req.method === "POST" && req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(req.headers.origin)) return send(res, 403, { error: "来源不允许" });
    if (p === "/" || p === "/index.html") return serveFile(req, res, path.join(root, "studio/ui/dist/index.html"));
    if (p === "/favicon.ico") return serveFile(req, res, path.join(root, "studio/assets/icon.ico"));
    if (p.startsWith("/assets/")) return serveFile(req, res, inside(path.join(root, "studio/assets"), p.slice(8)));
    if (p.startsWith("/ui/")) return serveFile(req, res, inside(path.join(root, "studio/ui/dist"), p.slice(4)));
    if (p.startsWith("/live/")) return serveFile(req, res, inside(path.join(root, ".cache/live"), p.slice(6)));
    if (p.startsWith("/out/")) return serveFile(req, res, inside(path.join(root, "out"), p.slice(5)));
    if (p.startsWith("/media/")) { const [, , fid, ...rest] = p.split("/"); return serveFile(req, res, inside(mediaDir(safeId(fid)), rest.join("/"))); }
    if (p.startsWith("/library/")) {
      const [, , g, f] = p.split("/"); const file = styleImage(cfg.styleLibrary, g, f);
      return file ? serveFile(req, res, file) : send(res, 404, { error: "无图" });
    }
    let m;
    if ((m = /^\/api\/live\/([^/]+)$/.exec(p))) return send(res, 200, liveStatus(root, safeId(m[1])));
    if ((m = /^\/api\/media\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(p))) {
      const id = safeId(m[1]), a2 = m[2], a3 = m[3];
      if (!fs.existsSync(filmPath(id))) throw new Error("没有这支片");
      if (!a2 && req.method === "GET") {
        if (!proxiesResumed.has(id)) { proxiesResumed.add(id); resumeProxies(id); }
        const film = readFilm(id);
        const src = fs.existsSync(path.join(filmDir(id), "scenes")) ? fs.readdirSync(path.join(filmDir(id), "scenes"), { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => fs.readFileSync(path.join(filmDir(id), "scenes", f), "utf8")).join("\n") : "";
        return send(res, 200, { assets: listAssets(id).map((a) => ({ ...a, used: usagesOf(film, a.id, src) })) });
      }
      if (a2 === "upload" && req.method === "POST") {
        const name = path.basename(String(url.searchParams.get("name") || "")).slice(0, 200);
        if (!name || !kindOf(name)) { req.resume(); throw new Error(`不支持的文件类型：${path.extname(name) || name || "（没有文件名）"}。支持图片、视频、音频、文字稿（txt / md / srt / docx…）`); }
        const tmpf = path.join(tmp, `upload-${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(name)}`);
        await new Promise((resolve, reject) => { const w = fs.createWriteStream(tmpf); req.pipe(w); w.on("finish", resolve); w.on("error", reject); req.on("error", reject); });
        try { return send(res, 200, await addFile(id, tmpf, name, { move: true, python: cfg.python })); }
        catch (e) { fs.rmSync(tmpf, { force: true }); throw e; }
      }
      if (a2 === "import" && req.method === "POST") {
        const b = await body(req), out = [], errors = [];
        for (const raw of [].concat(b.paths || []).slice(0, 200)) {
          const f = String(raw).trim().replace(/^"|"$/g, "");
          try {
            if (!path.isAbsolute(f)) throw new Error("要写完整路径");
            if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Error("找不到文件");
            out.push(await addFile(id, f, path.basename(f), { python: cfg.python }));
          } catch (e) { errors.push(`${path.basename(f)}：${e.message}`); }
        }
        return send(res, 200, { assets: out, errors });
      }
      if (a2 === "text" && req.method === "POST") {
        const b = await body(req);
        if (!String(b.text || "").trim()) throw new Error("文字稿是空的");
        return send(res, 200, await addText(id, b.text, b.name || "文字稿", b.note || ""));
      }
      if (a2) {
        const a = getAsset(id, a2); if (!a) return send(res, 404, { error: "没有这个素材" });
        if (a3 === "text" && req.method === "GET") return send(res, 200, { text: a.textFile ? fs.readFileSync(path.join(mediaDir(id), a.textFile), "utf8") : "" });
        if (a3 === "delete" && req.method === "POST") return send(res, 200, { ok: true, trash: removeAsset(root, id, a2) });
        if (!a3 && req.method === "POST") return send(res, 200, editAsset(id, a2, await body(req)));
      }
    }
    if (p === "/api/films" && req.method === "GET") return send(res, 200, { films: listFilms() });
    if (p === "/api/films" && req.method === "POST") {
      const b = await body(req), prefs = readPrefs();
      const id = b.id ? safeId(b.id) : newId(b.title);
      if (fs.existsSync(filmPath(id))) throw new Error("同名草稿已存在");
      writeFilm(id, blankFilm({ title: b.title || "未命名", ratio: b.ratio, resolution: b.resolution, fps: +b.fps || 30, duration: +b.duration || 60, topic: b.topic || "",
        styles: b.styles ?? prefs.styles, skills: b.skills ?? prefs.skills }));
      return send(res, 200, { id });
    }
    if ((m = /^\/api\/films\/([^/]+)\/(rename|duplicate|delete)$/.exec(p)) && req.method === "POST") {
      const id = safeId(m[1]), b = await body(req);
      if (m[2] === "rename") { const f = readFilm(id); f.title = String(b.title || f.title).slice(0, 80); writeFilm(id, f); return send(res, 200, { ok: true }); }
      if (m[2] === "duplicate") {
        const f = readFilm(id), nid = newId(b.title || f.title + " 副本");
        fs.cpSync(filmDir(id), filmDir(nid), { recursive: true });
        f.title = b.title || f.title + " 副本"; f.createdAt = new Date().toISOString(); writeFilm(nid, f); writeRegistry();
        return send(res, 200, { id: nid });
      }
      if (m[2] === "delete") {
        // 不直接删：移进 .trash，可以手动找回
        const trash = path.join(root, ".trash", `${id}-${Date.now()}`);
        fs.mkdirSync(path.dirname(trash), { recursive: true });
        stopLive(id);
        // Windows 偶尔还有句柄没放开（杀毒、缩略图），稍等重试几次
        for (let i = 0; ; i++) { try { fs.renameSync(filmDir(id), trash); break; } catch (e) { if (i >= 8 || e.code !== "EPERM" && e.code !== "EBUSY") throw e; await new Promise((r) => setTimeout(r, 250)); } }
        const out = path.join(root, "out", id); if (fs.existsSync(out)) fs.renameSync(out, trash + "-out");
        writeRegistry();
        return send(res, 200, { ok: true, trash: path.relative(root, trash) });
      }
    }
    if ((m = /^\/api\/film\/([^/]+)$/.exec(p))) {
      if (req.method === "GET") return send(res, 200, readFilm(m[1]));
      if (req.method === "POST") {
        const f = await body(req);
        if (f.brief?.ratio && f.brief?.resolution) Object.assign(f, sizeFor(f.brief.ratio, f.brief.resolution));
        if (f.brief?.fps) f.fps = +f.brief.fps;
        writeFilm(m[1], f); return send(res, 200, { ok: true, width: f.width, height: f.height, fps: f.fps });
      }
    }
    if ((m = /^\/api\/status\/([^/]+)$/.exec(p))) return send(res, 200, { shots: readFilm(m[1]).shots.length ? cacheStatus(root, m[1], readFilm(m[1])) : [] });
    if ((m = /^\/api\/scenes\/([^/]+)$/.exec(p))) { writeRegistry(); return send(res, 200, { scenes: filmScenes(m[1]) }); }
    if ((m = /^\/api\/audio\/([^/]+)$/.exec(p)) && req.method === "POST") {
      const id = safeId(m[1]), out = path.join(root, "out", id, "audio");
      await run(cfg.python, ["-I", path.join(root, "studio/audio.py"), filmPath(id), out], { cwd: root });
      const v = Date.now();
      return send(res, 200, { mix: `/out/${id}/audio/mix.wav?v=${v}`, bgm: `/out/${id}/audio/bgm.wav?v=${v}`, sfx: `/out/${id}/audio/sfx.wav?v=${v}` });
    }
    if ((m = /^\/api\/export\/([^/]+)$/.exec(p)) && req.method === "POST") {
      if (job && job.status === "running") return send(res, 409, { error: "已有导出任务在跑", job: publicJob(job) });
      const id = safeId(m[1]), b = await body(req);
      writeRegistry();
      job = { id: Date.now().toString(36), film: id, status: "running", phase: "准备", p: 0, lines: [], result: null, error: null, cancelled: false };
      const j = job;
      const api = { log: (s) => j.lines.push(s), progress: (x) => { j.p = x; }, get cancelled() { return j.cancelled; }, set phase(v) { j.phase = v; }, get phase() { return j.phase; } };
      send(res, 202, publicJob(j));
      exportFilm(root, id, readFilm(id), api, { concurrency: cfg.concurrency, onlyShots: b.only || null })
        .then((r) => { j.result = { ...r, url: "/" + r.file }; j.status = "done"; j.phase = "完成"; })
        .catch((e) => { j.error = String(e.message || e); j.status = j.cancelled ? "cancelled" : "failed"; j.phase = j.cancelled ? "已取消" : "失败"; });
      return;
    }
    if (p === "/api/job") return send(res, 200, { job: publicJob(job) });
    if (p === "/api/job/cancel" && req.method === "POST") { if (job) job.cancelled = true; return send(res, 200, { ok: true }); }
    if ((m = /^\/api\/claude\/([^/]+)$/.exec(p)) && req.method === "POST" && m[1] !== "cancel") {
      if (agent && (agent.status === "running" || agent.status === "building")) return send(res, 409, { error: "Claude 还在处理上一个任务", agent: publicAgent(agent) });
      const id = safeId(m[1]), b = await body(req), kind = b.kind === "brief" ? "brief" : "tasks";
      if (b.film) writeFilm(id, b.film);
      const film = readFilm(id);
      if (kind === "tasks") {
        let n = 0; for (const x of film.notes || []) if ((x.status || (x.done ? "done" : "open")) !== "done") { x.status = "queued"; n++; }
        if (!n) return send(res, 400, { error: "没有待处理的批注" });
        writeFilm(id, film); writeTasks(id, film);
      } else writeBrief(id, film, cfg);
      const targets = kind === "tasks" ? (readFilm(id).notes || []).filter((x) => x.status === "queued").map((x) => x.id) : [];
      if (b.via === "desktop") {
        agent = { id: Date.now().toString(36), film: id, kind, via: "desktop", status: "running", phase: desktopOnline() ? "已交给 Claude Desktop，等它开始…" : "等 Claude Desktop 来接（在对话里让它运行 node studio/desktop.mjs wait）", p: 0.02, lines: [], error: null, cancelled: false, total: targets.length, done: 0, steps: 0, startedAt: Date.now(), targets };
        desktopQueue = { id: agent.id, film: id, kind, total: targets.length, targets, note: b.note || "" };
        const a = agent;
        a.watch = setInterval(() => {
          if (a.status !== "running") return clearInterval(a.watch);
          try { const f = readFilm(id); const d = (f.notes || []).filter((x) => targets.includes(x.id) && x.status === "done").length; if (d !== a.done) { a.done = d; a.p = Math.min(0.97, 0.08 + 0.85 * (d / Math.max(1, a.total)) + 0.07 * (1 - Math.exp(-a.steps / 14))); } } catch {}
        }, 1500);
        return send(res, 202, publicAgent(agent));
      }
      agent = { id: Date.now().toString(36), film: id, kind, via: "background", status: "running", phase: "启动 Claude…", p: 0.02, lines: [], error: null, cancelled: false };
      runClaude(root, id, kind, cfg, agent, { model: b.model, effort: b.effort }).then(() => { writeRegistry(); if (agent.status === "building") { agent.status = "done"; agent.phase = "完成"; agent.p = 1; } });
      return send(res, 202, publicAgent(agent));
    }
    if (p === "/api/claude") return send(res, 200, { agent: publicAgent(agent), desktop: { online: desktopOnline() }, claude: { model: cfg.claude.model, effort: cfg.claude.effort } });
    if (p === "/api/desktop") return send(res, 200, { online: desktopOnline(), queued: !!desktopQueue });
    if (p === "/api/desktop/next") {
      desktopSeen = Date.now();
      if (!desktopQueue) return send(res, 200, { task: null });
      const t = desktopQueue; desktopQueue = null;
      if (agent && agent.id === t.id) { agent.phase = "Claude Desktop 已接手"; agent.p = 0.05; }
      return send(res, 200, { task: t });
    }
    if (p === "/api/desktop/report" && req.method === "POST") {
      const r = await body(req);
      if (!agent || agent.id !== r.id) return send(res, 200, { ok: false, cancelled: true });
      if (agent.cancelled) return send(res, 200, { ok: false, cancelled: true });
      if (r.step) { agent.steps++; agent.phase = String(r.step).slice(0, 120); agent.lines.push("· " + agent.phase); agent.p = Math.max(agent.p, Math.min(0.97, agent.total ? 0.08 + 0.85 * (agent.done / agent.total) + 0.07 * (1 - Math.exp(-agent.steps / 14)) : 0.9 * (1 - Math.exp(-agent.steps / 14)))); }
      if (r.finished) {
        clearInterval(agent.watch); writeRegistry();
        if (r.error) { agent.status = "failed"; agent.phase = "失败"; agent.error = String(r.error).slice(0, 300); }
        else {
          agent.summary = r.summary || "";
          try { const f = readFilm(agent.film); let missed = 0; for (const x of f.notes || []) if ((agent.targets || []).includes(x.id) && x.status === "queued") { x.status = "open"; x.reply = x.reply || "Claude 这次没有处理这条，可以再交一次"; missed++; } if (missed) writeFilm(agent.film, f); agent.done = (agent.targets || []).length - missed; } catch {}
          agent.status = "done"; agent.phase = "完成"; agent.p = 1;
        }
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/claude/cancel" && req.method === "POST") {
      if (agent && agent.via === "desktop" && agent.status === "running") { agent.cancelled = true; clearInterval(agent.watch); if (desktopQueue && desktopQueue.id === agent.id) desktopQueue = null; agent.status = "cancelled"; agent.phase = "已取消"; }
      if (agent?.child) { agent.cancelled = true; try { process.platform === "win32" ? execFile("taskkill", ["/pid", String(agent.child.pid), "/T", "/F"]) : agent.child.kill(); } catch {} }
      if (agent && agent.kind === "tasks") { try { const f = readFilm(agent.film); for (const x of f.notes || []) if (x.status === "queued") x.status = "open"; writeFilm(agent.film, f); } catch {} }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/prefs" && req.method === "GET") return send(res, 200, readPrefs());
    if (p === "/api/prefs" && req.method === "POST") { writePrefs(await body(req)); return send(res, 200, readPrefs()); }
    if (p === "/api/library") return send(res, 200, listStyles(cfg.styleLibrary));
    if (p === "/api/skills") {
      const all = listSkills(cfg.skillsDir);
      return send(res, 200, { skillsDir: cfg.skillsDir, skills: all.map((s) => ({ ...s, video: VIDEO_SKILLS.includes(s.id) })).sort((a, b) => (b.video - a.video) || a.id.localeCompare(b.id)) });
    }
    if ((m = /^\/api\/(brief|tasks)\/([^/]+)$/.exec(p)) && req.method === "POST") {
      const id = safeId(m[2]), b = await body(req);
      if (b.film) writeFilm(id, b.film);
      const film = readFilm(id);
      const file = m[1] === "brief" ? writeBrief(id, film, cfg) : writeTasks(id, film);
      return send(res, 200, { file: path.relative(root, file).split(path.sep).join("/"), markdown: fs.readFileSync(file, "utf8") });
    }
    if (p === "/api/info") return send(res, 200, { root, styleLibrary: cfg.styleLibrary || "", skillsDir: cfg.skillsDir || "", python: cfg.python });
    send(res, 404, { error: "Not found" });
  } catch (e) { if (!res.headersSent) send(res, 400, { error: String(e.message || e) }); }
});

server.on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `端口 ${cfg.port} 已被占用。Video Studio 可能已经在运行：http://127.0.0.1:${cfg.port}/` : e); process.exit(1); });
server.listen(cfg.port, "127.0.0.1", () => {
  console.log(`Video Studio：http://127.0.0.1:${cfg.port}/`);
  console.log("按 Ctrl-C 关闭。");
});
