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
//   GET/POST /api/prefs              用户偏好：预选风格、预选 skill（studio/prefs.json，不进 git）
//   GET  /api/library, /api/skills   风格库与 skill 列表（只读）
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

const run = promisify(execFile);
const root = ROOT;
const cfg = loadConfig();
const tmp = path.join(root, ".cache", "tmp"); fs.mkdirSync(tmp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;
fs.mkdirSync(path.join(root, "films"), { recursive: true });
writeRegistry();

// 预览用的界面包含所有场景代码。Claude 新写或改了场景后，要重新打包界面，编辑器才看得到
let uiVersion = Date.now();
const rebuildUI = async () => {
  writeRegistry();
  try { await run(process.execPath, [path.join(root, "studio/build-ui.mjs")], { cwd: root }); uiVersion = Date.now(); return true; }
  catch (e) { console.error("界面打包失败：", e.stderr || e.message); return false; }
};

const PREFS = path.join(root, "studio", "prefs.json");
const readPrefs = () => { try { return JSON.parse(fs.readFileSync(PREFS, "utf8")); } catch { return { styles: [], skills: [] }; } };
const writePrefs = (p) => fs.writeFileSync(PREFS, JSON.stringify({ styles: p.styles || [], skills: p.skills || [] }, null, 2) + "\n");

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wav": "audio/wav", ".mp4": "video/mp4", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json" };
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

let job = null;
let agent = null;
const publicAgent = (a) => a && { uiVersion: a.uiVersion, id: a.id, film: a.film, kind: a.kind, status: a.status, phase: a.phase, progress: a.p, done: a.done, total: a.total, steps: a.steps, startedAt: a.startedAt, log: a.lines.slice(-30), error: a.error, summary: a.summary, cost: a.cost };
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
    if (p.startsWith("/out/")) return serveFile(req, res, inside(path.join(root, "out"), p.slice(5)));
    if (p.startsWith("/library/")) {
      const [, , g, f] = p.split("/"); const file = styleImage(cfg.styleLibrary, g, f);
      return file ? serveFile(req, res, file) : send(res, 404, { error: "无图" });
    }
    let m;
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
        fs.renameSync(filmDir(id), trash);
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
      agent = { id: Date.now().toString(36), film: id, kind, status: "running", phase: "启动 Claude…", p: 0.02, lines: [], error: null, cancelled: false };
      runClaude(root, id, kind, cfg, agent).then(async () => { const ok = await rebuildUI(); agent.uiVersion = uiVersion; if (agent.status === "building") { agent.status = "done"; agent.phase = "完成"; agent.p = 1; if (!ok) agent.error = "界面打包失败：场景代码可能有错误，看服务日志"; } });
      return send(res, 202, publicAgent(agent));
    }
    if (p === "/api/claude") return send(res, 200, { agent: publicAgent(agent), uiVersion });
    if (p === "/api/claude/cancel" && req.method === "POST") {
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
