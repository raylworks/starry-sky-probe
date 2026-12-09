// 原型（用完即弃）：starry-sky ticket 06《怎样从星图上"认出"那个亮点》。
// 4 种识别方式（?variant=A|B|C|D）共用同一张星图、同一套传感器和数据，只有"怎么认"不同。
import { matFromQuat, matFromEuler } from '../geom.js';
import { STARS } from './stars.js';

const A = window.Astronomy;
const D = Math.PI / 180;
const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

// ---------------- 变体与设置（只存在内存里） ----------------
const VARIANTS = { A: '准星', B: '点选', C: '常驻标注', D: '组合' };
const KEYS = Object.keys(VARIANTS);
let variant = new URLSearchParams(location.search).get('variant');
if (!KEYS.includes(variant)) variant = 'A';

const S = {
  showType: true, labelMag: 2, comboMag: 1, avoid: true,
  fov: 50, mode: 'follow', azOffset: 0, manualAz: 180, manualEl: 30,
};
const TYPE = { star: '恒星', planet: '行星', moon: '月亮' };

// ---------------- 天体数据 ----------------
// 世界坐标 ENU：X=东，Y=北，Z=天顶。
const objs = STARS.map(([ra, dec, mag, ci, name]) => ({
  kind: 'star', name, mag, color: starColor(ci),
  eqj: [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)], enu: [0, 0, 1],
}));
const PLANETS = [['Mercury', '水星', '#ddd'], ['Venus', '金星', '#fff6d8'], ['Mars', '火星', '#ff9a6a'], ['Jupiter', '木星', '#ffe8c0'], ['Saturn', '土星', '#f3dc9a']];
for (const [body, name, color] of PLANETS) objs.push({ kind: 'planet', body, name, mag: 0, color, enu: [0, 0, 1] });
objs.push({ kind: 'moon', body: 'Moon', name: '月亮', mag: -10, color: '#fff7d6', enu: [0, 0, 1], phase: 1 });

function starColor(ci) {
  if (ci < -0.1) return '#b8ccff';
  if (ci < 0.3) return '#e8eeff';
  if (ci < 0.7) return '#fff8ea';
  if (ci < 1.2) return '#ffe6b8';
  return '#ffcc9a';
}

let geo = { lat: 39.9, lon: 116.4, src: '默认北京' };
function updateSky() {
  const time = A.MakeTime(new Date());
  const obs = new A.Observer(geo.lat, geo.lon, 0);
  const r = A.Rotation_EQJ_HOR(time, obs).rot;
  // astronomy-engine 的 HOR 向量：x=北，y=西，z=天顶 → ENU = (−y, x, z)
  const toEnu = (v) => {
    const x = r[0][0] * v[0] + r[1][0] * v[1] + r[2][0] * v[2];
    const y = r[0][1] * v[0] + r[1][1] * v[1] + r[2][1] * v[2];
    const z = r[0][2] * v[0] + r[1][2] * v[1] + r[2][2] * v[2];
    return [-y, x, z];
  };
  for (const o of objs) {
    if (o.kind === 'star') { o.enu = toEnu(o.eqj); continue; }
    const eq = A.Equator(A.Body[o.body], time, obs, false, true);
    o.enu = toEnu(norm([eq.vec.x, eq.vec.y, eq.vec.z]));
    const il = A.Illumination(A.Body[o.body], time);
    o.mag = il.mag;
    if (o.kind === 'moon') o.phase = il.phase_fraction;
  }
}
updateSky();
setInterval(updateSky, 5000);

