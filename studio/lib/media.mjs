// 素材库：每支片自己的素材（照片、视频、音频、文字稿），存在 films/<id>/media/。
//
//   films/<id>/media/index.json     素材清单（服务器维护，Claude 和编辑器都读它）
//   films/<id>/media/<素材id>.<扩展名> 导入时复制进来的文件（原文件不动、不移动）
//   films/<id>/media/<素材id>.txt    文字稿的纯文本（.docx / .srt 等会转成这个）
//   films/<id>/media/.thumbs/        缩略图、音频波形图、浏览器放不了的视频的预览代理（proxy.mp4）
//
// 素材 id 形如 m_3fa2c1（内容 sha256 的前 6 位），同一个文件导入两次只存一份。
// 镜头、音效、BGM 用 media 字段引用素材 id；场景代码用 src/Film 的 useAsset(id) / <Asset id=… />。
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { filmDir } from "./films.mjs";

const run = promisify(execFile);

export const EXT = {
  image: [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif", ".svg"],
  video: [".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".flv", ".wmv", ".ts", ".mts", ".m2ts", ".3gp"],
  audio: [".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".wma", ".aiff", ".aif"],
  text: [".txt", ".md", ".srt", ".vtt", ".lrc", ".ass", ".docx", ".json", ".csv"],
};
export const kindOf = (name) => {
  const e = path.extname(name).toLowerCase();
  return Object.keys(EXT).find((k) => EXT[k].includes(e)) || null;
};

export const mediaDir = (id) => path.join(filmDir(id), "media");
const indexPath = (id) => path.join(mediaDir(id), "index.json");
const thumbDir = (id) => path.join(mediaDir(id), ".thumbs");

export function readIndex(id) {
  try { return JSON.parse(fs.readFileSync(indexPath(id), "utf8")); } catch { return { assets: [] }; }
}
function writeIndex(id, idx) {
  fs.mkdirSync(mediaDir(id), { recursive: true });
  const p = indexPath(id), t = p + ".tmp";
  fs.writeFileSync(t, JSON.stringify(idx, null, 2) + "\n");
  fs.renameSync(t, p);
}
/** 改一条素材（加锁很简单：同一进程里同步读写） */
function updateAsset(id, aid, mut) {
  const idx = readIndex(id), a = idx.assets.find((x) => x.id === aid);
  if (!a) return null;
  mut(a); writeIndex(id, idx);
  return a;
}
export const listAssets = (id) => readIndex(id).assets;
export const getAsset = (id, aid) => listAssets(id).find((a) => a.id === aid) || null;

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });
}

async function probe(file) {
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { maxBuffer: 16 << 20 });
    return JSON.parse(stdout);
  } catch { return null; }
}

/** 读文本：优先 UTF-8，不是合法 UTF-8 就按 GB18030（Windows 记事本的中文默认编码）解 */
function decodeText(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { try { return new TextDecoder("gb18030").decode(buf); } catch { return buf.toString("utf8"); } }
}
/** 字幕文件 → 纯文本（去掉序号和时间码） */
const subToText = (s) => s.replace(/\r/g, "").split("\n").filter((l) => !/^\d+$/.test(l.trim()) && !/-->/.test(l) && !/^WEBVTT/.test(l) && !/^\[\d+:\d+/.test(l.trim()) || /^\[\d+:\d+[^\]]*\](.+)/.test(l))
  .map((l) => l.replace(/^\[\d+:\d+[^\]]*\]/, "").replace(/<[^>]+>/g, "").trim()).filter(Boolean).join("\n");
async function docxText(python, file) {
  // .docx 是 zip 包，正文在 word/document.xml；用 Python 标准库读，不依赖第三方包
  const code = "import sys,zipfile,re,html\nx=zipfile.ZipFile(sys.argv[1]).read('word/document.xml').decode('utf-8')\nps=re.findall(r'<w:p[ >].*?</w:p>',x,re.S)\nout=[html.unescape(''.join(re.findall(r'<w:t[^>]*>(.*?)</w:t>',p,re.S))) for p in ps]\nsys.stdout.buffer.write('\\n'.join(out).encode('utf-8'))";
  const { stdout } = await run(python, ["-I", "-c", code, file], { maxBuffer: 64 << 20, encoding: "buffer" });
  return stdout.toString("utf8");
}

const BROWSER_VIDEO = ["h264", "vp8", "vp9", "av1"];

/**
 * 把一个文件加进素材库。src 是要导入的文件；move=true 时它是我们自己的临时文件，可以直接移走，
 * 否则一律复制（不动用户的原文件）。返回素材条目。
 */
