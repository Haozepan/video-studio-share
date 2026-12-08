import React, { useEffect, useMemo, useState } from "react";

/* 风格选择（风格库，只读）与 skill 勾选。主页预选和编辑器里每支片的设置共用这两个组件。 */

export type Style = { id: string; name: string; group: string; look?: string; fit?: string; keywords?: string; img: string | null };
type Skill = { id: string; description: string; video: boolean };

let libCache: Promise<{ styles: Style[]; error?: string }> | null = null;
export const useLibrary = () => {
  const [lib, setLib] = useState<{ styles: Style[]; error?: string }>({ styles: [] });
  useEffect(() => { (libCache ||= fetch("/api/library").then((r) => r.json())).then(setLib); }, []);
  return lib;
};

export const StylePicker: React.FC<{ value: string[]; onChange: (v: string[]) => void; wide?: boolean }> = ({ value, onChange, wide }) => {
  const { styles, error } = useLibrary();
  const [q, setQ] = useState(""), [group, setGroup] = useState("全部");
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
      </div>
      <div className={"grid" + (wide ? " wide" : "")}>
        {shown.slice(0, 300).map((s) => (
          <div key={s.id} className={"card" + (value.includes(s.id) ? " on" : "")} onClick={() => toggle(s.id)} title={[s.look, s.fit && "适合：" + s.fit].filter(Boolean).join("\n")}>
            {s.img ? <img src={s.img} loading="lazy" /> : <div className="noimg">{s.id}</div>}
            {value.includes(s.id) && <em className="pick-n">{value.indexOf(s.id) + 1}</em>}
            <div className="card-t"><b>{s.id}</b> {s.name}</div>
            <div className="card-s">{s.fit || s.look || s.group}</div>
          </div>
        ))}
      </div>
      {shown.length > 300 && <div className="muted">只显示前 300 个，换个关键词缩小范围</div>}
    </div>
  );
};

export const SkillPicker: React.FC<{ value: string[]; onChange: (v: string[]) => void }> = ({ value, onChange }) => {
  const [skills, setSkills] = useState<Skill[]>([]), [dir, setDir] = useState(""), [all, setAll] = useState(false), [loaded, setLoaded] = useState(false);
  useEffect(() => { fetch("/api/skills").then((r) => r.json()).then((d) => { setSkills(d.skills || []); setDir(d.skillsDir || ""); setLoaded(true); }); }, []);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const shown = skills.filter((s) => all || s.video || value.includes(s.id));
  if (loaded && !skills.length) return <div className="hint"><p>在 <code>{dir || "~/.claude/skills"}</code> 里没找到 Claude Code skill。</p><p className="muted small">可以在 <code>studio/config.local.json</code> 里改 <code>skillsDir</code>。没有 skill 也能正常剪辑和导出。</p></div>;
  return (
    <div className="skills">
      {shown.map((s) => (
        <label key={s.id} className={"skill" + (value.includes(s.id) ? " on" : "")}>
          <input type="checkbox" checked={value.includes(s.id)} onChange={() => toggle(s.id)} />
          <div><b>{s.id}</b>{s.video && <span className="tag">视频</span>}<div className="muted small">{s.description.slice(0, 160)}{s.description.length > 160 ? "…" : ""}</div></div>
        </label>
      ))}
      {skills.length > shown.length || all ? <button className="link" onClick={() => setAll(!all)}>{all ? "只看视频相关" : `显示全部 ${skills.length} 个 skill`}</button> : null}
    </div>
  );
};
