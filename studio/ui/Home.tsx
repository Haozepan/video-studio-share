import React, { useEffect, useMemo, useState } from "react";
import { api, fmtDate, fmtShort, fmtSize, FPS, RATIOS, RESOLUTIONS } from "./api";
import { SkillPicker, StylePicker, useLibrary } from "./Pickers";
import { MotionPicker, MotionSuggest, useMotions } from "./Library";

/* 主页：开始创作 / 预选（风格、动效、skill）/ 本地草稿。风格库、动效库的增删也在预选页里。
   预选存在 studio/prefs.json，新建草稿时自动带上；每支草稿以后也能在编辑器里单独改。 */

type Prefs = { styles: string[]; skills: string[]; motions: string[] };
type Draft = { id: string; title: string; width: number; height: number; fps: number; duration: number; shots: number; todo: number; notes: number; styles: string[]; updatedAt: string; exported: boolean; size: number; thumb: string | null };

const NewDialog: React.FC<{ prefs: Prefs; onClose: () => void; onCreated: (id: string) => void }> = ({ prefs, onClose, onCreated }) => {
  const [f, setF] = useState({ title: "", topic: "", duration: 60, ratio: "16:9", resolution: "1080p", fps: 30 });
  const [err, setErr] = useState("");
  const create = async () => {
    try { const r = await api("/api/films", { ...f, title: f.title.trim() || "未命名" }); onCreated(r.id); }
    catch (e: any) { setErr(e.message); }
  };
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>开始创作</h2>
        <label className="f"><span>片名</span><input autoFocus value={f.title} placeholder="比如：黎曼猜想是什么" onChange={(e) => set("title", e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} /></label>
        <label className="f"><span>讲什么（可以之后在制作单里补）</span><textarea value={f.topic} placeholder="主题、想让观众记住的一句话…" onChange={(e) => set("topic", e.target.value)} /></label>
        <div className="row3">
          <label className="f"><span>目标时长（秒）</span><input type="number" min={1} value={f.duration} onChange={(e) => set("duration", +e.target.value)} /></label>
          <label className="f"><span>比例</span><select value={f.ratio} onChange={(e) => set("ratio", e.target.value)}>{RATIOS.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="f"><span>分辨率</span><select value={f.resolution} onChange={(e) => set("resolution", e.target.value)}>{RESOLUTIONS.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="f"><span>帧率</span><select value={f.fps} onChange={(e) => set("fps", +e.target.value)}>{FPS.map((r) => <option key={r} value={r}>{r} fps</option>)}</select></label>
        </div>
        <div className="muted small">将带上预选：风格 {prefs.styles.length ? prefs.styles.join("、") : "无"} · 动效 {prefs.motions?.length ? prefs.motions.join("、") : "无"} · skill {prefs.skills.length ? prefs.skills.join("、") : "无"}</div>
        {err && <div className="error">{err}</div>}
        <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" onClick={create}>创建空白草稿</button></div>
      </div>
    </div>
  );
};

export const Home: React.FC<{ open: (id: string) => void }> = ({ open }) => {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [prefs, setPrefs] = useState<Prefs>({ styles: [], skills: [], motions: [] });
  const [page, setPage] = useState<"home" | "styles" | "motions" | "skills">("home");
  const [q, setQ] = useState(""), [sort, setSort] = useState<"time" | "name">("time"), [view, setView] = useState<"grid" | "list">("grid");
  const [creating, setCreating] = useState(false), [menu, setMenu] = useState<string | null>(null), [msg, setMsg] = useState("");
  const lib = useLibrary();
  const mlib = useMotions();
  const motionThumb = (n: string) => mlib.motions.find((m) => m.name === n)?.thumb;
  const reload = () => api("/api/films").then((d) => setDrafts(d.films));
  useEffect(() => { reload(); api("/api/prefs").then((p) => setPrefs({ motions: [], ...p })); }, []);
  const savePrefs = (p: typeof prefs) => { setPrefs(p); api("/api/prefs", p); };

  const shown = useMemo(() => drafts.filter((d) => !q || d.title.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort === "name" ? a.title.localeCompare(b.title, "zh") : a.updatedAt < b.updatedAt ? 1 : -1)), [drafts, q, sort]);
  const act = async (id: string, what: "rename" | "duplicate" | "delete") => {
    setMenu(null);
    const d = drafts.find((x) => x.id === id)!;
    if (what === "rename") { const t = prompt("新名称", d.title); if (t) await api(`/api/films/${id}/rename`, { title: t }); }
    if (what === "duplicate") await api(`/api/films/${id}/duplicate`, {});
    if (what === "delete") { if (!confirm(`删除「${d.title}」？\n会移到工程的 .trash 文件夹，可以手动找回。`)) return; const r = await api(`/api/films/${id}/delete`, {}); setMsg(`已移到 ${r.trash}`); }
    reload();
  };

  const styleName = (id: string) => lib.styles.find((s) => s.id === id)?.name || "";
  const styleImg = (id: string) => lib.styles.find((s) => s.id === id)?.img;

  return (
    <div className="home">
      <aside className="side">
        <div className="brand"><img src="/assets/icon.png" /><span>Video Studio</span></div>
        <nav>
          <button className={page === "home" ? "on" : ""} onClick={() => setPage("home")}><i>⌂</i>首页</button>
          <button className={page === "styles" ? "on" : ""} onClick={() => setPage("styles")}><i>◐</i>风格预选{prefs.styles.length ? <b>{prefs.styles.length}</b> : null}</button>
          <button className={page === "motions" ? "on" : ""} onClick={() => setPage("motions")}><i>≋</i>动效预选{prefs.motions.length ? <b>{prefs.motions.length}</b> : null}</button>
          <button className={page === "skills" ? "on" : ""} onClick={() => setPage("skills")}><i>✦</i>Skill 预选{prefs.skills.length ? <b>{prefs.skills.length}</b> : null}</button>
        </nav>
        <div className="side-foot muted small">草稿 {drafts.length} 个<br />预选会自动带进新建的草稿</div>
      </aside>

      <main className="home-main">
        {page === "home" && (<>
          <button className="hero" onClick={() => setCreating(true)}>
            <span className="hero-plus">＋</span><span>开始创作</span>
          </button>

          <section className="presets">
            <div className="preset-card" onClick={() => setPage("styles")}>
              <div className="preset-h"><span>风格预选</span><span className="muted small">{prefs.styles.length ? `${prefs.styles.length} 个，按顺序优先` : "未选：由 Claude 决定"}</span></div>
              <div className="preset-body">
                {prefs.styles.length ? prefs.styles.slice(0, 4).map((id) => (
                  <div className="preset-style" key={id}>{styleImg(id) ? <img src={styleImg(id)!} /> : <div className="noimg">{id}</div>}<span><b>{id}</b> {styleName(id)}</span></div>
                )) : <div className="preset-empty">{lib.error ? lib.error : "点这里从风格库里挑"}</div>}
                {prefs.styles.length > 4 && <div className="preset-more">+{prefs.styles.length - 4}</div>}
              </div>
            </div>
            <div className="preset-card" onClick={() => setPage("motions")}>
              <div className="preset-h"><span>动效预选</span><span className="muted small">{prefs.motions.length ? `${prefs.motions.length} 个` : "未选：由 Claude 按口播配"}</span></div>
              <div className="preset-body">
                {prefs.motions.length ? prefs.motions.slice(0, 4).map((n) => (
                  <div className="preset-style" key={n}>{motionThumb(n) ? <img src={motionThumb(n)!} /> : <div className="noimg">{n}</div>}<span>{n}</span></div>
                )) : <div className="preset-empty">{mlib.error ? mlib.error : "点这里按口播稿预选动效"}</div>}
                {prefs.motions.length > 4 && <div className="preset-more">+{prefs.motions.length - 4}</div>}
              </div>
            </div>
            <div className="preset-card" onClick={() => setPage("skills")}>
              <div className="preset-h"><span>Skill 预选</span><span className="muted small">{prefs.skills.length ? `${prefs.skills.length} 个` : "未选"}</span></div>
              <div className="preset-body chips">
                {prefs.skills.length ? prefs.skills.map((s) => <span className="chip on" key={s}>{s}</span>) : <div className="preset-empty">点这里勾选做片要用的 skill</div>}
              </div>
            </div>
          </section>

          <section className="drafts">
            <div className="drafts-h">
              <h2>本地草稿</h2>
              <span className="grow" />
              <input className="search" placeholder="搜索草稿" value={q} onChange={(e) => setQ(e.target.value)} />
              <select value={sort} onChange={(e) => setSort(e.target.value as any)}><option value="time">最近修改</option><option value="name">名称</option></select>
              <button className={view === "grid" ? "on" : ""} onClick={() => setView("grid")} title="网格">▦</button>
              <button className={view === "list" ? "on" : ""} onClick={() => setView("list")} title="列表">☰</button>
            </div>
            {msg && <div className="muted small">{msg}</div>}
            {!shown.length && <div className="empty-drafts">{drafts.length ? "没有匹配的草稿" : "还没有草稿。点上面的「开始创作」。"}</div>}
            <div className={view === "grid" ? "draft-grid" : "draft-list"}>
              {shown.map((d) => (
                <div key={d.id} className="draft" onClick={() => open(d.id)}>
                  <div className="thumb" style={{ aspectRatio: view === "grid" ? `${d.width}/${d.height}` : undefined }}>
                    {d.thumb ? <img src={d.thumb} /> : <span className="muted">{d.shots ? `${d.shots} 个镜头` : "空白"}</span>}
                    {d.todo > 0 && <em className="badge">{d.todo} 待制作</em>}
                    {d.notes > 0 && <em className="badge red">{d.notes} 批注</em>}
                  </div>
                  <div className="draft-info">
                    <div className="draft-t">{d.title}</div>
                    <div className="muted small">{fmtDate(d.updatedAt)} · {d.exported ? fmtSize(d.size) : "未导出"} · {fmtShort(d.duration)} · {d.width}×{d.height}</div>
                  </div>
                  <button className="more" onClick={(e) => { e.stopPropagation(); setMenu(menu === d.id ? null : d.id); }}>⋯</button>
                  {menu === d.id && (
                    <div className="menu" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => act(d.id, "rename")}>重命名</button>
                      <button onClick={() => act(d.id, "duplicate")}>复制</button>
                      <button className="danger" onClick={() => act(d.id, "delete")}>删除</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </>)}

        {page === "styles" && (<>
          <h2>风格预选</h2>
          <p className="muted">选好的风格会显示在首页，新建草稿时自动带上。可多选，先选的优先。「＋ 增加风格」加入自己的风格（md + 示意图）；卡片右上角 ✕ 删除。</p>
          <StylePicker value={prefs.styles} onChange={(v) => savePrefs({ ...prefs, styles: v })} wide manage />
        </>)}
        {page === "motions" && (<>
          <h2>动效预选</h2>
          <p className="muted">风格决定画面长什么样，动效决定它怎么动。选好的动效新建草稿时自动带上；制作中不满意，可以在编辑器的「动效」页或镜头检查器里换。卡片悬停预览，ⓘ 看参考视频和说明。</p>
          <h3>按口播稿推荐</h3>
          <MotionSuggest value={prefs.motions} onChange={(v) => savePrefs({ ...prefs, motions: v })} />
          <h3>动效库</h3>
          <MotionPicker value={prefs.motions} onChange={(v) => savePrefs({ ...prefs, motions: v })} wide manage />
        </>)}
        {page === "skills" && (<>
          <h2>Skill 预选</h2>
          <p className="muted">勾选做片时要用的 Claude Code skill，新建草稿时自动带上。</p>
          <SkillPicker value={prefs.skills} onChange={(v) => savePrefs({ ...prefs, skills: v })} />
        </>)}
      </main>
      {creating && <NewDialog prefs={prefs} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); open(id); }} />}
    </div>
  );
};
