import { backFromEuler, backFromQuat, backFromQuatT, angleStats, wrap180, r2 } from './geom.js';

const $ = (id) => document.getElementById(id);
const session = Math.random().toString(36).slice(2, 8);
const ua = navigator.userAgent;
const sm = ua.match(/SamsungBrowser\/([\d.]+)/), cm = ua.match(/Chrome\/([\d.]+)/);
const browser = sm ? 'samsung-' + sm[1] : cm ? 'chrome-' + cm[1] : 'other';
$('browser').textContent = browser;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round1 = (x) => Math.round(x * 10) / 10;

// ---------------- 传感器 ----------------
const latest = {}, counts = {}, stamps = {}, events = [];
let rec = null, busy = false, sensorError = null;

function onSample(src, raw, dir) {
  const t = performance.now();
  counts[src] = (counts[src] || 0) + 1;
  (stamps[src] ||= []).push(t);
  latest[src] = dir;
  if (rec) rec.samples.push([Math.round(t - rec.t0), src, ...raw]);
}
function onEuler(src) {
  return (e) => {
    if (e.alpha == null) { counts[src + 'Null'] = (counts[src + 'Null'] || 0) + 1; return; }
    onSample(src, [e.alpha, e.beta, e.gamma, e.absolute ? 1 : 0], backFromEuler(e.alpha, e.beta, e.gamma));
  };
}
window.addEventListener('deviceorientationabsolute', onEuler('abs'));
window.addEventListener('deviceorientation', onEuler('rel'));

function startAOS() {
  if (!('AbsoluteOrientationSensor' in window)) { sensorError = 'AbsoluteOrientationSensor 不存在'; return; }
  try {
    const s = new AbsoluteOrientationSensor({ frequency: 60, referenceFrame: 'device' });
    s.addEventListener('reading', () => {
      const q = Array.from(s.quaternion);
      onSample('aos', q, backFromQuat(q));
      latest.aosT = backFromQuatT(q);
    });
    s.addEventListener('error', (ev) => { sensorError = `${ev.error.name}: ${ev.error.message}`; logEvent('sensorError', sensorError); });
    s.start();
  } catch (e) { sensorError = `${e.name}: ${e.message}`; }
}
startAOS();

function logEvent(type, detail) {
  const t = performance.now();
  events.push([Math.round(t), type, detail]);
  if (rec) rec.events.push([Math.round(t - rec.t0), type, detail]);
}

// 新建一个 AbsoluteOrientationSensor，2 秒内看它给读数还是报错（用于“关闭运动传感器后”）。
function probeAOS() {
  return new Promise((resolve) => {
    if (!('AbsoluteOrientationSensor' in window)) return resolve('不存在');
    let s;
    const done = (r) => { try { s?.stop(); } catch {} resolve(r); };
    try { s = new AbsoluteOrientationSensor({ frequency: 60, referenceFrame: 'device' }); }
    catch (e) { return resolve(`构造失败 ${e.name}: ${e.message}`); }
    s.addEventListener('reading', () => done('有读数'));
    s.addEventListener('error', (ev) => done(`报错 ${ev.error.name}: ${ev.error.message}`));
    s.start();
    setTimeout(() => done('2 秒内既无读数也无报错'), 2000);
  });
}

const timeout = (p, ms = 2000) => Promise.race([p, sleep(ms).then(() => 'TIMEOUT')]);
async function queryPerms() {
  const out = {};
  for (const name of ['accelerometer', 'gyroscope', 'magnetometer', 'geolocation', 'camera', 'screen-wake-lock']) {
    try { out[name] = await timeout(navigator.permissions.query({ name }).then((r) => r.state)); } catch (e) { out[name] = 'ERR ' + e.name; }
  }
  return out;
}

