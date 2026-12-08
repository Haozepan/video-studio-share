import React from "react";
import { AbsoluteFill } from "remotion";
import { useFilm, useShot } from "../../../src/Film";
import { eOut5, seg } from "../../../src/lib/anim";

/** 两根对比条。props: label, a, b, unit */
export const Bars: React.FC = () => {
  const { t, p } = useShot();
  const C = useFilm().palette;
  const max = Math.max(Number(p.a), Number(p.b), 1);
  const ka = eOut5(seg(t, 0.8, 2.0)), kb = eOut5(seg(t, 2.3, 3.0));
  const bar = (v: number, k: number, y: number, color: string, label: string) => (
    <div style={{ position: "absolute", left: 160, top: y }}>
      <div style={{ fontFamily: '"Noto Sans SC"', fontWeight: 500, fontSize: 34, color: C.paper, opacity: 0.8 }}>{label}</div>
      <div style={{ marginTop: 14, height: 90, width: ((1400 * v) / max) * k, background: color }} />
      <div style={{ fontFamily: '"Inter"', fontWeight: 800, fontSize: 64, color, marginTop: 10, fontVariantNumeric: "tabular-nums" }}>{Math.round(v * k)} {p.unit}</div>
    </div>
  );
  return (
    <AbsoluteFill style={{ background: C.ink }}>
      <div style={{ position: "absolute", left: 160, top: 110, fontFamily: '"Noto Serif SC"', fontWeight: 700, fontSize: 56, color: C.paper }}>{p.label}</div>
      {bar(Number(p.a), ka, 260, C.paper, "整片重渲")}
      {bar(Number(p.b), kb, 560, C.amber, "只渲改动的镜头")}
    </AbsoluteFill>
  );
};