export async function addFile(id, src, name, { move = false, python = "python", note = "" } = {}) {
  const kind = kindOf(name);
  if (!kind) { if (move) fs.rmSync(src, { force: true }); throw new Error(`不支持的文件类型：${path.extname(name) || name}`); }
  const dir = mediaDir(id); fs.mkdirSync(thumbDir(id), { recursive: true });
  const sha = await sha256File(src);
  const existing = listAssets(id).find((a) => a.sha === sha);
  if (existing) { if (move) fs.rmSync(src, { force: true }); return { ...existing, duplicate: true }; }
  let aid = "m_" + sha.slice(0, 6);
  for (let n = 7; listAssets(id).some((a) => a.id === aid); n++) aid = "m_" + sha.slice(0, n);
  const ext = path.extname(name).toLowerCase();
  const file = aid + ext, dst = path.join(dir, file);
  if (move) { try { fs.renameSync(src, dst); } catch { fs.copyFileSync(src, dst); fs.rmSync(src, { force: true }); } }
  else fs.copyFileSync(src, dst);

  const a = { id: aid, kind, name: path.basename(name), file, size: fs.statSync(dst).size, sha, note, addedAt: new Date().toISOString() };
  if (kind === "text") {
    let text;
    if (ext === ".docx") text = await docxText(python, dst).catch((e) => { throw new Error("读不了这个 Word 文件：" + e.message); });
    else { text = decodeText(fs.readFileSync(dst)); if ([".srt", ".vtt", ".lrc", ".ass"].includes(ext)) a.subtitle = true, text = ext === ".ass" ? text.split("\n").filter((l) => l.startsWith("Dialogue:")).map((l) => l.split(",").slice(9).join(",").replace(/\{[^}]*\}/g, "").replace(/\\N/g, " ")).join("\n") : subToText(text); }
    text = text.replace(/\r\n/g, "\n");
    a.textFile = aid + (ext === ".txt" ? ".utf8.txt" : ".txt"); // 别和原文件同名（原文件可能是 GBK 编码）
    fs.writeFileSync(path.join(dir, a.textFile), text);
    a.chars = Array.from(text.replace(/\s/g, "")).length;
    a.preview = text.trim().slice(0, 160);
  } else {
    const info = await probe(dst);
    const v = info?.streams?.find((s) => s.codec_type === "video" && !(s.disposition?.attached_pic));
    const au = info?.streams?.find((s) => s.codec_type === "audio");
    const dur = +(info?.format?.duration || v?.duration || au?.duration || 0);
    if (kind !== "image" && dur) a.duration = +dur.toFixed(3);
    if (v && kind !== "audio") {
      const rot = Math.abs(+(v.tags?.rotate || v.side_data_list?.find((d) => d.rotation != null)?.rotation || 0)) % 180 === 90;
      a.width = rot ? v.height : v.width; a.height = rot ? v.width : v.height;
      if (kind === "video") { a.codec = v.codec_name; const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || "0/1").split("/").map(Number); if (d) a.fps = +(n / d).toFixed(3); a.hasAudio = !!au; }
    }
    if (kind === "video" && !v) throw new Error("这个视频文件里没有画面");
    // 缩略图 / 波形
    const th = path.join(thumbDir(id), aid + (kind === "audio" ? ".wave.png" : ".jpg"));
    try {
      if (kind === "video") await run("ffmpeg", ["-v", "error", "-y", "-ss", String(Math.min(1, (dur || 0) / 3).toFixed(2)), "-i", dst, "-frames:v", "1", "-vf", "scale=320:-2", th]);
      else if (kind === "image" && ext !== ".svg") await run("ffmpeg", ["-v", "error", "-y", "-i", dst, "-frames:v", "1", "-vf", "scale='min(320,iw)':-2", th]);
      else if (kind === "audio") await run("ffmpeg", ["-v", "error", "-y", "-i", dst, "-filter_complex", "aformat=channel_layouts=mono,showwavespic=s=320x72:colors=#b48cf0", "-frames:v", "1", th]);
      if (fs.existsSync(th)) a.thumb = ".thumbs/" + path.basename(th);
    } catch {}
    if (kind === "image" && ext === ".svg") a.thumb = file;
    if (kind === "video" && (!BROWSER_VIDEO.includes(a.codec) || [".mkv", ".avi", ".flv", ".wmv", ".ts", ".mts", ".m2ts", ".3gp"].includes(ext))) a.proxy = "pending";
  }
  const idx = readIndex(id); idx.assets.push(a); writeIndex(id, idx);
  if (a.proxy === "pending") makeProxy(id, a.id);
  return a;
}

