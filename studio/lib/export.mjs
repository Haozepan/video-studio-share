// 分段缓存导出：每个镜头渲成一段无声 MP4，按「输入指纹」缓存；导出时只渲指纹变了的镜头，
// 再用 ffmpeg concat 无损拼接，配上 mix.wav。
//
// 指纹 = sha256( 场景文件内容 + 本片 scenes/_shared/ + 共享文件内容 + 镜头 props / media + 时长/帧数 + 画布/帧率/调色板 + 落在本镜头里的字幕
//               + 这个镜头用到的素材的内容指纹 )
// 共享文件：src/Film.tsx、src/lib/**、package-lock.json —— 改这些会让所有片子的所有镜头失效。
// 本片的 films/<id>/scenes/_shared/** —— 改它会让这支片的所有镜头失效。
// 场景代码在 films/<id>/scenes/<场景名>.tsx；没有场景（只写了描述）的镜头渲成「待制作」卡片。
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadConfig } from "./config.mjs";
import { assetsForRender, serveMedia, shotAssetDigest } from "./media.mjs";

/** 渲染用的素材表：url 指向导出时临时开的本机素材服务 */
export const renderAssets = (filmId, base) => Object.fromEntries(assetsForRender(filmId).map((a) => [a.id, { ...a, url: base + encodeURI(a.file) }]));

const run = promisify(execFile);
const sha = (x) => createHash("sha256").update(x).digest("hex");

const listFiles = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? listFiles(path.join(dir, d.name)) : [path.join(dir, d.name)]) : [];

export function sharedDigest(root, filmId) {
  const files = [path.join(root, "src/Film.tsx"), path.join(root, "package-lock.json"), ...listFiles(path.join(root, "src/lib")),
    ...listFiles(path.join(root, "films", filmId, "scenes", "_shared"))].filter((f) => fs.existsSync(f)).sort();
  return sha(files.map((f) => path.relative(root, f) + "\0" + fs.readFileSync(f)).join("\0\0"));
}

const shotFrames = (film, s) => Math.max(1, Math.round(s.dur * film.fps));

/** 每个镜头的帧区间与指纹 */
export function planShots(root, filmId, film) {
  const shared = sharedDigest(root, filmId);
  let acc = 0;
  return film.shots.map((s) => {
    const n = shotFrames(film, s), f0 = acc; acc += n;
    const t0 = f0 / film.fps, t1 = (f0 + n) / film.fps;
    const sceneFile = s.scene ? path.join(root, "films", filmId, "scenes", `${s.scene}.tsx`) : null;
    const scene = sceneFile && fs.existsSync(sceneFile) ? fs.readFileSync(sceneFile) : `placeholder:${s.scene || ""}:${s.desc || ""}`;
    const caps = (film.captions || []).filter((c) => c.t < t1 && c.t + c.dur > t0).map((c) => [c.t - t0, c.dur, c.text]);
    const media = shotAssetDigest(filmId, s, scene.toString());
    const key = sha([shared, sha(scene), JSON.stringify(s.props), s.scene, JSON.stringify(s.media || null), media, n, film.width, film.height, film.fps, JSON.stringify(film.palette), JSON.stringify(caps)].join("|"));
    return { id: s.id, scene: s.scene, f0, f1: f0 + n - 1, frames: n, t0, t1, key };
  });
}

/** 哪些镜头缓存已就绪 */
export function cacheStatus(root, filmId, film) {
  const dir = path.join(root, "out", filmId, "segments");
  return planShots(root, filmId, film).map((p) => ({ ...p, cached: fs.existsSync(path.join(dir, `${p.key}.mp4`)) }));
}

/**
 * 导出整片。job：{ log(msg), progress(0..1), cancelled }
 * 返回 { file, rendered: [shotId], reused: [shotId], seconds }
 */
