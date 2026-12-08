/* 共享动画数学：全部是时间的纯函数（不用 Math.random / Date.now / 定时器 / CSS 动画），
   这是分段缓存成立的前提：同样的输入，每次渲出同样的帧。
   注意：改这个文件会让所有镜头的缓存失效（所有场景都依赖它）。 */
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const seg = (t: number, a: number, b: number) => clamp((t - a) / Math.max(1e-6, b - a));
export const eOut = (k: number) => 1 - Math.pow(1 - k, 3);
export const eOut5 = (k: number) => 1 - Math.pow(1 - k, 5);
export const eInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
export const hash = (n: number, s = 1) => { const x = Math.sin(n * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