// ---------------- 传感器 ----------------
let devMat = null, sensorSrc = '无', aosLast = 0, hzCount = 0, hz = 0, lastReading = 0;
function onMat(m, src) { devMat = m; sensorSrc = src; hzCount++; lastReading = performance.now(); }
setInterval(() => { hz = hzCount; hzCount = 0; }, 1000);
function startSensors() {
  if ('AbsoluteOrientationSensor' in window) {
    try {
      const s = new AbsoluteOrientationSensor({ frequency: 60, referenceFrame: 'device' });
      s.addEventListener('reading', () => { aosLast = performance.now(); onMat(matFromQuat(Array.from(s.quaternion)), 'AOS'); });
      s.addEventListener('error', (e) => console.warn('AOS error', e.error.name, e.error.message));
      s.start();
    } catch (e) { /* 退回事件 */ }
  }
  window.addEventListener('deviceorientationabsolute', (e) => {
    if (e.alpha == null || performance.now() - aosLast < 500) return;
    onMat(matFromEuler(e.alpha, e.beta, e.gamma), 'absolute 事件');
  });
}

// ---------------- 视图：相机基向量与投影 ----------------
const cv = $('sky'), ctx = cv.getContext('2d');
let W = 0, H = 0, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
}
addEventListener('resize', resize);
resize();

