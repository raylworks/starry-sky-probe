// 原型（用完即弃）：starry-sky ticket 17《跟随模式的对齐与平滑原型》。
// 跟随模式的方位逻辑（ADR-0004）：方位 = 陀螺仪方向 + 方位修正量 h。
//   - 手动对齐之前（自动对齐）：h 按时间常数 compassTau 缓慢跟随"罗盘方向 + 磁偏角 − 陀螺仪方向"。
//   - 手动对齐之后：h 锁定，不再看罗盘。
//   - 页面从后台恢复：一律按陀螺仪零点重置处理，用罗盘搭桥（假设"罗盘 − 星图方位"的偏差 b 不变）。
//   - 平滑：对陀螺仪方向做四元数 slerp 低通（时间常数 smoothTau），h 在平滑之后再加，所以手动对齐立即生效。
// 这里只有纯逻辑，不碰 DOM；页面（app.js）把传感器事件和操作喂进来，每帧取 frame()。
//
// 坐标：世界 ENU（X=东，Y=北，Z=天顶）。矩阵是"设备 → 世界"，列 = 设备 x/y/z 轴在世界中的方向。
// 方位（az）自北顺时针，度。
import { matFromEuler, matFromQuat } from '../geom.js';

const D = Math.PI / 180;
export const norm360 = (x) => ((x % 360) + 360) % 360;
export const wrap180 = (x) => norm360(x + 180) - 180;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// 让方位增加 h 度的旋转（绕天顶顺时针）。
export function rotAz(h) {
  const c = Math.cos(h * D), s = Math.sin(h * D);
  return [[c, s, 0], [-s, c, 0], [0, 0, 1]];
}
export const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const mulT = (a, b) => a.map((r) => b.map((s) => r[0] * s[0] + r[1] * s[1] + r[2] * s[2])); // a·bᵀ
// 两个参考系之间绕竖轴的转角：M ≈ rotAz(h) 时返回 h（只看左上 2×2，按最小二乘取转角）。
const yawOf = (m) => Math.atan2(m[0][1] - m[1][0], m[0][0] + m[1][1]) / D;

// 手机背面（设备 −z）的方位、仰角。
export function back(m) {
  const E = -m[0][2], N = -m[1][2], U = -m[2][2];
  return { az: norm360(Math.atan2(E, N) / D), el: Math.asin(clamp(U, -1, 1)) / D, v: [E, N, U] };
}

export function quatFromMat(m) {
  const tr = m[0][0] + m[1][1] + m[2][2];
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, s / 4]; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; q = [s / 4, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s, (m[2][1] - m[1][2]) / s]; }
  else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; q = [(m[0][1] + m[1][0]) / s, s / 4, (m[1][2] + m[2][1]) / s, (m[0][2] - m[2][0]) / s]; }
  else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; q = [(m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, s / 4, (m[1][0] - m[0][1]) / s]; }
  return q;
}
export function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map((x) => -x); d = -d; }
  if (d > 0.9995) { const r = a.map((x, i) => x + (b[i] - x) * t), l = Math.hypot(...r); return r.map((x) => x / l); }
  const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return a.map((x, i) => x * wa + b[i] * wb);
}
function circMean(arr) {
  let s = 0, c = 0;
  for (const x of arr) { s += Math.sin(x * D); c += Math.cos(x * D); }
  return norm360(Math.atan2(s, c) / D);
}

// 高仰角减慢（参照 StarGazer）：仰角 60° 以上逐渐减慢，到 85° 时跟随速度降到 35%。
export const highElFactor = (el) => 1 - 0.65 * clamp((el - 60) / 25, 0, 1);

export class Heading {
  constructor(params = {}) {
    this.p = { compassTau: 10, smoothTau: 100, highElSlow: false, decl: 0, ...params };
    this.stage = 'auto';   // 'auto' 自动对齐；'locked' 已手动对齐
    this.h = null;         // 方位修正量（度）；null = 还没有罗盘读数
    this.hStar = null;     // 罗盘给出的修正量（罗盘方向 + 磁偏角 − 陀螺仪方向）
    this.b = null;         // 罗盘偏差 = hStar − h，按 1 秒低通；搭桥用
    this.G = null; this.tG = 0; // 最新的陀螺仪方向（矩阵）
    this.C = null; this.tC = 0; // 最新的罗盘方向
    this.tLastPair = 0;
    this.hist = [];        // 最近 1.5 秒的陀螺仪方向，供"按下那一刻"取值
    this.qs = null; this.tFrame = 0; this.snap = true;
    this.pending = null;   // 从后台恢复、正在搭桥
    this.hiddenAt = null;
    this.zeroDropped = 0;
    this.lockedAt = null;  // 最近一次手动对齐的时刻
    this.log = [];         // 给页面取走的事件
  }
  set(params) { Object.assign(this.p, params); }
  emit(t, kind, data) { this.log.push({ t, kind, ...data }); }

