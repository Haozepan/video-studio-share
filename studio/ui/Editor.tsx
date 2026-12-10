import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Player, PlayerRef } from "@remotion/player";
import { FilmComp, filmFrames } from "../../src/Film";
import { api, clone, fmt, fmtDur, FPS, label, MediaAsset, mediaUrl, MOODS, Note, noteStatus, playerAssets, RATIOS, RESOLUTIONS, SFX_KINDS, uid } from "./api";
import { MediaPanel } from "./Media";
import { Sel, Timeline } from "./Timeline";
import { SkillPicker, StylePicker } from "./Pickers";
import { MotionPicker, MotionSuggest } from "./Library";

/** 镜头检查器里的动效：已选的动效 + 「选动效」弹窗；改了已做好的镜头时，一键加批注交给 Claude 按新动效重做 */
const ShotMotions: React.FC<{ value: string[]; done: boolean; onChange: (v: string[]) => void; onRedo: () => void }> = ({ value, done, onChange, onRedo }) => {
  const [open, setOpen] = useState(false), [dirty, setDirty] = useState(false);
  return (
    <div className="shot-motions">
      <div className="row"><span className="muted small">动效</span>{value.length ? value.map((n) => <span key={n} className="chip on">{n}<i onClick={() => { onChange(value.filter((x) => x !== n)); setDirty(true); }} title="移除">✕</i></span>) : <span className="muted small">跟全片</span>}<button onClick={() => setOpen(true)}>选动效…</button></div>
      {dirty && done && <div className="row"><span className="muted small">动效改了，画面要重做才会变</span><button className="primary" onClick={() => { onRedo(); setDirty(false); }}>加批注：按动效重做</button></div>}
      {open && (
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <div className="modal wide-modal" onClick={(e) => e.stopPropagation()}>
            <h2>这个镜头的动效</h2>
            <p className="muted small">只影响这个镜头，优先于全片的动效。风格不变，只换怎么动。</p>
            <MotionPicker value={value} onChange={(v) => { onChange(v); setDirty(true); }} wide compact />
            <div className="modal-actions"><button className="primary" onClick={() => setOpen(false)}>完成</button></div>
          </div>
        </div>
      )}
    </div>
  );
};
import { loadLive } from "./live";

/* 编辑器。右侧五个面板：
   · 检查器：选中元素的属性。新加的镜头 / 音效 / BGM 都是空白，先写「描述」，再由 Claude 做出来
   · 批注：锚定到某个元素的修改意见，可一键「交给 Claude」（写修改单 tasks.md），Claude 改完会回写状态和回复
   · 制作单：整片需求（时长、比例、分辨率、帧率、受众、平台、节奏、声音…），生成 brief.md
   · 风格 / Skill：这支片用的风格与 skill
   · 导出：分段缓存导出，和制作完全分开 */

type Tab = "inspect" | "notes" | "brief" | "style" | "motion" | "skill" | "export";
const listOf = (f: any, k: string) => (k === "shot" ? f.shots : k === "caption" ? f.captions : k === "sfx" ? f.sfx : k === "bgm" ? f.bgm : (f.notes ||= []));

async function peaks(url: string, n = 1200): Promise<number[]> {
  const buf = await (await fetch(url)).arrayBuffer();
  const a = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(buf), d = a.getChannelData(0), step = Math.max(1, Math.floor(d.length / n)), out: number[] = [];
  let mx = 1e-9; for (let i = 0; i < d.length; i++) mx = Math.max(mx, Math.abs(d[i]));
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j++) m = Math.max(m, Math.abs(d[j])); out.push(m / mx); }
  return out;
}

