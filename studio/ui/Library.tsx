import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";

/* 动效库（动效参考：<名称>.md + 参考视频）的选择、预览、增删，以及风格库的增删。
   主页的「动效预选」、编辑器的「动效」页、检查器里每个镜头的动效共用 MotionPicker。 */

export type Motion = { name: string; title: string; usage: string; scenes: string[]; prompt: string; video: string | null; thumb: string | null; mtime: number };

/** 动效库列表。changed() 之后所有用到的组件一起刷新 */
const listeners = new Set<() => void>();
export const libraryChanged = () => listeners.forEach((f) => f());
export const useMotions = () => {
  const [lib, setLib] = useState<{ motions: Motion[]; error?: string; root?: string; loaded: boolean }>({ motions: [], loaded: false });
  useEffect(() => {
    let off = false;
    const load = () => api("/api/motions").then((d) => !off && setLib({ ...d, loaded: true })).catch((e) => !off && setLib({ motions: [], error: /not found/i.test(e.message) ? "后台服务还是旧版本（没有动效库接口）。关掉正在运行的 Video Studio（任务管理器里结束 node.exe），再双击快捷方式重新打开。" : e.message, loaded: true }));
    load(); listeners.add(load); window.addEventListener("focus", load);
    return () => { off = true; listeners.delete(load); window.removeEventListener("focus", load); };
  }, []);
  return lib;
};

