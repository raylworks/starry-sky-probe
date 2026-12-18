// 原型（用完即弃）：starry-sky ticket 17《跟随模式的对齐与平滑原型》。
// 页面外壳：星图（沿用认星原型 ../identify/）、对齐交互、"核对"、测试步骤、记录与导出。
// 方位逻辑在 heading.js。
import { STARS } from '../identify/stars.js';
import { Heading, back, wrap180, norm360 } from './heading.js';
import geomag from './geomagnetism.js';

const A = window.Astronomy;
const D = Math.PI / 180;
const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const r1 = (x) => Math.round(x * 10) / 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sgn = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1) + '°';
const vibrate = (p) => navigator.vibrate && navigator.vibrate(p);
const now = () => performance.now();

// ---------------- 设置（只在内存里） ----------------
const S = {
  alignMethod: 'both', entry: 'button', tapTargets: 'mag1', sunTarget: false, reticle: true,
  smoothTau: 100, highElSlow: false, compassTau: 10, declOn: true, checkCam: false, prompt: 'A', fov: 50,
};
const BOOL = new Set(['sunTarget', 'reticle', 'highElSlow', 'declOn', 'checkCam']);
const heading = new Heading({ compassTau: S.compassTau, smoothTau: S.smoothTau, highElSlow: S.highElSlow });
const canDrag = () => S.alignMethod !== 'tap';
const canTap = () => S.alignMethod !== 'drag';

// ---------------- 观测地点与磁偏角（经纬度一律先取整到 0.1°） ----------------
let geo = { lat: 39.9, lon: 116.4, src: '北京（默认）' };
let decl = 0;
function updateDecl() {
  decl = geomag.model(new Date(), { allowOutOfBoundsModel: true }).point([geo.lat, geo.lon]).decl;
  heading.set({ decl: S.declOn ? decl : 0 });
}

// ---------------- 天体 ----------------
// 世界坐标 ENU：X=东，Y=北，Z=天顶。不做大气折射（同认星原型）；"核对"时另外给真值加上折射。
const TYPE = { star: '恒星', planet: '行星', moon: '月亮' };
const objs = STARS.map(([ra, dec, mag, ci, name]) => ({
  kind: 'star', name, mag, color: starColor(ci),
  eqj: [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)], enu: [0, 0, 1],
}));
const PLANETS = [['Mercury', '水星', '#ddd'], ['Venus', '金星', '#fff6d8'], ['Mars', '火星', '#ff9a6a'], ['Jupiter', '木星', '#ffe8c0'], ['Saturn', '土星', '#f3dc9a']];
for (const [body, name, color] of PLANETS) objs.push({ kind: 'planet', body, name, mag: 0, color, enu: [0, 0, 1] });
objs.push({ kind: 'moon', body: 'Moon', name: '月亮', mag: -10, color: '#fff7d6', enu: [0, 0, 1], phase: 1 });
objs.push({ kind: 'sun', body: 'Sun', name: '', title: '太阳', mag: -26.7, color: '#ffd36a', enu: [0, 0, 1] }); // 太阳不是天体：不标注
const titleOf = (o) => o.title || o.name;
function starColor(ci) {
  if (ci < -0.1) return '#b8ccff';
  if (ci < 0.3) return '#e8eeff';
  if (ci < 0.7) return '#fff8ea';
  if (ci < 1.2) return '#ffe6b8';
  return '#ffcc9a';
}
function horFrame(date) {
  const time = A.MakeTime(date), obs = new A.Observer(geo.lat, geo.lon, 0), r = A.Rotation_EQJ_HOR(time, obs).rot;
  // astronomy-engine 的 HOR 向量：x=北，y=西，z=天顶 → ENU = (−y, x, z)
  const toEnu = (v) => {
    const x = r[0][0] * v[0] + r[1][0] * v[1] + r[2][0] * v[2];
    const y = r[0][1] * v[0] + r[1][1] * v[1] + r[2][1] * v[2];
    const z = r[0][2] * v[0] + r[1][2] * v[1] + r[2][2] * v[2];
    return [-y, x, z];
  };
  return { time, obs, toEnu };
}
function dirOf(o, F) {
  if (o.kind === 'star') return F.toEnu(o.eqj);
  const eq = A.Equator(A.Body[o.body], F.time, F.obs, false, true);
  return F.toEnu(norm([eq.vec.x, eq.vec.y, eq.vec.z]));
}
function updateSky() {
  const F = horFrame(new Date());
  for (const o of objs) {
    o.enu = dirOf(o, F);
    if (o.kind === 'planet' || o.kind === 'moon') {
      const il = A.Illumination(A.Body[o.body], F.time);
      o.mag = il.mag;
      if (o.kind === 'moon') o.phase = il.phase_fraction;
    }
  }
}
const azEl = (v) => ({ az: norm360(Math.atan2(v[0], v[1]) / D), el: Math.asin(clamp(v[2], -1, 1)) / D });
const DIR8 = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const dirName = (az) => DIR8[Math.round(norm360(az) / 45) % 8];
updateSky();
setInterval(updateSky, 5000);

