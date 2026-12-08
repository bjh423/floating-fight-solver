// 화면 인식 모듈 테스트 (node test-recognize.js)
//  1) 실제 게임 스크린샷(dev/samples/, 정답은 dev/samples/labels.json) — Python Pillow가 있으면 검사
//  2) 실제 화면 규칙(원근 발판 + 이동 방향 표시 + 모자 색)을 따라 그린 합성 화면
'use strict';
const path = require('path');
const R = require('../recognize.js');
const E = require('../engine.js');
const { loadImage } = require('./samples/load-image.js');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.log('실패:', msg); } }

// ── 1) 실제 스크린샷 ──
{
  const labels = require('./samples/labels.json');
  let tried = 0;
  for (const [file, t] of Object.entries(labels)) {
    if (file[0] === '_') continue;
    const img = loadImage(path.join(__dirname, 'samples', file));
    if (!img) { console.log(`(건너뜀) ${file}: 이미지를 읽으려면 Python Pillow가 필요합니다`); continue; }
    tried++;
    const calib = t.quad ? { quad: t.quad } : R.DEFAULT_CALIB[t.rows + 'x' + t.cols];
    const rec = R.recognize(img, calib, t.rows, t.cols, []);
    const right = rec.board.filter((v, i) => v === t.board[i]).length;
    console.log(`실제 화면 ${file}: ${right}/${t.board.length}칸, 최저 확신도 ${Math.min(...rec.conf).toFixed(2)}`);
    ok(right === t.board.length, `${file} 모든 칸을 맞혀야 함 (읽음 ${rec.board.join(',')})`);
    const m = R.matchPreset(rec, [{ id: 0, board: t.board }]);
    ok(m && m.ok, `${file} 같은 배치 프리셋과 일치해야 함`);
  }
  if (tried) console.log(`실제 스크린샷 ${tried}장 검사`);
}

// ── 2) 합성 화면 ──
const HAT = { 1: [220, 40, 50], 2: [40, 80, 200], 3: [235, 110, 190], 4: [70, 180, 60], 5: [240, 215, 40] };
const MARK = { 0: [1, 148, 240], 1: [241, 115, 34] };
// 표시 막대 (발판 안 좌표 사각형들)
const BAR = 0.08;
const MARK_RECTS = {
  0: [[0.02, 0.25, 0.02, 0.02 + BAR], [0.02, 0.02 + BAR, 0.02, 0.25]],             // 왼위 ㄱ
  1: [[0.38, 0.62, 0.02, 0.02 + BAR]],                                             // 위
  2: [[0.75, 0.98, 0.02, 0.02 + BAR], [0.98 - BAR, 0.98, 0.02, 0.25]],             // 오위
  3: [[0.02, 0.02 + BAR, 0.38, 0.62]],                                             // 왼
  4: [[0.98 - BAR, 0.98, 0.38, 0.62]],                                             // 오
  5: [[0.02, 0.25, 0.98 - BAR, 0.98], [0.02, 0.02 + BAR, 0.75, 0.98]],             // 왼아래
  6: [[0.38, 0.62, 0.98 - BAR, 0.98]],                                             // 아래
  7: [[0.75, 0.98, 0.98 - BAR, 0.98], [0.98 - BAR, 0.98, 0.75, 0.98]],             // 오아래
};

