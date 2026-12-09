import React, { useEffect, useRef, useState } from "react";
import { api, fmtDur, fmtSize, MEDIA_KINDS, MediaAsset, mediaUrl, previewUrl, uploadFile } from "./api";

/* 素材库面板（编辑器左侧，类似剪映的「素材」）。
   · 导入：点「＋ 导入」选文件，或把文件直接拖进来；支持视频、图片、音频、文字稿（txt / md / srt / docx…），也能直接粘贴一段文字稿
   · 文件会复制进 films/<id>/media/，原文件不动
   · 把素材拖到时间线：拖到「画面」轨变成一个镜头，拖到「BGM」「音效」轨就用这段声音
   · 每个素材可以写一句备注（这是什么、想怎么用），Claude 做片时会读 */

export const ACCEPT = "video/*,image/*,audio/*,.txt,.md,.srt,.vtt,.lrc,.ass,.docx,.json,.csv,.mkv,.flac,.m4a";
export const DRAG_TYPE = "application/x-vs-asset";

type Up = { name: string; p: number; error?: string };

export const MediaPanel: React.FC<{
  film: string; assets: MediaAsset[]; reload: () => Promise<void>; say: (s: string) => void;
  onUse: (a: MediaAsset, as: "shot" | "bgm" | "sfx") => void; locked: boolean;
}> = ({ film, assets, reload, say, onUse, locked }) => {
  const [kind, setKind] = useState<"all" | MediaAsset["kind"]>("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [ups, setUps] = useState<Up[]>([]);
  const [over, setOver] = useState(false);
  const [paste, setPaste] = useState<null | { name: string; text: string }>(null);
  const [fromPath, setFromPath] = useState<null | string>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (files: File[]) => {
    if (!files.length) return;
    const start = ups.length;
    setUps((u) => [...u, ...files.map((f) => ({ name: f.name, p: 0 }))]);
    let ok = 0, dup = 0;
    for (let i = 0; i < files.length; i++) {
      try {
        const a = await uploadFile(film, files[i], (p) => setUps((u) => u.map((x, j) => (j === start + i ? { ...x, p } : x))));
        a.duplicate ? dup++ : ok++; setSel(a.id);
      } catch (e: any) { setUps((u) => u.map((x, j) => (j === start + i ? { ...x, error: e.message } : x))); }
    }
    await reload();
    setUps((u) => u.filter((x) => x.error));
    say(`导入了 ${ok} 个素材${dup ? `，${dup} 个已经在素材库里` : ""}`);
  };
  const doPaste = async () => {
    if (!paste?.text.trim()) return;
    try { const a = await api(`/api/media/${film}/text`, { text: paste.text, name: paste.name || "文字稿" }); setPaste(null); await reload(); setSel(a.id); say("文字稿已加入素材库"); }
    catch (e: any) { say("⚠ " + e.message); }
  };
  const doPath = async () => {
    const paths = (fromPath || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!paths.length) return;
    const r = await api(`/api/media/${film}/import`, { paths }).catch((e) => ({ assets: [], errors: [e.message] }));
    await reload(); setFromPath(r.errors.length ? r.errors.join("\n") : null);
    say(`导入了 ${r.assets.length} 个素材${r.errors.length ? `，${r.errors.length} 个失败` : ""}`);
  };

  const shown = assets.filter((a) => (kind === "all" || a.kind === kind) && (!q || (a.name + " " + (a.note || "") + " " + (a.preview || "")).toLowerCase().includes(q.toLowerCase())));
  const cur = assets.find((a) => a.id === sel) || null;
  const count = (k: string) => assets.filter((a) => a.kind === k).length;

  return (
    <section className={"media" + (over ? " over" : "")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); upload(Array.from(e.dataTransfer.files)); }}>
      <div className="media-h">
        <b>素材</b><span className="muted small">{assets.length || ""}</span><span className="grow" />
        <button className="ghost small" title="粘贴一段文字稿" onClick={() => setPaste({ name: "", text: "" })}>✎ 文字稿</button>
        <button className="ghost small" title="从本机路径导入（大文件更快）" onClick={() => setFromPath("")}>路径</button>
      </div>
      <nav className="media-tabs">
        <button className={kind === "all" ? "on" : ""} onClick={() => setKind("all")}>全部</button>
        {MEDIA_KINDS.map(([k, n]) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{n}{count(k) ? <i>{count(k)}</i> : null}</button>)}
      </nav>
      {assets.length > 6 && <input className="media-q" placeholder="搜索名称、备注、文字稿内容" value={q} onChange={(e) => setQ(e.target.value)} />}
      <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { upload(Array.from(e.target.files || [])); e.target.value = ""; }} />

      <div className="media-grid">
        <button className="media-add" onClick={() => input.current?.click()}>
          <span className="plus">＋</span><span>导入</span><span className="muted small">视频、图片、音频、文字稿<br />也可以把文件拖进来</span>
        </button>
        {ups.map((u, i) => <div key={"u" + i} className={"media-card up" + (u.error ? " err" : "")} title={u.error || u.name}>
          <div className="mthumb">{u.error ? "⚠" : `${Math.round(u.p * 100)}%`}{!u.error && <div className="bar"><i style={{ width: `${u.p * 100}%` }} /></div>}</div>
          <div className="mname">{u.error ? u.error : u.name}</div>
          {u.error && <button className="ghost x" onClick={() => setUps((x) => x.filter((_, j) => j !== i))}>✕</button>}
        </div>)}
        {shown.map((a) => (
          <div key={a.id} className={"media-card k-" + a.kind + (sel === a.id ? " sel" : "")} draggable={a.kind !== "text"}
            onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, a.id); e.dataTransfer.setData("text/plain", a.id); e.dataTransfer.effectAllowed = "copy"; }}
            onClick={() => setSel(sel === a.id ? null : a.id)} title={a.name + (a.note ? "\n" + a.note : "")}>
            <div className="mthumb">
              {a.kind === "text" ? <div className="mtext">{a.preview || "（空）"}</div>
                : a.thumb ? <img src={mediaUrl(film, a.thumb)} loading="lazy" draggable={false} /> : <span className="muted">{({ video: "视频", image: "图片", audio: "♪" } as any)[a.kind]}</span>}
              {a.duration ? <em className="mdur">{fmtDur(a.duration)}</em> : a.kind === "text" ? <em className="mdur">{a.chars} 字</em> : null}
              {a.used?.length ? <em className="mused" title={"用在：" + a.used.join("、")}>已用</em> : null}
              {a.proxy === "pending" && <em className="mused warn">转码中</em>}
            </div>
            <div className="mname">{a.name}</div>
          </div>
        ))}
        {!assets.length && !ups.length && <div className="media-empty muted small">还没有素材。导入后，Claude 做片时可以直接用这些照片、视频、音乐和文字稿。</div>}
      </div>

      {cur && <MediaDetail film={film} a={cur} reload={reload} say={say} onUse={onUse} locked={locked} close={() => setSel(null)} />}

      {paste && <div className="modal-bg" onClick={() => setPaste(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>粘贴文字稿</h2>
        <label className="f"><span>名称</span><input value={paste.name} placeholder="比如：第一期口播稿" onChange={(e) => setPaste({ ...paste, name: e.target.value })} /></label>
        <label className="f"><span>内容</span><textarea style={{ minHeight: 260 }} value={paste.text} placeholder="文案、提纲、采访记录、要显示的字幕…" onChange={(e) => setPaste({ ...paste, text: e.target.value })} /></label>
        <div className="modal-actions"><button onClick={() => setPaste(null)}>取消</button><button className="primary" onClick={doPaste} disabled={!paste.text.trim()}>加入素材库</button></div>
      </div></div>}
      {fromPath != null && <div className="modal-bg" onClick={() => setFromPath(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>从本机路径导入</h2>
        <p className="muted small">每行一个文件的完整路径（在资源管理器里按住 Shift 右键文件 →「复制为路径」）。文件会复制进素材库，原文件不动。几个 GB 的视频用这种方式比上传快。</p>
        <textarea style={{ width: "100%", minHeight: 160 }} value={fromPath} placeholder={"D:\\素材\\采访.mp4\nD:\\素材\\配乐.mp3"} onChange={(e) => setFromPath(e.target.value)} />
        <div className="modal-actions"><button onClick={() => setFromPath(null)}>取消</button><button className="primary" onClick={doPath}>导入</button></div>
      </div></div>}
    </section>
  );
};

const MediaDetail: React.FC<{ film: string; a: MediaAsset; reload: () => Promise<void>; say: (s: string) => void; onUse: (a: MediaAsset, as: "shot" | "bgm" | "sfx") => void; locked: boolean; close: () => void }> = ({ film, a, reload, say, onUse, locked, close }) => {
  const [name, setName] = useState(a.name), [note, setNote] = useState(a.note || ""), [text, setText] = useState<string | null>(null);
  useEffect(() => { setName(a.name); setNote(a.note || ""); setText(null); if (a.kind === "text") api(`/api/media/${film}/${a.id}/text`).then((r) => setText(r.text)).catch(() => {}); }, [a.id]);
  const save = async () => { if (name === a.name && note === (a.note || "")) return; await api(`/api/media/${film}/${a.id}`, { name, note }); reload(); };
  const del = async () => {
    if (!confirm(`把「${a.name}」移出素材库？${a.used?.length ? `\n它正用在：${a.used.join("、")}，移出后那里会显示「素材不存在」。` : ""}\n文件会移到工程的 .trash 文件夹，可以手动找回。`)) return;
    try { await api(`/api/media/${film}/${a.id}/delete`, {}); close(); reload(); say("已移出素材库"); } catch (e: any) { say("⚠ " + e.message); }
  };
  const url = previewUrl(film, a);
  return (
    <div className="media-detail">
      <div className="md-prev">
        {a.kind === "image" && <img src={url} />}
        {a.kind === "video" && (a.proxy === "pending" ? <div className="muted small">这个视频的编码浏览器放不了，正在转一个预览版…（导出用原文件）</div> : <video src={url} controls preload="metadata" />)}
        {a.kind === "audio" && <audio src={url} controls preload="metadata" />}
        {a.kind === "text" && <pre className="md-text">{text ?? "…"}</pre>}
      </div>
      <input className="md-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={save} />
      <div className="muted small">{a.id} · {fmtSize(a.size)}{a.width ? ` · ${a.width}×${a.height}` : ""}{a.duration ? ` · ${fmtDur(a.duration)}` : ""}{a.fps ? ` · ${Math.round(a.fps)}fps` : ""}{a.kind === "video" ? (a.hasAudio ? " · 有声音" : " · 无声音") : ""}{a.kind === "text" ? ` · ${a.chars} 字${a.subtitle ? " · 字幕文件" : ""}` : ""}</div>
      <textarea className="md-note" value={note} placeholder={a.kind === "text" ? "这份文字稿是什么、怎么用（比如：照着这份稿子分镜，每段一个镜头）" : "这是什么、想怎么用（比如：开场用，只要前 5 秒）。Claude 做片时会读"} onChange={(e) => setNote(e.target.value)} onBlur={save} />
      {a.used?.length ? <div className="muted small">用在：{a.used.join("、")}</div> : null}
      <div className="row wrap">
        {(a.kind === "video" || a.kind === "image") && <button disabled={locked} onClick={() => onUse(a, "shot")}>＋ 加成镜头</button>}
        {(a.kind === "audio" || (a.kind === "video" && a.hasAudio)) && <button disabled={locked} onClick={() => onUse(a, "bgm")}>＋ 当 BGM</button>}
        {(a.kind === "audio" || (a.kind === "video" && a.hasAudio)) && <button disabled={locked} onClick={() => onUse(a, "sfx")}>＋ 当音效</button>}
        <button className="ghost danger" onClick={del}>移出</button>
      </div>
      {a.kind === "text" && <div className="muted small">文字稿不上时间线：在制作单或批注里提到它（比如「按文字稿 {a.name} 做」），Claude 会读全文。</div>}
    </div>
  );
};
