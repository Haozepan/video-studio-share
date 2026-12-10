/* 前端共用：请求封装、格式化、常量 */
export const api = async (url: string, data?: any) => {
  const r = await fetch(url, data === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const fmt = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(2).padStart(5, "0")}`;
export const fmtShort = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export const fmtSize = (b: number) => (b > 1e6 ? (b / 1e6).toFixed(1) + "M" : b > 1e3 ? (b / 1e3).toFixed(0) + "K" : b + "B");
export const fmtDate = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}月${d.getDate()}日`; };
export const uid = (p: string, list: any[]) => { let i = list.length + 1; while (list.some((x) => x.id === `${p}${i}`)) i++; return `${p}${i}`; };

export const RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;
export const RESOLUTIONS = ["720p", "1080p", "1440p", "4K"] as const;
export const FPS = [24, 25, 30, 50, 60] as const;
export const SFX_KINDS: [string, string][] = [["boom", "低频重击"], ["slam", "砸入"], ["whoosh", "嗖（转场）"], ["tick", "嘀嗒"], ["glass", "玻璃音"], ["click", "点击"], ["rise", "上升扫频"], ["sz", "守拙动作音（click/type/select/whoosh）"]];
export const MOODS: [string, string][] = [["pulse", "律动（八分音型）"], ["resolve", "收束（长和弦）"], ["drone", "铺底（低音长持续）"]];
export const label = (pairs: [string, string][], v: string) => pairs.find((p) => p[0] === v)?.[1] || v;

export type Note = { id: string; t: number; t1?: number; text: string; target?: { kind: "shot" | "caption" | "sfx" | "bgm" | "range"; id?: string }; scope?: string; status?: "open" | "queued" | "done"; reply?: string; createdAt?: string; done?: boolean };
export const noteStatus = (n: Note) => n.status || (n.done ? "done" : "open");

/* 素材库 */
export type MediaAsset = {
  id: string; kind: "image" | "video" | "audio" | "text"; name: string; file: string; size: number; note?: string; addedAt?: string;
  width?: number; height?: number; duration?: number; fps?: number; codec?: string; hasAudio?: boolean;
  thumb?: string; proxy?: string; textFile?: string; chars?: number; preview?: string; subtitle?: boolean; used?: string[]; duplicate?: boolean;
};
export const MEDIA_KINDS: [MediaAsset["kind"], string][] = [["video", "视频"], ["image", "图片"], ["audio", "音频"], ["text", "文字稿"]];
export const mediaUrl = (film: string, rel?: string) => (rel ? `/media/${film}/${rel.split("/").map(encodeURIComponent).join("/")}` : "");
/** 预览用的地址：浏览器放不了的视频用转好的预览版 */
export const previewUrl = (film: string, a: MediaAsset) => mediaUrl(film, a.proxy && a.proxy.startsWith(".thumbs/") ? a.proxy : a.file);
/** 给播放器的素材表（不含文字稿） */
export const playerAssets = (film: string, list: MediaAsset[]) => Object.fromEntries(list.filter((a) => a.kind !== "text").map((a) => [a.id, { ...a, url: previewUrl(film, a) }]));
/** 上传一个文件（带进度） */
export function uploadFile(film: string, file: File, onProgress?: (p: number) => void): Promise<MediaAsset> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/media/${film}/upload?name=${encodeURIComponent(file.name)}`);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => { let j: any = {}; try { j = JSON.parse(x.responseText); } catch {} x.status < 300 ? resolve(j) : reject(new Error(j.error || x.statusText)); };
    x.onerror = () => reject(new Error("上传失败"));
    x.send(file);
  });
}
export const fmtDur = (t?: number) => (t == null ? "" : t < 60 ? `${t.toFixed(t < 10 ? 1 : 0)}s` : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`);