/** 浏览器放不了的视频（HEVC、ProRes、mkv…）：后台转一个 720p H.264 预览版。导出成片仍用原文件 */
function makeProxy(id, aid) {
  const a = getAsset(id, aid); if (!a) return;
  const out = path.join(thumbDir(id), aid + ".proxy.mp4"), tmp = out + ".part.mp4";
  const p = spawn("ffmpeg", ["-v", "error", "-y", "-i", path.join(mediaDir(id), a.file), "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
    "-vf", "scale=-2:'min(720,ih)'", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", tmp], { windowsHide: true });
  p.on("close", (code) => {
    if (code === 0 && fs.existsSync(tmp)) { fs.renameSync(tmp, out); updateAsset(id, aid, (x) => { x.proxy = ".thumbs/" + path.basename(out); }); }
    else { fs.rmSync(tmp, { force: true }); updateAsset(id, aid, (x) => { x.proxy = "failed"; }); }
  });
}
/** 服务启动时：把上次没转完的预览版接着转 */
export function resumeProxies(id) {
  for (const a of listAssets(id)) if (a.proxy === "pending") makeProxy(id, a.id);
}

/** 直接粘贴的文字稿 */
export function addText(id, text, name = "文字稿", note = "") {
  const tmp = path.join(mediaDir(id), `.paste-${Date.now()}.txt`);
  fs.mkdirSync(mediaDir(id), { recursive: true });
  fs.writeFileSync(tmp, String(text));
  return addFile(id, tmp, (name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "文字稿") + ".txt", { move: true, note });
}

export function editAsset(id, aid, { name, note }) {
  return updateAsset(id, aid, (a) => { if (typeof name === "string" && name.trim()) a.name = name.trim().slice(0, 120); if (typeof note === "string") a.note = note.slice(0, 2000); });
}

/** 哪些地方用到了这个素材 */
export function usagesOf(film, aid, sceneSources = "") {
  const u = [];
  for (const s of film.shots || []) if (s.media?.id === aid || JSON.stringify(s.props || {}).includes(aid)) u.push(`镜头 ${s.id}`);
  for (const b of film.bgm || []) if (b.media?.id === aid) u.push(`BGM ${b.id}`);
  for (const e of film.sfx || []) if (e.media?.id === aid) u.push(`音效 ${e.id}`);
  if (sceneSources.includes(aid)) u.push("场景代码");
  return u;
}

/** 移出素材库：文件挪到工程的 .trash（不直接删），清单里去掉这一条 */
export function removeAsset(root, id, aid) {
  const idx = readIndex(id), a = idx.assets.find((x) => x.id === aid);
  if (!a) throw new Error("没有这个素材");
  const trash = path.join(root, ".trash", `${id}-media-${Date.now()}`); fs.mkdirSync(trash, { recursive: true });
  for (const f of [a.file, a.textFile, a.thumb?.startsWith(".thumbs/") && a.thumb, typeof a.proxy === "string" && a.proxy.startsWith(".thumbs/") && a.proxy].filter(Boolean)) {
    const p = path.join(mediaDir(id), f); if (fs.existsSync(p)) fs.renameSync(p, path.join(trash, path.basename(f)));
  }
  fs.writeFileSync(path.join(trash, "asset.json"), JSON.stringify(a, null, 2));
  idx.assets = idx.assets.filter((x) => x.id !== aid); writeIndex(id, idx);
  return path.relative(root, trash);
}

/** 给渲染器用：素材的精简清单（只放画面需要的字段） */
export const assetsForRender = (id) => listAssets(id).filter((a) => a.kind !== "text").map(({ id: aid, kind, file, proxy, width, height, duration, fps, hasAudio }) => ({ id: aid, kind, file, proxy: proxy && proxy.startsWith(".thumbs/") ? proxy : undefined, width, height, duration, fps, hasAudio }));

/** 导出 / 抽帧时，给 Chrome 开一个只读的本机静态服务，提供这支片的素材文件（不往渲染包里复制大文件） */
export function serveMedia(id) {
  const base = mediaDir(id);
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      try {
        const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
        const file = path.resolve(base, rel);
        if (!file.startsWith(path.resolve(base) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
        const size = fs.statSync(file).size; let start = 0, end = size - 1, code = 200;
        const h = { "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*", "Content-Type": MEDIA_MIME[path.extname(file).toLowerCase()] || "application/octet-stream" };
        const m = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if (m) { start = m[1] ? +m[1] : Math.max(0, size - +m[2]); end = m[1] && m[2] ? Math.min(size - 1, +m[2]) : size - 1; h["Content-Range"] = `bytes ${start}-${end}/${size}`; code = 206; }
        h["Content-Length"] = end - start + 1; res.writeHead(code, h);
        if (req.method === "HEAD") return res.end();
        fs.createReadStream(file, { start, end }).pipe(res);
      } catch { res.writeHead(500); res.end(); }
    });
    srv.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${srv.address().port}/`, close: () => srv.close() }));
  });
}

export const MEDIA_MIME = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".avif": "image/avif", ".svg": "image/svg+xml",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg",
  ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".srt": "text/plain; charset=utf-8", ".vtt": "text/vtt; charset=utf-8", ".json": "application/json", ".csv": "text/csv; charset=utf-8",
};

/** 镜头用到的素材的指纹（进导出缓存的指纹：换了素材文件就重渲） */
export function shotAssetDigest(id, shot, sceneSource) {
  const assets = listAssets(id);
  const used = assets.filter((a) => shot.media?.id === a.id || JSON.stringify(shot.props || {}).includes(a.id) || String(sceneSource || "").includes(a.id));
  return used.map((a) => a.id + ":" + a.sha).sort().join(",");
}
