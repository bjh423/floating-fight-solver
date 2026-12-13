// 자동 플레이 테스트 (node dev/test-auto.js) — 실제 스크린샷 + 모의 게임(가짜 화면을 그려 주고 클릭을 받는다)
'use strict';
const fs = require('fs'), path = require('path');
const E = require('../engine.js'), R = require('../recognize.js'), A = require('../autoplay/auto-core.js');
const { loadImage } = require('./samples/load-image.js');
const { makeImage, HAT } = require('./synth.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('실패:', m); } };

// 1) 실제 스크린샷: 내 턴·손패
const real = {};
for (const [k, hand] of [['a', [[0, 0, 0], [0, 0, 0]]], ['b', [[0, 1, 0], [0, 0, 0]]], ['c', [[0, 1, 0], [1, 0, 0]]]]) {
  const file = `real-3x4-${k}.webp`, img = loadImage(path.join(__dirname, 'samples', file));
  if (!img) { console.log('(건너뜀)', file); continue; }
  real[k] = img;
  const f = A.gameFrame(img), rec = R.recognize(img, R.DEFAULT_CALIB['3x4'], 3, 4, []);
  ok(A.myTurnScore(img, f) > A.TURN_MIN, k + ' 내 턴');
  const r = A.resolve(rec, A.scanHands(img, f), null, []);
  ok(r.pos && JSON.stringify(r.pos.hand) === JSON.stringify(hand), k + ' 손패 ' + JSON.stringify(r));
  // 글자를 지우면 / 옆으로 밀고 앞에 글자를 더하면(“상대 턴” 흉내) 내 턴이 아니어야 한다
  const copy = () => ({ width: img.width, height: img.height, data: img.data.slice() });
  const blit = (dst, sx, dx, w) => { for (let y = 10; y < 36; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) dst.data[(y * img.width + dx + x) * 4 + c] = img.data[(y * img.width + (sx < 0 ? 430 : sx) + x) * 4 + c]; };
  const none = copy(); blit(none, -1, 495, 60);
  ok(A.myTurnScore(none, f) < 0.6, k + ' 글자 없음 ' + A.myTurnScore(none, f));
  for (const d of [8, 9, 10]) {
    const opp = copy(); blit(opp, -1, 480, 90); blit(opp, 500, 500 + d, 50); blit(opp, 527, 527 + d - 46, 18);
    ok(A.myTurnScore(opp, f) < A.TURN_MIN, `${k} 상대 턴 흉내 ${d} ` + A.myTurnScore(opp, f)); if (process.env.V) console.log(k, d, A.myTurnScore(img, f), A.myTurnScore(opp, f));
  }
}

// 1-2) 말을 고른 화면 (돌고래 B3 → 갈 수 있는 칸 B2·A3·C3이 점멸)
for (const k of Object.keys(real)) ok(!A.isSelected(real[k], A.gameFrame(real[k])), k + '는 말을 고르지 않은 화면');
{
  const img = loadImage(path.join(__dirname, 'samples/real-3x4-select.png'));
  if (!img) console.log('(건너뜀) real-3x4-select.png');
  else {
    const f = A.gameFrame(img), cal = A.selectCalib(img, f, 3, 4);
    ok(A.isSelected(img, f), '말을 고른 화면'); ok(A.myTurnScore(img, f) > A.TURN_MIN, '고른 화면도 내 턴');
    const lit = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11].filter((q) => A.litRatio(img, cal, 3, 4, q) > 0.5); // 4 = 내 리더(원래 파란 표시)
    ok(lit.join() === '5,8,10', '점멸 칸 ' + lit);
  }
}

