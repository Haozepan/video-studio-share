import React from "react";
import { AbsoluteFill } from "remotion";
import { useFilm, useShot } from "../../../src/Film";
import { eOut5, seg } from "../../../src/lib/anim";

/** 标题镜头：−18° 红带砸入 + 小标签 + 大标题 + 副标题。props: kicker, title, sub */
export const Title: React.FC = () => {
  const { t, p, dur } = useShot();
  const C = useFilm().palette;
  const k = eOut5(seg(t, 0.1, 0.5)), out = seg(t, dur - 0.3, dur);
  return (
    <AbsoluteFill style={{ background: C.ink, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: -300, top: 620, width: 2600, height: 200, background: C.red, transform: `rotate(-18deg) translateX(${((1 - k) * -1600).toFixed(1)}px)` }} />
      <div style={{ position: "absolute", left: 160, top: 260, opacity: 1 - out }}>
        <div style={{ fontFamily: '"JetBrains Mono"', fontWeight: 700, fontSize: 28, color: C.amber, letterSpacing: "0.3em", opacity: seg(t, 0.2, 0.6) }}>{p.kicker}</div>
        <div style={{ fontFamily: '"Noto Sans SC"', fontWeight: 900, fontSize: 180, color: C.paper, lineHeight: 1.1, marginTop: 20, transform: `translateY(${((1 - eOut5(seg(t, 0.5, 0.9))) * -120).toFixed(1)}px)`, opacity: t > 0.5 ? 1 : 0 }}>{p.title}</div>
        <div style={{ fontFamily: '"Noto Serif SC"', fontWeight: 700, fontSize: 52, color: C.paper, opacity: seg(t, 1.0, 1.4) * 0.8, marginTop: 20 }}>{p.sub}</div>
      </div>
    </AbsoluteFill>
  );
};
