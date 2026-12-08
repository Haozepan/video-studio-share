import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./Home";
import { Editor } from "./Editor";

/* 路由：/ 主页；/?film=<id> 编辑器 */
const App: React.FC = () => {
  const [film, setFilm] = useState<string | null>(new URLSearchParams(location.search).get("film"));
  useEffect(() => { const f = () => setFilm(new URLSearchParams(location.search).get("film")); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const go = (id: string | null) => { history.pushState(null, "", id ? `?film=${encodeURIComponent(id)}` : "/"); setFilm(id); };
  useEffect(() => { document.title = film ? "Video Studio · 编辑" : "Video Studio"; }, [film]);
  return film ? <Editor key={film} id={film} home={() => go(null)} /> : <Home open={(id) => go(id)} />;
};

createRoot(document.getElementById("root")!).render(<App />);
