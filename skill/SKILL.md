---
name: video-studio
description: 在本机的 Video Studio 编辑器里制作和返修 Remotion 代码视频（无旁白的知识短片、动态排版、片头等）。编辑器提供实时预览、画面/字幕/音效/BGM/批注分轨时间线，导出时只重渲改动过的镜头。用户说「连接 Video Studio」「按制作单做 <片子>」「处理批注」「打开编辑器」「改一下某个镜头」「看我的批注」，或要求用 Video Studio 做片时使用。
---

# Video Studio

一个本机运行的 Remotion 编辑器。下文的「工程」指用户克隆下来的 `video-studio` 目录。不知道它在哪就问用户，不要猜。

开始做片前，先读工程里的 `README.md`。

## 启动编辑器

- Windows：用户双击「Video Studio」快捷方式（第一次需要先运行 `powershell -ExecutionPolicy Bypass -File studio/make-shortcut.ps1` 创建）。
- 任何系统：在工程目录运行 `node studio/launch.mjs`，或者 `node studio/server.mjs` 后打开 http://127.0.0.1:4310/ 。
- 改了 `studio/ui/` 下的界面代码，`launch.mjs` 会自动重新打包；用 `server.mjs` 启动时，要先手动运行 `node studio/build-ui.mjs`。

## 配置

`studio/config.json` 是通用默认值，随仓库分发。本机的路径写在 `studio/config.local.json` 里，这个文件不进 git。可配置的项：

- `python`：装了 numpy 和 scipy 的 Python
- `styleLibrary`：风格库目录，可选
- `skillsDir`：skill 目录，默认 `~/.claude/skills`
- `concurrency`：渲染并发数

也可以用环境变量覆盖：`VIDEO_STUDIO_PYTHON`、`VIDEO_STUDIO_STYLES`、`VIDEO_STUDIO_SKILLS`。

## 数据在哪

一支片就是 `films/<id>/` 这个目录：

```
films/<id>/film.json        这支片的全部数据
films/<id>/scenes/*.tsx     这支片自己的场景代码（不同的片互不影响）
films/<id>/brief.md         制作单（编辑器生成）
films/<id>/tasks.md         修改单：用户交给你的批注（编辑器生成）
films/<id>/media/           素材库：用户导入的照片、视频、音频、文字稿（只读）
```

`film.json` 的字段：

| 字段 | 内容 |
|---|---|
| `brief` | 需求：`topic` 主题、`duration` 目标秒数、`ratio`、`resolution`、`fps`、`audience`、`platform`、`language`、`pace`、`narration`、`subtitles`、`music`、`sfx`、`extra` |
| `shots` | 镜头，按顺序首尾相接：`{id, scene, dur, props, desc, status, media?}`。`scene` 为空、`status:"todo"` 表示用户只写了描述 `desc`，还没做。`scene` 为空但有 `media` 表示直接放一段素材 |
| `captions` | 底部说明字幕：`{id, t, dur, text}` |
| `sfx` | 音效：`{id, t, kind, gain, desc, media?, dur?}`。`kind` 为空表示用户只描述了想要的声音，由你从 `studio/audio.py` 的 `SFX` 里选或新增；有 `media` 就用素材的声音 |
| `bgm` | BGM 片段：`{id, t, dur, mood, gain, desc, media?}`。`mood` 为空同理；有 `media` 就用素材 |
| `notes` | 批注：`{id, t, t1?, text, target, scope, status, reply}`。`target` 是 `{kind,id}` 锚定的元素，或 `{kind:"range"}` 表示 `t`–`t1` 这段时间；`scope` 是 any / visual / audio / text；`status` 是 open / queued / done |
| `styles`、`skills` | 用户选的风格编号和 skill |
| `width`、`height`、`fps` | 由 `brief` 的比例、分辨率、帧率算出，编辑器保存时自动更新 |

## 场景代码怎么写