// ---------------- 记录（IndexedDB，测完导出 JSON） ----------------
const session = Math.random().toString(36).slice(2, 8);
const ua = navigator.userAgent;
const sm = ua.match(/SamsungBrowser\/([\d.]+)/), cm = ua.match(/Chrome\/([\d.]+)/);
const browser = sm ? 'samsung-' + sm[1] : cm ? 'chrome-' + cm[1] : 'other';
let started = false, saved = 0, buf = { rel: [], abs: [], st: [] };
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('align-proto', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('recs', { autoIncrement: true });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
function store(mode, fn) {
  return dbp.then((db) => new Promise((res, rej) => {
    const tx = db.transaction('recs', mode), req = fn(tx.objectStore('recs'));
    tx.oncomplete = () => res(req.result);
    tx.onerror = () => rej(tx.error);
  }));
}
store('readonly', (s) => s.count()).then((n) => (saved = n));
function put(rec) { return store('readwrite', (s) => s.add(rec)).then(() => saved++).catch((e) => console.warn('保存失败', e)); }
function recEvent(kind, data = {}) {
  const t = data.t ?? now();
  return put({ type: 'event', session, kind, ...data, t: Math.round(t), wall: Date.now() });
}
function flush() {
  if (!started || (!buf.rel.length && !buf.abs.length && !buf.st.length)) return;
  const b = buf; buf = { rel: [], abs: [], st: [] };
  put({ type: 'chunk', session, wall: Date.now(), ...b });
}
setInterval(flush, 2000);
setInterval(() => { // 状态快照 5 Hz：[t, 已手动对齐?, 修正量 h, 罗盘给的 h*, 罗盘偏差 b]
  if (started && heading.h != null) buf.st.push([Math.round(now()), heading.stage === 'locked' ? 1 : 0, r2(heading.h), r2(heading.hStar), r2(heading.b)]);
}, 200);
function drain() { // heading.js 的事件 → 记录；拖动过程中的 shift 合并成一条 drag 事件
  for (const ev of heading.log) if (!(ev.kind === 'shift' && ev.how === 'drag')) recEvent(ev.kind, ev);
  heading.log.length = 0;
}
async function exportFile(asText) {
  flush();
  await sleep(300);
  const all = await store('readonly', (s) => s.getAll());
  const name = `align-${browser}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.json` + (asText ? '.txt' : '');
  return new File([JSON.stringify(all)], name, { type: asText ? 'text/plain' : 'application/json' });
}
async function download() {
  const f = await exportFile(), a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = f.name; a.click();
  $('exportMsg').textContent = `已生成 ${f.name}（${(f.size / 1024).toFixed(0)} KB），在"下载"里`;
}
async function share() {
  const f = await exportFile(true);
  try {
    if (!navigator.canShare?.({ files: [f] })) throw new Error('浏览器不支持分享文件，请用"下载文件"');
    await navigator.share({ files: [f], title: f.name });
    $('exportMsg').textContent = `已分享 ${f.name}（${(f.size / 1024).toFixed(0)} KB）`;
  } catch (e) { $('exportMsg').textContent = '分享失败：' + e.message; }
}
async function clearAll() {
  if (!confirm(`清空本浏览器里的 ${saved} 条记录？请先确认已导出。`)) return;
  await store('readwrite', (s) => s.clear()); saved = 0; $('exportMsg').textContent = '已清空';
}
for (const b of document.querySelectorAll('.share')) b.onclick = share;
for (const b of document.querySelectorAll('.download')) b.onclick = download;
for (const b of document.querySelectorAll('.clear')) b.onclick = clearAll;

// ---------------- 传感器 ----------------
const stamps = { rel: [], abs: [] };
let relAbsolute = 0, nullAbs = 0, chk = null;
function hz(k) { const a = stamps[k], cut = now() - 2000; while (a.length && a[0] < cut) a.shift(); return Math.round(a.length / 2); }
function onRel(e) {
  const t = now();
  if (e.absolute) { relAbsolute++; return; } // 拿不到相对方向时 Chromium 会退回绝对方向，这种不算陀螺仪
  buf.rel.push([Math.round(t), r2(e.alpha), r2(e.beta), r2(e.gamma)]);
  stamps.rel.push(t);
  if (heading.gyro(t, e.alpha, e.beta, e.gamma) && chk && t >= chk.t0 && t <= chk.t1) {
    const R = heading.raw();
    if (R) { chk.ps.push(back(R).v); chk.gs.push(back(heading.G).v); }
  }
  drain();
}
function onAbs(e) {
  const t = now();
  buf.abs.push([Math.round(t), r2(e.alpha), r2(e.beta), r2(e.gamma)]);
  if (e.alpha == null) { nullAbs++; return; }
  stamps.abs.push(t);
  heading.compass(t, e.alpha, e.beta, e.gamma);
  if (chk && t >= chk.t0 && t <= chk.t1) chk.cs.push(back(heading.C).v);
  drain();
}
function startSensors() {
  window.addEventListener('deviceorientation', onRel);
  window.addEventListener('deviceorientationabsolute', onAbs);
}

// ---------------- 视图 ----------------
const cv = $('sky'), ctx = cv.getContext('2d');
let W = 0, H = 0, dpr = 1;
function resize() { dpr = Math.min(window.devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; }
addEventListener('resize', resize);
resize();

let lastM = null;
function camera() {
  const m = heading.frame(now()) || lastM;
  if (!m) return null;
  lastM = m;
  const f = [-m[0][2], -m[1][2], -m[2][2]];
  let u = [m[0][1], m[1][1], m[2][1]];
  u = norm(add(u, f, -dot(u, f)));
  const r = cross(f, u);
  const ang = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * D;
  const sr = add(r.map((x) => x * Math.cos(ang)), u, Math.sin(ang));
  const su = add(u.map((x) => x * Math.cos(ang)), r, -Math.sin(ang));
  return { f, sr, su, k: (W / 2) / Math.tan(S.fov * D / 2) };
}
function project(cam, v) {
  const z = dot(v, cam.f);
  if (z <= 0.02) return null;
  return [W / 2 + cam.k * dot(v, cam.sr) / z, H / 2 - cam.k * dot(v, cam.su) / z];
}

// ---------------- 绘制 ----------------
const LABEL_MAG = 2;
let flash = null; // { o, until, color }：刚对齐或核对的天体画个圈
function dotRadius(o) {
  if (o.kind === 'moon' || o.kind === 'sun') return Math.max(10, (W / 2) / Math.tan(S.fov * D / 2) * Math.tan(0.26 * D));
  return clamp(3.4 - 0.7 * o.mag, 0.7, 7) + (o.kind === 'planet' ? 0.6 : 0);
}
function draw() {
  const cam = camera();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#060c1c';
  ctx.fillRect(0, 0, W, H);
  if (!cam) {
    ctx.fillStyle = '#9ab'; ctx.font = '16px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(started ? '等待方向数据…' : '', W / 2, H / 2);
    requestAnimationFrame(draw);
    return;
  }
  for (const o of objs) {
    const p = project(cam, o.enu);
    o.sx = p ? p[0] : NaN; o.sy = p ? p[1] : NaN;
    o.vis = !!p && p[0] > -20 && p[0] < W + 20 && p[1] > -20 && p[1] < H + 20;
    o.up = o.enu[2] > 0;
    if (!o.vis) continue;
    const r = dotRadius(o);
    if (o.kind === 'moon') drawMoon(o, r);
    else if (o.kind === 'sun') { ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(o.sx, o.sy, r, 0, 7); ctx.fill(); }
    else {
      if (o.mag < 1.2) {
        const g = ctx.createRadialGradient(o.sx, o.sy, 0, o.sx, o.sy, r * 3.2);
        g.addColorStop(0, hexA(o.color, 0.45)); g.addColorStop(1, hexA(o.color, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(o.sx, o.sy, r * 3.2, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = clamp(1.25 - o.mag * 0.16, 0.35, 1);
      ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(o.sx, o.sy, r, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  drawGround(cam);
  drawLabels();
  if (S.reticle) drawReticle();
  if (flash && now() < flash.until && flash.o.vis) {
    ctx.strokeStyle = flash.color; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(flash.o.sx, flash.o.sy, dotRadius(flash.o) + 9, 0, 7); ctx.stroke();
  }
  requestAnimationFrame(draw);
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1).length === 3 ? hex.slice(1).replace(/./g, (c) => c + c) : hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
function drawMoon(o, r) {
  ctx.fillStyle = '#3a3a33'; ctx.beginPath(); ctx.arc(o.sx, o.sy, r, 0, 7); ctx.fill();
  const k = 1 - 2 * o.phase;
  ctx.fillStyle = o.color; ctx.beginPath();
  ctx.arc(o.sx, o.sy, r, -Math.PI / 2, Math.PI / 2);
  ctx.ellipse(o.sx, o.sy, Math.abs(k) * r, r, 0, Math.PI / 2, -Math.PI / 2, k > 0);
  ctx.fill();
}
function drawGround(cam) {
  const g = (x, y) => cam.f[2] + ((x - W / 2) / cam.k) * cam.sr[2] - ((y - H / 2) / cam.k) * cam.su[2];
  const corners = [[0, 0], [W, 0], [W, H], [0, H]];
  const poly = [], line = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], ga = g(...a), gb = g(...b);
    if (ga < 0) poly.push(a);
    if ((ga < 0) !== (gb < 0)) { const t = ga / (ga - gb), p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; poly.push(p); line.push(p); }
  }
  if (poly.length >= 3) {
    ctx.fillStyle = 'rgba(38,30,22,0.88)';
    ctx.beginPath(); poly.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); ctx.fill();
  }
  if (line.length === 2) { ctx.strokeStyle = '#7a6a50'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(...line[0]); ctx.lineTo(...line[1]); ctx.stroke(); }
  ctx.font = '600 15px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  DIR8.forEach((name, i) => {
    const az = i * 45 * D, p = project(cam, [Math.sin(az), Math.cos(az), 0]);
    if (!p || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) return;
    ctx.fillStyle = i % 2 ? '#a89470' : '#e0c890';
    ctx.fillText(name, p[0], p[1] + 4);
  });
}
// 常驻标注：亮于 2 等的恒星、行星、月亮；允许重叠（ticket 06 的结论）。
function drawLabels() {
  for (const o of objs) {
    if (!o.vis || !o.up || !o.name || (o.kind === 'star' && o.mag > LABEL_MAG)) continue;
    const big = o.kind !== 'star' || o.mag < 1;
    const f1 = big ? '700 17px system-ui, sans-serif' : '15px system-ui, sans-serif';
    const x = o.sx + dotRadius(o) + 3, y = o.sy;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.font = f1; const w1 = ctx.measureText(o.name).width;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,12,28,.85)'; ctx.strokeText(o.name, x, y);
    ctx.fillStyle = o.kind === 'star' ? '#dde6ff' : '#ffe29a'; ctx.fillText(o.name, x, y);
    ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#8fb0d8'; ctx.fillText(TYPE[o.kind], x + w1 + 4, y + 1);
  }
}
function drawReticle() {
  ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(W / 2, H / 2, 14, 0, 7); ctx.stroke();
  ctx.beginPath();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(W / 2 + dx * 18, H / 2 + dy * 18); ctx.lineTo(W / 2 + dx * 28, H / 2 + dy * 28); }
  ctx.stroke();
}

// ---------------- 提示 ----------------
let toastTimer;
function toast(text, ms = 4000) {
  const t = $('toast'); t.textContent = text; t.style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = 'none'), ms);
}
$('toast').onclick = () => ($('toast').style.display = 'none');
function banner(text) { const b = $('banner'); b.style.display = text ? 'block' : 'none'; b.textContent = text || ''; }
// 进入跟随模式时的对齐提示：两种写法 × 三种对齐方式。
function promptText() {
  const how = { button: '点右下角的"对齐"', panel: '在设置里点"对齐"', longpress: '按住星图不动约半秒' }[S.entry];
  const T = {
    A: {
      drag: '如果星图和天上对不上，用手指左右拖动星图，把标注挪到真的星星旁边。',
      tap: `如果星图和天上对不上，把手机对准一颗认得的亮星，${how}。`,
      both: `如果星图和天上对不上，左右拖动星图；或者把手机对准一颗认得的亮星，${how}。`,
    },
    B: {
      drag: '标注没对上真星星？左右拖一拖星图。',
      tap: `标注没对上真星星？对准一颗认得的亮星，${how}。`,
      both: `标注没对上真星星？左右拖一拖星图，或者对准一颗亮星，${how}。`,
    },
  };
  return T[S.prompt][S.alignMethod];
}
function showPrompt() { const text = promptText(); toast(text, 6000); recEvent('prompt', { variant: S.prompt, alignMethod: S.alignMethod, entry: S.entry, text }); }
$('showPrompt').onclick = () => { closePanel(); showPrompt(); };

