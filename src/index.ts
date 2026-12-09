import React from "react";
import { Composition, registerRoot } from "remotion";
import { Film, FilmComp, filmFrames } from "./Film";

/* 渲染入口：只有一个 Composition「Film」，片子数据通过 inputProps 传进来。
   时长、帧率、尺寸由 calculateMetadata 按 film.json 算出。 */
const Root: React.FC = () =>
  React.createElement(Composition, {
    id: "Film",
    component: FilmComp as any,
    defaultProps: { film: { title: "", fps: 30, width: 1920, height: 1080, palette: {}, shots: [], captions: [], sfx: [], bgm: [] } as Film, filmId: "", audio: "", assets: {} },
    fps: 30, width: 1920, height: 1080, durationInFrames: 1,
    calculateMetadata: ({ props }: { props: { film: Film } }) => ({
      durationInFrames: filmFrames(props.film), fps: props.film.fps, width: props.film.width, height: props.film.height,
    }),
  } as any);

registerRoot(Root);