export async function exportFilm(root, filmId, film, job, { concurrency = 6, onlyShots = null, outDir = null } = {}) {
  const t0 = Date.now();
  const out = path.join(root, "out", filmId), segDir = path.join(out, "segments");
  fs.mkdirSync(segDir, { recursive: true });
  if (!film.shots.length) throw new Error("这支片还没有镜头");
  const plan = planShots(root, filmId, film);
  const todo = plan.filter((p) => !fs.existsSync(path.join(segDir, `${p.key}.mp4`)) && (!onlyShots || onlyShots.includes(p.id)));
  const reused = plan.filter((p) => !todo.includes(p)).map((p) => p.id);
  job.log(`共 ${plan.length} 个镜头：需要渲染 ${todo.length} 个，复用缓存 ${reused.length} 个`);

  // 1. 声音（每次都重合成，几秒）
  job.phase = "合成声音";
  const cfg = loadConfig();
  const filmPath = path.join(root, "films", filmId, "film.json");
  await run(cfg.python, ["-I", path.join(root, "studio/audio.py"), filmPath, path.join(out, "audio")], { cwd: root });

  // 2. 渲染缺失的镜头
  if (todo.length) {
    job.phase = "渲染镜头";
    const { bundle } = await import("@remotion/bundler");
    const { renderMedia, selectComposition } = await import("@remotion/renderer");
    job.log("打包工程…");
    const serveUrl = await bundle({ entryPoint: path.join(root, "src/index.ts"), onProgress: () => {} });
    const ms = await serveMedia(filmId);
    try {
    const inputProps = { film, filmId, audio: "", assets: renderAssets(filmId, ms.base) };
    const composition = await selectComposition({ serveUrl, id: "Film", inputProps });
    const totalFrames = todo.reduce((a, p) => a + p.frames, 0);
    let doneFrames = 0;
    for (const p of todo) {
      if (job.cancelled) throw new Error("已取消");
      job.log(`渲染 ${p.id}（${p.scene}，${p.frames} 帧）`);
      const tmp = path.join(segDir, `${p.key}.part.mp4`);
      await renderMedia({
        composition, serveUrl, codec: "h264", outputLocation: tmp, inputProps, frameRange: [p.f0, p.f1], muted: true,
        concurrency, crf: 18, pixelFormat: "yuv420p", chromiumOptions: { gl: "angle" },
        onProgress: ({ renderedFrames }) => job.progress(0.1 + 0.8 * (doneFrames + renderedFrames) / totalFrames),
        cancelSignal: job.cancelSignal,
      });
      fs.renameSync(tmp, path.join(segDir, `${p.key}.mp4`));
      doneFrames += p.frames;
    }
    } finally { ms.close(); }
  }

  // 3. 拼接 + 配音（视频流复制不重编码）
  job.phase = "拼接成片";
  job.progress(0.92);
  const list = path.join(out, "concat.txt");
  fs.writeFileSync(list, plan.map((p) => `file '${path.join(segDir, `${p.key}.mp4`).replace(/\\/g, "/")}'`).join("\n") + "\n");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(out, `${filmId}_${stamp}.mp4`);
  await run("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-i", path.join(out, "audio", "mix.wav"),
    "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "320k", "-shortest", "-movflags", "+faststart", file]);
  fs.copyFileSync(file, path.join(out, "latest.mp4"));
  // 草稿缩略图：取成片 1/3 处一帧
  try { await run("ffmpeg", ["-v", "error", "-y", "-ss", String((plan.at(-1).t1 / 3).toFixed(2)), "-i", file, "-frames:v", "1", "-vf", "scale=480:-2", path.join(out, "thumb.jpg")]); } catch {}
  // 用户选了导出位置：再复制一份过去（工程里的 out/ 照样保留，缓存和「打开成片」都用它）
  let saved = null;
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const base = (film.title || filmId).replace(/[\\/:*?"<>|]+/g, "_").trim() || filmId;
    saved = path.join(outDir, `${base}_${stamp}.mp4`);
    fs.copyFileSync(file, saved);
    job.log(`已保存到：${saved}`);
  }
  job.progress(1);
  const seconds = (Date.now() - t0) / 1000;
  job.log(`完成：${path.basename(file)}（${seconds.toFixed(1)} 秒）`);
  return { file: path.relative(root, file).replace(/\\/g, "/"), saved, rendered: todo.map((p) => p.id), reused, seconds };
}