// ---------------- 一键对齐 ----------------
function alignCandidates() {
  return objs.filter((o) => o.up && (o.kind === 'planet' || o.kind === 'moon' || (o.kind === 'sun' && S.sunTarget) ||
    (o.kind === 'star' && o.name && o.mag < (S.tapTargets === 'mag1' ? 1 : LABEL_MAG))));
}
// 只改方位：在仰角相近（±12°）、方位差不超过 60° 的目标里，挑"方位差 × cos 仰角"和"3 × 仰角差"合起来最近的一个。
function doAlign(entry, tRef) {
  const R = heading.rawAt(tRef) || heading.raw();
  if (!R) { toast('还没有方向数据'); return; }
  const p = back(R);
  if (p.el > 75) { toast('太靠近头顶了，换一颗低一点的亮星再对齐。'); recEvent('align', { entry, ok: false, why: 'tooHigh', p: { az: r2(p.az), el: r2(p.el) } }); return; }
  const cands = [];
  for (const o of alignCandidates()) {
    const s = azEl(o.enu);
    if (s.el < 3 || s.el > 80) continue;
    const dAz = wrap180(s.az - p.az), dEl = s.el - p.el;
    if (Math.abs(dEl) > 12 || Math.abs(dAz) > 60) continue;
    cands.push({ o, s, dAz, dEl, score: Math.hypot(dAz * Math.cos(p.el * D), 3 * dEl) });
  }
  cands.sort((a, b) => a.score - b.score);
  const info = { entry, tapTargets: S.tapTargets, sunTarget: S.sunTarget, stage: heading.stage, p: { az: r2(p.az), el: r2(p.el) },
    cands: cands.slice(0, 5).map((c) => ({ name: titleOf(c.o), az: r2(c.s.az), el: r2(c.s.el), dAz: r2(c.dAz), dEl: r2(c.dEl), score: r2(c.score) })) };
  if (!cands.length) { toast('附近没有能用来对齐的亮天体。把手机对准一颗亮星再试。'); recEvent('align', { ...info, ok: false, why: 'none' }); return; }
  const c = cands[0];
  heading.shift(now(), c.dAz, 'tap:' + entry);
  drain();
  flash = { o: c.o, until: now() + 3000, color: '#6cf' };
  vibrate(60);
  toast(`已对齐到${titleOf(c.o)}（方位改了 ${sgn(c.dAz)}）`, 3000);
  recEvent('align', { ...info, ok: true, target: titleOf(c.o), dAz: r2(c.dAz) });
}
$('alignBtn').addEventListener('pointerdown', (e) => { e.preventDefault(); doAlign('button', now()); });
$('panelAlign').addEventListener('pointerdown', (e) => { e.preventDefault(); const t = now(); closePanel(); doAlign('panel', t); });
$('resetAuto').onclick = () => { heading.resetAuto(now()); drain(); closePanel(); toast('已恢复自动对齐', 2500); };