let sm = null; // 平滑后的 { f, u }
function rotAz(v, deg) { // 绕天顶顺时针转（方位增加）
  const c = Math.cos(deg * D), s = Math.sin(deg * D);
  return [v[0] * c + v[1] * s, -v[0] * s + v[1] * c, v[2]];
}
function camera() {
  let f, u;
  const follow = S.mode === 'follow' && devMat;
  if (follow) {
    const m = devMat;
    f = [-m[0][2], -m[1][2], -m[2][2]]; // 手机背面
    u = [m[0][1], m[1][1], m[2][1]];    // 手机顶边
    f = rotAz(f, S.azOffset); u = rotAz(u, S.azOffset);
    if (sm) { f = norm(add(sm.f, add(f, sm.f, -1), 0.3)); u = norm(add(sm.u, add(u, sm.u, -1), 0.3)); }
  } else {
    const a = S.manualAz * D, e = S.manualEl * D;
    f = [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
    const r0 = [Math.cos(a), -Math.sin(a), 0];
    u = cross(r0, f);
  }
  u = norm(add(u, f, -dot(u, f)));
  sm = { f, u };
  let r = cross(f, u);
  // 跟随模式下把屏幕旋转（横屏）考虑进去
  const ang = follow ? ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * D : 0;
  const sr = add(r.map((x) => x * Math.cos(ang)), u, Math.sin(ang));
  const su = add(u.map((x) => x * Math.cos(ang)), r, -Math.sin(ang));
  const k = (W / 2) / Math.tan(S.fov * D / 2);
  return { f, sr, su, k };
}
function project(cam, v) {
  const z = dot(v, cam.f);
  if (z <= 0.02) return null;
  return [W / 2 + cam.k * dot(v, cam.sr) / z, H / 2 - cam.k * dot(v, cam.su) / z];
}

// ---------------- 绘制 ----------------
const DIRS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const MAX_R = 7;
function dotRadius(o) {
  if (o.kind === 'moon') return Math.max(10, (W / 2) / Math.tan(S.fov * D / 2) * Math.tan(0.26 * D));
  return clamp(3.4 - 0.7 * o.mag, 0.7, MAX_R) + (o.kind === 'planet' ? 0.6 : 0);
}

let frame = { labeled: 0, hidden: 0, named: 0, reticle: null };
let selected = null; // B、D：点选的天体
let reticleObj = null; // A、D：准星对准的天体

function draw() {
  const cam = camera();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#060c1c';
  ctx.fillRect(0, 0, W, H);

  // 天体
  let named = 0;
  for (const o of objs) {
    const p = project(cam, o.enu);
    o.sx = p ? p[0] : NaN; o.sy = p ? p[1] : NaN;
    o.vis = !!p && p[0] > -20 && p[0] < W + 20 && p[1] > -20 && p[1] < H + 20;
    o.up = o.enu[2] > 0;
    if (!o.vis) continue;
    if (o.up && o.name) named++;
    const r = dotRadius(o);
    if (o.kind === 'moon') drawMoon(o, r);
    else {
      if (o.mag < 1.2) { // 亮星加一点光晕
        const g = ctx.createRadialGradient(o.sx, o.sy, 0, o.sx, o.sy, r * 3.2);
        g.addColorStop(0, hexA(o.color, 0.45)); g.addColorStop(1, hexA(o.color, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(o.sx, o.sy, r * 3.2, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = clamp(1.25 - o.mag * 0.16, 0.35, 1);
      ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(o.sx, o.sy, r, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  frame.named = named;

  drawGround(cam);

  // 各变体的识别层
  frame.labeled = 0; frame.hidden = 0;
  if (variant === 'A') { updateReticle(); drawReticle(); highlight(reticleObj); }
  if (variant === 'B') { highlight(selected); drawBubble(selected); }
  if (variant === 'C') drawLabels((o) => o.kind !== 'star' || o.mag <= S.labelMag, []);
  if (variant === 'D') {
    updateReticle();
    const target = selected || reticleObj;
    drawLabels((o) => o.kind !== 'star' || o.mag <= S.comboMag, target ? [target] : []);
    drawReticle(); highlight(target);
  }
  requestAnimationFrame(draw);
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1).length === 3 ? hex.slice(1).replace(/./g, (c) => c + c) : hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function drawMoon(o, r) {
  ctx.fillStyle = '#3a3a33'; ctx.beginPath(); ctx.arc(o.sx, o.sy, r, 0, 7); ctx.fill();
  // 粗糙的月相：亮面统一画在右侧，只表现盈亏多少
  const k = 1 - 2 * o.phase;
  ctx.fillStyle = o.color; ctx.beginPath();
  ctx.arc(o.sx, o.sy, r, -Math.PI / 2, Math.PI / 2);
  ctx.ellipse(o.sx, o.sy, Math.abs(k) * r, r, 0, Math.PI / 2, -Math.PI / 2, k > 0);
  ctx.fill();
}

// 地面：在心射投影里地平线是一条直线，地面是一个半平面。
function drawGround(cam) {
  const g = (x, y) => cam.f[2] + ((x - W / 2) / cam.k) * cam.sr[2] - ((y - H / 2) / cam.k) * cam.su[2];
  const corners = [[0, 0], [W, 0], [W, H], [0, H]];
  const poly = [], line = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], ga = g(...a), gb = g(...b);
    if (ga < 0) poly.push(a);
    if ((ga < 0) !== (gb < 0)) {
      const t = ga / (ga - gb), p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      poly.push(p); line.push(p);
    }
  }
  if (poly.length >= 3) {
    ctx.fillStyle = 'rgba(38,30,22,0.88)';
    ctx.beginPath(); poly.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); ctx.fill();
  }
  if (line.length === 2) {
    ctx.strokeStyle = '#7a6a50'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(...line[0]); ctx.lineTo(...line[1]); ctx.stroke();
  }
  ctx.font = '600 15px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  DIRS.forEach((name, i) => {
    const az = i * 45 * D, p = project(cam, [Math.sin(az), Math.cos(az), 0]);
    if (!p || p[0] < 0 || p[0] > W || p[1] < 0 || p[1] > H) return;
    ctx.fillStyle = i % 2 ? '#a89470' : '#e0c890';
    ctx.fillText(name, p[0], p[1] + 4);
  });
}

// 选择：在半径内按"距离 + 星等惩罚"挑一个，让亮的优先
function pickNear(x, y, radius) {
  let best = null, bestScore = Infinity;
  for (const o of objs) {
    if (!o.vis || !o.up || !o.name) continue;
    const d = Math.hypot(o.sx - x, o.sy - y);
    if (d > radius) continue;
    const score = d + 5 * Math.max(o.mag, -5);
    if (score < bestScore) { best = o; bestScore = score; }
  }
  return best ? { o: best, score: bestScore } : null;
}
const RETICLE_R = 30, CAPTURE_R = 52;
function updateReticle() {
  const hit = pickNear(W / 2, H / 2, CAPTURE_R);
  if (reticleObj && reticleObj.vis && reticleObj.up) {
    const d = Math.hypot(reticleObj.sx - W / 2, reticleObj.sy - H / 2);
    const cur = d + 5 * Math.max(reticleObj.mag, -5);
    if (d <= CAPTURE_R && (!hit || cur <= hit.score + 10)) return; // 防抖：当前目标还在圈附近就不换
  }
  reticleObj = hit ? hit.o : null;
}
function drawReticle() {
  ctx.strokeStyle = reticleObj ? '#ffd84a' : 'rgba(255,255,255,.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(W / 2, H / 2, RETICLE_R, 0, 7); ctx.stroke();
  ctx.beginPath();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    ctx.moveTo(W / 2 + dx * (RETICLE_R + 4), H / 2 + dy * (RETICLE_R + 4));
    ctx.lineTo(W / 2 + dx * (RETICLE_R + 14), H / 2 + dy * (RETICLE_R + 14));
  }
  ctx.stroke();
}
function highlight(o) {
  if (!o || !o.vis) return;
  ctx.strokeStyle = '#ffd84a'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(o.sx, o.sy, dotRadius(o) + 7, 0, 7); ctx.stroke();
}

// B：气泡挂在星旁边
function drawBubble(o) {
  if (!o || !o.vis) return;
  const name = o.name, type = S.showType ? TYPE[o.kind] : '';
  ctx.font = '700 22px system-ui, sans-serif';
  const w1 = ctx.measureText(name).width;
  ctx.font = '14px system-ui, sans-serif';
  const w2 = type ? ctx.measureText(type).width + 8 : 0;
  const w = w1 + w2 + 24, h = 40, r = dotRadius(o);
  const below = o.sy - r - 14 - h < 50;
  let x = clamp(o.sx - w / 2, 6, W - w - 6);
  const y = below ? o.sy + r + 14 : o.sy - r - 14 - h;
  ctx.fillStyle = 'rgba(20,30,60,.92)'; ctx.strokeStyle = 'rgba(255,216,74,.9)'; ctx.lineWidth = 1.5;
  roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
  ctx.beginPath(); // 小尖角
  const tipY = below ? y : y + h;
  ctx.moveTo(o.sx - 7, tipY); ctx.lineTo(o.sx, below ? o.sy + r + 6 : o.sy - r - 6); ctx.lineTo(o.sx + 7, tipY);
  ctx.fillStyle = 'rgba(255,216,74,.9)'; ctx.fill();
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillStyle = '#fff'; ctx.font = '700 22px system-ui, sans-serif'; ctx.fillText(name, x + 12, y + h / 2 + 1);
  if (type) { ctx.fillStyle = '#9cf'; ctx.font = '14px system-ui, sans-serif'; ctx.fillText(type, x + 12 + w1 + 8, y + h / 2 + 2); }
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// C、D：常驻标注，按亮度优先贪心摆放；挤不下的隐藏（可在设置里改成允许重叠）
function drawLabels(filter, force) {
  const cands = objs.filter((o) => o.vis && o.up && o.name && (filter(o) || force.includes(o)));
  cands.sort((a, b) => (force.includes(b) - force.includes(a)) || (a.mag - b.mag));
  const placed = [];
  for (const o of cands) {
    const big = o.kind !== 'star' || o.mag < 1;
    const f1 = big ? '700 17px system-ui, sans-serif' : '15px system-ui, sans-serif';
    ctx.font = f1; const w1 = ctx.measureText(o.name).width;
    const type = S.showType ? TYPE[o.kind] : '';
    ctx.font = '11px system-ui, sans-serif'; const w2 = type ? ctx.measureText(type).width + 4 : 0;
    const w = w1 + w2, h = big ? 20 : 17, r = dotRadius(o) + 3;
    const spots = [[o.sx + r, o.sy - h / 2], [o.sx - r - w, o.sy - h / 2], [o.sx - w / 2, o.sy - r - h], [o.sx - w / 2, o.sy + r]];
    let spot = null;
    for (const [x, y] of spots) {
      const box = [x - 2, y - 1, x + w + 2, y + h + 1];
      if (box[0] < 0 || box[2] > W || box[1] < 0 || box[3] > H) continue;
      if (S.avoid && placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      spot = [x, y, box]; break;
    }
    if (!spot && !S.avoid) spot = [spots[0][0], spots[0][1], null];
    if (!spot) { frame.hidden++; continue; }
    if (spot[2]) placed.push(spot[2]);
    frame.labeled++;
    const [x, y] = spot;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,12,28,.85)';
    ctx.font = f1; ctx.strokeText(o.name, x, y + h / 2);
    ctx.fillStyle = force.includes(o) ? '#ffd84a' : o.kind === 'star' ? '#dde6ff' : '#ffe29a';
    ctx.fillText(o.name, x, y + h / 2);
    if (type) { ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#8fb0d8'; ctx.fillText(type, x + w1 + 4, y + h / 2 + 1); }
  }
}

// ---------------- 底部卡片、状态栏 ----------------
function updateDom() {
  const card = $('card');
  if (variant === 'A' || variant === 'D') {
    const o = variant === 'D' ? selected || reticleObj : reticleObj;
    card.style.display = 'block';
    card.innerHTML = o
      ? `<div class="name">${o.name}</div>${S.showType ? `<div class="type">${TYPE[o.kind]}${o === selected ? ' · 已点选（点空白处取消）' : ''}</div>` : ''}`
      : `<div class="hint">${variant === 'A' ? '把圆圈对准一个亮点' : '把圆圈对准，或者点一下亮点'}</div>`;
  } else if (variant === 'B' && !selected) {
    card.style.display = 'block';
    card.innerHTML = '<div class="hint">点一下亮点，看看它叫什么</div>';
  } else card.style.display = 'none';

  const chip = $('chip');
  chip.style.display = variant === 'C' ? 'block' : 'none';
  chip.textContent = `标到 ${S.labelMag} 等 ▸`;

  $('vlabel').textContent = `${variant} ${VARIANTS[variant]}`;
  const follow = S.mode === 'follow' && devMat;
  const now = new Date();
  const target = variant === 'B' ? selected : variant === 'D' ? selected || reticleObj : variant === 'A' ? reticleObj : null;
  $('status').textContent = [
    `${follow ? `跟随 ${sensorSrc} ${hz}Hz` : '手动'} · 视野 ${Math.round(S.fov)}° · 对齐 ${Math.round(S.azOffset)}° · ${geo.src}`,
    `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')} · 画面里有名天体 ${frame.named}` +
      (variant === 'C' || variant === 'D' ? ` · 标注 ${frame.labeled}，挤掉 ${frame.hidden}` : '') +
      (target ? ` · 选中 ${target.name}（${target.mag.toFixed(1)} 等）` : ''),
  ].join('\n');

  $('fovVal').textContent = Math.round(S.fov) + '°';
  $('offVal').textContent = Math.round(S.azOffset) + '°';
  for (const b of document.querySelectorAll('#panel [data-k]')) b.classList.toggle('on', String(S[b.dataset.k]) === normVal(b.dataset.k, b.dataset.v));
}
function normVal(k, v) { return k === 'showType' || k === 'avoid' ? String(v === '1') : String(isNaN(+v) ? v : +v); }
setInterval(updateDom, 200);

let toastTimer;
function toast(text, ms = 2500) {
  const t = $('toast'); t.textContent = text; t.style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = 'none'), ms);
}

// ---------------- 交互 ----------------
function setVariant(v) {
  variant = v;
  const u = new URL(location.href); u.searchParams.set('variant', v); history.replaceState(null, '', u);
  selected = null; reticleObj = null;
  updateDom();
}
const step = (d) => setVariant(KEYS[(KEYS.indexOf(variant) + d + KEYS.length) % KEYS.length]);
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, [contenteditable]')) return;
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
});
$('chip').onclick = () => { S.labelMag = S.labelMag >= 4 ? 1 : S.labelMag + 1; updateDom(); };

