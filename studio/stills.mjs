// 渲染静帧供检查：node studio/stills.mjs <filmId> <秒> [秒…] [--out 目录] [--scale 0.5]
// 例：node studio/stills.mjs sample 1.5 6 10.5
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import { writeRegistry } from "./lib/films.mjs";
import { renderAssets } from "./lib/export.mjs";
import { serveMedia } from "./lib/media.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const filmId = args.shift();
const oi = args.indexOf("--out"), si = args.indexOf("--scale");
const outDir = path.resolve(root, oi >= 0 ? args.splice(oi, 2)[1] : `out/${filmId}/stills`);
const scale = si >= 0 ? Number(args.splice(si, 2)[1]) : 0.5;
const times = args.map(Number).filter((n) => Number.isFinite(n));
if (!filmId || !times.length) { console.log("用法：node studio/stills.mjs <filmId> <秒> [秒…] [--out 目录] [--scale 0.5]"); process.exit(1); }
const tmp = path.join(root, ".cache", "tmp"); fs.mkdirSync(tmp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;
fs.mkdirSync(outDir, { recursive: true });

writeRegistry();
const film = JSON.parse(fs.readFileSync(path.join(root, "films", filmId, "film.json"), "utf8"));
const serveUrl = await bundle({ entryPoint: path.join(root, "src/index.ts"), onProgress: () => {} });
const ms = await serveMedia(filmId);
const inputProps = { film, filmId, audio: "", assets: renderAssets(filmId, ms.base) };
const composition = await selectComposition({ serveUrl, id: "Film", inputProps });
for (const t of times) {
  const frame = Math.min(composition.durationInFrames - 1, Math.max(0, Math.round(t * film.fps)));
  const output = path.join(outDir, `t${t.toFixed(2).padStart(7, "0")}.png`);
  await renderStill({ composition, serveUrl, frame, output, inputProps, scale, chromiumOptions: { gl: "angle" }, overwrite: true });
  console.log(output);
}
ms.close();