// ---------------- 核对（测试用）：对准一个天体，记下星图和罗盘各差多少 ----------------
function meanDir(vs) {
  if (!vs.length) return null;
  const s = norm(vs.reduce((a, v) => add(a, v), [0, 0, 0]));
  return { ...azEl(s), v: s };
}
function sepDeg(a, b) { return Math.acos(clamp(dot(a, b), -1, 1)) / D; }
function checkCandidates(p) {
  return objs.filter((o) => o.enu[2] > 0 && (o.kind !== 'star' || (o.name && o.mag <= 3)))
    .map((o) => ({ o, sep: sepDeg(p.v, o.enu) })).sort((a, b) => a.sep - b.sep).slice(0, 12);
}
let chkBusy = false;
async function collect(tRef, mode) {
  if (chkBusy) return;
  if (!heading.raw()) { toast('还没有方向数据'); return; }
  chkBusy = true;
  vibrate(40);
  chk = { t0: tRef + 300, t1: tRef + 2300, ps: [], gs: [], cs: [] };
  banner('保持对准，别动…');
  await sleep(Math.max(0, chk.t1 - now()) + 30);
  banner('');
  vibrate([60, 60, 60]);
  const c = chk; chk = null;
  if (!c.ps.length) { c.ps.push(back(heading.raw()).v); c.gs.push(back(heading.G).v); }
  if (!c.cs.length && heading.C) c.cs.push(back(heading.C).v);
  const p = meanDir(c.ps), g = meanDir(c.gs), cmp = meanDir(c.cs);
  const info = { mode, n: c.ps.length, nCompass: c.cs.length, stage: heading.stage, h: r2(heading.h), b: r2(heading.b), smoothTau: S.smoothTau,
    compassTau: S.compassTau, declOn: S.declOn, decl: r2(decl), sinceAlignS: heading.lockedAt == null ? null : Math.round((now() - heading.lockedAt) / 1000),
    p: { az: r2(p.az), el: r2(p.el) }, gyro: { az: r2(g.az), el: r2(g.el) }, compass: cmp && { az: r2(cmp.az), el: r2(cmp.el) }, tRef: Math.round(tRef) };
  const list = checkCandidates(p);
  pick(list.map((x) => `${titleOf(x.o)} · ${x.o.kind === 'star' ? x.o.mag.toFixed(1) + ' 等' : TYPE[x.o.kind] || '太阳'} · 差 ${x.sep.toFixed(1)}°`), (i) => {
    chkBusy = false;
    if (i < 0) { recEvent('check', { ...info, target: null }); return; }
    const o = list[i].o;
    const sv = dirOf(o, horFrame(new Date()));
    const s = azEl(sv), elApp = s.el + A.Refraction('normal', s.el);
    const sApp = [Math.sin(s.az * D) * Math.cos(elApp * D), Math.cos(s.az * D) * Math.cos(elApp * D), Math.sin(elApp * D)];
    const daz = wrap180(p.az - s.az), del = p.el - elApp, sep = sepDeg(p.v, sApp);
    const res = { target: titleOf(o), truth: { az: r1(s.az), el: r1(elApp) }, err: { daz: r2(daz), dazSky: r2(daz * Math.cos(s.el * D)), del: r2(del), sep: r2(sep) } };
    let line2 = '';
    if (cmp) {
      const cRaw = wrap180(cmp.az - s.az), cDecl = wrap180(cmp.az + decl - s.az);
      res.compassErr = { raw: r2(cRaw), withDecl: r2(cDecl), del: r2(cmp.el - elApp) };
      line2 = `\n罗盘方位差：不修正 ${sgn(cRaw)}，修正磁偏角后 ${sgn(cDecl)}`;
    }
    flash = { o, until: now() + 3000, color: '#ff7ad0' };
    recEvent('check', { ...info, ...res });
    toast(`核对 ${titleOf(o)}：星图差 ${sep.toFixed(1)}°（方位 ${sgn(daz)}，仰角 ${sgn(del)}）${line2}`, 7000);
  });
}
function pick(labels, cb) {
  const list = $('pickerList');
  list.innerHTML = '';
  labels.forEach((l, i) => { const b = document.createElement('button'); b.textContent = l; b.onclick = () => { $('picker').style.display = 'none'; cb(i); }; list.append(b); });
  const c = document.createElement('button'); c.className = 'cancel'; c.textContent = '都不是（不记这一次）';
  c.onclick = () => { $('picker').style.display = 'none'; cb(-1); };
  list.append(c);
  $('picker').style.display = 'block';
}
$('checkBtn').addEventListener('pointerdown', (e) => { e.preventDefault(); if (S.checkCam) openCam(); else collect(now(), 'eye'); });

