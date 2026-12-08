import React from "react";
import { AbsoluteFill, Audio, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import "@fontsource/noto-sans-sc/500.css";
import "@fontsource/noto-sans-sc/900.css";
import "@fontsource/noto-serif-sc/700.css";
import "@fontsource/inter/800.css";
import "@fontsource/jetbrains-mono/700.css";
import { SceneRegistry } from "./registry";

/* 一支片 = films/<id>/film.json。镜头按顺序首尾相接；字幕、音效、BGM、批注都是独立的轨。
   每支片有自己的场景代码 films/<id>/scenes/*.tsx，片与片之间不共享场景，新建的片从空白开始。
   镜头的 scene 为空时（只写了描述、还没做），画面显示一张「待制作」卡片，上面是这段描述。 */

export type Shot = { id: string; scene: string; dur: number; props: Record<string, any>; desc?: string; status?: "todo" | "done" };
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

export const FilmComp: React.FC<{ film: Film; filmId?: string; audio?: string; only?: string }> = ({ film, filmId, audio }) => {
  const starts = shotStartFrames(film);
  const scenes = SceneRegistry[filmId || ""] || {};
  const P = { ...DEFAULT_PALETTE, ...(film.palette || {}) };
  const f2 = { ...film, palette: P };
  return (
    <FilmCtx.Provider value={f2}>
      <AbsoluteFill style={{ background: P.ink }}>
        {film.shots.map((s, i) => {
          const Comp = s.scene ? scenes[s.scene] : undefined;
          return (
            <Sequence key={s.id} from={starts[i]} durationInFrames={shotFrames(film, s)} name={s.id}>
              <ShotCtx.Provider value={{ shot: s }}>
                {Comp ? <Comp /> : <Placeholder shot={s} index={i} reason={s.scene ? `场景 ${s.scene} 不存在` : undefined} />}
              </ShotCtx.Provider>
            </Sequence>
          );
        })}
        <Captions film={f2} />
        {audio ? <Audio src={audio} /> : null}
      </AbsoluteFill>
    </FilmCtx.Provider>
  );
};