export const Editor: React.FC<{ id: string; home: () => void }> = ({ id, home }) => {
  const [film, setFilm] = useState<any>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [pps, setPps] = useState(80);
  const [tab, setTab] = useState<Tab>("inspect");
  const [cached, setCached] = useState<Record<string, boolean>>({}), [scenes, setScenes] = useState<string[]>([]);
  const [audio, setAudio] = useState(""), [audioDirty, setAudioDirty] = useState(true), [wave, setWave] = useState<any>({});
  const [msg, setMsg] = useState(""), [job, setJob] = useState<any>(null), [saved, setSaved] = useState(true);
  const [agent, setAgent] = useState<any>(null);
  const [worker, setWorkerS] = useState<{ via: string; model: string; effort: string }>({ via: "desktop", model: "", effort: "" });
  const [desk, setDesk] = useState(false);
  const [liveV, setLiveV] = useState(0), [liveErr, setLiveErr] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState(""), [noteScope, setNoteScope] = useState("any");
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const reloadAssets = useCallback(async () => { const r = await api(`/api/media/${id}`).catch(() => null); if (r) setAssets(r.assets); }, [id]);
  useEffect(() => { reloadAssets(); }, [id]);
  const player = useRef<PlayerRef>(null);
  const hist = useRef<{ past: any[]; future: any[]; lastKey: string }>({ past: [], future: [], lastKey: "" });
  const saveT = useRef<any>(null), filmRef = useRef<any>(null);
  const busyRef = useRef(false), savedRef = useRef(true), resumeAt = useRef<number | null>(null), timeRef = useRef(0);
  filmRef.current = film;
  savedRef.current = saved;
  timeRef.current = time;
  const say = (s: string) => { setMsg(s); setTimeout(() => setMsg((m) => (m === s ? "" : m)), 5000); };

  const refresh = useCallback(async () => {
    const [s, sc] = await Promise.all([api(`/api/status/${id}`), api(`/api/scenes/${id}`)]);
    setCached(Object.fromEntries(s.shots.map((x: any) => [x.id, x.cached]))); setScenes(sc.scenes);
  }, [id]);
  useEffect(() => { api(`/api/film/${id}`).then((f) => { setFilm(f); refresh(); }); }, [id]);
  // 实时预览：Claude（或你自己）改场景代码 → 服务器只打包这支片的场景 → 这里热替换进播放器；
  // 改 film.json → 重新载入时间线。做到哪，预览就跟到哪
  const liveRef = useRef({ v: 0, filmV: 0, mediaV: 0 });
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (stop) return;
      const s = await api(`/api/live/${id}`).catch(() => null);
      if (s && !stop) {
        setLiveErr(s.error);
        if (s.url && s.v !== liveRef.current.v) {
          liveRef.current.v = s.v;
          try { await loadLive(id, s.url); resumeAt.current = timeRef.current; setLiveV(s.v); refresh(); } catch (e: any) { setLiveErr(e.message); }
        }
        if (s.mediaV && s.mediaV !== liveRef.current.mediaV) { liveRef.current.mediaV = s.mediaV; reloadAssets(); setAudioDirty(true); }
        if (s.filmV && s.filmV !== liveRef.current.filmV) {
          const first = !liveRef.current.filmV; liveRef.current.filmV = s.filmV;
          // 没有未保存改动时才载入（Claude 工作时编辑已锁定，所以一定会载入）
          if (!first && filmRef.current && (savedRef.current || busyRef.current)) {
            const f = await api(`/api/film/${id}`).catch(() => null);
            const strip = (x: any) => JSON.stringify({ ...x, updatedAt: 0 });
            if (f && strip(f) !== strip(filmRef.current)) { setFilm(f); setAudioDirty(true); refresh(); if (!busyRef.current) say("检测到外部修改，已重新载入"); }
          }
        }
      }
      setTimeout(tick, busyRef.current ? 700 : 1500);
    };
    tick();
    return () => { stop = true; };
  }, [id]);

  const change = useCallback((mut: (f: any) => void, merge?: string) => {
    if (busyRef.current) { say("Claude 正在修改这支片，等它改完再编辑"); return; }
    setFilm((prev: any) => {
      const next = clone(prev); mut(next);
      const H = hist.current;
      if (!merge || merge !== H.lastKey) { H.past.push(prev); if (H.past.length > 100) H.past.shift(); H.future = []; }
      H.lastKey = merge || "";
      return next;
    });
    setSaved(false); setAudioDirty(true);
  }, []);
  const undo = () => { const H = hist.current; if (!H.past.length) return; H.future.push(film); setFilm(H.past.pop()); H.lastKey = ""; setSaved(false); setAudioDirty(true); };
  const redo = () => { const H = hist.current; if (!H.future.length) return; H.past.push(film); setFilm(H.future.pop()); H.lastKey = ""; setSaved(false); setAudioDirty(true); };
  const saveNow = async (f = filmRef.current) => { clearTimeout(saveT.current); const r = await api(`/api/film/${id}`, f); setFilm((x: any) => ({ ...x, width: r.width, height: r.height, fps: r.fps, updatedAt: undefined })); setSaved(true); refresh(); };
  useEffect(() => {
    if (!film || saved) return;
    clearTimeout(saveT.current);
    saveT.current = setTimeout(async () => {
      try { const r = await api(`/api/film/${id}`, filmRef.current); setFilm((x: any) => ({ ...x, width: r.width, height: r.height, fps: r.fps })); setSaved(true); refresh(); const f = await api(`/api/film/${id}`); setFilm((x: any) => ({ ...x, updatedAt: f.updatedAt })); }
      catch (e: any) { say("⚠ " + e.message); }
    }, 500);
  }, [film, saved]);

  const updateAudio = async () => {
    if (!saved) await saveNow();
    say("合成声音中…");
    const a = await api(`/api/audio/${id}`, {});
    setAudio(a.mix); setAudioDirty(false); say("声音已更新");
    Promise.all([peaks(a.bgm), peaks(a.sfx)]).then(([b, s]) => setWave({ bgm: b, sfx: s })).catch(() => {});
  };
  const hasSound = (f: any) => f.sfx.length || f.bgm.length || f.shots.some((s: any) => s.media?.volume > 0);
  const play = async () => { const p = player.current; if (!p) return; if (p.isPlaying()) return p.pause(); if (audioDirty && hasSound(film)) await updateAudio(); p.play(); };

  useEffect(() => {
    const p = player.current; if (!p || !film) return;
    if (resumeAt.current != null) { p.seekTo(Math.round(resumeAt.current * film.fps)); resumeAt.current = null; }
    const f = (e: any) => setTime(e.detail.frame / film.fps), on = () => setPlaying(true), off = () => setPlaying(false);
    p.addEventListener("frameupdate", f); p.addEventListener("play", on); p.addEventListener("pause", off);
    return () => { p.removeEventListener("frameupdate", f); p.removeEventListener("play", on); p.removeEventListener("pause", off); };
  }, [film?.fps, !!film, film?.shots?.length, liveV]);
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const iv = setInterval(async () => { const j = (await api("/api/job")).job; setJob(j); if (j.status !== "running") { refresh(); clearInterval(iv); } }, 700);
    return () => clearInterval(iv);
  }, [job?.status]);

  // Claude 任务进度（处理批注 / 按制作单做）。打开编辑器时也查一次，接上正在跑的任务
  useEffect(() => {
    api("/api/claude").then((r) => { if (r.agent && r.agent.film === id) setAgent(r.agent); setDesk(!!r.desktop?.online); }).catch(() => {});
    api("/api/prefs").then((p) => p.worker && setWorkerS({ via: "desktop", model: "", effort: "", ...p.worker })).catch(() => {});
    const iv = setInterval(() => api("/api/desktop").then((d) => setDesk(!!d.online)).catch(() => {}), 3000);
    return () => clearInterval(iv);
  }, [id]);
  useEffect(() => {
    if (!agent || (agent.status !== "running" && agent.status !== "building")) return;
    const iv = setInterval(async () => {
      const a = (await api("/api/claude")).agent; setAgent(a);
      if (a && a.status !== "running" && a.status !== "building") {
        clearInterval(iv);
        // 场景代码变了：重新载入页面，拿到新打包的预览
        const f = await api(`/api/film/${id}`); setFilm(f); setSaved(true); refresh(); setAudioDirty(true);
        say(a.status === "done" ? "Claude 改完了，预览已更新" : a.status === "cancelled" ? "已取消" : "Claude 没能完成");
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [agent?.status, agent?.id]);
  const busy = (agent?.status === "running" || agent?.status === "building") && agent.film === id;
  busyRef.current = !!busy;

  const passets = useMemo(() => playerAssets(id, assets), [assets]);
  const inputProps = useMemo(() => ({ film, filmId: id, audio: audioDirty ? "" : audio, assets: passets }), [film, audio, audioDirty, passets]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.code === "Space") { e.preventDefault(); play(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); player.current?.seekTo(Math.round((time + 1 / film.fps) * film.fps)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); player.current?.seekTo(Math.max(0, Math.round((time - 1 / film.fps) * film.fps))); }
      else if (e.key === "Delete" && sel) remove();
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  });
  if (!film) return <div className="boot">加载中…</div>;

  const duration = filmFrames(film) / film.fps;
  const seek = (t: number) => player.current?.seekTo(Math.round(t * film.fps));
  const selected = sel ? listOf(film, sel.kind).find((x: any) => x.id === sel.id) : null;
  const nst = (n: Note) => { const s = noteStatus(n); return s === "queued" && !busy ? "open" : s; };
  const shotStart = (sid: string) => { let a = 0; for (const s of film.shots) { if (s.id === sid) return a; a += Math.round(s.dur * film.fps) / film.fps; } return 0; };
  const shotAt = (t: number) => { let a = 0; for (const s of film.shots) { const b = a + Math.round(s.dur * film.fps) / film.fps; if (t >= a && t < b) return s; a = b; } return film.shots.at(-1); };

  // 新元素一律空白：只有描述，等 Claude 去做
  const add = (kind: string) => {
    change((f) => {
      if (kind === "shot") { const sid = uid("s", f.shots); const after = sel?.kind === "shot" ? f.shots.findIndex((x: any) => x.id === sel.id) + 1 : f.shots.length; f.shots.splice(after, 0, { id: sid, scene: "", dur: 3, desc: "", props: {}, status: "todo" }); setSel({ kind: "shot", id: sid }); }
      if (kind === "caption") { const cid = uid("c", f.captions); f.captions.push({ id: cid, t: +time.toFixed(2), dur: 2.5, text: "" }); setSel({ kind: "caption", id: cid }); }
      if (kind === "sfx") { const eid = uid("e", f.sfx); f.sfx.push({ id: eid, t: +time.toFixed(2), kind: "", gain: 0.7, desc: "" }); setSel({ kind: "sfx", id: eid }); }
      if (kind === "bgm") { const bid = uid("b", f.bgm); f.bgm.push({ id: bid, t: +time.toFixed(2), dur: 6, mood: "", gain: 0.5, desc: "" }); setSel({ kind: "bgm", id: bid }); }
    });
    setTab("inspect");
  };
  // 用素材：加成镜头 / BGM / 音效。at = 放在第几秒（拖到时间线时给出），不给就放在播放头
  const useAsset = (a: MediaAsset, as: "shot" | "bgm" | "sfx", at?: number) => {
    const t = +(at ?? time).toFixed(2);
    change((f) => {
      if (as === "shot") {
        const sid = uid("s", f.shots);
        // 拖到哪个镜头上：落在它前半就插在前面，后半就插在后面；没给时间就放在选中镜头后面或最后
        let after = f.shots.length;
        if (at != null) { let acc = 0; for (let i = 0; i < f.shots.length; i++) { const d = Math.round(f.shots[i].dur * f.fps) / f.fps; if (at < acc + d) { after = at < acc + d / 2 ? i : i + 1; break; } acc += d; } }
        else if (sel?.kind === "shot") after = f.shots.findIndex((x: any) => x.id === sel.id) + 1;
        const dur = a.kind === "video" && a.duration ? Math.min(+a.duration.toFixed(2), 10) : 3;
        f.shots.splice(after, 0, { id: sid, scene: "", dur, desc: "", props: {}, status: "done", media: { id: a.id, fit: "cover", trim: 0, volume: a.kind === "video" && a.hasAudio ? 1 : 0 } });
        setSel({ kind: "shot", id: sid });
      }
      if (as === "bgm") { const bid = uid("b", f.bgm); f.bgm.push({ id: bid, t, dur: +Math.min(a.duration || 10, Math.max(1, (duration - t) || 10)).toFixed(2), mood: "", gain: 0.6, desc: "", media: { id: a.id, trim: 0, fadeIn: 0.5, fadeOut: 1, loop: true } }); setSel({ kind: "bgm", id: bid }); }
      if (as === "sfx") { const eid = uid("e", f.sfx); f.sfx.push({ id: eid, t, kind: "", gain: 0.8, desc: "", dur: +Math.min(a.duration || 2, 8).toFixed(2), media: { id: a.id, trim: 0 } }); setSel({ kind: "sfx", id: eid }); }
    });
    setTab("inspect"); say(`已用素材「${a.name}」`);
  };
  const assetOf = (mid?: string) => assets.find((x) => x.id === mid);
  const setMedia = (k: string, v: any) => change((f) => { const it = listOf(f, sel!.kind).find((x: any) => x.id === sel!.id); it.media = { ...(it.media || {}), [k]: v }; }, `media:${sel!.id}:${k}`);
  const MediaBox = (it: any, as: "shot" | "bgm" | "sfx") => {
    const a = assetOf(it.media?.id);
    const used = (it.media.trim || 0) + (as === "sfx" ? it.dur || 0 : it.dur);
    return (
      <div className="media-box">
        <div className="mb-h">{a?.thumb ? <img src={mediaUrl(id, a.thumb)} /> : null}<div><b>素材</b> {a ? a.name : <span className="error">{it.media.id} 已不在素材库</span>}<div className="muted small">{a ? `${a.id}${a.duration ? " · " + fmtDur(a.duration) : ""}${a.width ? ` · ${a.width}×${a.height}` : ""}` : ""}</div></div></div>
        <div className="row">
          {a?.kind !== "image" && num("从素材第几秒开始", it.media.trim || 0, (n) => setMedia("trim", Math.max(0, Math.min(n, (a?.duration || 1e9) - 0.1))), 0.1)}
          {as === "shot" && <label className="f"><span>铺满方式</span><select value={it.media.fit || "cover"} onChange={(e) => setMedia("fit", e.target.value)}><option value="cover">铺满（裁边）</option><option value="contain">完整显示（留边）</option></select></label>}
          {as !== "shot" && num("淡入（秒）", it.media.fadeIn || 0, (n) => setMedia("fadeIn", Math.max(0, n)), 0.1)}
        </div>
        <div className="row">
          {as === "shot" && a?.kind === "video" && num("原声音量（0 = 静音）", it.media.volume ?? 0, (n) => setMedia("volume", Math.max(0, n)), 0.05)}
          {as !== "shot" && num("淡出（秒）", it.media.fadeOut || 0, (n) => setMedia("fadeOut", Math.max(0, n)), 0.1)}
          {as === "sfx" && num("时长（秒）", it.dur || a?.duration || 2, (n) => set("dur", Math.max(0.05, n)), 0.1)}
        </div>
        {(as === "bgm" || (as === "shot" && a?.kind === "video")) && <label className="fi"><input type="checkbox" checked={!!it.media.loop} onChange={(e) => setMedia("loop", e.target.checked)} /><span>素材不够长就循环</span></label>}
        {a && a.duration && used > a.duration + 0.05 && !it.media.loop ? <div className="muted small">素材只有 {fmtDur(a.duration)}，后面会{as === "shot" ? "停在最后一帧" : "没有声音"}</div> : null}
        <button className="ghost small" onClick={() => change((f) => { const x = listOf(f, sel!.kind).find((y: any) => y.id === sel!.id); delete x.media; })}>不用这个素材</button>
      </div>
    );
  };
  const remove = () => {
    if (!sel) return;
    change((f) => { const L = listOf(f, sel.kind); const i = L.findIndex((x: any) => x.id === sel.id); if (i >= 0) L.splice(i, 1); });
    setSel(null);
  };
  const set = (k: string, v: any, merge = true) => change((f) => { listOf(f, sel!.kind).find((x: any) => x.id === sel!.id)[k] = v; }, merge ? `${sel!.kind}:${sel!.id}:${k}` : undefined);
  const setProp = (k: string, v: any) => change((f) => { f.shots.find((x: any) => x.id === sel!.id).props[k] = v; }, `prop:${sel!.id}:${k}`);
  const moveShot = (d: number) => change((f) => { const i = f.shots.findIndex((x: any) => x.id === sel!.id), j = i + d; if (j < 0 || j >= f.shots.length) return; [f.shots[i], f.shots[j]] = [f.shots[j], f.shots[i]]; });
  const setBrief = (k: string, v: any) => change((f) => { f.brief ||= {}; f.brief[k] = v; }, `brief:${k}`);

  // 元素批注：锚到当前选中的元素；没选中就锚到播放头所在的镜头
  const addNote = (text: string) => {
    if (!text.trim()) return;
    const target = sel && sel.kind !== "note" ? { kind: sel.kind, id: sel.id } : film.shots.length ? { kind: "shot", id: shotAt(time).id } : undefined;
    const t = sel && selected && sel.kind !== "note" ? (sel.kind === "shot" ? shotStart(sel.id) : selected.t) : time;
    change((f) => { f.notes ||= []; f.notes.push({ id: uid("n", f.notes), t: +(+t).toFixed(2), text: text.trim(), target, scope: noteScope, status: "open", createdAt: new Date().toISOString() }); });
    setNoteDraft(""); say("已加批注");
  };
  // 段落批注：从播放头开始框一段时间（默认 3 秒，可在时间线上拖动、拉长），这一段里的画面、字幕、声音都可以改
  const addRangeNote = () => {
    const t0 = +Math.min(time, Math.max(0, duration - 0.5)).toFixed(2), t1 = +Math.min(duration, t0 + 3).toFixed(2);
    const nid = uid("n", film.notes || []);
    change((f) => { f.notes ||= []; f.notes.push({ id: nid, t: t0, t1, text: "", target: { kind: "range" }, scope: "any", status: "open", createdAt: new Date().toISOString() }); });
    setSel({ kind: "note", id: nid }); setTab("inspect");
  };
  const runAgent = async (kind: "brief" | "tasks") => {
    try {
      clearTimeout(saveT.current);
      const a = await api(`/api/claude/${id}`, { kind, film: filmRef.current, via: worker.via, model: worker.model, effort: worker.effort });
      setAgent(a); setSaved(true);
      const f = await api(`/api/film/${id}`); setFilm(f);
    } catch (e: any) { say("⚠ " + e.message); }
  };
  const startExport = async () => { try { if (!saved) await saveNow(); setJob(await api(`/api/export/${id}`, film.exportDir ? { outDir: film.exportDir } : {})); } catch (e: any) { say("⚠ " + e.message); } };
  const pickExportDir = async () => {
    try { say("在弹出的窗口里选文件夹（可能在编辑器窗口后面）"); const r = await api("/api/pick-folder", { start: film.exportDir || "" }); if (r.dir) { change((f) => { f.exportDir = r.dir; }); say("导出位置：" + r.dir); } else say("没有选文件夹"); }
    catch (e: any) { say("⚠ " + e.message); }
  };
  const reveal = (path: string) => api("/api/reveal", { path }).catch((e: any) => say("⚠ " + e.message));

  const num = (lbl: string, v: number, on: (n: number) => void, step = 0.05, min = 0) => <label className="f"><span>{lbl}</span><input type="number" step={step} min={min} value={+(+v || 0).toFixed(3)} onChange={(e) => on(+e.target.value)} /></label>;
  const txt = (lbl: string, v: string, on: (s: string) => void, area = false, ph = "") => <label className="f"><span>{lbl}</span>{area ? <textarea value={v ?? ""} placeholder={ph} onChange={(e) => on(e.target.value)} /> : <input value={v ?? ""} placeholder={ph} onChange={(e) => on(e.target.value)} />}</label>;
  const notesFor = (k: string, eid: string) => (film.notes || []).filter((n: Note) => n.target?.kind === k && n.target?.id === eid);
  const NoteBox = () => (
    <div className="notebox">
      <div className="muted small">给 {sel && sel.kind !== "note" ? "这个元素" : "播放头所在镜头"} 加批注</div>
      <textarea value={noteDraft} placeholder="比如：标题再大一点 / 这个音效晚了半拍 / 换成更安静的 BGM" onChange={(e) => setNoteDraft(e.target.value)} />
      <div className="row"><select value={noteScope} onChange={(e) => setNoteScope(e.target.value)}><option value="any">不限</option><option value="visual">只改画面</option><option value="audio">只改声音</option><option value="text">只改文字</option></select><button className="primary" onClick={() => addNote(noteDraft)}>加批注</button></div>
    </div>
  );

  const Inspector = () => {
    if (!sel || !selected) return (
      <div className="hint">
        <h3>{film.title}</h3>
        <p className="muted">{film.width}×{film.height} · {film.fps} fps · {film.shots.length} 个镜头 · {fmt(duration)}</p>
        <p>点时间线上的块来编辑，或用上方的「＋」添加。</p>
        <p className="muted small">新加的镜头、音效、BGM 都是空白的：写下描述，再到「批注」或「制作单」交给 Claude 做。<br />空格播放，← → 逐帧，Ctrl+Z 撤销，Delete 删除。</p>
        {film.shots.length ? NoteBox() : null}
      </div>
    );
    const related = sel.kind !== "note" ? notesFor(sel.kind, sel.id) : [];
    const relatedList = related.length ? <div className="related"><h4>这个元素的批注</h4>{related.map((n: Note) => <div key={n.id} className={"note-mini " + nst(n)} onClick={() => { setSel({ kind: "note", id: n.id }); }}>{nst(n) === "done" ? "✓" : nst(n) === "queued" ? "⧗" : "✎"} {n.text}{n.reply ? <div className="muted small">↳ {n.reply}</div> : null}</div>)}</div> : null;

    if (sel.kind === "shot") {
      const isMedia = !selected.scene && !!selected.media?.id;
      const todo = !selected.scene && !isMedia;
      return (<>
        <h3>镜头 {selected.id} <span className="muted">{fmt(shotStart(selected.id))}</span> <span className={"pill " + (todo ? "todo" : "done")}>{todo ? "待制作" : isMedia ? "素材" : "已制作"}</span></h3>
        {isMedia && MediaBox(selected, "shot")}
        {txt("描述这个镜头", selected.desc, (s) => set("desc", s), true, "画面里有什么、怎么动、要表达什么。比如：一条红色斜带从左下砸入，上面写着问题；背景是纸色。")}
        {num("时长（秒）", selected.dur, (n) => set("dur", Math.max(1 / film.fps, n)), 0.1, 0.1)}
        {!isMedia && <ShotMotions key={selected.id} value={selected.motions || []} done={!todo} onChange={(v) => change((f) => { const s = f.shots.find((x: any) => x.id === sel!.id); if (v.length) s.motions = v; else delete s.motions; })}
          onRedo={() => addNote(`按选的动效（${(selected.motions || []).join("、") || "全片动效"}）重做这个镜头的运动：读动效 md、看参考视频，保留现在的风格和文字`)} />}
        <div className="row"><button onClick={() => moveShot(-1)}>← 前移</button><button onClick={() => moveShot(1)}>后移 →</button></div>
        {!todo && !isMedia && (<>
          <label className="f"><span>场景代码</span><select value={selected.scene} onChange={(e) => set("scene", e.target.value, false)}>{[selected.scene, ...scenes.filter((s) => s !== selected.scene)].map((s) => <option key={s}>{s}</option>)}</select></label>
          {Object.keys(selected.props || {}).length ? <h4>可直接改的文字 / 参数</h4> : null}
          {Object.entries(selected.props || {}).map(([k, v]) => typeof v === "number" ? <React.Fragment key={k}>{num(k, v as number, (n) => setProp(k, n), 1)}</React.Fragment> : typeof v === "string" ? <React.Fragment key={k}>{txt(k, v, (s) => setProp(k, s))}</React.Fragment> : null)}
          <p className="muted small">{cached[selected.id] ? "✓ 已缓存：导出时直接复用" : "● 改过：导出时会重渲这个镜头"}</p>
        </>)}
        {isMedia && <p className="muted small">想在素材上加字、加动画，就在描述里写清楚，再加一条批注交给 Claude：它会写一个场景，用 useAsset / &lt;Asset /&gt; 把这个素材叠进去。</p>}
        {todo && <p className="muted small">写好描述后，在下面加一条批注「做这个镜头」交给 Claude，或在「制作单」里整片交给 Claude。做好后这里会出现场景和可直接改的参数。</p>}
        {todo && scenes.length > 0 && <label className="f"><span>或者套用这支片已有的场景</span><select value="" onChange={(e) => e.target.value && change((f) => { const s = f.shots.find((x: any) => x.id === sel!.id); s.scene = e.target.value; s.status = "done"; })}><option value="">选择…</option>{scenes.map((s) => <option key={s}>{s}</option>)}</select></label>}
        {relatedList}{NoteBox()}
      </>);
    }
    if (sel.kind === "caption") return (<>
      <h3>字幕 {selected.id}</h3>
      {txt("文字", selected.text, (s) => set("text", s), true, "这一条要显示的话")}
      <div className="row">{num("开始", selected.t, (n) => set("t", Math.max(0, n)))}{num("时长", selected.dur, (n) => set("dur", Math.max(0.2, n)))}</div>
      {relatedList}{NoteBox()}
    </>);
    if (sel.kind === "sfx") return (<>
      <h3>音效 {selected.id}</h3>
      {selected.media?.id ? MediaBox(selected, "sfx") : null}
      {txt("描述想要的声音", selected.desc, (s) => set("desc", s), true, "比如：红带砸下来的那一下，要有重量感")}
      {!selected.media?.id && <label className="f"><span>音色</span><select value={selected.kind} onChange={(e) => set("kind", e.target.value, false)}><option value="">（待定：交给 Claude 选）</option>{SFX_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
      <div className="row">{num("时间", selected.t, (n) => set("t", Math.max(0, n)), 1 / 30)}{num("音量", selected.gain, (n) => set("gain", Math.max(0, n)))}</div>
      {relatedList}{NoteBox()}
    </>);
    if (sel.kind === "bgm") return (<>
      <h3>BGM {selected.id}</h3>
      {selected.media?.id ? MediaBox(selected, "bgm") : null}
      {txt("描述想要的音乐", selected.desc, (s) => set("desc", s), true, "比如：开场安静、慢慢起来，到第 40 秒最满")}
      {!selected.media?.id && <label className="f"><span>情绪</span><select value={selected.mood} onChange={(e) => set("mood", e.target.value, false)}><option value="">（待定：交给 Claude 选）</option>{MOODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
      <div className="row">{num("开始", selected.t, (n) => set("t", Math.max(0, n)))}{num("时长", selected.dur, (n) => set("dur", Math.max(0.5, n)))}</div>
      {num("音量", selected.gain, (n) => set("gain", Math.max(0, n)))}
      {relatedList}{NoteBox()}
    </>);
    // 批注
    const tg = selected.target;
    const isRange = tg?.kind === "range";
    const tgItem = tg && !isRange ? listOf(film, tg.kind).find((x: any) => x.id === tg.id) : null;
    const st = nst(selected);
    return (<>
      <h3>{isRange ? "段落批注" : "批注"} {selected.id} <span className={"pill " + st}>{({ open: "待处理", queued: "Claude 处理中", done: "已处理" } as any)[st]}</span></h3>
      {isRange ? (<>
        <div className="muted small">这一段里的画面、字幕、音效、BGM 都可以改，段外不动。也可以在时间线的批注轨上拖动、拉长。</div>
        <div className="row">{num("从（秒）", selected.t, (n) => set("t", Math.max(0, Math.min(n, (selected.t1 ?? n + 1) - 0.1))), 0.1)}{num("到（秒）", selected.t1, (n) => set("t1", Math.min(duration, Math.max(n, selected.t + 0.1))), 0.1)}</div>
      </>) : <div className="muted small">锚定：{tg ? <a onClick={() => setSel({ kind: tg.kind as any, id: tg.id! })}>{({ shot: "镜头", caption: "字幕", sfx: "音效", bgm: "BGM" } as any)[tg.kind]} {tg.id}{tgItem ? "" : "（已删除）"}</a> : "无"} · {fmt(selected.t)}</div>}
      {txt("想怎么改", selected.text, (s) => set("text", s), true, isRange ? "比如：这几秒节奏太慢，整段重做，换成数字飞入的效果" : "")}
      <label className="f"><span>改动范围</span><select value={selected.scope || "any"} onChange={(e) => set("scope", e.target.value, false)}><option value="any">不限</option><option value="visual">只改画面</option><option value="audio">只改声音</option><option value="text">只改文字</option></select></label>
      {selected.reply && <div className="reply">Claude：{selected.reply}</div>}
      <div className="row">
        {st === "done" ? <button onClick={() => change((f) => { const n = f.notes.find((x: any) => x.id === sel!.id); n.status = "open"; n.done = false; })}>不满意，重新打开</button>
          : <button onClick={() => change((f) => { const n = f.notes.find((x: any) => x.id === sel!.id); n.status = "done"; })}>标为已处理</button>}
        <button className="primary" disabled={busy || !selected.text?.trim()} onClick={() => runAgent("tasks")}>交给 Claude</button>
      </div>
    </>);
  };

  const setWorker = (w: any) => { const n = { ...worker, ...w }; setWorkerS(n); api("/api/prefs", { worker: n }).catch(() => {}); };
  // 谁来改：Claude Desktop（你正在对话的那个，用它当前的模型）或后台 Claude Code（可选模型、强度）
  const WorkerPicker = () => (
    <div className="worker">
      <div className="seg">
        <button className={worker.via === "desktop" ? "on" : ""} onClick={() => setWorker({ via: "desktop" })}>Claude Desktop<i className={"dot " + (desk ? "on" : "")} title={desk ? "已连接，正在等任务" : "未连接"} /></button>
        <button className={worker.via === "background" ? "on" : ""} onClick={() => setWorker({ via: "background" })}>后台 Claude Code</button>
      </div>
      {worker.via === "desktop" && <DesktopConnect online={desk} />}
      {worker.via === "desktop" ? (
        <div className="muted small">{desk
          ? "已连接：点「交给 Claude」后，你在 Desktop 里正在对话的 Claude 会接手，用它当前的模型和强度，你能在对话里看着它做。"
          : <>未连接。在 Claude Desktop 的对话里说一句<b className="cmd" onClick={() => navigator.clipboard?.writeText("连接 Video Studio")}>「连接 Video Studio」</b>（点击复制），它会开始等编辑器派活。也可以先点「交给 Claude」，任务会排队等它来接。</>}</div>
      ) : (
        <div className="row">
          <label className="f"><span>模型</span><select value={worker.model} onChange={(e) => setWorker({ model: e.target.value })}><option value="">默认</option><option value="opus">Opus（最强）</option><option value="sonnet">Sonnet（快、省）</option><option value="haiku">Haiku（最快）</option></select></label>
          <label className="f"><span>强度</span><select value={worker.effort} onChange={(e) => setWorker({ effort: e.target.value })}><option value="">默认</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option><option value="xhigh">很高</option><option value="max">最高</option></select></label>
        </div>
      )}
    </div>
  );

  // Claude 进度条：右侧面板顶部常驻，任何页都能看到
  const AgentBar = () => !agent || agent.film !== id ? null : (
    <div className={"agentbar " + agent.status}>
      <div className="agent-h">
        <b>{agent.via === "desktop" ? "Claude Desktop · " : ""}{agent.kind === "brief" ? "按制作单制作" : "局部修改"}</b>
        <span className="muted small">{agent.status === "running" || agent.status === "building" ? `${agent.total ? `批注 ${agent.done}/${agent.total} · ` : ""}${agent.steps || 0} 步 · ${Math.round((Date.now() - (agent.startedAt || Date.now())) / 1000)} 秒` : agent.status === "done" ? `完成${agent.total ? ` · 批注 ${agent.done}/${agent.total}` : ""}${agent.cost ? ` · $${agent.cost.toFixed(2)}` : ""}` : agent.status === "cancelled" ? "已取消" : "失败"}</span>
        <span className="grow" />
        {agent.status === "running" ? <button onClick={() => api("/api/claude/cancel", {})}>取消</button> : agent.status === "building" ? null : <button className="ghost" onClick={() => setAgent(null)}>✕</button>}
      </div>
      <div className="bar"><i style={{ width: `${Math.round((agent.progress || 0) * 100)}%` }} /></div>
      <div className="agent-step">{agent.error ? <span className="error">{agent.error}</span> : agent.status === "running" || agent.status === "building" ? agent.phase : (agent.summary || "").slice(0, 200)}</div>
    </div>
  );

  const notes: Note[] = film.notes || [];
  const openN = notes.filter((n) => nst(n) === "open" && n.text?.trim()).length;
  const todoShots = film.shots.filter((s: any) => !s.scene && !s.media?.id).length;
  const b = film.brief || {};
  const cachedCount = film.shots.filter((s: any) => cached[s.id]).length;
  const TABS: [Tab, string][] = [["inspect", "检查器"], ["notes", `批注${openN ? " " + openN : ""}`], ["brief", "制作单"], ["style", `风格${film.styles?.length ? " " + film.styles.length : ""}`], ["motion", `动效${film.motions?.length ? " " + film.motions.length : ""}`], ["skill", `Skill${film.skills?.length ? " " + film.skills.length : ""}`], ["export", "导出"]];

  return (
    <div className="app">
      <header>
        <button className="ghost" onClick={async () => { if (!saved) await saveNow(); home(); }} title="回主页">‹ 主页</button>
        <img className="logo-i" src="/assets/icon.png" />
        <input className="title-in" value={film.title} onChange={(e) => change((f) => { f.title = e.target.value; }, "title")} />
        <span className="muted small">{film.width}×{film.height} · {film.fps}fps</span>
        <span className="sep" />
        <button onClick={undo} disabled={!hist.current.past.length}>↶</button>
        <button onClick={redo} disabled={!hist.current.future.length}>↷</button>
        <span className="muted small">{saved ? "已保存" : "保存中…"}</span>
        <span className="msg">{msg}</span>
        <span className="grow" />
        {todoShots > 0 && <span className="pill todo">{todoShots} 个镜头待制作</span>}
        <button onClick={() => setTab("brief")}>制作单</button>
        <button className="primary" onClick={() => setTab("export")}>导出</button>
      </header>
      <main>
        <MediaPanel film={id} assets={assets} reload={reloadAssets} say={say} onUse={(a, as) => useAsset(a, as)} locked={busy} />
        <section className="viewer">
          <div className="stage">
            {liveErr && <div className="live-err"><b>场景代码有错误，预览停在上一个能运行的版本</b><pre>{liveErr}</pre></div>}
            {busy && <div className="live-badge">● 实时：Claude 改到哪，这里就显示到哪</div>}
            {film.shots.length ? (
              <Player key={liveV} ref={player} component={FilmComp as any} inputProps={inputProps} durationInFrames={filmFrames(film)} fps={film.fps} compositionWidth={film.width} compositionHeight={film.height}
                style={{ width: "100%", height: "100%" }} acknowledgeRemotionLicense clickToPlay={false} />
            ) : (
              <div className="stage-empty">
                <h2>空白草稿</h2>
                <p>从这里开始：</p>
                <div className="row"><button className="primary" onClick={() => add("shot")}>＋ 描述第一个镜头</button><button onClick={() => setTab("brief")}>填写制作单，整片交给 Claude</button></div>
              </div>
            )}
          </div>
          <div className="transport">
            <button onClick={() => seek(0)} disabled={!film.shots.length}>⏮</button>
            <button onClick={() => player.current?.seekTo(Math.max(0, Math.round((time - 1 / film.fps) * film.fps)))} disabled={!film.shots.length}>◀</button>
            <button className="play" onClick={play} disabled={!film.shots.length}>{playing ? "⏸" : "▶"}</button>
            <button onClick={() => player.current?.seekTo(Math.round((time + 1 / film.fps) * film.fps))} disabled={!film.shots.length}>▶|</button>
            <span className="tc">{fmt(time)} / {fmt(film.shots.length ? duration : 0)}</span>
            <span className="muted small">{hasSound(film) ? (audioDirty ? "声音有改动 · 播放时更新" : "声音已同步") : ""}</span>
            <span className="grow" />
            <div className="adders"><button onClick={() => add("shot")}>＋镜头</button><button onClick={() => add("caption")}>＋字幕</button><button onClick={() => add("sfx")}>＋音效</button><button onClick={() => add("bgm")}>＋BGM</button><button className="note-add" onClick={addRangeNote} disabled={!film.shots.length} title="从播放头开始框一段时间，整段修改">＋批注</button></div>
            <button onClick={remove} disabled={!sel}>删除</button>
            <span className="sep" />
            <button onClick={() => setPps(Math.max(12, pps / 1.4))}>－</button><button onClick={() => setPps(Math.min(400, pps * 1.4))}>＋</button>
          </div>
        </section>
        <aside>
          <nav>{TABS.map(([k, n]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{n}</button>)}</nav>
          <div className="panel">
            {AgentBar()}
            {tab === "inspect" && Inspector()}

            {tab === "notes" && (<>
              <h3>批注</h3>
              <p className="muted small">两种批注：选中一个元素后在下面写，只改这个元素；或者点播放条上的「＋批注」框一段时间，整段修改。点「交给 Claude」后，由下面选的 Claude 直接修改，上方显示进度，预览实时更新。</p>
              {NoteBox()}
              <div className="note-list">
                {!notes.length && <div className="muted">还没有批注。</div>}
                {[...notes].sort((a, b) => a.t - b.t).map((n) => {
                  const st = nst(n);
                  return (
                    <div key={n.id} className={"note-row " + st + (sel?.kind === "note" && sel.id === n.id ? " sel" : "")} onClick={() => { setSel({ kind: "note", id: n.id }); seek(n.t); }}>
                      <div className="note-h"><b>{st === "done" ? "✓" : st === "queued" ? "⧗" : "✎"}</b> <span className="tcs">{fmt(n.t)}{n.t1 != null ? "–" + fmt(n.t1) : ""}</span> <span className="muted small">{n.target?.kind === "range" ? "段落" : n.target ? `${({ shot: "镜头", caption: "字幕", sfx: "音效", bgm: "BGM" } as any)[n.target.kind]} ${n.target.id}` : ""}</span></div>
                      <div>{n.text || <span className="muted">（还没写要怎么改）</span>}</div>
                      {n.reply && <div className="muted small">↳ {n.reply}</div>}
                    </div>
                  );
                })}
              </div>
              {WorkerPicker()}
              <button className="primary wide" disabled={!openN || busy} onClick={() => runAgent("tasks")}>{busy ? "Claude 正在修改…" : `交给 Claude（${openN} 条待处理）`}</button>
            </>)}

            {tab === "brief" && (<>
              <h3>制作单</h3>
              <p className="muted small">整片需求。第一次制作或大改时用：填好后点「交给 Claude 制作」，由下面选的 Claude 按这份需求做整片。只改局部时用「批注」。</p>
              {txt("主题 / 讲什么", b.topic, (s) => setBrief("topic", s), true, "这支片要讲清楚什么？观众看完记住哪一句？")}
              <div className="row">{num("目标时长（秒）", b.duration, (n) => setBrief("duration", n), 1, 1)}<label className="f"><span>节奏</span><select value={b.pace || "medium"} onChange={(e) => setBrief("pace", e.target.value)}><option value="slow">舒缓</option><option value="medium">适中</option><option value="fast">快节奏</option></select></label></div>
              <div className="row">
                <label className="f"><span>比例</span><select value={b.ratio || "16:9"} onChange={(e) => setBrief("ratio", e.target.value)}>{RATIOS.map((r) => <option key={r}>{r}</option>)}</select></label>
                <label className="f"><span>分辨率</span><select value={b.resolution || "1080p"} onChange={(e) => setBrief("resolution", e.target.value)}>{RESOLUTIONS.map((r) => <option key={r}>{r}</option>)}</select></label>
                <label className="f"><span>帧率</span><select value={b.fps || film.fps} onChange={(e) => setBrief("fps", +e.target.value)}>{FPS.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
              </div>
              <p className="muted small">改比例、分辨率或帧率会改变画布，所有镜头都要重渲。</p>
              <div className="row">{txt("受众", b.audience, (s) => setBrief("audience", s), false, "比如：没有数学背景的普通人")}{txt("发布平台", b.platform, (s) => setBrief("platform", s), false, "B站 / 抖音 / YouTube…")}</div>
              <div className="row">
                <label className="f"><span>语言</span><select value={b.language || "zh"} onChange={(e) => setBrief("language", e.target.value)}><option value="zh">中文</option><option value="en">英文</option><option value="bi">中英双语</option></select></label>
                <label className="f"><span>旁白</span><select value={b.narration || "none"} onChange={(e) => setBrief("narration", e.target.value)}><option value="none">无旁白</option><option value="tts">TTS</option><option value="user">我自己录</option></select></label>
                <label className="f"><span>字幕</span><select value={b.subtitles || "bottom"} onChange={(e) => setBrief("subtitles", e.target.value)}><option value="bottom">底部说明条</option><option value="kinetic">画面内动态字</option><option value="none">无</option></select></label>
              </div>
              <div className="row">
                <label className="f"><span>BGM</span><select value={b.music || "synth"} onChange={(e) => setBrief("music", e.target.value)}><option value="synth">代码合成</option><option value="file">我提供文件</option><option value="none">无</option></select></label>
                <label className="f"><span>音效</span><select value={b.sfx || "synth"} onChange={(e) => setBrief("sfx", e.target.value)}><option value="synth">代码合成，卡点</option><option value="file">我提供文件</option><option value="none">无</option></select></label>
              </div>
              {txt("补充要求", b.extra, (s) => setBrief("extra", s), true, "参考片、一定要有的镜头、不要出现的东西…")}
              <div className="muted small">风格：{(film.styles || []).join("、") || "未选"} · Skill：{(film.skills || []).join("、") || "未选"}（在「风格」「Skill」页改）· 镜头：{film.shots.length} 个，{todoShots} 个待制作</div>
              {WorkerPicker()}
              <button className="primary wide" disabled={busy} onClick={() => runAgent("brief")}>{busy ? "Claude 正在制作…" : "交给 Claude 制作"}</button>
            </>)}

            {tab === "style" && (<>
              <h3>风格</h3>
              <p className="muted small">这支片用的风格，可多选，先选的优先。</p>
              <StylePicker value={film.styles || []} onChange={(v) => change((f) => { f.styles = v; })} />
            </>)}
            {tab === "motion" && (<>
              <h3>动效</h3>
              <p className="muted small">全片用的动效（可多选，先选的优先）。风格决定长什么样，动效决定怎么动。某个镜头想单独换，在检查器里给它选。</p>
              <details className="sug-box"><summary>按口播稿推荐</summary><MotionSuggest film={id} value={film.motions || []} onChange={(v) => change((f) => { f.motions = v; })} /></details>
              <MotionPicker value={film.motions || []} onChange={(v) => change((f) => { f.motions = v; })} manage />
            </>)}
            {tab === "skill" && (<>
              <h3>Skill</h3>
              <p className="muted small">Claude 做这支片时会调用的 skill。</p>
              <SkillPicker value={film.skills || []} onChange={(v) => change((f) => { f.skills = v; })} />
            </>)}

            {tab === "export" && (<>
              <h3>导出</h3>
              <p className="muted small">只重渲改过的镜头（带 ● 的），其余从缓存拼接。待制作的镜头（✎）会导出成描述卡片。</p>
              <div className="shotlist">{film.shots.map((s: any) => <div key={s.id} className={!s.scene && !s.media?.id ? "todo" : cached[s.id] ? "ok" : "dirty"}>{!s.scene && !s.media?.id ? "✎" : cached[s.id] ? "✓" : "●"} {s.id} · {s.scene || (s.media?.id ? "素材 " + (assetOf(s.media.id)?.name || s.media.id) : "待制作")} · {s.dur}s</div>)}</div>
              <div className="muted small">缓存 {cachedCount}/{film.shots.length} · {film.width}×{film.height} · {film.fps} fps</div>
              <div className="exportdir">
                <div className="muted small">保存位置</div>
                <div className="row">
                  <input value={film.exportDir || ""} placeholder="默认：工程里的 out/ 文件夹" onChange={(e) => change((f) => { f.exportDir = e.target.value.trim() || undefined; }, "exportDir")} spellCheck={false} />
                  <button onClick={pickExportDir} disabled={job?.status === "running"}>选择…</button>
                  {film.exportDir && <button title="改回默认位置" onClick={() => change((f) => { delete f.exportDir; })}>✕</button>}
                </div>
                <div className="muted small">{film.exportDir ? "导出后另存一份到这里，文件名是片名 + 时间；工程里的 out/ 也会留一份" : "只保存在工程的 out/ 里"}</div>
              </div>
              <button className="primary wide" onClick={startExport} disabled={job?.status === "running" || !film.shots.length}>{job?.status === "running" ? "导出中…" : "导出视频"}</button>
              {job && job.film === id && (<div className="job">
                <div className="bar"><i style={{ width: `${Math.round((job.progress || 0) * 100)}%` }} /></div>
                <div>{job.phase} · {Math.round((job.progress || 0) * 100)}%</div>
                {job.status === "running" && <button onClick={() => api("/api/job/cancel", {})}>取消</button>}
                {job.error && <div className="error">{job.error}</div>}
                {job.result && <div>✓ 用时 {job.result.seconds.toFixed(1)} 秒 · 重渲 {job.result.rendered.length} 个 · 复用 {job.result.reused.length} 个<br /><a href={job.result.url} target="_blank">打开成片</a> <span className="muted small">{job.result.file}</span>
                  {job.result.saved && <div className="small">已保存到 <span className="mono">{job.result.saved}</span> <button className="link" onClick={() => reveal(job.result.saved)}>在文件夹中显示</button></div>}</div>}
                <pre>{(job.log || []).join("\n")}</pre>
              </div>)}
            </>)}
          </div>
        </aside>
      </main>
      <Timeline film={film} filmId={id} duration={duration} time={time} pps={pps} sel={sel} cached={cached} wave={wave} assets={assets}
        onDropAsset={(aid, kind, t) => {
          const a = assets.find((x) => x.id === aid); if (!a) return;
          if (busy) return say("Claude 正在修改这支片，等它改完再编辑");
          if (a.kind === "text") return say("文字稿不上时间线：在制作单或批注里提到它，Claude 会读");
          if (kind === "shot" && a.kind === "audio") return say("音频要拖到 BGM 或音效轨");
          if (kind !== "shot" && a.kind === "image") return say("图片要拖到画面轨");
          if (kind !== "shot" && a.kind === "video" && !a.hasAudio) return say("这个视频没有声音");
          useAsset(a, kind, t);
        }}
        onSeek={seek} onSelect={(s) => { setSel(s); if (s && tab !== "notes") setTab("inspect"); }} onChange={change} />
    </div>
  );
};

/** 「连接 Claude Desktop」按钮：用 claude:// 深链打开 Desktop 的 Code 页并预填「连接 Video Studio」，
 *  然后看 /api/desktop 的心跳，Claude 开始等任务就显示「已连接」。 */
const DesktopConnect: React.FC<{ online: boolean }> = ({ online }) => {
  const [state, setState] = useState<"idle" | "waiting" | "timeout">("idle");
  const [since, setSince] = useState(0);
  useEffect(() => { if (online) setState("idle"); }, [online]);
  useEffect(() => {
    if (state !== "waiting") return;
    const tm = setTimeout(() => setState("timeout"), 120000);
    return () => clearTimeout(tm);
  }, [state, since]);
  const connect = async () => {
    try {
      const { url } = await fetch("/api/desktop/link").then((r) => r.json());
      navigator.clipboard?.writeText("连接 Video Studio").catch(() => {});
      window.location.href = url;
      setSince(Date.now()); setState("waiting");
    } catch { setState("timeout"); }
  };
  return (
    <div className={"desk-connect" + (online ? " ok" : "")}>
      {online
        ? <span className="desk-ok"><i className="dot on" />已连接 Claude Desktop</span>
        : <button className="primary" onClick={connect} disabled={state === "waiting"}>{state === "waiting" ? "等待 Claude 接入…" : "连接 Claude Desktop"}</button>}
      {!online && state === "waiting" && <span className="muted small">已打开 Claude Desktop，并预填了「连接 Video Studio」。确认工程文件夹后按回车发送，接上后这里会变成「已连接」。</span>}
      {!online && state === "timeout" && <span className="muted small">还没连上。如果 Desktop 没弹出来，手动打开它，在 Code 里发送「连接 Video Studio」（已复制到剪贴板）。<a onClick={connect}>重试</a></span>}
    </div>
  );
};