let stream = null, hudTimer = null;
async function openCam() {
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
  catch (e) { toast('摄像头打开失败：' + e.message); return; }
  $('video').srcObject = stream; $('cam').style.display = 'block';
  hudTimer = setInterval(() => {
    const R = heading.raw(), p = R && back(R);
    $('hud').textContent = p ? `指向 方位 ${p.az.toFixed(1)}° 仰角 ${p.el.toFixed(1)}°\n把天体放进红圈中心，点"记录 2 秒"` : '没有方向数据';
  }, 250);
}
function closeCam() { clearInterval(hudTimer); stream?.getTracks().forEach((t) => t.stop()); stream = null; $('cam').style.display = 'none'; }
$('camRec').addEventListener('pointerdown', (e) => { e.preventDefault(); collect(now(), 'camera'); });
$('camClose').onclick = closeCam;

// ---------------- 设置面板 ----------------
function closePanel() { $('panel').style.display = 'none'; }
$('gear').onclick = () => { const p = $('panel'); p.style.display = p.style.display === 'block' ? 'none' : 'block'; $('stepsPanel').style.display = 'none'; };
$('close').onclick = closePanel;
function applySettings(p, why) {
  Object.assign(S, p);
  heading.set({ compassTau: S.compassTau, smoothTau: S.smoothTau, highElSlow: S.highElSlow, decl: S.declOn ? decl : 0 });
  recEvent('set', { ...p, why });
  updateDom();
}
for (const b of document.querySelectorAll('#panel [data-k]')) {
  b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    applySettings({ [k]: BOOL.has(k) ? v === '1' : isNaN(+v) ? v : +v }, 'panel');
  };
}
$('fovMinus').onclick = () => { S.fov = clamp(S.fov - 10, 15, 110); updateDom(); };
$('fovPlus').onclick = () => { S.fov = clamp(S.fov + 10, 15, 110); updateDom(); };
$('fs').onclick = goFullscreen;
$('statusToggle').onclick = () => $('status').classList.toggle('hidden');