// Screen Wake Lock：成功时带回 sentinel；status 写进记录。
async function lockScreen() {
  if (!('wakeLock' in navigator)) return { status: '不支持（没有 navigator.wakeLock）' };
  const t = performance.now();
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', () => logEvent('wakeLockRelease'));
    return { sentinel, status: `成功（${Math.round(performance.now() - t)} ms）` };
  } catch (e) { return { status: `失败 ${e.name}: ${e.message}` }; }
}
document.addEventListener('visibilitychange', () => logEvent('visibility', document.visibilityState));
window.addEventListener('pagehide', () => logEvent('pagehide'));
window.addEventListener('pageshow', () => logEvent('pageshow'));
document.addEventListener('freeze', () => logEvent('freeze'));
document.addEventListener('resume', () => logEvent('resume'));
screen.orientation?.addEventListener('change', () => logEvent('screen', `${screen.orientation.type} ${screen.orientation.angle}`));

// ---------------- 实时显示 ----------------
const LABELS = { abs: 'absolute 事件', rel: 'deviceorientation', aos: 'AbsOrientSensor', aosT: '（四元数转置）' };
function hz(src) {
  const a = stamps[src] || [], cut = performance.now() - 2000;
  while (a.length && a[0] < cut) a.shift();
  return a.length / 2;
}
setInterval(() => {
  $('liveRows').innerHTML = Object.keys(LABELS).map((k) => {
    const d = latest[k];
    return `<tr><td>${LABELS[k]}</td><td>${d ? d.az.toFixed(1) : '—'}</td><td>${d ? d.el.toFixed(1) : '—'}</td><td>${k === 'aosT' ? '' : hz(k)}</td></tr>`;
  }).join('');
  const so = screen.orientation;
  $('status').textContent = `屏幕 ${so ? so.type + ' ' + so.angle + '°' : '?'} · 定位 ${geo ? '已获取' : '未获取'} · 已存 ${saved} 条` + (sensorError ? ` · 传感器错误：${sensorError}` : '');
}, 250);