- 每个场景一个文件 `films/<id>/scenes/<场景名>.tsx`，导出同名组件（或 default）。镜头的 `scene` 填场景名。不需要手动注册：运行 `node studio/registry.mjs`（编辑器和导出也会自动运行）会生成 `src/registry.ts`。
- 从 `../../../src/Film` 引入 `useShot`、`useFilm`，从 `../../../src/lib/anim` 引入动画工具。同一支片多个场景共用的代码放 `films/<id>/scenes/_shared/`。
- 场景里用 `useShot()` 取 `{t, p, dur}`（`t` 是镜头内的局部秒数，`p` 是 props），用 `useFilm()` 取 `width`、`height`、`palette`。画面要适配 `brief.ratio`：竖屏、方形都要排得开，尺寸按 `Math.min(width, height)` 缩放。
- 画面只由时间决定：不用 `Math.random`、`Date.now`、定时器或 CSS 动画。需要随机数就用 `hash()`。
- **不要改 `src/Film.tsx` 或 `src/lib/`**。这是所有片共用的文件，一改所有镜头的缓存都失效。
- 用户能在检查器里直接改的文字和数字放进 `props`。
- 做完一个镜头，把它的 `status` 设为 `"done"`，保留用户写的 `desc`。

## 素材库

用户在编辑器左侧的「素材」面板导入照片、视频、音频和文字稿。文件复制进 `films/<id>/media/`，清单在 `films/<id>/media/index.json`：

```
{ "assets": [ { "id": "m_3fa2c1", "kind": "video", "name": "采访.mp4", "file": "m_3fa2c1.mp4",
               "width": 1920, "height": 1080, "duration": 42.5, "fps": 30, "hasAudio": true,
               "thumb": ".thumbs/m_3fa2c1.jpg", "note": "用户写的备注：这是什么、想怎么用" },
             { "id": "m_9b01de", "kind": "text", "name": "口播稿.docx", "textFile": "m_9b01de.txt", "chars": 1200 } ] }
```

brief.md 和 tasks.md 会列出全部素材。**用户导入素材就是希望片子用上它们**：能用素材的地方优先用素材，`note` 里写了用法的照着做。

- **文字稿**（`kind:"text"`）：读 `textFile` 的全文。它常常就是这支片的文案或分镜依据：按它切镜头、写字幕和画面里的字，不要改写用户的原话，除非用户要求。
- **看素材**：图片直接 Read；视频先看 `thumb` 缩略图，要更多帧就用 `ffmpeg -ss <秒> -i <文件> -frames:v 1 .cache/<名字>.jpg` 抽帧后 Read。音频用 `duration` 和备注判断。
- **镜头直接放素材**：`"scene": "", "media": {"id": "m_3fa2c1", "fit": "cover", "trim": 3.5, "volume": 1, "loop": false}`。`fit` 是 cover（铺满裁边）或 contain（完整留边）；`trim` 从素材第几秒开始；`volume` 是视频原声音量，0 是静音；`dur` 不要超过素材剩余长度，除非 `loop`。
- **在素材上做动画**（叠字、缩放、分屏、遮罩…）：写场景，从 `../../../src/Film` 引入 `Asset` 和 `useAsset`：
  ```tsx
  const a = useAsset(p.photo);            // { url, width, height, duration, kind } 或 null
  <Asset id={p.photo} fit="cover" trim={0} style={{ transform: `scale(${1 + t * 0.03})` }} />
  ```
  素材 id 放进镜头的 `props`（比如 `"photo": "m_3fa2c1"`），用户能在检查器里换。`<Asset>` 里的视频总是静音；要带原声，镜头上另写 `media.volume`，或者用一条 `bgm`/`sfx` 引用同一个素材。
- **用户的音乐和音效**：`bgm` 条目写 `"media": {"id": "m_…", "trim": 0, "fadeIn": 0.5, "fadeOut": 1, "loop": true}`；`sfx` 条目写 `"media": {"id": "m_…", "trim": 0}` 和 `"dur": 秒`。`studio/audio.py` 会解码素材混进去，`gain` 照样生效。
- 换了素材文件或改了镜头的 `media`，导出时只重渲用到它的镜头。
- **素材只读**：不改、不移动、不删除 `media/` 里的文件和 `index.json`。需要处理过的版本（裁剪、调色、抠图）就用 ffmpeg 输出到 `.cache/` 下，跟用户确认后再让用户导入。

## 连接编辑器（「连接 Video Studio」）

用户在编辑器旁边一边看预览、一边跟你对话时用这个模式：编辑器里点「交给 Claude」，任务直接交给你（当前对话里的 Claude），用你当前的模型。