// ---------------- 手势：拖动对齐、长按一键对齐、双指缩放 ----------------
const ptrs = new Map();
let gesture = null, pressTimer = null;
cv.addEventListener('pointerdown', (e) => {
  cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  clearTimeout(pressTimer);
  if (ptrs.size === 1) {
    const t0 = now();
    gesture = { kind: 'one', x0: e.clientX, y0: e.clientY, lx: e.clientX, t0, moved: false, h0: heading.h, dragged: false };
    if (canTap() && S.entry === 'longpress') pressTimer = setTimeout(() => { if (gesture && !gesture.moved) { gesture.pressed = true; doAlign('longpress', t0); } }, 600);
  }
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; gesture = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), fov0: S.fov }; }
});
cv.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!gesture) return;
  if (gesture.kind === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    S.fov = clamp(gesture.fov0 * gesture.d0 / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), 15, 110);
  } else if (gesture.kind === 'one' && !gesture.pressed) {
    if (Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) > 10) { gesture.moved = true; clearTimeout(pressTimer); }
    if (!gesture.moved || !canDrag()) return;
    const dx = e.clientX - gesture.lx;
    gesture.lx = e.clientX;
    // 像抓着天空拖：手指往右，星图往右，视线方位减小。手动对齐立即生效，不经过平滑。
    if (heading.shift(now(), -dx * S.fov / W, 'drag')) gesture.dragged = true;
    drain();
  }
});
function endPtr(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  clearTimeout(pressTimer);
  if (gesture && gesture.kind === 'one' && gesture.dragged) {
    recEvent('drag', { t0: Math.round(gesture.t0), ms: Math.round(now() - gesture.t0), before: r2(gesture.h0), after: r2(heading.h), dh: r2(wrap180(heading.h - gesture.h0)) });
    toast(`拖动对齐：方位改了 ${sgn(wrap180(heading.h - gesture.h0))}`, 1500);
  }
  if (ptrs.size === 0) gesture = null;
  else if (gesture && gesture.kind === 'pinch') gesture = null;
}
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('wheel', (e) => { S.fov = clamp(S.fov * (e.deltaY > 0 ? 1.1 : 0.9), 15, 110); e.preventDefault(); }, { passive: false });

