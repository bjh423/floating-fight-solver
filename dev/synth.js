// 합성 게임 화면 그리기 (테스트용)
'use strict';
const R = require('../recognize.js');
const E = require('../engine.js');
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
    const [hb, ht] = rows === 4 ? [0.82 * tW, 1.2 * tW] : [1.25 * tH, 1.75 * tH];
    rect(cx - 0.3 * tW, cy - ht, cx + 0.3 * tW, cy - hb, hc);                                  // 모자
    if (E.kind(v) === 1) rect(cx - 0.18 * tW, cy - ht - 0.1 * tH, cx + 0.18 * tW, cy - ht + 0.15 * tH, [235, 170, 50]); // 왕관 금장식
  }
  // 표시와 헷갈리는 색 덩어리 (예: 화면 아래 이름표) — [행, 열, u0, u1, v0, v1, 색] (발판 안 좌표)
  for (const [r, c, u0, u1, v0, v1, col] of opt.blobs || []) fillTile(r, c, u0, u1, v0, v1, col);
  return { img: { width: W, height: Ht, data }, calib: { quad: quadF } };
}

module.exports = { makeImage, HAT };
