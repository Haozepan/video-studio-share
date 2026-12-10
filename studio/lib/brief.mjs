// 制作单 brief.md 与修改单 tasks.md 的生成。两个文件都写在 films/<id>/ 下，给 Claude Code 读。
//
// · 制作单（brief.md）：整片需求 —— 主题、时长、比例/分辨率/帧率、受众、平台、节奏、声音、字幕、风格、skill、
//   以及每个镜头的描述（「＋镜头」时用户写的那段话）。用于「按制作单做 <id>」：第一次制作或大改。
// · 修改单（tasks.md）：只列待处理的批注，每条锁定到具体元素（某个镜头 / 字幕 / 音效 / BGM）和时间点。
//   用于「处理批注 <id>」：只改这些元素，别的不动。处理完 Claude 把批注状态改成 done 并写上回复。
import fs from "node:fs";
import path from "node:path";
import { filmDir, filmScenes } from "./films.mjs";
import { listAllStyles, listMotions, listSkills } from "./library.mjs";
import { listAssets } from "./media.mjs";

const KIND = { image: "图片", video: "视频", audio: "音频", text: "文字稿" };
const dur1 = (t) => (t == null ? "" : t < 60 ? `${t.toFixed(1)}s` : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`);
/** 素材库清单（brief.md / tasks.md 共用） */
export function assetsMarkdown(id) {
  const assets = listAssets(id);
  if (!assets.length) return "（素材库是空的。）";
  const rows = assets.map((a) => {
    const info = [a.width ? `${a.width}×${a.height}` : "", a.duration ? dur1(a.duration) : "", a.kind === "video" ? (a.hasAudio ? "有声音" : "无声音") : "", a.kind === "text" ? `${a.chars} 字${a.subtitle ? "，字幕文件" : ""}` : ""].filter(Boolean).join("，");
    const file = a.kind === "text" ? a.textFile : a.file;
    return `| \`${a.id}\` | ${KIND[a.kind]} | ${a.name.replace(/\|/g, "／")} | ${info} | \`films/${id}/media/${file}\` | ${(a.note || "").replace(/\|/g, "／").replace(/\n/g, " ") || ""} |`;
  });
  const texts = assets.filter((a) => a.kind === "text");
  return `| id | 类型 | 名称 | 信息 | 文件 | 用户备注 |\n|---|---|---|---|---|---|\n${rows.join("\n")}
${texts.length ? `\n文字稿要读全文（上面「文件」那一列的 .txt），不要只看名称。${texts.some((a) => a.subtitle) ? "字幕文件已经去掉了时间码。" : ""}` : ""}
图片、视频的画面可以用 Read 看：图片直接读文件；视频读 \`films/${id}/media/.thumbs/<id>.jpg\` 缩略图，需要更多帧就用 ffmpeg 抽到 \`.cache/\` 下再看。`;
}

const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const LABEL = {
  narration: { none: "无旁白（画面字讲述）", tts: "TTS 旁白", user: "用户自己录" },
  subtitles: { none: "无字幕", bottom: "底部说明条", kinetic: "画面内动态文字" },
  music: { synth: "代码合成", none: "无 BGM", file: "用户提供文件" },
  sfx: { synth: "代码合成，卡点", none: "无音效", file: "用户提供文件" },
  pace: { slow: "舒缓", medium: "适中", fast: "快节奏" },
};

export function shotTimes(film) {
  let a = 0;
  return film.shots.map((s) => { const t0 = a; a += Math.round(s.dur * film.fps) / film.fps; return { ...s, t0, t1: a }; });
}

