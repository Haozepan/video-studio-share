import React, { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { AddStyleDialog } from "./Library";

/* 风格选择（风格库，只读）与 skill 勾选。主页预选和编辑器里每支片的设置共用这两个组件。 */

export type Style = { id: string; name: string; group: string; look?: string; fit?: string; keywords?: string; img: string | null; user?: boolean };
/** 风格库增删后通知所有 useLibrary 刷新 */
export const stylesChanged = () => window.dispatchEvent(new Event("vs-styles-changed"));
type Skill = { id: string; description: string; video: boolean };

export const useLibrary = () => {
  const [lib, setLib] = useState<{ styles: Style[]; hidden?: Style[]; userStyles?: string; error?: string }>({ styles: [] });
  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/library", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("风格库加载失败");
        const data = await response.json();
        if (!disposed) setLib(data);
      } catch (error) {
        if (!disposed) setLib((previous) => ({ ...previous, error: "风格库加载失败，请刷新重试" }));
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("vs-styles-changed", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      disposed = true;
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("vs-styles-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return lib;
};

export const StylePicker: React.FC<{ value: string[]; onChange: (v: string[]) => void; wide?: boolean; manage?: boolean }> = ({ value, onChange, wide, manage }) => {
  const { styles, error, hidden = [], userStyles } = useLibrary();
  const [q, setQ] = useState(""), [group, setGroup] = useState("全部"), [adding, setAdding] = useState(false), [msg, setMsg] = useState(""), [showHidden, setShowHidden] = useState(false);
  const del = async (e: React.MouseEvent, s: Style) => {
    e.stopPropagation();
    const ask = s.user ? `删除你加的风格「${s.id} ${s.name}」？
文件会移到工程的 .trash/styles 文件夹，可以手动找回。` : `从列表里移除「${s.id} ${s.name}」？
原风格库是只读的，这里只是隐藏它，文件不动；以后可以在「已隐藏」里恢复。`;
    if (!confirm(ask)) return;
    try { const r = await api("/api/styles/delete", { id: s.id }); setMsg(r.hidden ? `已隐藏 ${s.id}` : `已删除 ${s.id}，文件在 ${r.trash}`); if (value.includes(s.id)) onChange(value.filter((x) => x !== s.id)); stylesChanged(); }
    catch (err: any) { setMsg(err.message); }
  };
  const unhide = async (id: string) => { await api("/api/styles/unhide", { id }); setMsg(`已恢复 ${id}`); stylesChanged(); };
  const groups = useMemo(() => ["全部", ...Array.from(new Set(styles.map((s) => s.group)))], [styles]);
  const shown = styles.filter((s) => (group === "全部" || s.group === group) && (!q || [s.id, s.name, s.look, s.fit, s.keywords].join(" ").toLowerCase().includes(q.toLowerCase())));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const move = (id: string, d: number) => { const i = value.indexOf(id), j = i + d; if (j < 0 || j >= value.length) return; const v = [...value]; [v[i], v[j]] = [v[j], v[i]]; onChange(v); };
  if (error && !styles.length) return <div className="hint"><p className="error">{error}</p></div>;
  return (
    <div className="picker">
      <div className="chosen">
        {value.length ? value.map((id, i) => (
          <span key={id} className="chip on">{i + 1}. {id} {styles.find((s) => s.id === id)?.name}
            <i onClick={() => move(id, -1)} title="提前">‹</i><i onClick={() => move(id, 1)} title="靠后">›</i><i onClick={() => toggle(id)} title="移除">✕</i></span>
        )) : <span className="muted">还没选风格（可多选，按顺序优先）</span>}
      </div>
      <div className="picker-bar">
        <input placeholder="搜索编号、名称、适合讲什么…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={group} onChange={(e) => setGroup(e.target.value)}>{groups.map((g) => <option key={g}>{g}</option>)}</select>
        <span className="muted">{shown.length} / {styles.length}</span>
        {manage && <button onClick={() => setAdding(true)}>＋ 增加风格</button>}
      </div>
      {msg && <div className="muted small">{msg}</div>}
      {manage && hidden.length > 0 && <div className="small"><button className="link" onClick={() => setShowHidden(!showHidden)}>已隐藏 {hidden.length} 个风格{showHidden ? "（收起）" : ""}</button>
        {showHidden && <div className="chips">{hidden.map((s) => <span key={s.id} className="chip">{s.id} {s.name}<i onClick={() => unhide(s.id)} title="恢复">↺</i></span>)}</div>}</div>}
      <div className={"grid" + (wide ? " wide" : "")}>
        {shown.map((s) => (
          <div key={s.id} className={"card" + (value.includes(s.id) ? " on" : "")} onClick={() => toggle(s.id)} title={[s.look, s.fit && "适合：" + s.fit].filter(Boolean).join("\n")}>
            {s.img ? <img src={s.img} alt={`${s.id} ${s.name}风格预览`} loading="lazy" decoding="async" /> : <div className="noimg">{s.id}</div>}
            {value.includes(s.id) && <em className="pick-n">{value.indexOf(s.id) + 1}</em>}
            {manage && <button className="m-info del" title={s.user ? "删除这个风格" : "从列表里隐藏（原库不动）"} onClick={(e) => del(e, s)}>✕</button>}
            <div className="card-t"><b>{s.id}</b> {s.name}{s.user ? <span className="user-tag">我加的</span> : null}</div>
            <div className="card-s">{s.fit || s.look || s.group}</div>
          </div>
        ))}
      </div>
      {adding && <AddStyleDialog where={userStyles} groups={Array.from(new Set(styles.map((s) => s.group)))} onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); setMsg(`已加入 ${id}`); stylesChanged(); }} />}
    </div>
  );
};

