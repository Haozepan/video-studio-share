"""按 film.json 合成声音（numpy），输出这些文件：
  out/<film>/audio/bgm.wav   BGM 分轨（按 bgm 片段的 mood 生成）
  out/<film>/audio/sfx.wav   音效分轨（每个 sfx 事件一个音）
  out/<film>/audio/orig.wav  素材原声分轨（直接用视频素材当画面的镜头，media.volume > 0 时带上视频自己的声音）
  out/<film>/audio/mix.wav   最终混音 = bgm × mix.bgm + sfx × mix.sfx + 原声 × mix.orig，峰值归位 + tanh 软压到 −1 dBFS
bgm / sfx 片段带 media 字段（{id, trim, loop, fadeIn, fadeOut}）时，用素材库 films/<id>/media/ 里的音频（或视频的声音）代替合成。
编辑器预览和最终导出都播放同一个 mix.wav，所以听到的就是导出的。
kind 为 "sz" 的音效用守拙 SFX skill（shouzhuo-sfx：click / type / select / whoosh 四个程序化引擎）合成：
  {id, t, kind:"sz", gain, sz:{action, ...}}，t 是动作的全片秒数（at_sec），sz 里的其他字段原样交给 render_sfx.py
  （duration_sec、peak_at_sec 用全片秒数；key_times_sec 也是全片秒数）。所有 sz 事件一次渲染，结果放进音效分轨。
  skill 目录按 VIDEO_STUDIO_SKILLS / studio/config.local.json 的 skillsDir 找，找不到就跳过并提示。
用法：python -I studio/audio.py films/<id>/film.json out/<id>/audio
"""
import json, math, os, subprocess, sys, wave
import numpy as np
from scipy.signal import butter, sosfilt

SR = 48000
rng = np.random.default_rng(7)

def tt(d): return np.arange(int(d * SR)) / SR
def env(d, a=0.003, dec=0.2): t = tt(d); return np.where(t < a, t / max(a, 1e-6), np.exp(-(t - a) / max(dec, 1e-6)))
def ar(d, a, r): t = tt(d); return np.minimum(1, t / max(a, 1e-6)) * np.minimum(1, np.maximum(0, d - t) / max(r, 1e-6))
def filt(x, kind, fc, o=2):
    s = butter(o, [fc[0] / (SR / 2), fc[1] / (SR / 2)], btype="band", output="sos") if kind == "bp" else butter(o, fc / (SR / 2), btype=kind, output="sos")
    return sosfilt(s, x)
def noise(d): return rng.standard_normal(int(d * SR))
def saw(f, d, det=0): ph = f * (1 + det) * tt(d); return 2 * (ph - np.floor(ph + 0.5))
def hz(n): return 440 * 2 ** ((n - 69) / 12)
def L(*xs):
    n = max(len(x) for x in xs); o = np.zeros(n)
    for x in xs: o[:len(x)] += x
    return o

# ---------- 音效库：名字 → 单声道信号 ----------
def kick(g=1, d=0.4): t = tt(d); f = 42 + 90 * np.exp(-t / 0.03); return g * (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.13))
def glass(f, d=1.4, dec=0.5): t = tt(d); return sum(a * np.sin(2 * np.pi * f * m * t) * np.exp(-t / (dec / m ** 0.6)) for m, a in [(1, 1), (2.76, .5), (5.4, .25)])
SFX = {
    "boom": lambda: L(kick(1, 0.9), 0.4 * filt(noise(1.2), "lp", 200) * env(1.2, .002, .4)),
    "slam": lambda: L(kick(0.9, 0.5), 0.6 * filt(noise(0.4), "bp", (900, 4000)) * env(0.4, .001, .03)),
    "whoosh": lambda: filt(noise(0.6), "bp", (500, 4000)) * np.sin(np.linspace(0, np.pi, int(0.6 * SR))) ** 2,
    "tick": lambda: filt(noise(0.03), "bp", (2500, 5000)) * env(0.03, .0005, .005),
    "glass": lambda: glass(hz(86)),
    "click": lambda: 0.8 * filt(noise(0.05), "hp", 3500) * env(0.05, .0005, .002),
    "rise": lambda: filt(noise(1.2), "bp", (300, 6000)) * np.linspace(0, 1, int(1.2 * SR)) ** 2,
}