function makeImage(rows, cols, board, opt) {
  opt = opt || {};
  const W = 1000, Ht = 560;
  const data = new Uint8ClampedArray(W * Ht * 4);
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= Ht) return; const i = (y * W + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255; };
  const rect = (x0, y0, x1, y1, c) => { for (let y = Math.round(y0); y < y1; y++) for (let x = Math.round(x0); x < x1; x++) put(x, y, c); };
  for (let y = 0; y < Ht; y++) for (let x = 0; x < W; x++) put(x, y, [41 + ((x * 7 + y * 3) % 11), 147, 198]); // 물
  const quadF = opt.quad || R.DEFAULT_CALIB['3x4'].quad;
  const H = R.homography(quadF.map(([x, y]) => [x * W, y * Ht]));
  const tp = (r, c, u, v) => R.tilePoint(H, r, c, rows, cols, u, v);
  // 발판 안 좌표 사각형 칠하기 (촘촘히 찍어서)
  const fillTile = (r, c, u0, u1, v0, v1, col) => {
    const a = tp(r, c, u0, v0), b = tp(r, c, u1, v1);
    const n = Math.max(4, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 1.6));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { const [x, y] = tp(r, c, u0 + (u1 - u0) * i / n, v0 + (v1 - v0) * j / n); put(x, y, col); }
  };
  // 발판 (옆면 파랑 + 흰 윗면) 과 이동 방향 표시
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    fillTile(r, c, 0, 1, 1, 1.18, [44, 104, 236]);
    fillTile(r, c, 0, 1, 0, 1, [236, 242, 247]);
    const v = board[r * cols + c];
    if (!v) continue;
    const markCol = opt.markColor && opt.markColor[E.owner(v)] || MARK[E.owner(v)];
    for (const z of R.PATTERN[v]) for (const [u0, u1, v0, v1] of MARK_RECTS[z]) fillTile(r, c, u0, u1, v0, v1, markCol);
  }
  // 캐릭터 (뒷줄부터 그려서 앞줄이 가리도록)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const v = board[r * cols + c];
    if (!v) continue;
    const [cx, cy] = tp(r, c, 0.5, 0.5);
    const tH = tp(r, c, 0.5, 1)[1] - tp(r, c, 0.5, 0)[1], tW = tp(r, c, 1, 0.5)[0] - tp(r, c, 0, 0.5)[0];
    const k = r * cols + c;
    rect(cx - 0.2 * tW, cy - 1.15 * tH, cx + 0.2 * tW, cy, (k % 2) ? [245, 245, 248] : [250, 220, 200]);      // 몸 (흰 옷/살색)
    rect(cx - 0.18 * tW, cy - 1.3 * tH, cx + 0.18 * tW, cy - 0.95 * tH, [250, 222, 205]);                    // 얼굴
    rect(cx - 0.42 * tW, cy - 0.75 * tH, cx - 0.22 * tW, cy - 0.45 * tH, [238, 173, 70]);                    // 망치
    const hc = (opt.hat && opt.hat[E.kind(v)]) || HAT[E.kind(v)];
    rect(cx - 0.3 * tW, cy - 1.75 * tH, cx + 0.3 * tW, cy - 1.25 * tH, hc);                                  // 모자
    if (E.kind(v) === 1) rect(cx - 0.18 * tW, cy - 1.85 * tH, cx + 0.18 * tW, cy - 1.6 * tH, [235, 170, 50]); // 왕관 금장식
  }
  // 표시와 헷갈리는 색 덩어리 (예: 화면 아래 이름표) — [행, 열, u0, u1, v0, v1, 색] (발판 안 좌표)
  for (const [r, c, u0, u1, v0, v1, col] of opt.blobs || []) fillTile(r, c, u0, u1, v0, v1, col);
  return { img: { width: W, height: Ht, data }, calib: { quad: quadF } };
}

function sample(rows, cols, seed) {
  let s = seed >>> 0;
  const rnd = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s % n; };
  const b = new Array(rows * cols).fill(0);
  const free = () => { let i; do { i = rnd(b.length); } while (b[i]); return i; };
  b[free()] = 1; b[free()] = 9;
  for (let k = 0; k < 5; k++) { const t = 2 + rnd(4), o = rnd(2); b[free()] = t | (o << 3); }
  return b;
}
const QUAD44 = [[0.25, 0.12], [0.75, 0.12], [0.86, 0.85], [0.14, 0.85]];
const quadFor = (rows) => (rows === 4 ? QUAD44 : undefined);