/** 大文件先原样传到暂存区，返回 token */
const uploadStaging = async (file: File, kind: "video" | "image") => {
  const r = await fetch(`/api/library/upload?kind=${kind}&name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j.token as string;
};
const readText = (f: File) => f.text();

/** 视频预览：悬停播放，点开大图 */
const MotionThumb: React.FC<{ m: Motion }> = ({ m }) => {
  const v = useRef<HTMLVideoElement>(null), [hover, setHover] = useState(false);
  return (
    <div className="m-thumb" onMouseEnter={() => { setHover(true); }} onMouseLeave={() => { setHover(false); v.current?.pause(); }}>
      {m.thumb ? <img src={m.thumb} loading="lazy" alt={`${m.name} 参考视频缩略图`} /> : <div className="noimg">{m.name}</div>}
      {hover && m.video && <video ref={v} src={m.video} muted loop autoPlay playsInline />}
      {m.video && <em className="m-play">▶</em>}
    </div>
  );
};

/** 一条动效的详情：完整视频 + md 三节 */
export const MotionDetail: React.FC<{ m: Motion; chosen: boolean; onToggle?: () => void; onDelete?: () => void; onClose: () => void }> = ({ m, chosen, onToggle, onDelete, onClose }) => (
  <div className="modal-bg" onClick={onClose}>
    <div className="modal wide-modal" onClick={(e) => e.stopPropagation()}>
      <h2>{m.title}</h2>
      {m.video ? <video className="m-video" src={m.video} controls autoPlay loop playsInline /> : <p className="muted">没有参考视频</p>}
      <h4>使用说明</h4><p className="m-text">{m.usage || "（空）"}</p>
      <h4>合适场景</h4><ul className="m-text">{m.scenes.map((s) => <li key={s}>{s}</li>)}</ul>
      <details><summary>提示词参考</summary><p className="m-text">{m.prompt}</p></details>
      <div className="modal-actions">
        {onDelete && <button className="danger" onClick={onDelete}>从动效库删除</button>}
        <span className="grow" />
        <button onClick={onClose}>关闭</button>
        {onToggle && <button className="primary" onClick={() => { onToggle(); onClose(); }}>{chosen ? "取消选择" : "选这个动效"}</button>}
      </div>
    </div>
  </div>
);

/** 增加动效：参考视频 + md 文档 */
export const AddMotionDialog: React.FC<{ onClose: () => void; onAdded: (name: string) => void; root?: string }> = ({ onClose, onAdded, root }) => {
  const [video, setVideo] = useState<File | null>(null), [md, setMd] = useState(""), [mdName, setMdName] = useState(""), [name, setName] = useState("");
  const [replace, setReplace] = useState(false), [busy, setBusy] = useState(""), [err, setErr] = useState("");
  const title = /^﻿?#\s+(.+)$/m.exec(md)?.[1].trim() || "";
  const pick = async (files: FileList | null) => {
    for (const f of Array.from(files || [])) {
      if (/\.(md|markdown|txt)$/i.test(f.name)) { setMd(await readText(f)); setMdName(f.name); if (!name) setName(f.name.replace(/\.[^.]+$/, "")); }
      else if (/\.(mp4|mov|webm)$/i.test(f.name)) { setVideo(f); if (!name) setName(f.name.replace(/\.[^.]+$/, "")); }
      else setErr(`不认识的文件：${f.name}（要 .md 和 .mp4 / .mov / .webm）`);
    }
  };
  const submit = async () => {
    setErr("");
    try {
      if (!video) throw new Error("还没选参考视频");
      if (!md.trim()) throw new Error("还没选 md 文档");
      setBusy(`上传视频（${(video.size / 1048576).toFixed(1)} MB）…`);
      const token = await uploadStaging(video, "video");
      setBusy("写进动效库…");
      const r = await api("/api/motions/add", { name: name.trim() || title, md, video: token, replace });
      libraryChanged(); onAdded(r.name);
    } catch (e: any) { setErr(e.message); setBusy(""); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files); }}>
        <h2>增加动效</h2>
        <p className="muted small">选一个参考视频和对应的 md 文档（可以一起拖进来）。md 的格式：<code># 名称</code> / <code>## 使用说明</code> / <code>## 合适场景</code> / <code>## 提示词参考</code>。{root ? <>会存进 <code>{root}</code>。</> : null}</p>
        <label className="f"><span>参考视频（mp4 / mov / webm）</span><input type="file" accept=".mp4,.mov,.webm,video/*" onChange={(e) => pick(e.target.files)} /></label>
        {video && <div className="muted small">✓ {video.name} · {(video.size / 1048576).toFixed(1)} MB</div>}
        <label className="f"><span>md 文档</span><input type="file" accept=".md,.markdown,.txt" onChange={(e) => pick(e.target.files)} /></label>
        {mdName && <div className="muted small">✓ {mdName}{title ? ` · 标题「${title}」` : ""}</div>}
        {md && <textarea className="m-md" value={md} onChange={(e) => setMd(e.target.value)} />}
        <label className="f"><span>名称（文件名，默认用 md 的标题）</span><input value={name} placeholder={title || "比如：弹性字体"} onChange={(e) => setName(e.target.value)} /></label>
        <label className="chk"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> 同名时替换（旧文件移进工程的 .trash）</label>
        {err && <div className="error">{err}</div>}
        <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" disabled={!!busy} onClick={submit}>{busy || "加进动效库"}</button></div>
      </div>
    </div>
  );
};

/** 动效选择。value 是动效名称列表（按顺序优先）。manage 时显示增删按钮 */
export const MotionPicker: React.FC<{ value: string[]; onChange: (v: string[]) => void; wide?: boolean; manage?: boolean; compact?: boolean }> = ({ value, onChange, wide, manage, compact }) => {
  const { motions, error, root, loaded } = useMotions();
  const [q, setQ] = useState(""), [open, setOpen] = useState<Motion | null>(null), [adding, setAdding] = useState(false), [msg, setMsg] = useState("");
  const shown = useMemo(() => motions.filter((m) => !q || [m.name, m.usage, m.scenes.join(" ")].join(" ").toLowerCase().includes(q.toLowerCase())), [motions, q]);
  const toggle = (n: string) => onChange(value.includes(n) ? value.filter((x) => x !== n) : [...value, n]);
  const move = (n: string, d: number) => { const i = value.indexOf(n), j = i + d; if (j < 0 || j >= value.length) return; const v = [...value]; [v[i], v[j]] = [v[j], v[i]]; onChange(v); };
  const del = async (m: Motion) => {
    if (!confirm(`从动效库删除「${m.name}」？\n参考视频和 md 会移到工程的 .trash/motions 文件夹，可以手动找回。`)) return;
    try { const r = await api("/api/motions/delete", { name: m.name }); setMsg(`已删除「${m.name}」，文件在 ${r.trash}`); setOpen(null); if (value.includes(m.name)) onChange(value.filter((x) => x !== m.name)); libraryChanged(); }
    catch (e: any) { setMsg(e.message); }
  };
  if (loaded && error && !motions.length) return <div className="hint"><p className="error">{error}</p></div>;
  return (
    <div className="picker">
      <div className="chosen">
        {value.length ? value.map((n, i) => (
          <span key={n} className="chip on">{i + 1}. {n}{!motions.some((m) => m.name === n) && loaded ? "（库里没有了）" : ""}
            <i onClick={() => move(n, -1)} title="提前">‹</i><i onClick={() => move(n, 1)} title="靠后">›</i><i onClick={() => toggle(n)} title="移除">✕</i></span>
        )) : <span className="muted">还没选动效（可多选；不选就由 Claude 按口播配）</span>}
      </div>
      <div className="picker-bar">
        <input placeholder="搜索名称、手法、适合的场景…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">{shown.length} / {motions.length}</span>
        {manage && <button onClick={() => setAdding(true)}>＋ 增加动效</button>}
      </div>
      {msg && <div className="muted small">{msg}</div>}
      <div className={"grid" + (wide ? " wide" : "") + (compact ? " compact" : "")}>
        {shown.map((m) => (
          <div key={m.name} className={"card" + (value.includes(m.name) ? " on" : "")} onClick={() => toggle(m.name)} title={[m.usage.slice(0, 160), m.scenes.length && "适合：" + m.scenes.join("；")].filter(Boolean).join("\n")}>
            <MotionThumb m={m} />
            {value.includes(m.name) && <em className="pick-n">{value.indexOf(m.name) + 1}</em>}
            <button className="m-info" title="看参考视频和说明" onClick={(e) => { e.stopPropagation(); setOpen(m); }}>ⓘ</button>
            <div className="card-t"><b>{m.name}</b></div>
            <div className="card-s">{m.scenes[0] || m.usage.slice(0, 40)}</div>
          </div>
        ))}
      </div>
      {open && <MotionDetail m={open} chosen={value.includes(open.name)} onToggle={() => toggle(open.name)} onDelete={manage ? () => del(open) : undefined} onClose={() => setOpen(null)} />}
      {adding && <AddMotionDialog root={root} onClose={() => setAdding(false)} onAdded={(n) => { setAdding(false); setMsg(`已加入「${n}」`); }} />}
    </div>
  );
};

/** 按口播稿给每段推荐动效（motion-matcher skill 的脚本打分），点一下加进选择 */
export const MotionSuggest: React.FC<{ film?: string; value: string[]; onChange: (v: string[]) => void }> = ({ film, value, onChange }) => {
  const [text, setText] = useState(""), [res, setRes] = useState<any>(null), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const run = async () => {
    setBusy(true); setErr("");
    try { setRes(await api("/api/motions/suggest", text.trim() ? { text } : { film })); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  const add = (n: string) => !value.includes(n) && onChange([...value, n]);
  return (
    <div className="suggest">
      <textarea value={text} placeholder={film ? "粘贴口播稿（留空就用这支片素材库里的文字稿 / 镜头描述）" : "粘贴口播稿，按段推荐动效"} onChange={(e) => setText(e.target.value)} />
      <div className="row"><button className="primary" disabled={busy || (!film && !text.trim())} onClick={run}>{busy ? "分析中…" : "按口播推荐动效"}</button><span className="muted small">按「这段需要什么运动 × 动效能做什么」打分，标了可信度；最后由你挑，Claude 制作时还会看参考视频再判断</span></div>
      {err && <div className="error">{err}</div>}
      {res && (<div className="sug-list">
        <div className="muted small">来源：{res.source} · {res.segments.length} 段</div>
        {res.segments.map((s: any) => (
          <div key={s.index} className="sug">
            <div className="sug-h"><b>{s.index}. {s.title}</b> <span className="muted small">约 {s.seconds} 秒</span></div>
            <div className="muted small sug-t">{s.text}</div>
            {s.fallback ? <div className="small muted">没有明确线索，下面按段落形态给的保底：{s.fallback}</div> : s.needs?.length ? <div className="small">可用手法：{s.needs.join("；")}</div> : null}
            <div className="sug-c">{s.candidates.length ? s.candidates.map((c: any) => (
              <button key={c.name} className={"chip" + (value.includes(c.name) ? " on" : "")} title={c.why.join(" / ") + (c.score != null ? `\n分数 ${c.score} · 可信度${c.confidence}` : "")} style={c.confidence === "低" ? { opacity: 0.6 } : undefined} onClick={() => add(c.name)}>{value.includes(c.name) ? "✓ " : "+ "}{c.name}{c.confidence ? <small className="muted"> · {c.confidence}</small> : null}</button>
            )) : <span className="muted small">没有明显匹配</span>}</div>
            {s.creative ? <div className="sug-c small">💡 创意备选：<button className={"chip" + (value.includes(s.creative.name) ? " on" : "")} title={s.creative.borrow} onClick={() => add(s.creative.name)}>{value.includes(s.creative.name) ? "✓ " : "+ "}{s.creative.name}</button> <span className="muted">{s.creative.angle}</span></div> : null}
          </div>
        ))}
        <button className="link" onClick={() => { const all = res.segments.flatMap((s: any) => s.candidates.slice(0, 1).map((c: any) => c.name)); onChange([...value, ...all.filter((n: string, i: number) => !value.includes(n) && all.indexOf(n) === i)]); }}>每段第一名全部加入</button>
      </div>)}
    </div>
  );
};

/** 增加风格：md 文档 + 示意图。写进工程的 library/styles（原风格库只读，不会被改动） */
export const AddStyleDialog: React.FC<{ groups: string[]; onClose: () => void; onAdded: (id: string) => void; where?: string }> = ({ groups, onClose, onAdded, where }) => {
  const [img, setImg] = useState<File | null>(null), [md, setMd] = useState(""), [mdName, setMdName] = useState(""), [group, setGroup] = useState("我加的风格"), [id, setId] = useState("");
  const [busy, setBusy] = useState(""), [err, setErr] = useState("");
  const pick = async (files: FileList | null) => {
    for (const f of Array.from(files || [])) {
      if (/\.(md|markdown|txt)$/i.test(f.name)) { setMd(await readText(f)); setMdName(f.name); const m = /^([A-Z]+\d+)[_\s]/i.exec(f.name); if (m && !id) setId(m[1].toUpperCase()); }
      else if (/\.(jpe?g|png|webp)$/i.test(f.name)) setImg(f);
      else setErr(`不认识的文件：${f.name}（要 .md 和 .jpg / .png / .webp）`);
    }
  };
  const submit = async () => {
    setErr("");
    try {
      if (!md.trim()) throw new Error("还没选 md 文档");
      let token = "";
      if (img) { setBusy("上传示意图…"); token = await uploadStaging(img, "image"); }
      setBusy("写进风格库…");
      const r = await api("/api/styles/add", { md, image: token || undefined, group, id: id.trim() || undefined });
      if (r.warning) alert(r.warning);
      onAdded(r.id);
    } catch (e: any) { setErr(e.message); setBusy(""); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files); }}>
        <h2>增加风格</h2>
        <p className="muted small">选一份风格 md 和一张示意图（可以一起拖进来）。md 要有 <code>## 风格提示词</code> 这一节，开头可以写 <code>- 长什么样：</code> <code>- 适合：</code> <code>- 关键词：</code>。原风格库只读，新加的风格存在 {where ? <code>{where}</code> : "工程的 library/styles"}。</p>
        <label className="f"><span>风格 md</span><input type="file" accept=".md,.markdown,.txt" onChange={(e) => pick(e.target.files)} /></label>
        {mdName && <div className="muted small">✓ {mdName}</div>}
        {md && <textarea className="m-md" value={md} onChange={(e) => setMd(e.target.value)} />}
        <label className="f"><span>示意图（jpg / png / webp，可选）</span><input type="file" accept=".jpg,.jpeg,.png,.webp,image/*" onChange={(e) => pick(e.target.files)} /></label>
        {img && <div className="muted small">✓ {img.name}</div>}
        <div className="row">
          <label className="f"><span>分类</span><input list="style-groups" value={group} onChange={(e) => setGroup(e.target.value)} /><datalist id="style-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist></label>
          <label className="f"><span>编号（留空自动编 U1、U2…）</span><input value={id} placeholder="U1" onChange={(e) => setId(e.target.value)} /></label>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" disabled={!!busy} onClick={submit}>{busy || "加进风格库"}</button></div>
      </div>
    </div>
  );
};