// ---------------- 保存与导出（纯静态页：记录存进本机 IndexedDB，测完导出 JSON 文件） ----------------
let saved = 0;
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('pointing-probe', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('logs', { autoIncrement: true });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
function store(mode, fn) {
  return dbp.then((db) => new Promise((res, rej) => {
    const tx = db.transaction('logs', mode), req = fn(tx.objectStore('logs'));
    tx.oncomplete = () => res(req.result);
    tx.onerror = () => rej(tx.error);
  }));
}
store('readonly', (s) => s.count()).then((n) => (saved = n));
function ctx() {
  const so = screen.orientation;
  return { plan: planName, outdoor: $('outdoor').checked, calibrated: $('calibrated').checked, screen: so ? { type: so.type, angle: so.angle } : null,
    geo: geo ? { lat: round1(geo.lat), lon: round1(geo.lon) } : null };
}
async function saveRecord(payload) {
  const note = $('note').value; $('note').value = '';
  const body = { session, browser, ua, t: new Date().toISOString(), ctx: ctx(), note, ...payload };
  try { await store('readwrite', (s) => s.add(body)); saved++; return '已保存'; }
  catch (e) { return '保存失败：' + e.message; }
}
async function exportFile(asText) {
  const all = await store('readonly', (s) => s.getAll());
  const name = `probe-${browser}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json` + (asText ? '.txt' : '');
  return new File([JSON.stringify(all)], name, { type: asText ? 'text/plain' : 'application/json' });
}
$('download').onclick = async () => {
  const f = await exportFile(), a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = f.name; a.click();
  $('exportMsg').textContent = `已生成 ${f.name}（${(f.size / 1024).toFixed(0)} KB），在“下载”里`;
};
$('share').onclick = async () => {
  const f = await exportFile(true);
  try {
    if (!navigator.canShare?.({ files: [f] })) throw new Error('浏览器不支持分享文件，请用“下载”');
    await navigator.share({ files: [f], title: f.name });
    $('exportMsg').textContent = `已分享 ${f.name}`;
  } catch (e) { $('exportMsg').textContent = '分享失败：' + e.message; }
};
$('clear').onclick = async () => {
  if (!confirm(`清空本浏览器里的 ${saved} 条记录？请先确认已导出。`)) return;
  await store('readwrite', (s) => s.clear()); saved = 0; $('exportMsg').textContent = '已清空';
};

// ---------------- 记录 ----------------
function decimals(vals) { return Math.max(0, ...vals.map((v) => (String(v).split('.')[1] || '').length)); }
function summarize(samples, dur) {
  const by = {}, out = {};
  for (const s of samples) (by[s[1]] ||= []).push(s);
  for (const [src, arr] of Object.entries(by)) {
    const conv = { [src]: src === 'aos' ? (s) => backFromQuat(s.slice(2)) : (s) => backFromEuler(s[2], s[3], s[4]) };
    if (src === 'aos') conv.aosT = (s) => backFromQuatT(s.slice(2));
    for (const [name, f] of Object.entries(conv)) {
      const dirs = arr.map(f);
      out[name] = { n: arr.length, hz: r2(arr.length / dur), az: angleStats(dirs.map((d) => d.az), true), el: angleStats(dirs.map((d) => d.el), false) };
    }
    if (src !== 'aos') { out[src].absoluteFlag = arr[0][5]; out[src].alphaDecimals = decimals(arr.slice(0, 60).map((s) => s[2])); }
  }
  return out;
}
function banner(text) { const b = $('banner'); b.style.display = text ? 'block' : 'none'; b.textContent = text || ''; }
const vibrate = (p) => navigator.vibrate && navigator.vibrate(p);

// wake：记录期间请求 Screen Wake Lock，防止无触摸时自动熄屏打断记录。只有“亮屏对照”一步传 false。
async function record(step, { dur, cd = 3, cues = [], extra, wake = true }) {
  if (busy) return null;
  busy = true;
  try { return await recordInner(step, { dur, cd, cues, extra, wake }); } finally { busy = false; rec = null; }
}
async function recordInner(step, { dur, cd, cues, extra, wake }) {
  const lock = wake ? await lockScreen() : { status: '未请求' };
  for (let i = cd; i > 0; i--) { banner(`${i} 秒后开始记录…`); await sleep(1000); }
  rec = { t0: performance.now(), samples: [], events: [] };
  vibrate(150);
  const fired = new Set();
  let cueText = '';
  for (;;) {
    const el = (performance.now() - rec.t0) / 1000;
    if (el >= dur) break;
    for (const [at, msg] of cues) if (el >= at && !fired.has(at)) { fired.add(at); cueText = msg; vibrate([300, 100, 300]); logEvent('cue', msg); }
    banner(`记录中，剩余 ${Math.ceil(dur - el)} 秒 ${cueText}`);
    await sleep(200);
  }
  const r = rec; rec = null;
  const wakeLock = { status: lock.status, releasedEarly: lock.sentinel ? lock.sentinel.released : null };
  await lock.sentinel?.release().catch(() => {});
  vibrate([200, 100, 200, 100, 200]);
  banner('');
  const actual = (performance.now() - r.t0) / 1000;
  const summary = summarize(r.samples, actual);
  const ex = extra ? await extra(summary) : undefined;
  const hidden = r.events.filter((e) => e[1] === 'visibility' && e[2] === 'hidden').map((e) => e[0]);
  const status = await saveRecord({ step, dur: r2(actual), wakeLock, summary, extra: ex, events: r.events, samples: r.samples });
  return { summary, extra: ex, status, wakeLock, hidden };
}
function fmt(summary) {
  return Object.entries(summary).map(([k, s]) =>
    `${k}: 方位 ${s.az.mean}±${s.az.std}（峰峰 ${s.az.p2p}） 仰角 ${s.el.mean}±${s.el.std}（峰峰 ${s.el.p2p}） ${s.hz}Hz`).join('\n');
}
function fmtRec(r) {
  const lines = [fmt(r.summary) || '没有任何方向读数'];
  lines.push(`Wake Lock：${r.wakeLock.status}` + (r.wakeLock.releasedEarly ? '，记录中途被释放' : ''));
  lines.push(r.hidden.length ? `页面不可见 ${r.hidden.length} 次，第一次在第 ${(r.hidden[0] / 1000).toFixed(1)} 秒` : '记录期间页面一直可见');
  if (r.extra) lines.push(JSON.stringify(r.extra, null, 1));
  lines.push(r.status);
  return lines.join('\n');
}

// ---------------- 定位 ----------------
let geo = null;
function doGeo(step, high) {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve('无 geolocation');
    const t = performance.now();
    navigator.geolocation.getCurrentPosition(async (p) => {
      const c = p.coords;
      geo = { lat: c.latitude, lon: c.longitude, h: c.altitude || 0 };
      const summary = { ms: Math.round(performance.now() - t), accuracy: c.accuracy, altitude: c.altitude, altitudeAccuracy: c.altitudeAccuracy, high };
      resolve(`精度 ±${Math.round(c.accuracy)} m，耗时 ${summary.ms} ms，${await saveRecord({ step, summary })}`);
    }, async (err) => {
      const summary = { error: `${err.code} ${err.message}`, ms: Math.round(performance.now() - t), high };
      resolve(`失败：${summary.error}，${await saveRecord({ step, summary })}`);
    }, { enableHighAccuracy: high, timeout: 30000, maximumAge: 0 });
  });
}

