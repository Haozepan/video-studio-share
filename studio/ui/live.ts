// 实时预览（编辑器端）：服务器把这支片的场景单独打包成 /live/<id>.js，
// 这里加载它，把新组件换进 SceneRegistry[id]，播放器下一帧就用上新代码。
// 场景包里的 react / remotion / src/Film / src/lib 都指向编辑器自己这一份（window.__VS.mods），
// 所以 useShot()、useFilm() 拿到的还是同一个 context。
import * as React from "react";
import * as JSX from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as Remotion from "remotion";
import * as FilmMod from "../../src/Film";
import * as Anim from "../../src/lib/anim";
import { SceneRegistry } from "../../src/registry";

(window as any).__VS = { mods: { react: React, "react/jsx-runtime": JSX, "react-dom": ReactDOM, remotion: Remotion, "src/Film": FilmMod, "src/lib/anim": Anim } };

export function loadLive(id: string, url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = url;
    el.onload = () => {
      el.remove();
      const fresh = (window as any).__VS_SCENES?.[id] || {};
      const reg = (SceneRegistry as any)[id] || ((SceneRegistry as any)[id] = {});
      for (const k of Object.keys(reg)) if (!(k in fresh)) delete reg[k];
      Object.assign(reg, fresh);
      resolve(Object.keys(fresh).length);
    };
    el.onerror = () => { el.remove(); reject(new Error("加载场景失败")); };
    document.head.appendChild(el);
  });
}