# ---------- BGM：mood → 生成器 ----------
def bgm_clip(mood, d):
    if mood == "pulse":       # 八分音型 + 每拍低频
        x = np.zeros(int(d * SR)); k = 0; tm = 0.0
        while tm < d - 0.05:
            n = 45 + [0, 0, 3, 0, 7, 0, 2, 3][k % 8]
            s = filt(saw(hz(n), .2) + .5 * saw(hz(n), .2, .005), "lp", 1400) * env(.2, .002, .08)
            j = int(tm * SR); x[j:j + len(s)] += s[:len(x) - j] * 0.6
            if k % 2 == 0:
                b = kick(0.5, .3); x[j:j + len(b)] += b[:len(x) - j]
            tm += 0.25; k += 1
        return x
    if mood == "resolve":     # 长和弦
        return sum(filt(saw(hz(n), d) + saw(hz(n), d, .004), "lp", 1600) for n in (45, 52, 57, 61, 64)) / 8 * ar(d, 0.05, min(2.0, d * 0.6))
    if mood == "drone":
        return filt(saw(hz(33), d) + saw(hz(40), d, .003), "lp", 500) * ar(d, 1.0, 1.0) * 0.5
    return np.zeros(int(d * SR))

def place(bus, sig, t, g):
    """bus 是 (2, N) 立体声；sig 可以是单声道 (n,) 或立体声 (2, n)"""
    j = int(round(t * SR))
    if j >= bus.shape[1] or j < 0 and -j >= sig.shape[-1]: return
    if j < 0: sig = sig[..., -j:]; j = 0
    n = min(sig.shape[-1], bus.shape[1] - j); bus[:, j:j + n] += g * sig[..., :n]