// ---------------- 天体 ----------------
const PLANETS = [['太阳', 'Sun'], ['月亮', 'Moon'], ['水星', 'Mercury'], ['金星', 'Venus'], ['火星', 'Mars'], ['木星', 'Jupiter'], ['土星', 'Saturn']];
const STARS = [
  ['天狼星', 6.7525, -16.716], ['老人星', 6.3992, -52.696], ['大角星', 14.2610, 19.182], ['织女星', 18.6156, 38.784],
  ['五车二', 5.2782, 45.998], ['参宿七', 5.2423, -8.202], ['南河三', 7.6550, 5.225], ['参宿四', 5.9195, 7.407],
  ['牛郎星', 19.8464, 8.868], ['毕宿五', 4.5987, 16.509], ['角宿一', 13.4199, -11.161], ['心宿二', 16.4901, -26.432],
  ['北河三', 7.7553, 28.026], ['北落师门', 22.9608, -29.622], ['天津四', 20.6905, 45.280], ['轩辕十四', 10.1395, 11.967],
  ['北极星', 2.5303, 89.264],
];
function truthOf(name, date = new Date()) {
  const A = window.Astronomy, obs = new A.Observer(geo.lat, geo.lon, geo.h), time = A.MakeTime(date);
  const p = PLANETS.find((x) => x[0] === name);
  let eq;
  if (p) eq = A.Equator(p[1], time, obs, true, true);
  else {
    const s = STARS.find((x) => x[0] === name);
    const v = A.VectorFromSphere(new A.Spherical(s[2], s[1] * 15, 1), time);
    eq = A.EquatorFromVector(A.RotateVector(A.Rotation_EQJ_EQD(time), v));
  }
  const h = A.Horizon(time, obs, eq.ra, eq.dec, 'normal');
  return { az: r2(h.azimuth), el: r2(h.altitude) };
}
function refreshTargets() {
  if (!geo) return;
  const sel = $('target'), cur = sel.value;
  const all = [...PLANETS.map((p) => p[0]), ...STARS.map((s) => s[0])].map((n) => ({ n, ...truthOf(n) }))
    .filter((x) => x.el > -2).sort((a, b) => b.el - a.el);
  sel.innerHTML = all.map((x) => `<option value="${x.n}">${x.n}（方位 ${x.az.toFixed(0)}°，仰角 ${x.el.toFixed(0)}°）</option>`).join('');
  if (all.some((x) => x.n === cur)) sel.value = cur;
}

