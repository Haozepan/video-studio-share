// 命令行导出（不开编辑器也能用）：node studio/cli-export.mjs <filmId> [--only s2,s3] [--status]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cacheStatus, exportFilm } from "./lib/export.mjs";
import { loadConfig } from "./lib/config.mjs";
import { writeRegistry } from "./lib/films.mjs";
writeRegistry();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [filmId, ...rest] = process.argv.slice(2);
if (!filmId) { console.log("用法：node studio/cli-export.mjs <filmId> [--status] [--only s1,s2]"); process.exit(1); }
const film = JSON.parse(fs.readFileSync(path.join(root, "films", filmId, "film.json"), "utf8"));
const tmp = path.join(root, ".cache", "tmp"); fs.mkdirSync(tmp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;

if (rest.includes("--status")) {
  for (const s of cacheStatus(root, filmId, film)) console.log(`${s.cached ? "✓ 已缓存" : "· 需渲染"}  ${s.id.padEnd(6)} ${s.scene.padEnd(10)} ${s.t0.toFixed(2)}–${s.t1.toFixed(2)}s  ${s.key.slice(0, 10)}`);
} else {
  const oi = rest.indexOf("--only");
  const cfg = loadConfig();
  const job = { log: (m) => console.log(m), progress: () => {}, cancelled: false, phase: "" };
  const r = await exportFilm(root, filmId, film, job, { concurrency: cfg.concurrency, onlyShots: oi >= 0 ? rest[oi + 1].split(",") : null });
  console.log(JSON.stringify(r));
}