def load_media(path, trim, dur, loop=False):
    """用 ffmpeg 把素材的声音解码成 48k 立体声浮点（从 trim 秒开始取 dur 秒）。loop 时不够长就循环"""
    cmd = ["ffmpeg", "-v", "error", "-ss", f"{max(0, trim):.3f}", "-i", path, "-vn", "-ac", "2", "-ar", str(SR), "-f", "f32le"]
    if not loop: cmd += ["-t", f"{dur:.3f}"]
    cmd += ["-"]
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0: print("读不了素材声音", os.path.basename(path), r.stderr.decode("utf-8", "ignore")[:200]); return None
    x = np.frombuffer(r.stdout, dtype=np.float32).reshape(-1, 2).T.astype(np.float64)
    if not x.shape[1]: return None
    n = int(dur * SR)
    if loop and x.shape[1] < n: x = np.tile(x, (1, n // x.shape[1] + 1))
    return x[:, :n]

def fade(x, fi, fo):
    n = x.shape[-1]
    a = min(n, int(max(fi, 0.005) * SR)); b = min(n, int(max(fo, 0.005) * SR))
    if a: x[..., :a] *= np.linspace(0, 1, a)
    if b: x[..., n - b:] *= np.linspace(1, 0, b)
    return x

def write(path, x):
    st = np.stack([x, x]) if x.ndim == 1 else x
    if not np.all(np.isfinite(st)): st = np.nan_to_num(st)
    with wave.open(path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(st, -1, 1) * 32767).astype(np.int16).T.tobytes())

def shouzhuo_dir():
    """找 shouzhuo-sfx skill 的 scripts 目录"""
    here = os.path.dirname(os.path.abspath(__file__)); cands = []
    if os.environ.get("VIDEO_STUDIO_SKILLS"): cands.append(os.environ["VIDEO_STUDIO_SKILLS"])
    for name in ("config.local.json", "config.json"):
        try: cands.append(json.load(open(os.path.join(here, name), encoding="utf-8")).get("skillsDir") or "")
        except Exception: pass
    cands.append("~/.claude/skills")
    for c in cands:
        if not c: continue
        d = os.path.join(os.path.expanduser(c), "shouzhuo-sfx", "scripts")
        if os.path.isfile(os.path.join(d, "render_sfx.py")): return d
    return None

def shouzhuo_render(events, D, out_dir):
    """把 kind=sz 的事件交给 render_sfx.py 一次渲染，返回 (2, N) 立体声；时间表写到 out_dir/sz.cues.json"""
    d = shouzhuo_dir()
    if d is None: print("未找到 shouzhuo-sfx skill，跳过", len(events), "个 sz 音效"); return None
    acts = []
    for e in events:
        a = dict(e.get("sz") or {}); a.setdefault("action", "click")
        if "at_sec" not in a and "peak_at_sec" not in a: a["at_sec"] = e["t"]
        for k in ("at_sec", "peak_at_sec"):
            if k in a: a[k] = round(min(max(0.0, float(a[k])), D - 0.01), 4)
        if "gain" in e and "gain_db" not in a: a["gain_db"] = round(20 * math.log10(max(float(e["gain"]), 1e-3)), 2)
        a.setdefault("label", e.get("desc") or e.get("id"))
        acts.append(a)
    os.makedirs(out_dir, exist_ok=True)
    out_dir = os.path.abspath(out_dir); tl = os.path.join(out_dir, "sz.actions.json"); wav = os.path.join(out_dir, "sz.wav")
    json.dump({"duration_sec": round(D, 4), "seed": 42, "actions": acts}, open(tl, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    r = subprocess.run([sys.executable, os.path.join(d, "render_sfx.py"), tl, "--out", wav, "--cues", os.path.join(out_dir, "sz.cues.json")], capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=d)
    if r.returncode != 0: print("shouzhuo-sfx 渲染失败：", (r.stderr or r.stdout).strip()[-400:]); return None
    for line in (r.stdout or "").splitlines():
        if "[warn]" in line or line.startswith("Engines"): print("shouzhuo-sfx", line.strip())
    with wave.open(wav, "rb") as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768.0
    return x.reshape(-1, 2).T

def main(film_path, out_dir):
    F = json.load(open(film_path, encoding="utf-8"))
    frames = sum(max(1, round(s["dur"] * F["fps"])) for s in F["shots"])
    D = frames / F["fps"]; N = int(round(D * SR))
    bgm = np.zeros((2, N)); sfx = np.zeros((2, N)); orig = np.zeros((2, N))
    mdir = os.path.join(os.path.dirname(os.path.abspath(film_path)), "media")
    try: assets = {a["id"]: a for a in json.load(open(os.path.join(mdir, "index.json"), encoding="utf-8"))["assets"]}
    except Exception: assets = {}
    def media_sig(m, dur, default_loop=False):
        a = assets.get(m.get("id"))
        if not a: print("素材不存在", m.get("id")); return None
        if a["kind"] not in ("audio", "video"): print("素材不是音频或视频", m.get("id")); return None
        x = load_media(os.path.join(mdir, a["file"]), float(m.get("trim", 0) or 0), dur, m.get("loop", default_loop))
        return None if x is None else fade(x, float(m.get("fadeIn", 0) or 0), float(m.get("fadeOut", 0) or 0))
    for c in F.get("bgm", []):
        if c.get("media", {}).get("id"):
            x = media_sig(c["media"], c["dur"], True)
            if x is not None: place(bgm, x, c["t"], c.get("gain", 1))
        elif c.get("mood"): place(bgm, bgm_clip(c["mood"], c["dur"]), c["t"], c.get("gain", 1))
    sz = [e for e in F.get("sfx", []) if e.get("kind") == "sz"]
    if sz:
        x = shouzhuo_render(sz, D, out_dir)
        # mix.sz：守拙音效整体的线性增益（压在口播下面；默认 1）
        if x is not None: place(sfx, x, 0, float(F.get("mix", {}).get("sz", 1)))
    for e in F.get("sfx", []):
        if e.get("kind") == "sz": continue
        if e.get("media", {}).get("id"):
            a = assets.get(e["media"]["id"]); d = float(e.get("dur") or (a or {}).get("duration") or 2)
            x = media_sig(e["media"], d)
            if x is not None: place(sfx, x, e["t"], e.get("gain", 1))
            continue
        g = SFX.get(e.get("kind"))
        if g is None: print("未知音效", e.get("kind")); continue
        place(sfx, g(), e["t"], e.get("gain", 1))
    # 直接用视频素材当画面的镜头：带上视频原声（media.volume，默认 0 = 静音）
    acc = 0
    for s_ in F["shots"]:
        n = max(1, round(s_["dur"] * F["fps"])); t0 = acc / F["fps"]; acc += n
        m = s_.get("media") or {}
        if m.get("id") and float(m.get("volume", 0) or 0) > 0:
            a = assets.get(m["id"])
            if a and a["kind"] == "video" and a.get("hasAudio"):
                x = media_sig({**m, "fadeIn": m.get("fadeIn", 0.01), "fadeOut": m.get("fadeOut", 0.01)}, n / F["fps"], m.get("loop", False))
                if x is not None: place(orig, x, t0, float(m["volume"]))
    m = F.get("mix", {})
    out = bgm * (0 if m.get("muteBgm") else m.get("bgm", 1)) + sfx * (0 if m.get("muteSfx") else m.get("sfx", 1)) + orig * (0 if m.get("muteOrig") else m.get("orig", 1))
    if N == 0: out = np.zeros((2, 0))
    peak = (np.max(np.abs(out)) if N else 0) + 1e-9
    out = out / peak; out = np.tanh(2.0 * out) / np.tanh(2.0); out *= 10 ** (-1 / 20) / (np.max(np.abs(out)) + 1e-9)
    fi = min(N, int(0.02 * SR)); out[:, :fi] *= np.linspace(0, 1, fi)
    os.makedirs(out_dir, exist_ok=True)
    sc = 10 ** (-1 / 20) / max(np.max(np.abs(bgm)), np.max(np.abs(sfx)), np.max(np.abs(orig)), 1e-9)
    write(os.path.join(out_dir, "bgm.wav"), bgm * sc)
    write(os.path.join(out_dir, "sfx.wav"), sfx * sc)
    write(os.path.join(out_dir, "orig.wav"), orig * sc)
    write(os.path.join(out_dir, "mix.wav"), out)
    print(json.dumps({"duration": D, "sfx": len(F.get("sfx", [])), "bgm": len(F.get("bgm", []))}))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