let stream = null, hudTimer = null;
async function openCam(resEl) {
  if (!geo) { resEl.textContent = '请先做“高精度定位”。'; return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) { resEl.textContent = '摄像头打开失败：' + e.message; return; }
  $('video').srcObject = stream;
  $('cam').style.display = 'block';
  refreshTargets();
  hudTimer = setInterval(() => {
    const name = $('target').value;
    if (!name) { $('hud').textContent = '地平线以上没有目标'; return; }
    const t = truthOf(name), lines = [`目标 ${name}  真值 方位 ${t.az.toFixed(1)}° 仰角 ${t.el.toFixed(1)}°`];
    for (const k of ['abs', 'aos']) {
      const d = latest[k];
      if (d) lines.push(`${LABELS[k]}  方位 ${d.az.toFixed(1)}（差 ${wrap180(d.az - t.az).toFixed(1)}）  仰角 ${d.el.toFixed(1)}（差 ${(d.el - t.el).toFixed(1)}）`);
    }
    $('hud').textContent = lines.join('\n') + '\n（方位差未修正磁偏角）';
  }, 250);
}
function closeCam() {
  clearInterval(hudTimer);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('cam').style.display = 'none';
}
$('camClose').onclick = closeCam;

// ---------------- 步骤 ----------------
const WALL = '手机竖屏，背面整个贴紧墙面（期望仰角 0°）。点开始后 5 秒内贴好，震动后结束。';
const STEPS = [
  { id: 'geoHigh', kind: 'geo', high: true, title: '定位（高精度）', instr: '浏览器会请求位置权限。注意权限弹窗的样子，有特别之处写进备注。' },
  { id: 'geoLow', kind: 'geo', high: false, title: '定位（低精度）', instr: 'enableHighAccuracy=false。' },
  { id: 'still', dur: 30, cd: 5, title: '静置抖动（30 秒）', instr: '手机竖屏立在桌上，背面靠住书本或墙，背面大致朝水平方向。5 秒内放好，之后别碰、别靠近，直到震动。' },
  { id: 'hand', dur: 15, cd: 3, title: '手持瞄准（15 秒）', instr: '双手举起手机，背面对准远处一个固定点（楼角、灯杆），尽量稳住。' },
  { id: 'flatUp', dur: 5, cd: 5, title: '平放，屏幕朝上（5 秒）', instr: '屏幕朝上平放在桌上。期望仰角 −90°。' },
  { id: 'flatDown', dur: 5, cd: 5, title: '平放，屏幕朝下（5 秒）', instr: '屏幕朝下平放在桌上。期望仰角 +90°。' },
  { id: 'wall1', dur: 5, cd: 5, title: '背面贴墙 1（5 秒）', instr: '选一间方正的房间，任选一面墙作为墙 1。' + WALL },
  { id: 'wall2', dur: 5, cd: 5, title: '背面贴墙 2（5 秒）', instr: '向右转 90°，对着下一面墙（墙 2）。' + WALL },
  { id: 'wall3', dur: 5, cd: 5, title: '背面贴墙 3（5 秒）', instr: '再向右转 90°（墙 3）。' + WALL },
  { id: 'wall4', dur: 5, cd: 5, title: '背面贴墙 4（5 秒）', instr: '再向右转 90°（墙 4）。' + WALL },
  { id: 'target', kind: 'target', title: '天体对照（摄像头瞄准）', instr: '需先定位。打开摄像头，选一个看得见的目标，把它放进红色十字中心，点“记录 5 秒”并保持对准。白天可以用太阳：只看屏幕，不要直视太阳。可以重复、换目标。' },
  { id: 'magnet', dur: 30, cd: 5, cues: [[10, '→ 把钥匙/磁铁靠近手机背面'], [15, '→ 拿开']], title: '磁干扰（30 秒）', instr: '像“静置抖动”那样放好手机。第 1 次震动（约 10 秒）时把钥匙串、磁铁或笔记本电脑靠近手机背面，第 2 次震动（约 15 秒）时拿开，然后别碰。' },
  { id: 'spin', dur: 30, cd: 3, title: '竖直转圈（30 秒）', instr: '手机竖屏、竖直举在胸前（背面朝水平方向），原地慢慢向右转一整圈，20–25 秒转完。' },
  { id: 'drift', dur: 75, cd: 5, cues: [[5, '→ 拿起来随意转动、挥动'], [65, '→ 放回墙 1 贴紧']], title: '漂移（75 秒）', instr: '开始时背面贴紧墙 1。第 1 次震动后拿起手机随意转动、挥动；第 2 次震动（约 65 秒）时回到墙 1 贴紧，直到结束。' },
  { id: 'screenP', dur: 5, cd: 5, title: '屏幕方向：竖屏（5 秒）', instr: '先在系统里打开“自动旋转”。背面贴墙 1，竖屏。' },
  { id: 'screenL', dur: 5, cd: 5, title: '屏幕方向：横屏（左转，5 秒）', instr: '手机向左转成横屏，等页面转过来，再点开始，背面贴墙 1。' },
  { id: 'screenR', dur: 5, cd: 5, title: '屏幕方向：横屏（右转，5 秒）', instr: '手机向右转成横屏，等页面转过来，再点开始，背面贴墙 1。' },
  { id: 'life', dur: 45, cd: 3, title: '后台与锁屏（45 秒）', instr: '开始后：按 Home 回到桌面约 5 秒再回来；然后按电源键锁屏约 5 秒，再解锁回来。直到震动结束。' },
  { id: 'calib', kind: 'mark', title: '8 字校准', instr: '拿着手机在空中慢慢画几次 8 字，然后点“完成”。之后的记录会标为“已校准”，可以和校准前对比。' },
  { id: 'wakeOff', dur: 50, cd: 3, wake: false, title: '亮屏对照：不加 Wake Lock（50 秒）', instr: '先确认系统“屏幕超时”是 30 秒、省电模式已关闭（不是的话把实际情况写进备注）。点开始后把手机屏幕朝上放在桌上，别碰。正常情况下约 30 秒后屏幕变暗、熄灭。熄屏后再等半分钟左右，按电源键解锁回到本页，等结果出现。' },
  { id: 'wakeOn', dur: 70, cd: 3, title: 'Wake Lock 亮屏（70 秒）', instr: '同上放好，别碰。这一步页面会请求 Screen Wake Lock。看 70 秒里屏幕会不会变暗或熄灭；如果熄灭了，过了 70 秒再解锁回来。结果里写着 Wake Lock 是否请求成功、页面是否一直可见。' },
  { id: 'sensorsOff', dur: 10, cd: 3, title: '关闭“运动传感器”后（10 秒）', instr: '先把本站的“运动传感器”权限关掉。Chrome：点地址栏左侧的图标 →“权限”→ 运动传感器，关掉；那里没有的话，⋮ → 设置 → 网站设置 → 运动传感器，关掉。Samsung Internet：菜单 → 设置 →“网站和下载”→“网站权限”里找；找不到就在备注里写“没有这个设置”，直接点开始。改完刷新页面，等“环境”自检出结果，再点开始，拿着手机随便转 10 秒。结束后把设置改回“允许”。',
    extra: async () => ({ permissions: await queryPerms(), loadSensorError: sensorError, newAOS: await probeAOS(), countsSinceLoad: { ...counts } }) },
];

