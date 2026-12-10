import React, { useRef } from "react";
import { label, MediaAsset, mediaUrl, MOODS, noteStatus, SFX_KINDS } from "./api";
import { DRAG_TYPE } from "./Media";

/* 剪映式分轨时间线：画面（镜头）/ 字幕 / 音效 / BGM / 批注 五条轨。
   · 镜头块：拖右边缘改时长（后面的镜头顺延）；没做的镜头是虚线框，显示描述
   · 字幕、音效、BGM、批注块：拖动改时间；字幕、BGM 拖右边缘改长度
   · 点击块选中，右侧检查器编辑；批注块会连线到它锚定的元素
   · 镜头左上角：✓ 已缓存 / ● 导出时会重渲 / ✎ 待制作 */

export type Sel = { kind: "shot" | "caption" | "sfx" | "bgm" | "note"; id: string } | null;
const TRACKS = [
  { kind: "shot", name: "画面", color: "#5b8def" },
  { kind: "caption", name: "字幕", color: "#e6d3a3" },
  { kind: "sfx", name: "音效", color: "#e7a64a" },
  { kind: "bgm", name: "BGM", color: "#b48cf0" },
  { kind: "note", name: "批注", color: "#e5484d" },
] as const;
const listOf = (f: any, k: string) => (k === "shot" ? f.shots : k === "caption" ? f.captions : k === "sfx" ? f.sfx : k === "bgm" ? f.bgm : (f.notes ||= []));