/** 批注锚定的元素 → 人能读的说明 */
export function describeTarget(film, note) {
  const t = note.t ?? 0, tg = note.target || {};
  const shots = shotTimes(film);
  if (tg.kind === "range") {
    const t1 = note.t1 ?? t + 2;
    const inShots = shots.filter((s) => s.t0 < t1 && s.t1 > t).map((s) => `${s.id}${s.scene ? "（" + s.scene + "）" : s.media?.id ? "（素材 " + s.media.id + "）" : "（未制作）"}`);
    const caps = film.captions.filter((c) => c.t < t1 && c.t + c.dur > t).map((c) => c.id);
    const fx = film.sfx.filter((e) => e.t >= t && e.t < t1).map((e) => e.id);
    const bg = film.bgm.filter((b) => b.t < t1 && b.t + b.dur > t).map((b) => b.id);
    return `时间段 ${fmt(t)}–${fmt(t1)}：涉及镜头 ${inShots.join("、") || "无"}；字幕 ${caps.join("、") || "无"}；音效 ${fx.join("、") || "无"}；BGM ${bg.join("、") || "无"}。这一段里的内容都可以改，段外的不要动`;
  }
  if (tg.kind === "caption") { const c = film.captions.find((x) => x.id === tg.id); return c ? `字幕 ${c.id}「${c.text}」（${fmt(c.t)}–${fmt(c.t + c.dur)}）` : `字幕 ${tg.id}（已删除）`; }
  if (tg.kind === "sfx") { const e = film.sfx.find((x) => x.id === tg.id); return e ? `音效 ${e.id}（${e.media?.id ? "素材 " + e.media.id : e.kind}，${fmt(e.t)}）${e.desc ? "：" + e.desc : ""}` : `音效 ${tg.id}（已删除）`; }
  if (tg.kind === "bgm") { const b = film.bgm.find((x) => x.id === tg.id); return b ? `BGM ${b.id}（${b.media?.id ? "素材 " + b.media.id : b.mood}，${fmt(b.t)}–${fmt(b.t + b.dur)}）${b.desc ? "：" + b.desc : ""}` : `BGM ${tg.id}（已删除）`; }
  const s = tg.kind === "shot" ? shots.find((x) => x.id === tg.id) : shots.find((x) => t >= x.t0 && t < x.t1) || shots.at(-1);
  if (!s) return "（片子还没有镜头）";
  return `镜头 ${s.id}（${fmt(s.t0)}–${fmt(s.t1)}，${s.scene ? "场景 " + s.scene : s.media?.id ? "素材 " + s.media.id : "场景 未制作"}）${s.desc ? "：" + s.desc : ""}`;
}

/** 动效：全片选的 + 每个镜头单独指定的。动效库只读，每条有 md（手法）和参考视频。 */
function motionsMarkdown(film, motions, cfg) {
  const root = (cfg.motionLibrary || "").split(path.sep).join("/");
  const script = path.join(cfg.skillsDir || "~/.claude/skills", "motion-matcher", "scripts", "match_motions.py").split(path.sep).join("/");
  const line = (n) => {
    const m = motions.find((x) => x.name === n);
    if (!m) return `- **${n}**（动效库里没找到）`;
    const video = m.video ? `；参考视频：\`${root}/${decodeURIComponent(m.video.slice("/motion/".length))}\`` : "";
    return `- **${n}** — ${m.usage.split(/\r?\n/)[0].slice(0, 120)}\n  md：\`${root}/${n}.md\`${video}`;
  };
  const whole = film.motions || [];
  const per = (film.shots || []).filter((s) => s.motions?.length);
  const extra = [...new Set(per.flatMap((s) => s.motions))].filter((n) => !whole.includes(n));
  const total = new Set([...whole, ...extra]).size;
  return `## 动效（${total} 个）

${whole.length ? "全片：\n\n" + whole.map(line).join("\n") : "全片：（未选，由导演按口播配，用 motion-matcher skill 给每段挑动效）"}
${per.length ? "\n镜头单独指定的（优先于全片的）：\n\n" + per.map((s) => `- 镜头 ${s.id}：${s.motions.join("、")}`).join("\n") + (extra.length ? "\n\n" + extra.map(line).join("\n") : "") + "\n" : ""}
动效决定画面**怎么动**，风格决定画面**长什么样**：只借参考的运动方式（进场、节奏、转场、强调、缓动曲线），配色、字体、质感保持上面的风格。
开工前对每个动效读 md，并抽参考视频的帧看清楚它怎么动：\`python -X utf8 ${script} frames <名称>\`。规则见 motion-matcher skill。
`;
}