// 2-1) 규칙만으로 (학습 없이) 합성 판 읽기
{
  let cells = 0, right = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const [rows, cols] = seed % 2 ? [3, 4] : [4, 4];
    const b = sample(rows, cols, seed);
    const { img, calib } = makeImage(rows, cols, b, { quad: quadFor(rows) });
    const rec = R.recognize(img, calib, rows, cols, []);
    rec.board.forEach((v, i) => { cells++; if (v === b[i]) right++; });
  }
  console.log(`합성 화면 규칙 인식 정확도: ${right}/${cells} (${(right / cells * 100).toFixed(1)}%)`);
  ok(right / cells > 0.95, '규칙만으로 합성 판 95% 이상 맞혀야 함');
}

// 2-2) 프리셋 일치 판정
{
  const b = sample(3, 4, 99);
  const { img, calib } = makeImage(3, 4, b);
  const rec = R.recognize(img, calib, 3, 4, []);
  const other = sample(3, 4, 100);
  const m = R.matchPreset(rec, [{ id: 0, board: other }, { id: 1, board: b }]);
  ok(m && m.ok && m.id === 1, '같은 배치 프리셋을 찾아야 함');
  const m2 = R.matchPreset(rec, [{ id: 0, board: other }]);
  ok(!m2 || !m2.ok, '다른 배치는 일치로 보면 안 됨');
  ok(R.matchPreset(rec, []) === null, '후보가 없으면 null');
}

// 2-3) 화면이 규칙과 다를 때(예: 내 표시 색이 청록) → 학습하면 맞힘
{
  const opt = { markColor: { 0: [0, 200, 170] } };
  let samples = [];
  for (let seed = 200; seed < 208; seed++) {
    const b = sample(3, 4, seed);
    const { img, calib } = makeImage(3, 4, b, opt);
    samples = R.addSamples(samples, R.recognize(img, calib, 3, 4, []).feats, b);
  }
  let before = 0, after = 0, n = 0;
  for (let seed = 300; seed < 310; seed++) {
    const b = sample(3, 4, seed);
    const { img, calib } = makeImage(3, 4, b, opt);
    const r0 = R.recognize(img, calib, 3, 4, []);
    const r1 = R.recognize(img, calib, 3, 4, samples);
    b.forEach((v, i) => { n++; if (r0.board[i] === v) before++; if (r1.board[i] === v) after++; });
  }
  console.log(`낯선 표시 색: 학습 전 ${before}/${n} → 학습 후 ${after}/${n}`);
  ok(after > before && after / n > 0.95, '학습하면 낯선 화면도 맞혀야 함');
}

// 2-4) 리더는 양쪽 1개로 보정
{
  const b = sample(3, 4, 7);
  const { img, calib } = makeImage(3, 4, b);
  const rec = R.recognize(img, calib, 3, 4, []);
  ok(rec.board.filter((v) => v === 1).length <= 1 && rec.board.filter((v) => v === 9).length <= 1, '리더 중복 없음');
  const p = E.emptyPosition(3, 4); p.board = rec.board;
  ok(E.validate(p).length === 0, '인식한 판이 엔진에서 유효');
}

// 2-5) 일부 종류만 학습해도, 학습 안 한 종류는 규칙으로 계속 맞혀야 함
{
  const learned = [1, 0, 0, 4, 0, 0, 0, 0, 12, 0, 0, 9];
  const a = makeImage(3, 4, learned);
  const samples = R.addSamples([], R.recognize(a.img, a.calib, 3, 4, []).feats, learned);
  const b = [1, 2, 0, 5, 0, 3, 0, 0, 11, 0, 13, 9];
  const t = makeImage(3, 4, b);
  const rec = R.recognize(t.img, t.calib, 3, 4, samples);
  const right = rec.board.filter((v, i) => v === b[i]).length;
  console.log(`부분 학습 뒤 낯선 종류 판: ${right}/12`, rec.board.join(','));
  ok(right === 12, '학습 안 한 종류도 규칙으로 맞혀야 함');
}

