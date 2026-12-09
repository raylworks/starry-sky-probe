// 一次性脚本：从 HYG 和 Stellarium 中国星空文化生成原型用的亮星表 stars.js。
// 用法：node build-stars.mjs <hygdata_v41.csv> <stellarium skycultures/chinese/index.json>
// 取名规则见 starry-sky ticket 08《天体的中文名怎么取》。
import fs from 'node:fs';

const [hygPath, cnPath] = process.argv.slice(2);
const MAG_LIMIT = 4.5;
const SUCHENG = { 32349: '天狼星', 91262: '织女星', 97649: '牛郎星', 11767: '北极星', 30438: '老人星', 69673: '大角星' };

const cn = JSON.parse(fs.readFileSync(cnPath, 'utf8')).common_names;
function nameOf(hip) {
  if (SUCHENG[hip]) return SUCHENG[hip];
  const n = cn['HIP ' + hip]?.[0]?.native;
  if (!n) return '';
  return n.replace(/\[.*?\]/g, '').replace(/\*/g, '').replace(/廿/g, '二十').replace(/卅/g, '三十').trim();
}

// 简易 CSV（HYG 的字段里没有逗号嵌在引号中的情况）
const lines = fs.readFileSync(hygPath, 'utf8').split('\n');
const head = lines[0].split(',').map((s) => s.replace(/"/g, ''));
const col = (k) => head.indexOf(k);
const iHip = col('hip'), iRa = col('ra'), iDec = col('dec'), iMag = col('mag'), iCi = col('ci'), iProper = col('proper');
const out = [];
for (const line of lines.slice(1)) {
  if (!line) continue;
  const f = line.split(',').map((s) => s.replace(/"/g, ''));
  const hip = +f[iHip], mag = +f[iMag];
  if (!hip || !(mag <= MAG_LIMIT)) continue;
  const ra = +f[iRa] * 15, dec = +f[iDec], ci = f[iCi] === '' ? 0.6 : +f[iCi];
  out.push([+ra.toFixed(3), +dec.toFixed(3), +mag.toFixed(2), +ci.toFixed(2), nameOf(hip), hip]);
}
out.sort((a, b) => a[2] - b[2]);
const named = out.filter((s) => s[4]).length;
const js = `// 自动生成：node build-stars.mjs。HYG v4.1（CC BY-SA 4.0）× Stellarium 中国星空文化（CC BY-SA 4.0）。
// [赤经°, 赤纬°（J2000）, 星等, B−V, 显示名（空=无名）, HIP]，按星等排序，共 ${out.length} 颗（≤${MAG_LIMIT} 等），其中 ${named} 颗有名。
export const STARS = ${JSON.stringify(out)};
`;
fs.writeFileSync(new URL('./stars.js', import.meta.url), js);
console.log(`stars: ${out.length}, named: ${named}`);
for (const s of out.slice(0, 25)) console.log(s.join(' '));