export function briefMarkdown(id, film, cfg) {
  const b = film.brief || {};
  const styles = listAllStyles(cfg.styleLibrary, cfg.userStyles, []).styles || [];
  const motions = listMotions(cfg.motionLibrary).motions || [];
  const skills = listSkills(cfg.skillsDir);
  const st = (film.styles || []).map((s) => styles.find((x) => x.id === s) || { id: s, name: "（风格库里没找到）", group: "" });
  const sk = (film.skills || []).map((s) => skills.find((x) => x.id === s) || { id: s, description: "（没安装）" });
  const shots = shotTimes(film);
  const total = shots.length ? shots.at(-1).t1 : 0;
  const scenes = filmScenes(id);
  const libNote = cfg.styleLibrary ? `风格库：\`${cfg.styleLibrary.split(path.sep).join("/")}\`，每个风格的原文在 \`风格提示词/<分类>/<编号>_<名称>.md\`，开工前读完整原文。` : "（没有配置风格库）";
  const fy = path.join(cfg.skillsDir || "", "fy-code-animation", "scripts", "style_library.py");
  const fyNote = cfg.skillsDir && fs.existsSync(fy) ? `\n也可以用检索脚本：\`python ${fy.split(path.sep).join("/")} get --query <编号> --kind prompt\`` : "";
  const L = (k, v) => LABEL[k]?.[v] || v || "（未填）";
  return `# 制作单 · ${film.title}

> Video Studio 生成于 ${new Date().toLocaleString("zh-CN")}。在 Claude Code 里说「按制作单做 ${id}」。

## 需求

| 项 | 内容 |
|---|---|
| 主题 | ${b.topic || "（未填）"} |
| 目标时长 | ${b.duration ? b.duration + " 秒" : "（未填）"}（当前镜头合计 ${total.toFixed(1)} 秒） |
| 画幅 | ${b.ratio || "16:9"} · ${b.resolution || "1080p"} → ${film.width}×${film.height} · ${film.fps} fps |
| 受众 | ${b.audience || "（未填）"} |
| 发布平台 | ${b.platform || "（未填）"} |
| 语言 | ${b.language === "en" ? "英文" : b.language === "bi" ? "中英双语" : "中文"} |
| 节奏 | ${L("pace", b.pace)} |
| 旁白 | ${L("narration", b.narration)} |
| 字幕 | ${L("subtitles", b.subtitles)} |
| BGM | ${L("music", b.music)} |
| 音效 | ${L("sfx", b.sfx)} |

${b.extra ? `### 补充要求\n\n${b.extra}\n` : ""}
## 用户的素材（${listAssets(id).length} 个，在 \`films/${id}/media/\`）

${assetsMarkdown(id)}

用户导入素材就是希望片子用上它们：能用素材的地方优先用素材，备注里写了用法的照着做。用法见「工程约定」。

## 风格（${st.length} 个，按顺序优先）

${st.map((s) => `- **${s.id} ${s.name}**${s.group ? `（${s.group}）` : ""}${s.look ? ` — ${s.look}` : ""}`).join("\n") || "- （未选，由导演决定）"}
${st.length > 1 ? "\n选了多个风格时，把它们融成一套统一的视觉语言，不要一章一个风格（除非补充要求里另有说明）。\n" : ""}
${libNote}${fyNote}

${motionsMarkdown(film, motions, cfg)}
## 使用的 skill

${sk.map((s) => `- **${s.id}** — ${(s.description || "").slice(0, 140)}${(s.description || "").length > 140 ? "…" : ""}`).join("\n") || "- （未选）"}

## 镜头表（${shots.length} 个）

${shots.length ? "| # | id | 时间 | 时长 | 场景 | 描述 |\n|---|---|---|---|---|---|\n" + shots.map((s, i) => `| ${i + 1} | ${s.id} | ${fmt(s.t0)} | ${s.dur.toFixed(1)}s | ${s.scene || (s.media?.id ? "素材 `" + s.media.id + "`" : "**待制作**")} | ${(s.desc || "").replace(/\|/g, "／").replace(/\n/g, " ") || "（无描述）"}${s.motions?.length ? `<br>**动效：${s.motions.join("、")}**` : ""} |`).join("\n") : "（还没有镜头。按上面的需求从头设计分镜。）"}

已有场景代码：${scenes.length ? scenes.map((s) => "`" + s + "`").join("、") : "无"}

## 工程约定（Video Studio）

- 数据：\`films/${id}/film.json\`；场景代码：\`films/${id}/scenes/<场景名>.tsx\`（导出同名组件），这支片专用
- 场景之间共用的代码放 \`films/${id}/scenes/_shared/\`（改它会让本片所有镜头重渲）
- 新加场景后运行 \`node studio/registry.mjs\`（编辑器启动和导出时也会自动运行）
- 每个镜头做好后，把它的 \`scene\` 填上场景名，\`status\` 改成 \`"done"\`；\`desc\` 保留
- 想让用户能在检查器里直接改的文字和数字，放进镜头的 \`props\`
- 用素材：镜头直接放一段素材，写 \`"media": {"id": "<素材id>", "fit": "cover", "trim": 起始秒, "volume": 原声音量}\`、\`scene\` 留空；
  要在素材上叠字、做动画，就写场景，用 \`useAsset(id)\`（取 url、宽高、时长）或 \`<Asset id="<素材id>" fit="cover" trim={秒} />\`（从 \`src/Film\` 引入），素材 id 放进 props 方便用户换
- 用户的音乐、音效：\`bgm\` / \`sfx\` 条目写 \`"media": {"id": "<素材id>", "trim": 秒, "fadeIn": 秒, "fadeOut": 秒, "loop": true}\`（sfx 另给 \`dur\`），代替合成音
- 素材文件只读：不要改、移动或删除 \`films/${id}/media/\` 里的文件和 \`index.json\`
- 画面只由时间决定：不用 Math.random / Date.now / 定时器 / CSS 动画（用 \`src/lib/anim.ts\` 的 \`hash()\`）
- 抽帧检查：\`node studio/stills.mjs ${id} <秒> …\`；导出：编辑器「导出」页，或 \`node studio/cli-export.mjs ${id}\`
`;
}

