import React from "react";
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import "@fontsource/noto-sans-sc/500.css";
import "@fontsource/noto-sans-sc/900.css";
import "@fontsource/noto-serif-sc/700.css";
import "@fontsource/inter/800.css";
import "@fontsource/jetbrains-mono/700.css";
import { SceneRegistry } from "./registry";

/* 一支片 = films/<id>/film.json。镜头按顺序首尾相接；字幕、音效、BGM、批注都是独立的轨。
   每支片有自己的场景代码 films/<id>/scenes/*.tsx，片与片之间不共享场景，新建的片从空白开始。
   镜头的 scene 为空时（只写了描述、还没做），画面显示一张「待制作」卡片，上面是这段描述。 */

/** 镜头直接用一个素材当画面：fit 铺满方式，trim 从素材第几秒开始，volume 原声音量（0 静音） */
export type MediaRef = { id: string; fit?: "cover" | "contain"; trim?: number; volume?: number; loop?: boolean };
export type Shot = { id: string; scene: string; dur: number; props: Record<string, any>; desc?: string; status?: "todo" | "done"; media?: MediaRef };
/** 素材库里的一条（films/<id>/media/index.json），url 由编辑器 / 导出填好 */
export type AssetInfo = { id: string; kind: "image" | "video" | "audio"; file: string; url: string; width?: number; height?: number; duration?: number; fps?: number; hasAudio?: boolean };
export type Caption = { id: string; t: number; dur: number; text: string };
export type Film = {
  title: string; fps: number; width: number; height: number; palette: Record<string, string>;
  shots: Shot[]; captions: Caption[];
  sfx: { id: string; t: number; kind: string; gain: number; desc?: string }[];
  bgm: { id: string; t: number; dur: number; mood: string; gain: number; desc?: string }[];
  mix?: Record<string, any>; notes?: any[]; brief?: Record<string, any>;
  styles?: string[]; skills?: string[];
};

export const shotFrames = (film: Film, s: Shot) => Math.max(1, Math.round(s.dur * film.fps));
export const shotStartFrames = (film: Film) => {
  let acc = 0;
  return film.shots.map((s) => { const a = acc; acc += shotFrames(film, s); return a; });
};
export const filmFrames = (film: Film) => Math.max(1, film.shots.reduce((a, s) => a + shotFrames(film, s), 0));

const FilmCtx = React.createContext<Film | null>(null);
export const useFilm = () => React.useContext(FilmCtx)!;

const AssetCtx = React.createContext<Record<string, AssetInfo>>({});
/** 场景里用：按素材 id 取素材（url、宽高、时长）。没有这个素材时返回 null */
export const useAsset = (id: string): AssetInfo | null => React.useContext(AssetCtx)[id] || null;
/** 场景里用：把一个图片或视频素材画出来。视频总是静音（声音由混音统一处理），trim 是从素材第几秒开始 */
export const Asset: React.FC<{ id: string; fit?: "cover" | "contain"; trim?: number; loop?: boolean; style?: React.CSSProperties }> = ({ id, fit = "cover", trim = 0, loop, style }) => {
  const a = useAsset(id);
  const { fps } = useVideoConfig();
  const st: React.CSSProperties = { width: "100%", height: "100%", objectFit: fit, display: "block", ...style };
  if (!a) return <div style={{ ...st, background: "#2a1416", color: "#f0a0a0", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28 }}>素材 {id} 不存在</div>;
  if (a.kind === "image") return <Img src={a.url} style={st} />;
  if (a.kind === "video") {
    const tb = Math.max(0, Math.round(trim * fps));
    if (loop && a.duration) {
      const n = Math.max(1, Math.round(a.duration * fps) - tb);
      return <LoopVideo src={a.url} tb={tb} n={n} st={st} />;
    }
    return <OffthreadVideo src={a.url} trimBefore={tb || undefined} muted style={st} pauseWhenBuffering />;
  }
  return null;
};
const LoopVideo: React.FC<{ src: string; tb: number; n: number; st: React.CSSProperties }> = ({ src, tb, n, st }) => {
  const f = useCurrentFrame(), k = Math.floor(f / n);
  return <Sequence from={k * n} durationInFrames={n} layout="none"><OffthreadVideo src={src} trimBefore={tb || undefined} muted style={st} pauseWhenBuffering /></Sequence>;
};

const ShotCtx = React.createContext<{ shot: Shot }>({ shot: null as any });
/** 场景里用：t = 本镜头的局部秒数，p = 本镜头 props，dur = 本镜头时长 */
export const useShot = () => {
  const { shot } = React.useContext(ShotCtx);
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return { shot, t: f / fps, p: shot.props || {}, dur: shot.dur };
};