$('gear').onclick = () => { const p = $('panel'); p.style.display = p.style.display === 'block' ? 'none' : 'block'; };
$('close').onclick = () => ($('panel').style.display = 'none');
for (const b of document.querySelectorAll('#panel [data-k]')) {
  b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    S[k] = k === 'showType' || k === 'avoid' ? v === '1' : isNaN(+v) ? v : +v;
    if (k === 'mode' && v === 'follow' && !devMat) toast('还没有方向数据');
    updateDom();
  };
}
$('fovMinus').onclick = () => { S.fov = clamp(S.fov - 10, 15, 110); updateDom(); };
$('fovPlus').onclick = () => { S.fov = clamp(S.fov + 10, 15, 110); updateDom(); };
$('offReset').onclick = () => { S.azOffset = 0; updateDom(); };
$('fs').onclick = goFullscreen;
$('statusToggle').onclick = () => $('status').classList.toggle('hidden');

// 指针：单指拖动（跟随模式下=左右对齐，手动模式下=转动视角）、双指缩放、轻点
const ptrs = new Map();
let gesture = null;
cv.addEventListener('pointerdown', (e) => {
  cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) gesture = { kind: 'one', x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: false, lx: e.clientX, ly: e.clientY };
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; gesture = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), fov0: S.fov }; }
});
cv.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!gesture) return;
  if (gesture.kind === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    S.fov = clamp(gesture.fov0 * gesture.d0 / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), 15, 110);
  } else if (gesture.kind === 'one') {
    if (Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) > 10) gesture.moved = true;
    if (!gesture.moved) return;
    const dpp = S.fov / W, dx = e.clientX - gesture.lx, dy = e.clientY - gesture.ly;
    gesture.lx = e.clientX; gesture.ly = e.clientY;
    if (S.mode === 'follow' && devMat) S.azOffset = ((S.azOffset - dx * dpp + 540) % 360) - 180;
    else { S.manualAz = (S.manualAz - dx * dpp + 360) % 360; S.manualEl = clamp(S.manualEl + dy * dpp, -89, 89); }
  }
});
function endPtr(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (gesture && gesture.kind === 'one' && !gesture.moved && performance.now() - gesture.t0 < 600) onTap(e.clientX, e.clientY);
  if (ptrs.size === 0) gesture = null;
  else if (gesture && gesture.kind === 'pinch') gesture = null;
}
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', (e) => { ptrs.delete(e.pointerId); gesture = null; });
cv.addEventListener('wheel', (e) => { S.fov = clamp(S.fov * (e.deltaY > 0 ? 1.1 : 0.9), 15, 110); e.preventDefault(); }, { passive: false });

