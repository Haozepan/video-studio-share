// 自动生成：studio/lib/films.mjs 的 writeRegistry()。不要手改。
// 每支片的场景在 films/<id>/scenes/<场景名>.tsx，导出同名组件（或 default）。
import React from "react";
import * as S0 from "../films/sample/scenes/Bars";
import * as S1 from "../films/sample/scenes/Title";

const pick = (m: any, name: string): React.FC => m[name] || m.default || (() => null);

export const SceneRegistry: Record<string, Record<string, React.FC>> = {
  "sample": {
    "Bars": pick(S0, "Bars"),
    "Title": pick(S1, "Title"),
  },
};
