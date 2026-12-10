# Video Studio

一个跑在本机的视频编辑器，用来做 [Remotion](https://www.remotion.dev/) 代码视频。灵感来自 [motion-showreel](https://github.com/ConardLi/garden-skills/tree/main/skills/motion-showreel) 的编辑器。

- **实时预览**：直接运行场景代码，不用先渲染。Claude（或你自己）改了场景代码或 `film.json`，预览一秒内跟着变，不用刷新，做到哪看到哪。代码有错时预览停在上一个能运行的版本，并显示错误。
- **分轨时间线**：画面、字幕、音效、BGM、批注各占一轨，可以拖动、改长度、改文字。
- **只重渲改过的镜头**：每个镜头单独缓存，导出时没改的镜头直接复用，最后无损拼接成片。
- **素材库**：导入你自己的照片、视频、音频和文字稿（txt / md / srt / docx），拖到时间线上直接用，或者交给 Claude，它做片时会读这些素材。
- **声音分轨**：BGM 和音效可以用代码合成（numpy），也可以用你导入的音乐，分开出轨，可单独调整。
- **交给 Claude**：写批注或填制作单，点「交给 Claude」。可以交给你正在对话的 Claude Desktop（用它当前的模型，你在对话里看着它做），也可以交给后台的 Claude Code（可选模型和强度）。编辑器显示进度，预览实时更新。
- **选风格、选 skill**（可选）：接入你自己的风格提示词库和 Claude Code skill。

## 安装

需要先装好：

- [Node.js](https://nodejs.org/) 18 或更新
- Python 3，装上 numpy 和 scipy：`pip install numpy scipy`
- [ffmpeg](https://ffmpeg.org/download.html)，并加到 PATH
- 想用「交给 Claude」的话：[Claude Code](https://docs.claude.com/en/docs/claude-code)，并在终端里运行一次 `claude` 登录

然后：

```bash
git clone <本仓库地址> video-studio
```
```bash
cd video-studio
```
```bash
npm install
```
```bash
npx remotion browser ensure
```

最后一步会下载 Remotion 渲染用的 Chrome（约 110 MB）。

`python` 命令不是上面那个 Python 的话（比如用 conda 环境），新建 `studio/config.local.json` 指定它，格式见 `studio/config.example.json`。这个文件不会进 git。

## 启动

```bash
node studio/launch.mjs
```

它会自动打包界面、在后台启动服务，然后用 Edge 或 Chrome 打开一个独立窗口，没有地址栏和标签页。打不开独立窗口时，会改用默认浏览器打开。地址是 http://127.0.0.1:4310/ 。

**Windows 上像软件一样打开**：运行一次下面这条，桌面和开始菜单里就会出现「Video Studio」快捷方式，以后双击就行。换了图标再运行一次就会更新。

```bash
powershell -ExecutionPolicy Bypass -File studio/make-shortcut.ps1
```

关掉窗口后服务还在后台运行，要停止它：

```bash
node studio/launch.mjs --stop
```

开发界面时也可以直接运行 `node studio/server.mjs`；改了 `studio/ui/` 下的代码，要先运行 `node studio/build-ui.mjs`。

## 配置（可选）

`studio/config.json` 是默认值。本机设置写进 `studio/config.local.json`，它会覆盖默认值，并且不进 git：

| 项 | 作用 | 默认 |
|---|---|---|
| `python` | 装了 numpy 和 scipy 的 Python | `python` |
| `styleLibrary` | 风格库目录（见下，只读） | `./styles`（仓库自带的 342 种风格） |
| `userStyles` | 在编辑器里新加的风格存在这里 | `library/styles` |
| `motionLibrary` | 动效库目录：一对对 `<名称>.md` + `<名称>.mp4`，md 有「使用说明 / 合适场景 / 提示词参考」 | `./motions`（空的，见下） |
| `skillsDir` | Claude Code 的 skill 目录 | `~/.claude/skills` |
| `concurrency` | 渲染并发数 | 4 |
| `port` | 端口 | 4310 |
| `claude.command` | Claude Code 命令或完整路径 | `claude` |
| `claude.model` | 后台 Claude Code 的默认模型（界面里选的优先），留空用 Claude Code 自己的默认 | 空 |
| `claude.effort` | 后台 Claude Code 的默认强度：low / medium / high / xhigh / max | 空 |
| `claude.permissionMode` | Claude 的权限模式 | `acceptEdits` |
| `claude.maxBudgetUsd` | 单次任务花费上限（美元），0 为不限 | 0 |

也可以用环境变量覆盖：`VIDEO_STUDIO_PYTHON`、`VIDEO_STUDIO_STYLES`、`VIDEO_STUDIO_MOTIONS`、`VIDEO_STUDIO_SKILLS`、`VIDEO_STUDIO_CLAUDE`、`VIDEO_STUDIO_PORT`。

「交给 Claude」时，Claude 只被允许读写文件、运行本工程的 `node studio/*` 脚本和 `npx tsc`。

**风格库**：一个目录，里面有 `风格提示词/<分类>/<编号>_<名称>.md`，同名 `.jpg` 作为静帧（可以没有）。每个 `.md` 的开头写几行元数据：

```markdown
# L60 风格名称
- 分类：…
- 长什么样：…
- 适合：…
- 关键词：…
```

编号是字母加数字，比如 `L60`、`K10`。不配置风格库也能正常剪辑和导出，只是「风格」页是空的。

**自带的风格库**：仓库里的 `styles/` 是作者整理的 342 种代码动画风格，开箱即用。双击 `styles/风格挑选.html` 可以离线浏览、筛选、勾选。其中 O 系列（98 部奥斯卡电影各一种画风）只有提示词，没有静帧（静帧是电影画面，不便公开）。各类风格的来源和许可见 `styles/许可与来源.md` 和 `styles/第三方许可/`；作者整理的部分免费使用、免费转发，**禁止包装成课程、付费 skills 或其他收费产品出售**。

**动效库**：仓库里的 `motions/` 是空的，功能都在：放进你自己的参考视频和 md（格式见 `motions/README.md`），编辑器的「动效」页就能浏览，也能按口播稿给每段推荐动效。也可以在编辑器里直接添加、删除动效。

## Claude Code skill

`skill/SKILL.md` 是配套的 Claude Code skill。把它复制到 `~/.claude/skills/video-studio/SKILL.md`，Claude 就会按本工程的约定写场景，还能读制作单和批注。

## 用法

打开后先到**主页**：

- **开始创作**：填片名、主题、目标时长、比例（16:9 / 9:16 / 1:1 / 4:3 / 3:4 / 21:9）、分辨率（720p–4K）、帧率，建一个空白草稿。
- **风格预选 / Skill 预选**：选好后显示在主页上，之后新建的草稿都会带上。每支草稿也能在编辑器里单独改。
- **本地草稿**：所有片子，带缩略图、修改时间、大小、时长。可以搜索、排序、重命名、复制、删除（删除会移到 `.trash/`）。

**编辑器**左边是素材库，右侧有六个面板：检查器、批注、制作单、风格、Skill、导出。

| 想做什么 | 怎么做 |
|---|---|
| 预览 | 空格播放，← → 逐帧，点时间线跳转 |
| 导入素材 | 左侧「素材」面板点「＋ 导入」选文件，或者把文件直接拖进面板。支持视频、图片、音频、文字稿（txt / md / srt / vtt / docx…）。「✎ 文字稿」可以直接粘贴一段文字；「路径」可以填本机文件路径，几个 GB 的视频用这种方式比上传快。文件会复制进 `films/<id>/media/`，原文件不动 |
| 用素材 | 把视频或图片拖到画面轨，就是一个镜头（可设从第几秒开始、铺满还是留边、原声音量）；把音频或带声音的视频拖到 BGM、音效轨，就用这段声音（可设淡入淡出、循环）。也可以点素材，在下面点「＋ 加成镜头」「＋ 当 BGM」 |
| 让 Claude 用素材 | 点素材写一句备注（这是什么、想怎么用）。交给 Claude 时，制作单和修改单里会列出全部素材，Claude 会读文字稿全文、看照片和视频截图，再用到片子里，比如照着文字稿分镜、在照片上叠字 |
| 加一个镜头 | 点「＋镜头」，会出现一个空白镜头和描述框，写下这个镜头要什么。字幕、音效、BGM 也一样，新加的都是空白 |
| 改已做好的镜头 | 点画面轨上的镜头块，在检查器里改文字、数字和时长，预览马上更新 |
| 改字幕、音效、BGM | 拖动改时间，拖右边缘改长度，在检查器里改文字、音色、音量 |
| 改某个元素 | 选中它，在检查器底部写批注（可以限定只改画面、声音或文字），点「交给 Claude」 |
| 改某几秒 | 把播放头移到那里，点播放条上的「＋批注」，框出一段时间（默认 3 秒，可在批注轨上拖动、拉长），写上要怎么改，点「交给 Claude」。这一段里的画面、字幕、声音都可以改，段外不动 |
| 让 Claude Desktop 来改 | 把配套 skill 装好（见上），在 Claude Desktop 的对话里说「连接 Video Studio」。批注页、制作单页的「谁来改」选 Claude Desktop，绿点亮了就是连上了。之后点「交给 Claude」，对话里的 Claude 会接手，用它当前的模型；做完它会自动继续等下一个任务 |
| 让后台 Claude Code 来改 | 「谁来改」选后台 Claude Code，选模型（Opus / Sonnet / Haiku）和强度（低到最高）。不需要开着对话 |
| 看 Claude 改到哪了 | 预览实时显示它改出来的画面；右侧面板顶部有进度条：当前步骤、完成了几条批注、用时。改完批注变成 ✓ 并附一句回复，不满意可以重新打开 |
| 整片制作 | 在「制作单」页填主题、时长、比例、分辨率、帧率、受众、平台、语言、节奏、旁白、字幕、BGM、音效和补充要求，点「交给 Claude 制作」 |
| 导出 | 「导出」页。带 ● 的镜头会重渲，✓ 的直接复用，✎（待制作）的导出成描述卡片 |

也可以不点按钮，自己在 Claude Code 里说「处理批注 \<id\>」或「按制作单做 \<id\>」。Claude 改了 `film.json` 之后，编辑器会自动重新载入。

也可以不开编辑器，用命令行导出：

```bash
node studio/cli-export.mjs sample
```

查看哪些镜头已缓存：`node studio/cli-export.mjs sample --status`

## 目录

```
films/<id>/film.json     一支片的全部数据：需求、镜头、字幕、音效、BGM、批注、风格、skill
films/<id>/scenes/       这支片自己的场景代码，一个场景一个文件
films/<id>/brief.md      制作单（编辑器生成，给 Claude 读）
films/<id>/tasks.md      修改单（交给 Claude 时生成，界面里不显示）
films/<id>/media/        素材库：导入的文件、index.json 清单、.thumbs/ 缩略图和预览版
src/registry.ts          场景注册表，自动生成（node studio/registry.mjs）
src/Film.tsx             把镜头、字幕、音频拼成一支片（公共）
src/lib/                 公共动画工具
studio/                  编辑器服务、界面、导出、声音合成、启动器、图标
studio/config.json       默认配置（本机设置写进 config.local.json）
skill/SKILL.md           配套的 Claude Code skill
out/<id>/segments/       镜头缓存（文件名就是指纹）
out/<id>/latest.mp4      最近一次导出的成片
```

## 缓存规则

每个镜头的指纹由下面这些内容算出：

- 它的场景文件，以及这支片的 `scenes/_shared/`
- 它的 props，以及直接用素材时的 `media` 设置
- 它用到的素材文件的内容（换了素材文件才重渲；改素材备注不重渲）
- 它的时长
- 画布尺寸、帧率、调色板
- 落在它时间段里的字幕
- 公共文件：`src/Film.tsx`、`src/lib/`、`package-lock.json`

只要其中任何一项变了，这个镜头就会重渲。所以：

- 改某个镜头的文字或时长 → 只重渲这一个镜头。
- 改某个场景文件（比如 `Title.tsx`）→ 这支片里用这个场景的镜头都重渲，别的片不受影响。
- 改比例、分辨率或帧率 → 整片重渲。
- 改公共文件 → 整片重渲。
- 改音效或 BGM → 一个镜头都不重渲，只重新合成声音，再重新拼接。

在样片上的实测：整片 3 个镜头首次导出 26 秒；只改一个镜头的文字后再导出，用时 9–18 秒，只渲染了这一个镜头。

## 已知限制

- 音色和 BGM 情绪是 `studio/audio.py` 里预设的几种。要新音色，得改这个文件，或者导入你自己的音频。
- 素材是每支片单独的：同一个文件用在两支片里，要分别导入。
- 浏览器放不了的视频（HEVC、ProRes、mkv、avi…）导入后会在后台转一个 720p 预览版给编辑器播放，转好之前预览里看不到；导出用的是原文件。
- 素材镜头的长度不会自动跟素材走：素材比镜头短时，后面停在最后一帧（可以勾「循环」）。
- 拖动镜头的时长时，后面的镜头会整体顺延，字幕、音效和 BGM 不会跟着移动，需要手动调整。
- 复杂镜头在实时预览里可能掉帧，导出的帧不受影响。
- 「交给 Claude」一次处理所有待处理批注，同一时间只跑一个任务；处理期间编辑器暂停编辑。每次会消耗 Claude 用量（实测一条批注约 1–2 分钟）。
- Claude Desktop 模式靠对话里的 Claude 在后台运行 `node studio/desktop.mjs wait` 来接活：对话关掉或 Claude 停下来，就接不到了，任务会一直排队，直到你再说一次「连接 Video Studio」。
- 风格库只读，编辑器从不写入。
- 独立窗口需要装有 Edge 或 Chrome（Windows、macOS、Linux 都找），找不到就用默认浏览器打开。桌面快捷方式脚本只支持 Windows。我只在 Windows 上测过。

## 许可

MIT。
