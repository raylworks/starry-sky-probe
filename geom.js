// 探针页与离线分析共用的几何与统计函数（ES module）。
// 世界坐标：X=东，Y=北（磁北或任意基准，取决于数据源），Z=天顶。
export const D = Math.PI / 180;

// W3C Device Orientation：R = Rz(α)·Rx(β)·Ry(γ)，把设备坐标变换到世界坐标。
export function matFromEuler(a, b, g) {
  const ca = Math.cos(a * D), sa = Math.sin(a * D);
  const cb = Math.cos(b * D), sb = Math.sin(b * D);
  const cg = Math.cos(g * D), sg = Math.sin(g * D);
  return [
    [ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg],
    [sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg],
    [-cb * sg, sb, cb * cg],
  ];
}

// 四元数 [x, y, z, w]（Generic Sensor 的 quaternion）→ 旋转矩阵（设备 → 世界）。
export function matFromQuat(q) {
  const [x, y, z, w] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

export const transpose = (m) => m[0].map((_, i) => m.map((r) => r[i]));

// 手机背面（设备 −z）在世界坐标中的方向 → { az: 方位（自 Y 顺时针，度）, el: 仰角（度） }
export function backDir(m) {
  const E = -m[0][2], N = -m[1][2], U = -m[2][2];
  return { az: norm360(Math.atan2(E, N) / D), el: Math.asin(clamp(U, -1, 1)) / D };
}

export const backFromEuler = (a, b, g) => backDir(matFromEuler(a, b, g));
export const backFromQuat = (q) => backDir(matFromQuat(q));
export const backFromQuatT = (q) => backDir(transpose(matFromQuat(q)));

export const norm360 = (x) => ((x % 360) + 360) % 360;
export const wrap180 = (x) => norm360(x + 180) - 180;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// 角度统计：方位用圆周均值；std 与峰峰值都以均值为中心展开计算。
export function angleStats(values, circular) {
  const n = values.length;
  if (!n) return null;
  let mean;
  if (circular) {
    let s = 0, c = 0;
    for (const v of values) { s += Math.sin(v * D); c += Math.cos(v * D); }
    mean = norm360(Math.atan2(s, c) / D);
  } else {
    mean = values.reduce((p, v) => p + v, 0) / n;
  }
  const dev = values.map((v) => (circular ? wrap180(v - mean) : v - mean));
  const std = Math.sqrt(dev.reduce((p, d) => p + d * d, 0) / n);
  const min = Math.min(...dev), max = Math.max(...dev);
  return { n, mean: r2(mean), std: r2(std), p2p: r2(max - min), maxAbs: r2(Math.max(-min, max)) };
}

export const r2 = (x) => Math.round(x * 100) / 100;