// 2-6) 길이가 다른(옛 형식) 학습 예시는 무시
{
  const b = sample(3, 4, 42);
  const t = makeImage(3, 4, b);
  const rec = R.recognize(t.img, t.calib, 3, 4, [{ f: new Array(70).fill(0.1), v: 0 }]);
  ok(rec.board.every((v, i) => v === b[i]) && Number.isFinite(rec.meanConf), '옛 형식 예시 때문에 판이 비면 안 됨');
}

// 2-7) 리더 보정이 다른 쪽 리더를 중복시키지 않음
{
  const P = (hot) => { const p = new Array(R.CLASSES.length).fill(0.01); hot.forEach(([v, x]) => { p[R.CLASSES.indexOf(v)] = x; }); return p; };
  const probs = [P([[9, 0.9]]), P([[9, 0.6], [1, 0.5]]), P([[1, 0.9]]), P([[0, 0.9]])];
  const board = [9, 9, 1, 0], conf = [0.9, 0.6, 0.9, 0.9];
  R.fixLeaders(board, conf, probs);
  ok(board.filter((v) => v === 1).length === 1 && board.filter((v) => v === 9).length === 1, '리더 보정 후 양쪽 리더 각 1개: ' + board.join(','));
}

// 2-8) 학습 예시 개수 상한
{
  let s = [];
  const f = new Array(R.FEATURE_LEN).fill(0.1);
  for (let i = 0; i < 100; i++) s = R.addSamples(s, new Array(12).fill(f), new Array(12).fill(0));
  ok(s.length === R.MAX_SAMPLES, '학습 예시는 상한까지만 보관');
}

// 2-9) 원근 변환: 네 모서리가 제자리로 가고, 예전 직사각형 영역도 받는다
{
  const q = [[10, 20], [90, 20], [100, 80], [0, 80]];
  const H = R.homography(q);
  const near = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  ok(near(H(0, 0), q[0]) && near(H(1, 0), q[1]) && near(H(1, 1), q[2]) && near(H(0, 1), q[3]), '원근 변환 모서리');
  const g = R.cellGeometry({ width: 100, height: 100 }, { x: 0.1, y: 0.1, w: 0.8, h: 0.6 }, 3, 4);
  ok(g.length === 12 && Math.abs(g[0][0][0] - 10) < 1e-6 && Math.abs(g[0][0][1] - 10) < 1e-6, '직사각형 영역 호환');
}

// 2-10) 표시 모양이 아닌 색 덩어리는 표시로 보지 않음 (빈 구석 발판에 걸친 주황 이름표)
{
  const b = [1, 0, 0, 0, 0, 4, 0, 9, 0, 0, 0, 0];
  const t = makeImage(3, 4, b, { blobs: [[2, 3, 0.55, 1.15, 0.9, 1.15, [241, 115, 34]], [2, 0, -0.15, 0.45, 0.9, 1.15, [1, 148, 240]]] });
  const rec = R.recognize(t.img, t.calib, 3, 4, []);
  ok(rec.board[11] === 0 && rec.board[8] === 0 && rec.conf[11] > 0.6 && rec.conf[8] > 0.6, `이름표 덩어리가 걸친 빈 발판은 빈칸: ${rec.board.join(',')} / 확신도 ${rec.conf[8].toFixed(2)}, ${rec.conf[11].toFixed(2)}`);
}

// 2-11) 판 영역이 조금 어긋나도(발판 폭의 ~5%) 표시 위치 보정으로 맞힘
{
  let right = 0, n = 0;
  const q = R.DEFAULT_CALIB['3x4'].quad, d = 0.012;
  const shifted = { quad: q.map(([x, y], k) => [x + (k % 2 ? d : -d * 0.5), y + d]) };
  for (let seed = 400; seed < 406; seed++) {
    const b = sample(3, 4, seed);
    const t = makeImage(3, 4, b);
    const rec = R.recognize(t.img, shifted, 3, 4, []);
    b.forEach((v, i) => { n++; if (rec.board[i] === v) right++; });
  }
  console.log(`영역이 어긋났을 때: ${right}/${n}`);
  ok(right / n > 0.95, '영역이 조금 어긋나도 95% 이상 맞혀야 함');
}

console.log(`통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