export const Timeline: React.FC<{
  film: any; filmId?: string; duration: number; time: number; pps: number; sel: Sel; cached: Record<string, boolean>; wave?: { bgm?: number[]; sfx?: number[] };
  assets?: MediaAsset[]; onDropAsset?: (assetId: string, kind: "shot" | "bgm" | "sfx", t: number) => void;
  onSeek: (t: number) => void; onSelect: (s: Sel) => void; onChange: (mut: (f: any) => void, merge?: string) => void;
}> = ({ film, filmId = "", duration, time, pps, sel, cached, wave, assets = [], onDropAsset, onSeek, onSelect, onChange }) => {
  const lane = useRef<HTMLDivElement>(null);
  const LABEL = 76, W = Math.max(800, (duration + 4) * pps);
  const [dropOn, setDropOn] = React.useState<string | null>(null);
  const tOfAny = (clientX: number) => { const r = lane.current!.getBoundingClientRect(); return Math.max(0, (clientX - r.left - LABEL + lane.current!.scrollLeft) / pps); };
  const assetOf = (mid?: string) => assets.find((a) => a.id === mid);
  const tOf = (clientX: number) => { const r = lane.current!.getBoundingClientRect(); return Math.max(0, Math.min(duration, (clientX - r.left - LABEL + lane.current!.scrollLeft) / pps)); };
  const snap = (t: number) => Math.round(t * film.fps) / film.fps;

  // 跟随播放头：只有播放头「本来在画面里、这一步跑出去了」才翻页。
  // 用户自己把视图滚开（播放头已经不在画面里）就不再拉回，直到点时间线或播放头重新进入画面。
  const prevX = useRef<number | null>(null);
  React.useEffect(() => {
    const el = lane.current; if (!el) return;
    const x = LABEL + time * pps, left = el.scrollLeft + LABEL, right = el.scrollLeft + el.clientWidth - 40;
    const px = prevX.current; prevX.current = x;
    const wasIn = px != null && px >= left && px <= right;
    if (wasIn && (x > right || x < left)) el.scrollLeft = Math.max(0, x - LABEL - 40);
  }, [time, pps]);

  const drag = (e: React.PointerEvent, kind: string, id: string, mode: "move" | "resize") => {
    e.stopPropagation(); e.preventDefault(); onSelect({ kind: kind as any, id });
    const x0 = e.clientX, key = `${kind}:${id}:${mode}:${Date.now()}`;
    const item = listOf(film, kind).find((x: any) => x.id === id), t0 = item.t ?? 0, d0 = item.t1 != null ? item.t1 - t0 : item.dur ?? 0;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dt = (ev.clientX - x0) / pps;
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      onChange((f) => {
        const it = listOf(f, kind).find((x: any) => x.id === id);
        if (it.t1 != null) { // 段落批注：拖动整体移动，拖右边缘改结束时间
          if (mode === "move") { it.t = Math.max(0, snap(t0 + dt)); it.t1 = +(it.t + d0).toFixed(3); }
          else it.t1 = Math.max(it.t + 0.1, snap(t0 + d0 + dt));
        } else if (mode === "move") it.t = Math.max(0, snap(t0 + dt));
        else it.dur = Math.max(1 / f.fps, snap(d0 + dt));
      }, key);
    };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  };

  let acc = 0;
  const shots = film.shots.map((s: any) => { const a = acc; acc += Math.round(s.dur * film.fps) / film.fps; return { ...s, t: a }; });
  const posOf = (k: string, id: string) => { const it = (k === "shot" ? shots : listOf(film, k)).find((x: any) => x.id === id); return it ? it.t : null; };
  const ticks = []; const step = pps > 160 ? 0.5 : pps > 60 ? 1 : pps > 25 ? 5 : 10;
  for (let t = 0; t <= duration + 4 + 1e-6; t += step) ticks.push(t);
  const Wave: React.FC<{ peaks?: number[]; color: string }> = ({ peaks, color }) => peaks ? (
    <svg className="wave" width={duration * pps} height={40} viewBox={`0 0 ${peaks.length} 40`} preserveAspectRatio="none">
      <path d={peaks.map((v, i) => `M${i} ${20 - v * 18}L${i} ${20 + v * 18}`).join("")} stroke={color} strokeOpacity={0.35} />
    </svg>
  ) : null;

  return (
    <div className="timeline" ref={lane} onPointerDown={(e) => {
      if ((e.target as HTMLElement).closest(".blk,.tlabel")) return;
      // 点在滚动条上：只滚动，不移动播放头
      const el = lane.current!, r = el.getBoundingClientRect();
      if (e.clientY - r.top >= el.clientTop + el.clientHeight || e.clientX - r.left >= el.clientLeft + el.clientWidth) return;
      onSeek(tOf(e.clientX)); onSelect(null); }}>
      <div className="ruler" style={{ width: W + LABEL }}>
        {ticks.map((t) => <span key={t} style={{ left: LABEL + t * pps }}>{t % 1 === 0 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : ""}</span>)}
        <span className="end" style={{ left: LABEL + duration * pps }} />
      </div>
      {TRACKS.map((tr) => {
        const items = tr.kind === "shot" ? shots : listOf(film, tr.kind);
        return (
          <div className={"track t-" + tr.kind + (dropOn === tr.kind ? " drop" : "")} key={tr.kind} style={{ width: W + LABEL }}
            onDragOver={(e) => { if (!onDropAsset || !e.dataTransfer.types.includes(DRAG_TYPE) || !["shot", "bgm", "sfx"].includes(tr.kind)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropOn(tr.kind); }}
            onDragLeave={() => setDropOn((d) => (d === tr.kind ? null : d))}
            onDrop={(e) => { const aid = e.dataTransfer.getData(DRAG_TYPE); setDropOn(null); if (!aid || !onDropAsset) return; e.preventDefault(); onDropAsset(aid, tr.kind as any, Math.round(tOfAny(e.clientX) * film.fps) / film.fps); }}>
            <div className="tlabel" style={{ borderColor: tr.color }}>{tr.name}<span className="cnt">{items.length || ""}</span></div>
            <div className="lane">
              {tr.kind === "bgm" && <Wave peaks={wave?.bgm} color={tr.color} />}
              {tr.kind === "sfx" && <Wave peaks={wave?.sfx} color={tr.color} />}
              {!items.length && <span className="lane-empty">{({ shot: "点「＋镜头」描述第一个镜头，或把素材拖到这里", bgm0: "", caption: "＋字幕", sfx: "＋音效", bgm: "＋BGM", note: "选中元素后在检查器里写批注，或点「＋批注」框一段时间" } as any)[tr.kind]}</span>}
              {items.map((it: any) => {
                const isSel = sel?.kind === tr.kind && sel.id === it.id;
                const range = tr.kind === "note" && it.t1 != null;
                const ma = it.media?.id ? assetOf(it.media.id) : undefined;
                const dur = tr.kind === "sfx" ? (it.media?.id ? it.dur || ma?.duration || 0.3 : 0.3) : range ? it.t1 - it.t : tr.kind === "note" ? 0.14 : it.dur;
                const todo = tr.kind === "shot" && !it.scene && !it.media?.id;
                const st = tr.kind === "note" ? noteStatus(it) : "";
                const mlbl = it.media?.id ? "▣ " + (ma?.name || it.media.id + "（已移出）") : "";
                const lbl = tr.kind === "shot" ? (!it.scene && mlbl ? mlbl : it.desc || "（未描述）") : tr.kind === "caption" ? it.text : tr.kind === "sfx" ? mlbl || label(SFX_KINDS, it.kind) : tr.kind === "bgm" ? mlbl || label(MOODS, it.mood) : (st === "done" ? "✓ " : st === "queued" ? "⧗ " : "✎ ") + it.text;
                const canMove = tr.kind !== "shot", canResize = tr.kind === "shot" || tr.kind === "caption" || tr.kind === "bgm" || range;
                return (
                  <div key={it.id} className={"blk " + tr.kind + (range ? " range" : "") + (isSel ? " sel" : "") + (todo ? " todo" : "") + (st ? " " + st : "")}
                    style={{ left: it.t * pps, width: Math.max(tr.kind === "note" ? 14 : 8, dur * pps), background: todo ? "transparent" : tr.color, borderColor: todo ? tr.color : undefined }}
                    title={lbl}
                    onPointerDown={(e) => canMove ? drag(e, tr.kind, it.id, "move") : (e.stopPropagation(), onSelect({ kind: tr.kind as any, id: it.id }))}>
                    {tr.kind === "shot" && <i className={todo ? "c todo" : cached[it.id] ? "c ok" : "c dirty"}>{todo ? "✎" : cached[it.id] ? "✓" : "●"}</i>}
                    {tr.kind === "shot" && <b className="sid">{it.id}</b>}
                    {tr.kind === "shot" && ma?.thumb && ma.kind !== "audio" ? <img className="bthumb" src={mediaUrl(filmId, ma.thumb)} draggable={false} /> : null}
                    {(tr.kind !== "note" || range) && <span>{lbl}</span>}
                    {canResize && <b className="h" onPointerDown={(e) => drag(e, tr.kind, it.id, "resize")} />}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {/* 选中的段落批注：整列高亮这段时间 */}
      {sel?.kind === "note" && (() => {
        const n = (film.notes || []).find((x: any) => x.id === sel.id);
        if (!n || n.t1 == null) return null;
        return <div className="range-band" style={{ left: LABEL + n.t * pps, width: (n.t1 - n.t) * pps }} />;
      })()}
      {/* 选中的批注：画一条竖线连到它锚定的元素 */}
      {sel?.kind === "note" && (() => {
        const n = (film.notes || []).find((x: any) => x.id === sel.id);
        if (!n?.target || n.target.kind === "range") return null;
        const t = posOf(n.target.kind, n.target.id);
        if (t == null) return null;
        return <div className="anchor-line" style={{ left: LABEL + Math.max(t, 0) * pps + 4 }} />;
      })()}
      <div className="playhead" style={{ left: LABEL + time * pps }} />
    </div>
  );
};