  // ---- 传感器 ----
  // 相对方向（deviceorientation，absolute === false）。返回 false 表示丢掉了这一条。
  gyro(t, a, b, g) {
    if (a == null) return false;
    if (a === 0 && b === 0 && g === 0) { this.zeroDropped++; this.emit(t, 'zeroDropped', {}); return false; }
    this.G = matFromEuler(a, b, g); this.tG = t;
    this.hist.push({ t, G: this.G });
    while (this.hist.length && this.hist[0].t < t - 1500) this.hist.shift();
    return true;
  }
  // 罗盘方向（deviceorientationabsolute）。
  compass(t, a, b, g) {
    if (a == null) return false;
    this.C = matFromEuler(a, b, g); this.tC = t;
    // 和最新的陀螺仪读数配对。Chromium 只在角度变化 ≥0.1° 时发事件，所以较旧的陀螺仪读数在手机静止时仍然有效。
    if (!this.G) return true;
    const T = mul(rotAz(this.p.decl), this.C);     // 罗盘方向 + 磁偏角（磁北 → 真北）
    const hStar = norm360(yawOf(mulT(T, this.G)));
    this.hStar = hStar;
    const dt = Math.min(1000, t - this.tLastPair);
    this.tLastPair = t;
    if (this.pending) {
      const P = this.pending;
      P.samples.push(hStar);
      this.h = norm360(circMean(P.samples) - P.b);
      if (P.samples.length >= 10 || t - P.t0 >= 800) {
        this.emit(t, 'bridged', { b: P.b, n: P.samples.length, h: this.h, hBeforeHide: P.hBeforeHide, stage: this.stage, hiddenMs: P.hiddenMs });
        this.pending = null;
      }
      this.snap = true;
      return true;
    }
    if (this.h == null) { this.h = hStar; this.b = 0; this.emit(t, 'autoInit', { h: hStar }); return true; }
    if (this.stage === 'auto') this.h = norm360(this.h + wrap180(hStar - this.h) * (1 - Math.exp(-dt / (this.p.compassTau * 1000))));
    const d = wrap180(hStar - this.h);
    this.b = this.b == null ? d : this.b + wrap180(d - this.b) * (1 - Math.exp(-dt / 1000));
    return true;
  }

  // ---- 操作 ----
  // 手动对齐：方位改 dh 度（拖动、一键都走这里），立即生效并锁定。
  shift(t, dh, how) {
    if (this.h == null) return false;
    const before = this.h;
    this.h = norm360(this.h + dh);
    if (this.b != null) this.b = wrap180(this.b - dh);
    this.stage = 'locked'; this.lockedAt = t;
    this.emit(t, 'shift', { how, dh, before, after: this.h });
    return true;
  }
  // 恢复自动对齐：丢掉手动对齐，直接回到罗盘给的值（按 1 秒低通过的），再继续慢慢跟随。
  resetAuto(t) {
    if (this.h == null) return;
    const before = this.h;
    if (this.b != null) this.h = norm360(this.h + this.b);
    this.b = 0; this.stage = 'auto'; this.lockedAt = null;
    this.emit(t, 'resetAuto', { before, after: this.h });
  }
  hide(t) {
    this.hiddenAt = t;
    this.emit(t, 'hide', { b: this.b, h: this.h, stage: this.stage });
  }
  show(t) {
    // 一律按陀螺仪零点重置处理：旧的陀螺仪读数作废，等新的读数配上罗盘后搭桥。
    this.pending = { t0: t, b: this.b ?? 0, samples: [], hBeforeHide: this.h, hiddenMs: this.hiddenAt == null ? null : t - this.hiddenAt };
    this.G = null; this.hist = []; this.qs = null; this.snap = true;
    this.emit(t, 'show', { b: this.b });
  }

  // ---- 取值 ----
  // 某一时刻（不晚于 t 的最近一条）的陀螺仪方向，加上当前修正量，不经过平滑。
  rawAt(t) {
    if (this.h == null || (this.pending && !this.pending.samples.length)) return null;
    let G = this.G;
    for (let i = this.hist.length - 1; i >= 0; i--) if (this.hist[i].t <= t) { G = this.hist[i].G; break; }
    return G ? mul(rotAz(this.h), G) : null;
  }
  raw() { return this.G && this.h != null && !(this.pending && !this.pending.samples.length) ? mul(rotAz(this.h), this.G) : null; }
  // 每帧调用：返回画星图用的方向矩阵（平滑后的陀螺仪方向 + 修正量）。
  frame(t) {
    if (!this.G || this.h == null) return null;
    if (this.pending && !this.pending.samples.length) return null; // 搭桥前，旧修正量配不上新零点
    const q = quatFromMat(this.G);
    const dt = Math.min(200, t - this.tFrame);
    this.tFrame = t;
    let tau = this.p.smoothTau;
    if (this.p.highElSlow) tau /= highElFactor(back(this.G).el);
    if (!this.qs || this.snap || tau <= 0) { this.qs = q; this.snap = false; }
    else this.qs = slerp(this.qs, q, 1 - Math.exp(-dt / tau));
    return mul(rotAz(this.h), matFromQuat(this.qs));
  }
}