/** 批注锚定的镜头（或段落覆盖的镜头）在编辑器里选了动效：提醒 Claude 照这个动效改 */
function shotMotions(film, n) {
  const shots = shotTimes(film);
  const hit = n.target?.kind === "shot" ? shots.filter((s) => s.id === n.target.id)
    : n.target?.kind === "range" ? shots.filter((s) => s.t1 > (n.t ?? 0) && s.t0 < (n.t1 ?? n.t ?? 0)) : [];
  const lines = hit.filter((s) => s.motions?.length).map((s) => `镜头 ${s.id} 指定的动效：${s.motions.join("、")}`);
  return lines.length ? `\n${lines.join("\n")}（用 motion-matcher skill 读 md、看参考视频，按它的运动方式改，风格不变）\n` : "";
}

export function tasksMarkdown(id, film) {
  const open = (film.notes || []).filter((n) => n.status === "queued");
  return `# 修改单 · ${film.title}

> Video Studio 生成于 ${new Date().toLocaleString("zh-CN")}。
> 只改下面列出的元素或时间段，其余镜头、字幕、音效保持不变（它们的缓存会被复用）。

${open.length ? open.map((n, i) => `## ${i + 1}. [${n.id}] ${fmt(n.t ?? 0)}${n.t1 != null ? "–" + fmt(n.t1) : ""} · ${describeTarget(film, n)}

${n.text}
${shotMotions(film, n)}${n.scope ? `\n改动范围：${{ visual: "只改画面", audio: "只改声音", text: "只改文字", any: "不限" }[n.scope] || n.scope}` : ""}
`).join("\n") : "（没有待处理的批注）"}

${listAssets(id).length ? `## 用户的素材\n\n${assetsMarkdown(id)}\n\n批注里提到的素材（按名称或 id）照着用。用法见 \`skill/SKILL.md\` 的「素材库」。\n\n` : ""}## 处理完之后

在 \`films/${id}/film.json\` 的 \`notes\` 里，把每条批注的 \`status\` 改成 \`"done"\`，并在 \`reply\` 里写一句做了什么。编辑器会显示出来，用户可以「重新打开」不满意的批注。
`;
}

export function writeBrief(id, film, cfg) {
  const p = path.join(filmDir(id), "brief.md");
  fs.writeFileSync(p, briefMarkdown(id, film, cfg));
  return p;
}
export function writeTasks(id, film) {
  const p = path.join(filmDir(id), "tasks.md");
  fs.writeFileSync(p, tasksMarkdown(id, film));
  return p;
}