const DEFAULT_PALETTE = { ink: "#141210", paper: "#EDE4D0", red: "#D52B1E", amber: "#FFB000" };

/** 还没制作的镜头：显示描述，提示用户这里待做 */
const Placeholder: React.FC<{ shot: Shot; index: number; reason?: string }> = ({ shot, index, reason }) => {
  const film = useFilm();
  const u = Math.min(film.width, film.height) / 1080;
  return (
    <AbsoluteFill style={{ background: "#16161b", color: "#e8e6e1", fontFamily: '"Noto Sans SC"', padding: 90 * u, justifyContent: "center",
      backgroundImage: "repeating-linear-gradient(135deg, rgba(255,255,255,0.025) 0 18px, transparent 18px 36px)" }}>
      <div style={{ fontFamily: '"JetBrains Mono"', fontWeight: 700, fontSize: 26 * u, color: "#f6d392", letterSpacing: "0.2em" }}>
        镜头 {index + 1} · {shot.id} · {shot.dur.toFixed(1)}s · {reason || "待制作"}
      </div>
      <div style={{ fontWeight: 500, fontSize: 52 * u, lineHeight: 1.5, marginTop: 28 * u, maxWidth: film.width - 200 * u, whiteSpace: "pre-wrap" }}>
        {shot.desc?.trim() || "（还没有描述：在右侧写下这个镜头要表现什么）"}
      </div>
    </AbsoluteFill>
  );
};

/** 字幕轨：底部纸条 + 红刻度，按全片时间计算 */
const Captions: React.FC<{ film: Film }> = ({ film }) => {
  const f = useCurrentFrame();
  const t = f / film.fps;
  const c = film.captions.find((x) => t >= x.t && t < x.t + x.dur);
  if (!c) return null;
  const u = Math.min(film.width, film.height) / 1080;
  const a = Math.min(1, (t - c.t) / 0.2, (c.t + c.dur - t) / 0.2);
  const chars = Array.from(c.text);
  const n = Math.min(chars.length, Math.floor((t - c.t) * 22));
  const P = film.palette || DEFAULT_PALETTE;
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 70 * u, display: "flex", justifyContent: "center", opacity: a }}>
      <div style={{ display: "flex", maxWidth: film.width * 0.9 }}>
        <div style={{ width: 10 * u, background: P.red || "#D52B1E", flex: "none" }} />
        <div style={{ background: "rgba(14,13,12,0.86)", color: P.paper || "#EDE4D0", fontFamily: '"Noto Sans SC"', fontWeight: 500, fontSize: 32 * u, lineHeight: 1.55, padding: `${4 * u}px ${22 * u}px` }}>
          {chars.slice(0, n).join("")}<span style={{ opacity: 0 }}>{chars.slice(n).join("")}</span>
        </div>
      </div>
    </div>
  );
};

/** 直接用素材当画面的镜头（镜头有 media、没有 scene） */
const MediaShot: React.FC<{ m: MediaRef }> = ({ m }) => <AbsoluteFill><Asset id={m.id} fit={m.fit || "cover"} trim={m.trim || 0} loop={m.loop} /></AbsoluteFill>;

export const FilmComp: React.FC<{ film: Film; filmId?: string; audio?: string; only?: string; assets?: Record<string, AssetInfo> }> = ({ film, filmId, audio, assets }) => {
  const starts = shotStartFrames(film);
  const scenes = SceneRegistry[filmId || ""] || {};
  const P = { ...DEFAULT_PALETTE, ...(film.palette || {}) };
  const f2 = { ...film, palette: P };
  return (
    <FilmCtx.Provider value={f2}><AssetCtx.Provider value={assets || {}}>
      <AbsoluteFill style={{ background: P.ink }}>
        {film.shots.map((s, i) => {
          const Comp = s.scene ? scenes[s.scene] : undefined;
          return (
            <Sequence key={s.id} from={starts[i]} durationInFrames={shotFrames(film, s)} name={s.id}>
              <ShotCtx.Provider value={{ shot: s }}>
                {Comp ? <Comp /> : s.media?.id && !s.scene ? <MediaShot m={s.media} /> : <Placeholder shot={s} index={i} reason={s.scene ? `场景 ${s.scene} 不存在` : undefined} />}
              </ShotCtx.Provider>
            </Sequence>
          );
        })}
        <Captions film={f2} />
        {audio ? <Audio src={audio} /> : null}
      </AbsoluteFill>
    </AssetCtx.Provider></FilmCtx.Provider>
  );
};