function onTap(x, y) {
  if (variant !== 'B' && variant !== 'D') return; // A、C 不响应点击
  const hit = pickNear(x, y, 44);
  selected = hit ? hit.o : null;
  updateDom();
}

// ---------------- 启动：全屏、防熄屏、定位 ----------------
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); }
  catch (e) { /* 不支持就算了 */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
function goFullscreen() {
  const el = document.documentElement;
  (el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).then(() => screen.orientation?.lock?.('portrait').catch(() => {})).catch(() => {});
}
$('start').onclick = () => {
  $('intro').style.display = 'none';
  goFullscreen();
  keepAwake();
  startSensors();
  navigator.geolocation?.getCurrentPosition(
    (p) => { geo = { lat: p.coords.latitude, lon: p.coords.longitude, src: `GPS ±${Math.round(p.coords.accuracy)}m` }; updateSky(); },
    () => toast('没拿到位置，先用北京的星空'),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
  );
  setTimeout(() => { if (!devMat) { S.mode = 'manual'; toast('没有方向数据，已切到手动模式：手指拖动星图'); } }, 1500);
};

// 调试用：在控制台里看/改状态
window.proto = { S, objs, get selected() { return selected; }, get reticle() { return reticleObj; }, get geo() { return geo; }, set geo(g) { geo = g; updateSky(); } };
updateDom();
requestAnimationFrame(draw);
