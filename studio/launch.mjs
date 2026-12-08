// 「像软件一样打开」：双击桌面快捷方式时运行。
// 1. 界面没打包就先打包；2. 服务没在跑就在后台启动；3. 用 Edge / Chrome 的 --app 模式打开一个独立窗口（没有地址栏和标签页）。
// 关掉窗口后服务仍在后台；要停止它，运行 node studio/launch.mjs --stop。
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./lib/config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cfg = loadConfig();
const url = `http://127.0.0.1:${cfg.port}/`;
const pidFile = path.join(root, ".cache", "server.pid");
fs.mkdirSync(path.join(root, ".cache"), { recursive: true });

const alive = () => new Promise((ok) => {
  const r = http.get(url + "api/films", (res) => { res.resume(); ok(res.statusCode === 200); });
  r.on("error", () => ok(false)); r.setTimeout(800, () => { r.destroy(); ok(false); });
});

if (process.argv.includes("--stop")) {
  if (fs.existsSync(pidFile)) {
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    try { process.kill(pid); console.log("已停止 Video Studio 服务"); } catch { console.log("服务没有在运行"); }
    fs.rmSync(pidFile, { force: true });
  } else console.log("服务没有在运行");
  process.exit(0);
}

// 1. 打包界面（dist 不存在或源码比 dist 新）
const dist = path.join(root, "studio/ui/dist/app.js");
const newest = (dir) => fs.readdirSync(dir).filter((f) => /\.(tsx?|css|html)$/.test(f)).reduce((m, f) => Math.max(m, fs.statSync(path.join(dir, f)).mtimeMs), 0);
const srcTime = Math.max(newest(path.join(root, "studio/ui")), newest(path.join(root, "src")));
if (!fs.existsSync(dist) || fs.statSync(dist).mtimeMs < srcTime) {
  console.log("打包界面…");
  execFileSync(process.execPath, [path.join(root, "studio/build-ui.mjs")], { cwd: root, stdio: "inherit" });
}

// 2. 启动服务（已在跑就复用）
if (!(await alive())) {
  const log = fs.openSync(path.join(root, ".cache", "server.log"), "a");
  const child = spawn(process.execPath, [path.join(root, "studio/server.mjs")], { cwd: root, detached: true, stdio: ["ignore", log, log], windowsHide: true });
  fs.writeFileSync(pidFile, String(child.pid));
  child.unref();
  for (let i = 0; i < 50 && !(await alive()); i++) await new Promise((r) => setTimeout(r, 200));
  if (!(await alive())) { console.error("服务没能启动，看 .cache/server.log"); process.exit(1); }
}

// 3. 独立窗口打开
const candidates = process.platform === "win32" ? [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
] : process.platform === "darwin" ? [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
] : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
const browser = candidates.find((p) => p && fs.existsSync(p));
const profile = path.join(root, ".cache", "app-profile");
if (browser) {
  spawn(browser, [`--app=${url}`, `--user-data-dir=${profile}`, "--window-size=1600,960", "--no-first-run"], { detached: true, stdio: "ignore" }).unref();
} else if (process.platform === "win32") {
  spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
} else {
  spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}
console.log(`Video Studio：${url}`);