1. 在工程目录用**后台命令**运行 `node studio/desktop.mjs wait`（Bash 的 run_in_background）。它会一直等，直到用户在编辑器里点「交给 Claude」，打印任务说明后退出；退出时你会被唤醒。服务没开也没关系，它会一直等。
2. 被唤醒后读命令输出，按里面写的流程做（处理批注用流程 B，制作单用流程 A）。在对话里简短告诉用户你在做什么。
3. 每做一步运行 `node studio/desktop.mjs step "<在做什么>"`，编辑器的进度条会显示这一步。批注的完成数编辑器自己从 `film.json` 读，不用另外报。
4. 做完运行 `node studio/desktop.mjs done "<一两句总结>"`；做不了就 `fail "<原因>"`。`step` 或 `done` 输出「用户取消了」时立刻停手。
5. 然后再在后台运行一次 `node studio/desktop.mjs wait`，继续等下一个任务。用户说「断开」或换话题时就不再重启它。

你改场景代码和 `film.json` 时，编辑器的预览会实时跟着变，不需要让用户刷新。

## 流程 A：按制作单做新片（「按制作单做 <id>」）

1. 读 `films/<id>/brief.md` 和 `film.json`。
2. brief 列了风格就读每个风格的完整原文。风格库只读。
3. 按 brief 勾选的 skill 逐个调用，借它们的审美、节奏和声音规则；时间轴和导出用本工程的。
4. 多个风格融成一套统一的视觉语言。
5. 已经有 `desc` 的镜头按描述做；没有镜头就按 brief 的主题和时长自己分镜。先写场景文件，再写 `film.json`，然后运行 `node studio/registry.mjs` 和 `npx tsc --noEmit`。
6. 用 `node studio/stills.mjs <id> <秒> …` 抽静帧检查。
7. 让用户在编辑器里预览（编辑器会自动载入你的改动），确认后再导出。

## 流程 B：处理批注（「处理批注 <id>」）

这是局部修改，**只改批注锚定的元素或时间段**，不要重做制作单，不要动其他镜头。编辑器里点「交给 Claude」时，也是用这个流程在后台调用 `claude -p`。

1. 读 `films/<id>/tasks.md`，里面列着 `status` 为 queued 的批注、它锚定的元素和改动范围。没有 tasks.md 时，处理 `film.json` 里 status 不是 done 的批注。
   - 段落批注（`target.kind` 为 range）：`t`–`t1` 这段时间里的镜头、字幕、音效、BGM 都可以改，段外不动。跨了镜头边界时，只改落在这段里的部分（必要时拆分镜头）。
   - 锚定到「待制作」镜头的批注，就是让你按它的 `desc` 把这个镜头做出来。
2. 按 `scope` 决定改哪里：
   - `text`：只改 props 或字幕文字。
   - `visual`：改这个镜头的 props 或场景文件。场景被多个镜头共用时，复制一个新场景只给这个镜头用，别的镜头缓存不失效。
   - `audio`：只改 `sfx`、`bgm`，或 `studio/audio.py`。不会触发任何镜头重渲。
   - `any`：选影响最小的改法。
3. **每处理完一条就立刻**把它的 `status` 改成 `"done"`，在 `reply` 里用一句话写做了什么。编辑器按这个显示进度。用户不满意会在编辑器里重新打开。
4. 运行 `node studio/cli-export.mjs <id> --status`，确认只有预期的镜头需要重渲。

## 加新音效或新 BGM 情绪

在 `studio/audio.py` 的 `SFX` 字典或 `bgm_clip()` 里加一项，再把新名字和中文名加进 `studio/ui/api.ts` 的 `SFX_KINDS` 或 `MOODS`，运行 `node studio/build-ui.mjs`。

## 不要做的事

- 不改风格库，不重建它的索引。
- 不删 `out/<id>/segments/` 里的缓存，除非用户要求。缓存坏了只需删掉对应镜头的那个 mp4。
- 不删用户的草稿。编辑器里删除的草稿在 `.trash/`。
- 不改、不删用户的素材（`films/<id>/media/`）。
- 不覆盖用户导出过的成片。每次导出都带时间戳，`latest.mp4` 指向最近的一次。