// 1-3) 실제 4×4 화면
{
  const img = loadImage(path.join(__dirname, 'samples/real-4x4-a.png'));
  if (!img) console.log('(건너뜀) real-4x4-a.png');
  else {
    const f = A.gameFrame(img), r = A.resolve(R.recognize(img, R.DEFAULT_CALIB['4x4'], 4, 4, []), A.scanHands(img, f), null, []);
    ok(r.pos && E.toCode(r.pos) === '4x4:.LW./..../w.DD/T..l:T:-:0', '4x4 국면 ' + (r.pos ? E.toCode(r.pos) : r.why));
    ok(A.myTurnScore(img, f) > A.TURN_MIN && !A.isSelected(img, f), '4x4 내 턴·선택 안 됨');
  }
}
// 1-3b) 실제 4×4에서 동료를 고른 화면: 빈 칸이 모두 점멸, 상대 리더 칸은 아님 / 상대 말을 고른 화면
{
  const img = loadImage(path.join(__dirname, 'samples/real-4x4-select.png')), en = loadImage(path.join(__dirname, 'samples/real-4x4-enemy.png'));
  if (img && en) {
    const f = A.gameFrame(img), cal = A.selectCalib(img, f, 4, 4), L = (q) => A.litRatio(img, cal, 4, 4, q);
    ok(A.isSelected(img, f) && !A.enemyCard(img, f), '4x4 동료를 고른 화면');
    ok([1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13].every((q) => L(q) > 0.8) && L(2) < 0.3, '4x4 빈 칸 점멸');
    ok(A.isSelected(en, A.gameFrame(en)) && A.enemyCard(en, A.gameFrame(en)), '상대 말 카드');
  } else console.log('(건너뜀) real-4x4-select/enemy.png');
}
{ // 누를 자리의 첫 번째는 언제나 발판 한가운데
  const img = { width: 1000, height: 560 }, pos = E.fromCode('4x4:L.l./.W../..D./T.DW:W:T:0'), cal = R.DEFAULT_CALIB['4x4'], H = R.homography(R.quadPx(img, cal));
  for (let q = 0; q < 16; q++) { const p = A.tileXY(img, cal, pos, q, 0), c = R.tilePoint(H, q >> 2, q & 3, 4, 4, 0.5, 0.5); ok(Math.abs(p[0] * 1000 - c[0]) < 1 && Math.abs(p[1] * 560 - c[1]) < 1, '발판 중앙 ' + q); }
}
// 1-3c) 판 크기 자동 구분 (실제 화면)
for (const [f, rows] of [['real-3x4-a.webp', 3], ['real-3x4-b.webp', 3], ['real-3x4-c.webp', 3], ['real-4x4-a.png', 4], ['real-4x4-enemy.png', 4]]) {
  const img = loadImage(path.join(__dirname, 'samples', f)); if (!img) continue;
  const fit = (r) => R.recognize(img, R.DEFAULT_CALIB[r + 'x4'], r, 4, []).fitScore;
  ok((fit(3) > fit(4) ? 3 : 4) === rows && Math.abs(fit(3) - fit(4)) > 0.5, f + ' 판 크기');
}
// 1-3f) 프리셋에 없는 시작 배치 알람
(async () => {
  const p = E.fromCode('3x4:W..d/LTtl/D..w:-:-:0'), q = E.fromCode('3x4:W..d/L.tl/D..w:T:-:0'), got = [];
  const pl = new A.Player({ presets: () => [p], alarm: async (t, x) => got.push(x) });
  await pl.checkPreset(p); ok(got.length === 0 && !pl.newGame, '프리셋에 있으면 알람 없음');
  pl.newGame = true; await pl.checkPreset(q); pl.newGame = true; await pl.checkPreset(q); ok(got.length === 1 && got[0].includes('L.tl'), '프리셋에 없으면 알람 1번');
})();
// 1-3d) 앞 판이 3×4였어도 다음 판이 4×4면 새 판으로 읽는다 (반대도)
{
  const i4 = loadImage(path.join(__dirname, 'samples/real-4x4-a.png')), i3 = real.a;
  const p3 = E.fromCode('3x4:L..l/..../....:WDT:WDT:0'), p4 = E.fromCode('4x4:L..l/..../..../....:WDT:WDT:0');
  if (i4 && i3) for (const [img, r, ctx] of [[i4, 4, p3], [i3, 3, p4]]) {
    const z = A.resolve(R.recognize(img, R.DEFAULT_CALIB[r + 'x4'], r, 4, []), A.scanHands(img, A.gameFrame(img)), { before: ctx, after: ctx }, []);
    ok(z.pos && z.how === 'fresh' && z.pos.rows === r, '판 크기 전환 ' + r + ' ' + JSON.stringify(z));
  }
}
// 1-3e) 실제 대국 중 저장된 화면: [화면, 그 직전 국면, 실제 국면] — 상대가 한 수 둔 판을 옛 판으로 착각하지 않아야 한다
for (const [f, old, now] of [
  ['run-010124.png', '3x4:...D/.T../.L.l:D:WWT:0', '3x4:...D/.T../.Ltl:D:WW:0'],
  ['run-010156.png', '3x4:.L../.T.D/.t.l:WD:W:0', '3x4:.L../.T.l/.t..:WD:WD:0'],
  ['run-010229.png', '3x4:..L./...G/.t.l:WDD:W:0', '3x4:..L./..wG/.t.l:WDD:-:0'],
  ['run-010625.png', '3x4:..td/L.T./.DWl:W:-:0', '3x4:..td/L.l./.DW.:W:T:0'],
  ['run-010713.png', '3x4:.LW./...l/..D.:WDT:T:0', '3x4:.LW./..../..l.:WDT:DT:0'],
  ['run-012009.png', '4x4:.L.l/...W/..W./T...:DT:D:0', '4x4:dL.l/...W/..W./T...:DT:-:0'],
  ['run-012027.png', '4x4:L..l/...W/..W./T...:DDT:-:0', '4x4:L.../...l/..W./T...:DDT:W:0'],
  ['run-013954.png', '3x4:.T.d/..T./LWl.:WD:-:0', '3x4:.T../..Td/LWl.:WD:-:0'],
  ['run-014228.png', '3x4:W..d/L.Tl/D..w:T:-:0', '3x4:W..d/L.wl/D...:T:T:0'],
  ['run-014311.png', '3x4:...d/.W.l/.L..:WTT:D:0', '3x4:...d/.Wdl/.L..:WTT:-:0'],
  ['run-014348.png', '3x4:.T.d/..../.LWl:WD:T:0', '3x4:.T../...d/.LWl:WD:T:0'],
  ['run-014405.png', '3x4:.T../...W/.L.l:WDD:T:0', '3x4:.T../...l/.L..:WDD:WT:0'],
  ['run-014706.png', '4x4:..td/LW.l/.D../...G:W:-:0', '4x4:.t.d/LW.l/.D../...G:W:-:0'],
]) {
  const img = loadImage(path.join(__dirname, 'samples', f)); if (!img) { console.log('(건너뜀)', f); continue; }
  const p = E.fromCode(old), rec = R.recognize(img, R.DEFAULT_CALIB[p.rows + 'x4'], p.rows, 4, []), hs = A.scanHands(img, A.gameFrame(img));
  const z = A.resolve(rec, hs, { before: p, after: null }, []);
  ok(z.pos && E.toCode(z.pos) === now, `${f} → ${z.pos ? z.how + ' ' + E.toCode(z.pos) : z.why}`);
  const w = A.resolve(rec, hs, { before: p, after: E.fromCode(now) }, []);
  ok(w.how === 'wait', f + ' 내 수를 둔 직후의 판이면 기다림 ' + w.how);
}
// 1-3g) 내 손패 4개: 4번째 아이콘이 가운데(시계 쪽)까지 넘어와 손패를 못 읽던 화면 → ▲ 표시로 하나씩 읽는다
{
  const img = loadImage(path.join(__dirname, 'samples/run-141621.png'));
  if (!img) console.log('(건너뜀) run-141621.png');
  else {
    const hs = A.scanHands(img, A.gameFrame(img));
    ok(hs.slots === 4, '▲ 표시 4개 ' + hs.slots);
    const z = A.resolve(R.recognize(img, R.DEFAULT_CALIB['3x4'], 3, 4, []), hs, null, []);
    ok(z.pos && E.toCode(z.pos) === '3x4:.D.l/.L.w/....:WDTT:-:0', `손패 4개 화면 → ${z.pos ? E.toCode(z.pos) : z.why}`);
  }
}
// 1-3h) 내 수가 두어지지 않은 채 상대가 둔 화면: 앞 캐릭터에 가려 주인을 못 가리는 칸(B1)은 직전 국면으로 정한다
{
  const img = loadImage(path.join(__dirname, 'samples/run-131009.png'));
  if (!img) console.log('(건너뜀) run-131009.png');
  else {
    const z = A.resolve(R.recognize(img, R.DEFAULT_CALIB['3x4'], 3, 4, []), A.scanHands(img, A.gameFrame(img)), { before: E.fromCode('3x4:.t.d/.WDl/.L..:W:T:0'), after: null }, []);
    ok(z.how === 'skip' && E.toCode(z.pos) === '3x4:.t.d/.WD./.L.l:W:T:0', `차례가 넘어간 화면 → ${z.pos ? z.how + ' ' + E.toCode(z.pos) : z.why}`);
  }
}
// 1-3f) 확신 56%인 칸 때문에 거북이가 3개로 읽혀 '손에 든 동료를 확인하지 못했어요'만 되풀이하던 첫 화면
{
  const img = loadImage(path.join(__dirname, 'samples/run-124637.png'));
  if (!img) console.log('(건너뜀) run-124637.png');
  else for (const presets of [[], [E.fromCode('4x4:..t./Lt../W.l./d..w:D:-:0')]]) {
    const z = A.resolve(R.recognize(img, R.DEFAULT_CALIB['4x4'], 4, 4, []), A.scanHands(img, A.gameFrame(img)), null, presets);
    ok(z.pos && E.toCode(z.pos) === '4x4:..t./Lt../W.l./d..w:D:-:0', `말 개수가 안 맞는 첫 화면 (프리셋 ${presets.length}개) → ${z.pos ? E.toCode(z.pos) : z.why}`);
  }
}
// 1-4) 판 위치 자동 찾기: 이미 아는 화면들에서 정답과 비교
for (const [file, q, rows] of [['real-3x4-a.webp', R.DEFAULT_CALIB['3x4'].quad, 3], ['real-3x4-select.png', A.SELECT_QUAD['3x4'], 3], ['real-4x4-a.png', R.DEFAULT_CALIB['4x4'].quad, 4]]) {
  const img = loadImage(path.join(__dirname, 'samples', file));
  if (!img) continue;
  const z = A.fitQuad(img, A.gameFrame(img), rows, 4);
  const e = Math.max(...z.calib.quad.flatMap((p, i) => [Math.abs(p[0] - q[i][0]), Math.abs(p[1] - q[i][1])]));
  ok(e < 0.025, `${file} 자동 찾기 오차 ${e.toFixed(3)}`);
}

