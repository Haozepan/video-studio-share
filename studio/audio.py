"""按 film.json 合成声音（numpy，零素材），输出三个文件：
  out/<film>/audio/bgm.wav   BGM 分轨（按 bgm 片段的 mood 生成）
  out/<film>/audio/sfx.wav   音效分轨（每个 sfx 事件一个音）
  out/<film>/audio/mix.wav   最终混音 = bgm × mix.bgm + sfx × mix.sfx，峰值归位 + tanh 软压到 −1 dBFS
编辑器预览和最终导出都播放同一个 mix.wav，所以听到的就是导出的。
用法：python -I studio/audio.py films/<id>/film.json out/<id>/audio
"""
import json, math, os, sys, wave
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
    j = int(round(t * SR))
    if j >= len(bus): return
    n = min(len(sig), len(bus) - j); bus[j:j + n] += g * sig[:n]

def write(path, x):
    st = np.stack([x, x]) if x.ndim == 1 else x
    with wave.open(path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(st, -1, 1) * 32767).astype(np.int16).T.tobytes())

def main(film_path, out_dir):
    F = json.load(open(film_path, encoding="utf-8"))
    frames = sum(max(1, round(s["dur"] * F["fps"])) for s in F["shots"])
    D = frames / F["fps"]; N = int(round(D * SR))
    bgm = np.zeros(N); sfx = np.zeros(N)
    for c in F.get("bgm", []):
        place(bgm, bgm_clip(c["mood"], c["dur"]), c["t"], c.get("gain", 1))
    for e in F.get("sfx", []):
        g = SFX.get(e["kind"])
        if g is None: print("未知音效", e["kind"]); continue
        place(sfx, g(), e["t"], e.get("gain", 1))
    m = F.get("mix", {})
    out = bgm * (0 if m.get("muteBgm") else m.get("bgm", 1)) + sfx * (0 if m.get("muteSfx") else m.get("sfx", 1))
    peak = np.max(np.abs(out)) + 1e-9
    out = out / peak; out = np.tanh(2.0 * out) / np.tanh(2.0); out *= 10 ** (-1 / 20) / (np.max(np.abs(out)) + 1e-9)
    fi = int(0.02 * SR); out[:fi] *= np.linspace(0, 1, fi)
    os.makedirs(out_dir, exist_ok=True)
    sc = 10 ** (-1 / 20) / max(np.max(np.abs(bgm)), np.max(np.abs(sfx)), 1e-9)
    write(os.path.join(out_dir, "bgm.wav"), bgm * sc)
    write(os.path.join(out_dir, "sfx.wav"), sfx * sc)
    write(os.path.join(out_dir, "mix.wav"), out)
    print(json.dumps({"duration": D, "sfx": len(F.get("sfx", [])), "bgm": len(F.get("bgm", []))}))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