// ?plan= 只显示这一轮要做的步骤，按要做的顺序编号；不带参数显示全部步骤。
const PLANS = {
  outdoor: { outdoor: true, steps: ['geoHigh', 'geoLow', ['target', { title: '天体对照：校准前（瞄 1 次）' }], 'calib', ['target', { title: '天体对照：校准后（至少 3 次，尽量换不同方向的目标）' }], 'spin'] },
  indoor: { outdoor: false, steps: ['still', 'wall1', 'wall2', 'wall3', 'wall4', 'magnet', 'wakeOff', 'wakeOn', 'sensorsOff'] },
};
const planName = new URLSearchParams(location.search).get('plan');
const plan = PLANS[planName];
if (plan) $('outdoor').checked = plan.outdoor;
for (const a of document.querySelectorAll('#plans a')) if (a.dataset.plan === (plan ? planName : 'all')) a.classList.add('cur');

function renderSteps() {
  const root = $('steps');
  const list = plan ? plan.steps.map((p) => (Array.isArray(p) ? { ...STEPS.find((s) => s.id === p[0]), ...p[1] } : STEPS.find((s) => s.id === p))) : STEPS;
  list.forEach((s, i) => {
    const div = document.createElement('div');
    div.className = 'step';
    div.innerHTML = `<b>${i + 1}. ${s.title}</b><p>${s.instr}</p>`;
    const btn = document.createElement('button');
    btn.textContent = s.kind === 'target' ? '打开摄像头' : s.kind === 'mark' ? '完成' : s.kind === 'geo' ? '定位' : '开始';
    const res = document.createElement('div');
    res.className = 'res';
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        if (s.kind === 'geo') res.textContent = await doGeo(s.id, s.high);
        else if (s.kind === 'mark') { $('calibrated').checked = true; logEvent('calibrated'); res.textContent = await saveRecord({ step: s.id, events }); }
        else if (s.kind === 'target') { await openCam(res); targetRes = res; }
        else {
          const r = await record(s.id, s);
          if (r) res.textContent = fmtRec(r);
        }
        div.classList.add('done');
      } finally { btn.disabled = false; }
    };
    div.append(btn, res);
    root.append(div);
  });
}
let targetRes = null;
$('camRec').onclick = async () => {
  const name = $('target').value;
  if (!name) return;
  $('camRec').disabled = true;
  const before = truthOf(name);
  const r = await record('target', {
    dur: 5, cd: 0, extra: (summary) => {
      const after = truthOf(name), truth = { az: r2((before.az + after.az) / 2), el: r2((before.el + after.el) / 2) };
      const err = {};
      for (const [k, s] of Object.entries(summary)) err[k] = { az: r2(wrap180(s.az.mean - truth.az)), el: r2(s.el.mean - truth.el) };
      return { target: name, truth, err };
    },
  });
  $('camRec').disabled = false;
  if (r && targetRes) targetRes.textContent += `\n${name}：` + Object.entries(r.extra.err).map(([k, e]) => `${k} 方位差 ${e.az} 仰角差 ${e.el}`).join('；') + ` ${r.status}`;
};
renderSteps();