// 2) 기본 프리셋은 모두 “종류마다 2개씩”
{
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const codes = html.match(/'\dx4:[^']+:\d'/g).map((s) => s.slice(1, -1));
  ok(codes.length === 17, '프리셋 17개');
  for (const c of codes) {
    const p = E.fromCode(c);
    const seen = p.hand.map((h) => h.map((n) => (n ? { area: 900 } : null)));
    ok(JSON.stringify(A.handsFrom(p.board, seen)) === JSON.stringify(p.hand), '2개씩 규칙 ' + c);
  }
}
ok(A.handsFrom([1, 0, 0, 9], [[null, null, null], [null, null, null]]) === null, '손패를 못 찾으면 null');

// 3) 모의 게임
const GLYPH = real.b && (() => { // 실제 “내 턴” 글자 픽셀
  const g = []; for (let y = 14; y < 36; y++) for (let x = 505; x < 550; x++) { const i = (y * real.b.width + x) * 4; g.push([x - 525, y, real.b.data[i], real.b.data[i + 1], real.b.data[i + 2]]); } return g;
})();
function draw(g) {
  const n = g.pos.cols, blobs = [];
  if (g.sel >= 0 && g.blink % 5 < 3) for (const m of E.legalMoves(g.pos)) if (m >> 5 === g.sel) { // 갈 수 있는 칸 점멸
    const t = m & 31, r = Math.floor(t / n), c = t % n;
    blobs.push([r, c, 0, 1, 0, 1, [5, 149, 242]], [r, c, 0.2, 0.8, 0.2, 0.8, [40, 210, 240]]);
  }
  g.blink++;
  const { img } = makeImage(g.pos.rows, n, g.pos.board, { quad: g.view(), blobs });
  const set = (x, y, c) => { x = Math.round(x); y = Math.round(y); const i = (y * img.width + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; };
  const s = img.width / 1050;
  for (let y = Math.round(490 * s); y < img.height; y++) for (let x = 0; x < img.width; x++) set(x, y, x < img.width / 2 ? [40, 160, 255] : [255, 125, 20]);
  if (g.sel >= 0) for (let y = 50; y < 207; y++) for (let x = 18; x < 154; x++) set(x * s, y * s, y < 78 ? [240, 120, 200] : x > 50 && x < 120 && y > 100 && y < 170 ? [10, 150, 245] : [236, 238, 240]);
  g.icons = [];
  for (let o = 0; o < 2; o++) { let n = 0; for (let h = 0; h < 3; h++) if (g.pos.hand[o][h]) {
    const cx = (o ? 925 - 75 * n : 130 + 75 * n) * s, cy = 534 * s; n++;
    for (let y = cy - 13; y < cy + 13; y++) for (let x = cx - 28; x < cx + 28; x++) set(x, y, HAT[h + 2]);
    if (!o) g.icons.push({ h, x: cx, y: cy });
  } }
  if (g.pos.turn === 0 && !g.hidden) for (const [x, y, r, gg, b] of GLYPH) for (const [ox, oy] of [[0, 0], [0.5, 0.5]]) set(img.width / 2 + (x + ox) * s, (y + oy) * s, [r, gg, b]);
  return img;
}
async function simulate({ code, quad, accept, seed, glitch, maxTurns, preselect, body }) {
  const g = { pos: E.fromCode(code), quad: quad || R.DEFAULT_CALIB['3x4'].quad, icons: [], sel: -1, blink: 0 };
  g.view = () => (g.sel >= 0 && accept !== 'drag' && (A.SELECT_QUAD[g.pos.rows + 'x' + g.pos.cols] || [[0.285, 0.25], [0.715, 0.25], [0.77, 0.78], [0.23, 0.78]])) || g.quad;
  let s = seed, over = null, wait = 0, taps = 0, illegal = 0, n = 0, caps = 0;
  if (preselect) g.sel = g.pos.board.findIndex((v) => v && E.owner(v) === 0);
  const rnd = (k) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) % k; };
  const calib = { quad: g.quad }, W = 1000, Ht = 560;
  const hit = (x, y) => { // 화면 좌표 → 칸 또는 손패
    x *= W; y *= Ht;
    const H = R.homography(g.view().map(([a, b]) => [a * W, b * Ht]));
    for (const i of g.icons) if (Math.abs(x - i.x) < 35 && Math.abs(y - i.y) < 25) return g.pos.rows * g.pos.cols + i.h;
    const rows = g.pos.rows, cols = g.pos.cols;
    if (body) for (let r = rows - 1; r >= 0; r--) for (let c = 0; c < cols; c++) if (g.pos.board[r * cols + c]) { // 캐릭터가 클릭을 가로챔 (앞줄 우선)
      const p = R.tilePoint(H, r, c, rows, cols, 0.5, 0.5), w = R.tilePoint(H, r, c, rows, cols, 1, 0.5)[0] - R.tilePoint(H, r, c, rows, cols, 0, 0.5)[0];
      if (Math.abs(x - p[0]) < 0.25 * w && y < p[1] && y > p[1] - (g.sel >= 0 ? 0.8 : 1.1) * w) return r * cols + c;
    }
    for (let r = 0; r < g.pos.rows; r++) for (let c = 0; c < g.pos.cols; c++) {
      const a = R.tilePoint(H, r, c, g.pos.rows, g.pos.cols, 0, 0), b = R.tilePoint(H, r, c, g.pos.rows, g.pos.cols, 1, 1);
      if (y >= a[1] && y <= b[1]) { // 사다리꼴 판정
        const t = (y - a[1]) / (b[1] - a[1]), L = R.tilePoint(H, r, c, g.pos.rows, g.pos.cols, 0, t), Rr = R.tilePoint(H, r, c, g.pos.rows, g.pos.cols, 1, t);
        if (x >= L[0] && x <= Rr[0]) return body === 'only' && g.pos.board[r * cols + c] ? -1 : r * g.pos.cols + c;
      }
    }
    return -1;
  };
  const doMove = (from, to) => {
    const m = from * 32 + to;
    if (g.pos.turn || !E.legalMoves(g.pos).includes(m)) { illegal++; return; }
    g.pos = E.applyMove(g.pos, m); n++; wait = 4;
    const st = E.gameStatus(g.pos, []); if (st.over) over = st;
  };
  const log = [];
  const player = new A.Player({
    capture: async () => {
      caps++;
      if (over || caps > 900) { player.stop(); }
      if (glitch === 'busy' && caps % 17 === 0) throw Object.assign(new Error('앞에 없음'), { code: 409 });
      if (g.pos.turn === 1 && !over && --wait <= 0) { // 봇: 무작위 수
        const ms = E.legalMoves(g.pos);
        g.pos = E.applyMove(g.pos, ms[rnd(ms.length)]);
        const st = E.gameStatus(g.pos, []); if (st.over) over = st;
        if (n >= (maxTurns || 30)) player.stop();
      }
      return draw(g);
    },
    tap: async ([x, y]) => {
      taps++; if (accept === 'drag' || accept === 'none') return;
      const t = hit(x, y), N = g.pos.board.length;
      if (glitch === 'wrong' && taps % 5 === 1) { g.sel = g.pos.board.findIndex((v, i) => v && E.owner(v) === 0 && i !== t); return; } // 다른 말이 골라짐
      const mine = t >= N || (t >= 0 && g.pos.board[t] && E.owner(g.pos.board[t]) === 0);
      if (g.sel >= 0 && t >= 0 && t < N && E.legalMoves(g.pos).includes(g.sel * 32 + t)) { const f = g.sel; g.sel = -1; doMove(f, t); }
      else if (g.pos.turn === 0) g.sel = mine && t !== g.sel ? t : -1;
    },
    drag: async ([x, y], [x2, y2]) => { if (accept === 'click' || accept === 'none') return; const f = hit(x, y), t = hit(x2, y2); if (f >= 0 && t >= 0) doMove(f, t); },
    sleep: async () => {}, think: async (p, history) => E.think(p, { timeMs: 60, history }),
    sizes: () => [{ rows: g.pos.rows, cols: g.pos.cols, calib }], calib34: () => null, samples: () => [],
    presets: () => [], opts: () => ({ input: accept === 'drag' ? 'drag' : 'auto' }), status: (t) => log.push(t), chosen() {}, moved() {},
  });
  let err = null;
  try { await player.run(); } catch (e) { err = e; }
  return { n, over, err, illegal, taps, caps, log };
}
(async () => {
  if (!GLYPH) { console.log('(건너뜀) 모의 게임: 실제 스크린샷이 필요합니다'); }
  else {
    const codes = ['3x4:.wl./.Tt./.LD.:D:W:0', '3x4:L.../DTdw/W.tl:-:-:0', '3x4:...l/..../LWdw:DTT:-:0', '3x4:W..d/LTtl/D..w:-:-:0'];
    let won = 0, games = 0;
    for (const accept of ['click', 'drag']) for (const code of codes) for (const seed of [3, 8]) {
      const r = await simulate({ code, accept, seed, glitch: seed === 8 ? (code === codes[0] ? 'wrong' : 'busy') : null });
      games++; if (r.over && r.over.winner === 0) won++;
      ok(!r.err, `${accept} ${code} 오류 없음: ${r.err && r.err.stack}`);
      ok(r.over && r.over.winner === 0, `${accept} ${code} s${seed} 승리 (수 ${r.n}, 캡처 ${r.caps}) ${r.over && r.over.text} ${r.log.slice(-4).join(' | ')}`);
      ok(r.illegal <= 2, `${accept} ${code} 잘못 누름 ${r.illegal}`);
    }
    console.log(`모의 게임(무작위 봇): ${won}/${games}승`);
    for (const body of [null, 'solid']) for (const seed of [5, 9]) {
      const r = await simulate({ code: '4x4:W..t/L..d/D..l/T..w:-:-:0', quad: R.DEFAULT_CALIB['4x4'].quad, accept: 'click', seed, body });
      ok(!r.err && r.over && r.over.winner === 0, `4x4 ${body} ${seed} ` + (r.err && r.err.message) + ' ' + r.n + ' ' + r.log.slice(-3).join('|'));
    }
    { const r = await simulate({ code: '4x4:L.../.W../...w/..lt:DT:D:0', quad: R.DEFAULT_CALIB['4x4'].quad, accept: 'click', seed: 4 });
      ok(!r.err && r.over && r.over.winner === 0, '4x4 동료 놓기 ' + (r.err && r.err.message)); }
    { // 손패 그림을 못 봤을 때 없는 말을 지어내지 않는다
      const b = [1, 0, 0, 9, 2, 3, 0, 10, 0, 11, 12, 0]; // 거북이 하나가 손에 있지만 안 보임
      const probs = b.map((v, i) => R.CLASSES.map((c) => (i === 1 ? (c === 0 ? 0.53 : c === 4 ? 0.06 : 0.045) : c === v ? 0.98 : 0.002)));
      const r = A.resolve({ rows: 3, cols: 4, board: b, probs, conf: probs.map((p) => Math.max(...p)) }, [[null, null, null], [null, null, null]], null, []);
      ok(!r.pos, '없는 말을 만들지 않음');
    }
    // 캐릭터가 클릭을 가로채거나(solid), 캐릭터를 눌러야만 하는(only) 게임이어도
    for (const body of ['solid']) for (const code of codes) {
      const r = await simulate({ code, accept: 'click', seed: 7, body });
      ok(!r.err && r.over && r.over.winner === 0, `${body} ${code} ` + (r.err && r.err.message) + ' ' + r.log.slice(-3).join('|'));
    }
    const stray = await simulate({ code: codes[0], accept: 'click', seed: 4, preselect: true });
    ok(!stray.err && stray.over, '말이 골라진 채로 시작해도 진행 ' + (stray.err && stray.err.message));
    { // 승부가 난 판에 “내 턴”이 남아 있어도, 누르기 전에 계속 막혀도 멈추지 않는다
      let thinks = 0;
      const mk = () => new A.Player({ capture: async () => { throw Object.assign(new Error('가림'), { code: 409 }); }, sleep: async () => {}, think: async (p, h) => { thinks++; return E.think(p, { timeMs: 30, history: h }); },
        sizes: () => [], calib34: () => null, samples: () => [], presets: () => [], opts: () => ({ input: 'auto' }), status() {}, chosen() {}, moved() {} });
      const over = mk(); over.running = true;
      const lost = E.fromCode('3x4:l.../.t../..wL:-:-:0');
      ok(E.gameStatus(lost, []).over, '승부 난 판');
      for (let i = 0; i < 20; i++) await over.turn({ pos: lost, how: 'fresh' });
      const p = mk(); p.running = true;
      const before = E.fromCode(codes[1]), m1 = E.legalMoves(before)[0], after = E.applyMove(before, m1), next = E.applyMove(after, E.legalMoves(after)[0]);
      p.ctx = { before, after };
      await p.turn({ pos: next, how: 'next' });
      for (let i = 0; i < 30; i++) await p.turn({ pos: next, how: 'same' });
      ok(p.history.length === 2 && thinks === 1, `막혀도 기록·계산이 늘지 않음 ${p.history.length}/${thinks}`);
    }
    const dead = await simulate({ code: codes[1], accept: 'none', seed: 1 });
    ok(dead.err && /움직이지 않아/.test(dead.err.message) && dead.n === 0, '클릭이 안 먹으면 멈춤: ' + (dead.err && dead.err.message));
  }
  console.log(`통과 ${pass} / 실패 ${fail}`);
  process.exit(fail ? 1 : 0);
})();