// ---------------- 测试步骤 ----------------
// opts：[按钮文字, 要切换的设置, 附加动作]；reset：开始这一步时先恢复自动对齐；timer：计时转圈。
const STEPS = [
  { id: 'start', title: '开始前', instr: '到室外开阔、离汽车和铁栏杆远一点的地方。点"开始"后允许位置。等状态栏第 3 行"罗盘"后面出现 Hz 数字，再往下做。天上有月亮的话，也可以用它。' },
  { id: 'autoPolaris', title: '自动对齐：核对北极星（约 2 分钟）', preset: { declOn: true, compassTau: 10, smoothTau: 100, alignMethod: 'both', checkCam: false }, reset: true,
    instr: '现在还没手动对齐，星图按罗盘自动对齐。这一步和下一步都别拖动星图、别点"对齐"。\n核对的做法：把手机举到眼前，手机尽量和视线垂直，让天上那颗星正好被手机屏幕中心挡住；点左下角"核对"，保持 2 秒不动，震动后在列表里选你对准的那颗。\n面朝正北找到北极星，核对 2 次。' },
  { id: 'autoStars', title: '自动对齐：核对不同方向的亮星（约 3 分钟）', instr: '在最上面"现在能用的亮天体"里，挑 3–4 个方向不同（东、南、西最好各一个）、你认得的，每个核对 1 次。' },
  { id: 'drag', title: '拖动对齐（约 3 分钟）', preset: { alignMethod: 'drag' },
    instr: '挑一个认得的亮天体，左右拖动星图，让星图上的它对上天上的真家伙。然后核对 3 个亮天体，其中至少 1 个和对齐用的那个方向差 90° 以上。好不好用、哪里别扭，写进备注。' },
  { id: 'tap', title: '一键对齐（约 3 分钟）', preset: { alignMethod: 'tap', entry: 'button', tapTargets: 'mag1' }, reset: true,
    instr: '点"开始这一步"会先恢复自动对齐。把手机对准一个认得的亮天体（让它被屏幕中心挡住），点右下角"对齐"，看提示里的名字对不对。然后核对 3 个亮天体。好不好用写进备注。' },
  { id: 'entry', title: '（可选）一键对齐的入口和目标（约 3 分钟）',
    opts: [['入口：设置面板里', { entry: 'panel' }], ['入口：长按星图', { entry: 'longpress' }], ['目标：亮于 2 等', { tapTargets: 'label' }], ['目标：亮于 1 等', { tapTargets: 'mag1' }], ['入口：屏幕按钮', { entry: 'button' }]],
    instr: '点上面的选项切换，每种试着对齐 1–2 次，不用核对。"设置面板里"的对齐按钮在 ⚙ 的最上面；"长按"是手指按住星图不动约半秒。哪种入口顺手、目标有没有选错，写进备注。' },
  { id: 'final', title: '最后一次对齐，开始计时（约 2 分钟）', preset: { alignMethod: 'both', entry: 'button' },
    instr: '用你觉得最准的方式再对齐一次（拖动或一键都行），然后核对 2 个亮天体，记住是哪 2 个。从现在到第 11 步做完，不要再对齐，也别切到后台、别锁屏。' },
  { id: 'turn1', title: '转一圈（30 秒）', timer: 30, instr: '手机竖直举在胸前（背面朝水平方向），点"开始"，震动后原地慢慢转一整圈，25 秒左右转完，转完停住，等第二次震动。' },
  { id: 'smooth', title: '平滑（约 5 分钟）', opts: [['50 ms', { smoothTau: 50 }], ['100 ms', { smoothTau: 100 }], ['200 ms', { smoothTau: 200 }], ['不平滑', { smoothTau: 0 }]],
    instr: '依次点上面四档。每档：慢慢扫过一片天，再停在一个亮天体上，看标注是跟得紧还是拖着走、停下时抖不抖。最后点回你最喜欢的那档，把选择和原因写进备注。' },
  { id: 'highEl', title: '仰角高时（约 2 分钟）', opts: [['不减慢', { highElSlow: false }], ['减慢', { highElSlow: true }]],
    instr: '对着头顶附近（仰角 60° 以上）左右转一转、停一停，两种各试一下。接近头顶时星图会转得很快，"减慢"让它跟得慢一点。哪种好，写进备注。' },
  { id: 'drift', title: '漂移：再核对（对齐后 10–15 分钟）',
    instr: '状态栏第 1 行写着手动对齐了几分钟。到 10–15 分钟时，核对第 7 步那 2 个，再加 1 个别的方向的。' },
  { id: 'home', title: '切到后台再回来（约 2 分钟）', instr: '按 Home 键回到桌面，等 5 秒，再回到本页。然后核对 2 个亮天体（可以用第 7 步那 2 个）。' },
  { id: 'lock', title: '锁屏再回来（约 2 分钟）', instr: '按电源键锁屏，等 5 秒，解锁回到本页。然后核对 2 个亮天体。' },
  { id: 'turn2', title: '再转一圈（30 秒）', timer: 30, instr: '同第 8 步。' },
  { id: 'compass', title: '对齐前跟随罗盘的快慢（约 5 分钟）', reset: true, opts: [['跟随 3 秒', { compassTau: 3 }], ['跟随 30 秒', { compassTau: 30 }], ['跟随 10 秒', { compassTau: 10 }]],
    instr: '点任一选项都会先恢复自动对齐。先试"3 秒"，再试"30 秒"：各转一圈、扫一扫，看星图会不会自己慢慢挪动、标注离真家伙多远，各核对 1–2 个。哪种好，写进备注。' },
  { id: 'calib', title: '（可选）8 字校准以后', opts: [['画完 8 字了', {}, 'calibrated'], ['转一圈（30 秒）', {}, 'timer']],
    instr: '拿着手机在空中慢慢画几次 8 字，点"画完 8 字了"。再一键对齐一次、核对 2 个，然后点"转一圈"。' },
  { id: 'prompt', title: '对齐提示的写法', opts: [['看写法 A', { prompt: 'A' }, 'showPrompt'], ['看写法 B', { prompt: 'B' }, 'showPrompt']],
    instr: '进入跟随模式时会弹出一条对齐提示，几秒后消失。两种写法各看一次（内容会随 ⚙ 里的对齐方式和入口变）。你想怎么写，写进备注。' },
  { id: 'export', title: '导出', export: true, instr: '点"分享文件"发给自己（或者"下载文件"），把文件交给我。导出后先别清空。' },
];
const done = new Set();
let curStep = null;
function stepStart(s, i, opt) {
  curStep = i;
  if (s.preset) applySettings(s.preset, 'step:' + s.id);
  if (s.reset) { heading.resetAuto(now()); drain(); }
  recEvent('step', { id: s.id, n: i + 1, action: 'start', opt });
}
async function runTimer(s, i, secs) {
  closeSteps();
  stepStart(s, i, 'timer');
  for (let k = 3; k > 0; k--) { banner(`${k} 秒后开始转`); await sleep(1000); }
  vibrate(200);
  recEvent('step', { id: s.id, n: i + 1, action: 'timerStart', secs });
  const t0 = now();
  while (now() - t0 < secs * 1000) { banner(`慢慢转一圈，还剩 ${Math.ceil(secs - (now() - t0) / 1000)} 秒`); await sleep(250); }
  banner('');
  vibrate([200, 100, 200]);
  recEvent('step', { id: s.id, n: i + 1, action: 'timerEnd' });
  toast('转圈结束', 2000);
}
function renderSteps() {
  const root = $('steps');
  root.innerHTML = '';
  STEPS.forEach((s, i) => {
    const div = document.createElement('div');
    div.className = 'step' + (done.has(s.id) ? ' done' : '') + (curStep === i ? ' cur' : '');
    div.innerHTML = `<b>${i + 1}. ${s.title}${done.has(s.id) ? '<span class="doneTag">✓ 已完成</span>' : ''}</b><p>${s.instr.replace(/\n/g, '<br>')}</p>`;
    const bar = document.createElement('div');
    const mk = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; bar.append(b); };
    if (s.timer) mk('开始', () => runTimer(s, i, s.timer));
    else if (s.opts) for (const [label, preset, extra] of s.opts) mk(label, () => {
      if (extra === 'timer') { runTimer(s, i, 30); return; }
      stepStart(s, i, label);
      applySettings(preset, 'step:' + s.id);
      if (extra === 'showPrompt') showPrompt();
      if (extra === 'calibrated') toast('已记下：画过 8 字', 2000);
      else if (extra !== 'showPrompt') toast(`已切换：${label}`, 2000);
      closeSteps();
    });
    else if (s.export) { mk('分享文件', share); mk('下载文件', download); }
    else mk('开始这一步', () => { stepStart(s, i); closeSteps(); });
    // 步骤做完由用户自己标记（只存在内存里，刷新页面后清空）；标错了可以撤销。
    if (done.has(s.id)) mk('撤销"已完成"', () => { done.delete(s.id); recEvent('step', { id: s.id, n: i + 1, action: 'undone' }); renderSteps(); });
    else mk('标记为已完成', () => { done.add(s.id); recEvent('step', { id: s.id, n: i + 1, action: 'done' }); renderSteps(); });
    div.append(bar);
    root.append(div);
  });
}
function renderSuggest() {
  const list = objs.filter((o) => o.enu[2] > 0 && (o.kind === 'planet' || o.kind === 'moon' || (o.kind === 'star' && (o.mag < 1.6 || o.name === '北极星'))))
    .map((o) => ({ o, ...azEl(o.enu) })).filter((x) => x.el >= 8 && x.el <= 75).sort((a, b) => a.az - b.az);
  $('suggest').textContent = list.map((x) => `${titleOf(x.o)}（${dirName(x.az)}，${Math.round(x.el)}°）`).join('、') || '（地平线以上没有合适的亮天体）';
}
function closeSteps() { $('stepsPanel').style.display = 'none'; }
$('stepsBtn').onclick = () => {
  const p = $('stepsPanel');
  if (p.style.display === 'block') { closeSteps(); return; }
  closePanel(); renderSuggest(); renderSteps(); p.style.display = 'block';
  if (curStep != null) p.querySelectorAll('.step')[curStep]?.scrollIntoView({ block: 'start' });
};
$('closeSteps').onclick = closeSteps;
$('saveNote').onclick = () => {
  const text = $('note').value.trim();
  if (!text) return;
  recEvent('note', { text, step: curStep == null ? null : STEPS[curStep].id });
  $('note').value = '';
  toast('备注已保存', 1500);
};

