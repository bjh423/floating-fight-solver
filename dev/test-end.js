// 대국이 끝난 뒤 화면(결과 → 다음 스테이지) 시험: node dev/test-end.js
'use strict';
const path = require('path'), A = require('../autoplay/auto-core.js'), R = require('../recognize.js');
const { loadImage } = require('./samples/load-image.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('실패:', m); } };
const load = (f) => loadImage(path.join(__dirname, 'samples', f));
const kind = (m) => (A.endScreen(m, A.gameFrame(m)) || {}).kind || null, st = (m, n = 20) => A.stamina(m, A.gameFrame(m), n);
const copy = (m) => ({ width: m.width, height: m.height, data: m.data.slice() });
function resize(m, w, h) { // 양선형
  const o = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = Math.max(0, Math.min(m.width - 1.001, (x + 0.5) * m.width / w - 0.5)), fy = Math.max(0, Math.min(m.height - 1.001, (y + 0.5) * m.height / h - 0.5)), a = fx | 0, b = fy | 0, u = fx - a, v = fy - b;
    for (let c = 0; c < 4; c++) { const g = (p, q) => m.data[(q * m.width + p) * 4 + c]; o.data[(y * w + x) * 4 + c] = (g(a, b) * (1 - u) + g(a + 1, b) * u) * (1 - v) + (g(a, b + 1) * (1 - u) + g(a + 1, b + 1) * u) * v; }
  }
  return o;
}
const END = ['end-1-win.webp', 'end-2-reward.webp', 'end-3-event.webp', 'end-4-next.png'].map(load);
if (END.some((m) => !m)) { console.log('(건너뜀) 결과 화면 샘플 없음'); process.exit(0); }
END.forEach((m, i) => {
  const want = i < 3 ? 'ok' : 'next';
  for (const [w, h] of [[m.width, m.height], [1097, 617], [1280, 720], [1920, 1080], [900, 506]]) ok(kind(resize(m, w, h)) === want, `화면 ${i + 1} ${w}x${h} → ${kind(resize(m, w, h))}`);
  for (const d of [-5, 5]) { const c = copy(m), r = m.width * 4; c.data.fill(0); if (d > 0) c.data.set(m.data.subarray(0, m.data.length - d * r), d * r); else c.data.set(m.data.subarray(-d * r)); ok(kind(c) === want, `화면 ${i + 1} 위아래 ${d}`); }
});
for (const f of ['real-3x4-a.webp', 'real-3x4-b.webp', 'real-3x4-c.webp', 'real-4x4-a.png', 'real-3x4-select.png']) { const m = load(f); if (m) ok(kind(m) === null, f + '는 결과 화면이 아님'); }
// 피로도 수
const next = END[3];
const col = (dst, sx, dx, w) => { for (let y = 43; y < 60; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) dst.data[(y * next.width + dx + x) * 4 + c] = next.data[(y * next.width + sx + x) * 4 + c]; };
const wipe = (dst, x, w) => { for (let k = 0; k < w; k++) col(dst, 948, x + k, 1); };
const num = { 144: next };
{ const m = copy(next); wipe(m, 958, 12); num[44] = m; }
{ const m = copy(num[44]); wipe(m, 969, 12); col(m, 959, 969, 11); num[14] = m; }
{ const m = copy(num[44]); wipe(m, 969, 12); num[4] = m; }
{ const m = copy(next); wipe(m, 958, 34); num.none = m; }
for (const [k, d, e] of [[144, 3, true], [44, 2, true], [14, 2, false], [4, 1, false]]) for (const [w, h] of [[1092, 606], [1097, 617], [1280, 720], [1920, 1080], [900, 506]]) {
  const r = st(resize(num[k], w, h)); ok(r && r.digits === d && r.value === k && r.enough === e, `피로도 ${k} ${w}x${h} → ${JSON.stringify(r)}`);
}
// 같은 서체(Noto Sans KR)로 그린 모든 두·세 자리 숫자
{
  const py = `import sys,json
from PIL import Image,ImageFont,ImageDraw
f=ImageFont.truetype('C:/Windows/Fonts/NotoSansKR-VF.ttf',72);f.set_variation_by_axes([780])
for n in [10,19,20,23,37,56,89,98,100,123,147,158,160,169,175,186,200,7]:
  im=Image.new('L',(104*4,32*4),0);ImageDraw.Draw(im).text((67*4,19.3*4),str(n),font=f,fill=255,anchor='rs')
  im=im.resize((104,32),Image.BOX);print(json.dumps([n,list(im.getdata())]))`;
  const r = require('child_process').spawnSync('python', ['-P', '-c', py], { encoding: 'utf8', maxBuffer: 1 << 26 });
  for (const line of (r.stdout || '').trim().split('\n').filter(Boolean)) {
    const [n, a] = JSON.parse(line), m = copy(next); wipe(m, 925, 67);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 67; x++) { const i = ((y + 38) * next.width + 925 + x) * 4, k = a[y * 104 + x] / 255; if (k > 0) for (let q = 0; q < 3; q++) m.data[i + q] += (225 - m.data[i + q]) * k; }
    for (const [w, h] of [[1092, 606], [1097, 617], [1920, 1080]]) { const z = st(resize(m, w, h)); ok(z && z.value === n, `그린 숫자 ${n} ${w} → ${JSON.stringify(z)}`); }
  }
}
ok(st(num.none) === null, '숫자가 없으면 null ' + JSON.stringify(st(num.none)));
ok(st(load('real-3x4-a.webp')) === null, '대국 화면에서는 null');
// 진행 흐름: 눌러야 할 자리를 누르면 다음 화면으로
async function flow({ list, played = true, next = true, stuck = false, busy = 0, water = 20 }) {
  let i = 0, caps = 0; const taps = [];
  const api = {
    capture: async () => { if (++caps > 400) pl.stop(); return list[i]; }, tap: async (p) => { if (busy-- > 0) throw Object.assign(new Error('가림'), { code: 409 }); taps.push([i, +p[0].toFixed(2), +p[1].toFixed(2)]); if (!stuck && i < list.length - 1) i++; },
    park: async () => {}, sleep: async () => { if (i === list.length - 1 && !stuck && caps > 60) pl.stop(); }, status: () => {}, opts: () => ({ input: 'auto', next, water }), calib34: () => R.DEFAULT_CALIB['3x4'], sizes: () => [], samples: () => [], presets: () => [],
  };
  const pl = new A.Player(api); pl.played = played;
  let err = ''; try { await pl.run(); } catch (e) { err = e.message; }
  return { taps, err, games: pl.games };
}
(async () => {
  const blank = resize(END[0], 1087, 608); blank.data.fill(90);
  let r = await flow({ list: [...END, blank] });
  ok(!r.err && r.games === 1 && r.taps.length === 4 && r.taps[3].join() === '3,0.38,0.6', '전체 흐름 ' + JSON.stringify(r));
  r = await flow({ list: [...END.slice(0, 3), num[14], blank] }); ok(/20보다 적어/.test(r.err) && r.taps.length === 3, '피로도 14 ' + JSON.stringify(r));
  r = await flow({ list: [next, blank], water: 144 }); ok(!r.err && r.games === 1, '144개 이상 조건 ' + JSON.stringify(r));
  r = await flow({ list: [next, blank], water: 145 }); ok(/144\(으\)로 145보다 적어/.test(r.err) && !r.taps.length, '145개 이상 조건 ' + JSON.stringify(r));
  r = await flow({ list: [num.none, blank] }); ok(/읽지 못해/.test(r.err) && r.taps.length === 0, '못 읽음 ' + JSON.stringify(r));
  r = await flow({ list: [next], stuck: true }); ok(/눌리지 않아/.test(r.err) && r.taps.length === 2, '안 눌림 ' + JSON.stringify(r));
  r = await flow({ list: [END[0]], stuck: true }); ok(/넘어가지 않아/.test(r.err) && r.taps.length === 12, '다음 버튼 안 눌림 ' + JSON.stringify(r));
  r = await flow({ list: [...END, blank], busy: 5 }); ok(!r.err && r.taps.length === 4 && r.games === 1, '잠깐 못 누름 ' + JSON.stringify(r));
  r = await flow({ list: [...END, END[0], blank] }); ok(r.taps.length === 4, '다음 판에서 두기 전에는 다음 버튼을 누르지 않음 ' + JSON.stringify(r));
  r = await flow({ list: [END[0], blank], next: false }); ok(r.taps.length === 0, '기능 끔 ' + JSON.stringify(r));
  r = await flow({ list: [END[0], blank], played: false }); ok(r.taps.length === 0, '아직 안 둔 상태의 다음 버튼은 누르지 않음');
  console.log(`통과 ${pass} / 실패 ${fail}`); process.exit(fail ? 1 : 0);
})();