// ---------------- 环境自检（载入 3 秒后上传） ----------------
async function envCheck() {
  const features = {
    isSecureContext: window.isSecureContext, protocol: location.protocol,
    ondeviceorientationabsolute: 'ondeviceorientationabsolute' in window, ondeviceorientation: 'ondeviceorientation' in window,
    requestPermission: typeof window.DeviceOrientationEvent?.requestPermission,
    AbsoluteOrientationSensor: 'AbsoluteOrientationSensor' in window, RelativeOrientationSensor: 'RelativeOrientationSensor' in window,
    screenOrientation: 'orientation' in screen, geolocation: 'geolocation' in navigator,
    mediaDevices: !!navigator.mediaDevices?.getUserMedia, vibrate: 'vibrate' in navigator, wakeLock: 'wakeLock' in navigator,
  };
  $('env').textContent = '自检中（约 3 秒）…';
  const permissions = await queryPerms();
  let uaData = null;
  try { uaData = await timeout(navigator.userAgentData?.getHighEntropyValues(['fullVersionList', 'platformVersion', 'model'])); } catch (e) { uaData = 'ERR ' + e.name; }
  await sleep(3000);
  const summary = { features, permissions, counts: { ...counts }, sensorError, uaData,
    screen: { w: screen.width, h: screen.height, dpr: devicePixelRatio } };
  $('env').textContent = JSON.stringify(summary, null, 1);
  $('env').textContent += '\n' + await saveRecord({ step: 'auto', summary, events });
}
envCheck();
if (new URLSearchParams(location.search).has('autogeo')) doGeo('geoAuto', true).then((t) => ($('env').textContent += '\n页面载入即请求定位：' + t));
