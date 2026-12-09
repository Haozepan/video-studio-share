// 让 Claude Desktop（或任何一个正在对话的 Claude Code 会话）接编辑器的活。
//
//   node studio/desktop.mjs wait            等编辑器派活：一直等到你点「交给 Claude」，打印任务说明后退出
//                                            （Claude 用后台命令运行它；命令一退出，Claude 就被唤醒去做）
//   node studio/desktop.mjs step "<做什么>"  报告进度，编辑器的进度条上显示这一步
//   node studio/desktop.mjs done "<总结>"    报告完成
//   node studio/desktop.mjs fail "<原因>"    报告失败
//
// 批注的完成情况编辑器自己会看 film.json（每条 status 改成 done 就算一格进度），不用另外报。
import fs from "node:fs";
import path from "node:path";
import { loadConfig, ROOT } from "./lib/config.mjs";

const cfg = loadConfig();
const base = `http://127.0.0.1:${cfg.port}`;
const [cmd, ...rest] = process.argv.slice(2);
const text = rest.join(" ");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }).then((r) => r.json());
const current = path.join(ROOT, ".cache", "desktop-task.json");

if (cmd === "wait") {
  // 服务没开也一直等（用户可能稍后才打开编辑器）；有活了才退出
  for (;;) {
    let r = null;
    try { r = await fetch(base + "/api/desktop/next").then((x) => x.json()); } catch {}
    if (r && r.task) {
      const t = r.task;
      fs.mkdirSync(path.dirname(current), { recursive: true });
      fs.writeFileSync(current, JSON.stringify(t, null, 2));
      const file = t.kind === "brief" ? `films/${t.film}/brief.md` : `films/${t.film}/tasks.md`;
      console.log(`Video Studio 派来了任务：${t.kind === "brief" ? "按制作单做" : "处理批注"} ${t.film}（任务 ${t.id}）`);
      console.log(`工程：${ROOT.split(path.sep).join("/")}`);
      console.log(`说明：${file}${t.total ? `（${t.total} 条批注：${t.targets.join("、")}）` : ""}`);
      if (t.note) console.log(`用户附言：${t.note}`);
      try { const n = JSON.parse(fs.readFileSync(path.join(ROOT, "films", t.film, "media", "index.json"), "utf8")).assets.length; if (n) console.log(`素材库：films/${t.film}/media/（${n} 个素材，清单在说明文件里；文字稿要读全文，用法见 skill 的「素材库」）`); } catch {}
      console.log("");
      console.log(t.kind === "brief"
        ? "按 video-studio skill 的「流程 A」做。"
        : "按 video-studio skill 的「流程 B」做：只改批注锚定的元素或时间段；每处理完一条，立刻把 film.json 里它的 status 改成 \"done\"、reply 写一句做了什么。");
      console.log(`每做一步运行 node studio/desktop.mjs step "<在做什么>"；做完运行 node studio/desktop.mjs done "<一两句总结>"。`);
      console.log("编辑器的预览会实时跟着你的改动变化。做完后再在后台运行 node studio/desktop.mjs wait，继续等下一个任务。");
      process.exit(0);
    }
    await sleep(1000);
  }
} else if (cmd === "step" || cmd === "done" || cmd === "fail") {
  const t = fs.existsSync(current) ? JSON.parse(fs.readFileSync(current, "utf8")) : null;
  if (!t) { console.error("没有正在做的任务（先运行 wait）"); process.exit(1); }
  try {
    const r = await post("/api/desktop/report", { id: t.id, [cmd === "step" ? "step" : cmd === "done" ? "summary" : "error"]: text, finished: cmd !== "step" });
    if (r.cancelled) { console.log("用户在编辑器里取消了这个任务，停止修改。"); if (cmd !== "step") fs.rmSync(current, { force: true }); process.exit(2); }
    if (cmd !== "step") fs.rmSync(current, { force: true });
    console.log(cmd === "step" ? "已报告" : "已报告完成");
  } catch { console.error("连不上 Video Studio 服务"); process.exit(1); }
} else {
  console.log("用法：node studio/desktop.mjs wait | step <文字> | done <总结> | fail <原因>");
}