export const SkillPicker: React.FC<{ value: string[]; onChange: (v: string[]) => void }> = ({ value, onChange }) => {
  const [skills, setSkills] = useState<Skill[]>([]), [dir, setDir] = useState(""), [all, setAll] = useState(false), [loaded, setLoaded] = useState(false);
  useEffect(() => { fetch("/api/skills").then((r) => r.json()).then((d) => { setSkills(d.skills || []); setDir(d.skillsDir || ""); setLoaded(true); }); }, []);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  // 手动打「视频」标签：点卡片上的标签切换，存到服务器（所有页面共用）
  const tagVideo = (e: React.MouseEvent, s: Skill) => {
    e.preventDefault(); e.stopPropagation();
    const video = !s.video;
    setSkills((xs) => xs.map((x) => (x.id === s.id ? { ...x, video } : x)));
    fetch("/api/skills/tag", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: s.id, video }) })
      .catch(() => setSkills((xs) => xs.map((x) => (x.id === s.id ? { ...x, video: !video } : x))));
  };
  const shown = skills.filter((s) => all || s.video || value.includes(s.id));
  if (loaded && !skills.length) return <div className="hint"><p>在 <code>{dir || "~/.claude/skills"}</code> 里没找到 Claude Code skill。</p><p className="muted small">可以在 <code>studio/config.local.json</code> 里改 <code>skillsDir</code>。没有 skill 也能正常剪辑和导出。</p></div>;
  return (
    <div className="skills">
      {shown.map((s) => (
        <label key={s.id} className={"skill" + (value.includes(s.id) ? " on" : "")}>
          <input type="checkbox" checked={value.includes(s.id)} onChange={() => toggle(s.id)} />
          <div><b>{s.id}</b><button type="button" className={"tag-btn" + (s.video ? " on" : "")} title={s.video ? "点击取消「视频」标签" : "点击标为视频相关"} onClick={(e) => tagVideo(e, s)}>{s.video ? "视频 ✓" : "+ 视频"}</button><div className="muted small">{s.description.slice(0, 160)}{s.description.length > 160 ? "…" : ""}</div></div>
        </label>
      ))}
      {skills.length > shown.length || all ? <button className="link" onClick={() => setAll(!all)}>{all ? "只看视频相关" : `显示全部 ${skills.length} 个 skill（可以给它们打「视频」标签）`}</button> : null}
    </div>
  );
};