// ---------------- 状态栏 ----------------
function fmtAgo(ms) { const s = Math.round(ms / 1000); return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`; }
function updateDom() {
  $('alignBtn').style.display = started && canTap() && S.entry === 'button' ? 'block' : 'none';
  $('panelAlignRow').style.display = canTap() && S.entry === 'panel' ? 'flex' : 'none';
  $('resetAuto').disabled = heading.stage !== 'locked';
  $('fovVal').textContent = Math.round(S.fov) + '°';
  $('declOnBtn').textContent = `修正（${decl.toFixed(1)}°）`;
  for (const b of document.querySelectorAll('#panel [data-k]')) {
    const k = b.dataset.k, v = b.dataset.v;
    b.classList.toggle('on', BOOL.has(k) ? S[k] === (v === '1') : String(S[k]) === v);
  }
  const R = heading.raw(), p = R && back(R);
  const stage = heading.h == null ? '等待罗盘读数' : heading.pending ? '从后台恢复，正在搭桥…'
    : heading.stage === 'locked' ? `已手动对齐 ${fmtAgo(now() - heading.lockedAt)}` : `自动对齐（跟随罗盘 ${S.compassTau} 秒）`;
  $('status').textContent = [
    `${stage} · 修正量 ${heading.h == null ? '—' : heading.h.toFixed(1) + '°'} · 罗盘偏差 ${heading.b == null ? '—' : sgn(heading.b)}`,
    `磁偏角 ${decl.toFixed(1)}°（${S.declOn ? '修正' : '不修正'}） · 平滑 ${S.smoothTau} ms${S.highElSlow ? '（高仰角减慢）' : ''} · 视野 ${Math.round(S.fov)}°`,
    `陀螺仪 ${hz('rel')} Hz · 罗盘 ${hz('abs')} Hz · 丢弃全零 ${heading.zeroDropped}${relAbsolute ? ` · 相对方向退回绝对 ${relAbsolute}` : ''}${nullAbs ? ` · 罗盘空读数 ${nullAbs}` : ''} · 已存 ${saved} 条`,
    `${p ? `指向 方位 ${p.az.toFixed(1)}°（${dirName(p.az)}） 仰角 ${p.el.toFixed(1)}°` : '指向 —'} · ${geo.src}${curStep != null ? ` · 第 ${curStep + 1} 步` : ''}`,
  ].join('\n');
}
setInterval(updateDom, 250);

// ---------------- 启动、防熄屏、前后台 ----------------
let wakeLock = null;
async function keepAwake(why) {
  if (!('wakeLock' in navigator)) { recEvent('wakeLock', { why, ok: false, err: '不支持' }); return; }
  try {
    if (document.visibilityState !== 'visible') return;
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => recEvent('wakeLockRelease'));
    recEvent('wakeLock', { why, ok: true });
  } catch (e) { recEvent('wakeLock', { why, ok: false, err: `${e.name}: ${e.message}` }); }
}
document.addEventListener('visibilitychange', () => {
  if (!started) return;
  const t = now();
  recEvent('visibility', { state: document.visibilityState });
  if (document.visibilityState === 'hidden') { heading.hide(t); drain(); flush(); }
  else { heading.show(t); drain(); keepAwake('visible'); }
});
window.addEventListener('pagehide', () => { recEvent('pagehide'); flush(); });
function goFullscreen() {
  const el = document.documentElement;
  (el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).then(() => screen.orientation?.lock?.('portrait').catch(() => {})).catch(() => {});
}
$('start').onclick = () => {
  $('intro').style.display = 'none';
  started = true;
  goFullscreen();
  keepAwake('start');
  startSensors();
  updateDecl();
  put({ type: 'session', session, browser, ua, t: Math.round(now()), wall: Date.now(), timeOrigin: Math.round(performance.timeOrigin),
    screen: { w: screen.width, h: screen.height, dpr: devicePixelRatio, orientation: screen.orientation?.type }, settings: { ...S }, decl: r2(decl) });
  navigator.geolocation?.getCurrentPosition(
    (pos) => {
      geo = { lat: r1(pos.coords.latitude), lon: r1(pos.coords.longitude), src: '已定位' };
      updateSky(); updateDecl();
      recEvent('geo', { lat: geo.lat, lon: geo.lon, accuracy: Math.round(pos.coords.accuracy), decl: r2(decl) });
    },
    (err) => { toast('没拿到位置，先用北京的星空'); recEvent('geo', { error: `${err.code} ${err.message}`, lat: geo.lat, lon: geo.lon, decl: r2(decl) }); },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
  );
  showPrompt();
  setTimeout(() => { if (heading.h == null) toast('3 秒内没有拿到方向数据。这个原型只有跟随模式，请换一台有罗盘的手机。', 6000); }, 3000);
};

// 调试 / 本机验证用
window.proto = { S, heading, objs, get geo() { return geo; }, get decl() { return decl; }, get disp() { return lastM && back(lastM); },
  get raw() { const R = heading.raw(); return R && back(R); }, azEl, applySettings };
updateDom();
requestAnimationFrame(draw);
