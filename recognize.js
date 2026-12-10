// 둥실둥실 파이트 — 게임 화면 인식 (브라우저·Node 공용, 순수 함수)
//
// 입력: RGBA 픽셀 { width, height, data } (canvas ImageData 형식)과
//       판 영역 = 네 모서리 { quad: [[x,y]×4] } (이미지 기준 비율, 순서: 왼위·오위·오아래·왼아래)
//       — 실제 게임은 비스듬히 내려다보는 원근 화면이라 판이 사다리꼴로 보인다.
// 출력: 칸마다 확률 분포 → 가장 그럴듯한 판 + 칸별 확신도
//
// 판별 근거 (실제 플레이 화면 기준)
//  1) 발판 표시: 말이 서 있는 발판 가장자리에 "그 말이 갈 수 있는 방향"이 색 막대로 그려진다.
//     색 = 소유자(파랑 = 나, 주황 = 상대), 위치 = 이동 방향(8방향 중 어디).
//     리더 = 8방향, 고래 = 네 모서리, 돌고래 = 네 변, 거북이 = 앞쪽 변 하나, 금거북이 = 뒤 대각선 뺀 6방향.
//     → 비어 있으면 표시가 없다. 표시 일부는 캐릭터에 가려지므로, 가려진 곳은 판단에서 뺀다.
//  2) 모자 색: 캐릭터는 발판 중앙에 서 있고 모자는 발판 위쪽(화면 위로 약 1.4칸)에 있다.
//     왕관(빨강+금) / 고래(짙은 파랑) / 돌고래(분홍) / 거북이(초록) / 금거북이(노랑)
// 화면 모습이 다르면 사용자가 고쳐 준 판을 "학습"해서 칸 특징을 저장하고 k-NN으로 우선 사용한다.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FloatRecog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 칸 값: 0 = 빈칸, 종류 | 소유자<<3 (엔진과 같은 규칙)
  const CLASSES = [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13];
  const MAX_SAMPLES = 800;
  // 발판 사이 간격 (칸 한 개 폭 대비). 실제 게임 화면에서 잰 값: 가로 32%, 세로 20%
  const GAP_X = 0.32, GAP_Y = 0.2;
  // 모자 창: 발판 중심에서 위로 발판 높이의 1.05~2.0배, 좌우 발판 폭의 ±33%
  const HAT_TOP = 2.0, HAT_BOT = 1.05, HAT_HALF_W = 0.33;
  // 4×4 판은 카메라가 더 낮아 발판이 납작하게 보이므로 발판 폭 기준으로 잰다
  const HAT_TOP_W = 1.3, HAT_BOT_W = 0.75;
  const HUE_BINS = 12;
  const NZ = 8, ZF = 4, NHAT = 8;
  const FEATURE_LEN = NZ * ZF + NHAT + HUE_BINS; // 저장된 학습 예시 형식 확인용

  // 실제 게임 창 스크린샷(3×4) 기준 기본 판 위치. 게임 창만 캡처하면 영역 지정 없이 바로 맞는다.
  const DEFAULT_CALIB = {
    '3x4': { quad: [[0.2183, 0.2695], [0.7912, 0.2695], [0.8856, 0.7661], [0.1096, 0.7661]] },
    '4x4': { quad: [[0.2311, 0.2812], [0.7757, 0.2812], [0.9170, 0.7877], [0.0784, 0.7877]] },
  };

  function rgb2hsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, mx ? d / mx : 0, mx];
  }

  // ── 원근 변환: 단위 정사각형 (u,v)∈[0,1]² → 사각형 q(픽셀, 왼위·오위·오아래·왼아래) ──
  function homography(q) {
    const [p0, p1, p2, p3] = q;
    const dx1 = p1[0] - p2[0], dx2 = p3[0] - p2[0], dy1 = p1[1] - p2[1], dy2 = p3[1] - p2[1];
    const sx = p0[0] - p1[0] + p2[0] - p3[0], sy = p0[1] - p1[1] + p2[1] - p3[1];
    let g = 0, h = 0;
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) > 1e-9) { g = (sx * dy2 - dx2 * sy) / den; h = (dx1 * sy - sx * dy1) / den; }
    const a = p1[0] - p0[0] + g * p1[0], b = p3[0] - p0[0] + h * p3[0], c = p0[0];
    const d = p1[1] - p0[1] + g * p1[1], e = p3[1] - p0[1] + h * p3[1], f = p0[1];
    return (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + c) / w, (d * u + e * v + f) / w]; };
  }

  // 판 영역(비율) → 픽셀 사각형. 예전 형식 {x,y,w,h}(직사각형)도 받는다
  function quadPx(img, calib) {
    let q = calib && calib.quad;
    if (!q && calib && 'w' in calib) q = [[calib.x, calib.y], [calib.x + calib.w, calib.y], [calib.x + calib.w, calib.y + calib.h], [calib.x, calib.y + calib.h]];
    if (!q) throw new Error('판 영역이 없습니다');
    return q.map(([x, y]) => [x * img.width, y * img.height]);
  }

  // 칸(r,c) 발판 위의 점 (lu,lv: 발판 안 좌표 0~1) → 픽셀
  function tilePoint(H, r, c, rows, cols, lu, lv, gx, gy) {
    gx = gx == null ? GAP_X : gx; gy = gy == null ? GAP_Y : gy;
    return H((c + lu * (1 - gx)) / (cols - gx), (r + lv * (1 - gy)) / (rows - gy));
  }

  // 칸마다 발판 네 모서리(픽셀) — 화면에 겹쳐 그리기용
  function cellGeometry(img, calib, rows, cols) {
    const H = homography(quadPx(img, calib)), out = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      out.push([[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => tilePoint(H, r, c, rows, cols, u, v)));
    }
    return out;
  }

  // ── 픽셀 분류 ──
  // 발판 표시: 1 = 파랑 표시, 2 = 주황 표시, 3 = 발판 바닥(흰색~옅은 파랑 그늘), 0 = 그 밖(캐릭터 등)
  function markClass(r, g, b) {
    const [h, s, v] = rgb2hsv(r, g, b);
    if (h >= 193 && h <= 215 && s > 0.85 && v > 0.78) return 1;
    if (h >= 8 && h <= 28 && s > 0.7 && v > 0.85) return 2;
    if ((s < 0.15 && v > 0.7) || (h >= 185 && h <= 235 && s < 0.5 && v > 0.6)) return 3;
    return 0;
  }
  // 모자 색: 0 빨강, 1 금(왕관), 2 노랑(금거북이), 3 초록, 4 분홍, 5 고래 파랑, 6 흰색, 7 어두움, -1 기타
  function hatClass(r, g, b) {
    const [h, s, v] = rgb2hsv(r, g, b);
    if (v < 0.3) return 7;
    if (s < 0.15 && v > 0.75) return 6;
    if ((h >= 345 || h < 12) && s > 0.5 && v > 0.45) return 0;
    if (h >= 22 && h < 45 && s > 0.45 && v > 0.6) return 1;
    if (h >= 45 && h < 72 && s > 0.5 && v > 0.65) return 2;
    if (h >= 75 && h < 165 && s > 0.4 && v > 0.35) return 3;
    if (h >= 290 && h < 345 && s > 0.35 && v > 0.5) return 4;
    if (h >= 216 && h < 242 && s > 0.55 && v > 0.35 && v < 0.9) return 5; // 발판 옆면(더 밝은 파랑)·물(청록)과 구분
    return -1;
  }
  // 하위 호환: 예전 이름
  const colorClass = hatClass;

  // 발판 표시 모양 (실제 화면에서 잰 값, 발판 안 좌표 0~1)
  //  - 모서리 = ㄱ자: 가장자리에서 3~12% 안쪽 띠, 팔 길이 약 24~27%
  //  - 변 = 일자 막대: 같은 띠, 변 가운데 약 28% 길이
  // 순서: 왼위·위·오위·왼·오·왼아래·아래·오아래
  const E0 = 0.03, E1 = 0.12, ARM = 0.25, SIDE0 = 0.37, SIDE1 = 0.64;
  const flipU = (rs) => rs.map(([u0, u1, v0, v1]) => [1 - u1, 1 - u0, v0, v1]);
  const flipV = (rs) => rs.map(([u0, u1, v0, v1]) => [u0, u1, 1 - v1, 1 - v0]);
  const SHAPE_TL = [[E0, ARM, E0, E1], [E0, E1, E0, ARM]];
  const SHAPE_T = [[SIDE0, SIDE1, E0, E1]];
  const SHAPE_L = [[E0, E1, SIDE0, SIDE1]];
  const SHAPES = [SHAPE_TL, SHAPE_T, flipU(SHAPE_TL), SHAPE_L, flipU(SHAPE_L), flipV(SHAPE_TL), flipV(SHAPE_T), flipU(flipV(SHAPE_TL))];
  // 모양 주변(바깥 테두리 영역): 진짜 표시라면 여기는 비어 있어야 한다 (이름표·망치 같은 덩어리는 여기까지 번짐)
  const AROUND = [
    [-0.06, 0.32, -0.06, 0.3], [0.3, 0.7, -0.06, 0.2], [0.68, 1.06, -0.06, 0.3],
    [-0.06, 0.2, 0.31, 0.7], [0.8, 1.06, 0.31, 0.7],
    [-0.06, 0.32, 0.7, 1.06], [0.3, 0.7, 0.8, 1.06], [0.68, 1.06, 0.7, 1.06],
  ];
  const ZONES = AROUND; // 하위 호환용 이름

  // 발판을 펴서 본 격자 (발판 안 좌표 -GR_PAD ~ 1+GR_PAD, 간격 GR_STEP)
  const GR_STEP = 0.02, GR_PAD = 0.16, GR_N = Math.round((1 + 2 * GR_PAD) / GR_STEP);
  const gi = (u) => Math.round((u + GR_PAD) / GR_STEP - 0.5);
  const cellsIn = (rects) => {
    const set = new Set();
    for (const [u0, u1, v0, v1] of rects) for (let j = gi(v0); j <= gi(v1 - 1e-9); j++) for (let i = gi(u0); i <= gi(u1 - 1e-9); i++) {
      const u = -GR_PAD + (i + 0.5) * GR_STEP, v = -GR_PAD + (j + 0.5) * GR_STEP;
      if (u >= u0 && u <= u1 && v >= v0 && v <= v1) set.add(j * GR_N + i); // 경계 위 칸은 포함 (좌우 대칭은 아래에서 칸을 뒤집어 맞춘다)
    }
    return set;
  };
  // 모양 조각별 칸 (ㄱ자는 가로 팔·세로 팔 두 조각 — 두 팔이 모두 채워져야 ㄱ자로 본다)
  // 왼위·위·왼 세 가지만 격자로 그리고, 나머지는 칸 번호를 뒤집어 만든다 → 좌우·상하 모양 크기가 정확히 같음
  const mirror = (k, fu, fv) => { let i = k % GR_N, j = Math.floor(k / GR_N); if (fu) i = GR_N - 1 - i; if (fv) j = GR_N - 1 - j; return j * GR_N + i; };
  const BASE = { 0: 0, 1: 1, 3: 3 };
  const FLIP = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [3, 0, 0], [3, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1]]; // [기준 구역, 좌우, 상하]
  const baseParts = {}, baseRing = {};
  for (const z of Object.keys(BASE).map(Number)) {
    const seen = new Set();
    baseParts[z] = SHAPES[z].map((r) => [...cellsIn([r])].filter((k) => !seen.has(k) && seen.add(k)));
    baseRing[z] = [...cellsIn([AROUND[z]])].filter((k) => !seen.has(k));
  }
  const SHAPE_PARTS = FLIP.map(([b, fu, fv]) => baseParts[b].map((part) => part.map((k) => mirror(k, fu, fv))));
  const RING_CELLS = FLIP.map(([b, fu, fv]) => baseRing[b].map((k) => mirror(k, fu, fv)));
  const SHIFT = 3; // 위치 보정 범위: ±3칸 = 발판의 ±6%

  const TL = 0, T = 1, TR = 2, L = 3, R = 4, BL = 5, B = 6, BR = 7;
  // 종류별 표시 위치 (나 = 오른쪽이 앞, 상대 = 왼쪽이 앞)
  const PATTERN = {
    1: [TL, T, TR, L, R, BL, B, BR], 2: [TL, TR, BL, BR], 3: [T, L, R, B], 4: [R], 5: [T, L, R, B, TR, BR],
    9: [TL, T, TR, L, R, BL, B, BR], 10: [TL, TR, BL, BR], 11: [T, L, R, B], 12: [L], 13: [T, L, R, B, TL, BL],
  };

  function px(img, x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
    const i = (y * img.width + x) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  }

  // 칸 특징 벡터
  //  [0..31]  표시 8곳 × (파랑 모양 채움, 주황 모양 채움, 모양 자리 보이는 비율, 주변 번짐)
  //           — 발판을 펴서 본 격자에서, 표시 모양 틀이 가장 잘 맞도록 발판 위치를 ±6% 안에서 보정한 뒤 잰다
  //  [32..39] 모자 창 색 비율 (빨강·금·노랑·초록·분홍·고래파랑·흰색·어두움)
  //  [40..51] 모자 창 색상 히스토그램
  function tileGrid(img, H, r, c, rows, cols) {
    const g = new Uint8Array(GR_N * GR_N);
    for (let j = 0; j < GR_N; j++) for (let i = 0; i < GR_N; i++) {
      const [x, y] = tilePoint(H, r, c, rows, cols, -GR_PAD + (i + 0.5) * GR_STEP, -GR_PAD + (j + 0.5) * GR_STEP);
      const p = px(img, x, y);
      g[j * GR_N + i] = p ? markClass(p[0], p[1], p[2]) : 0;
    }
    return g;
  }
  function shapeStats(g, z, di, dj) {
    const at = (k) => { const i = k % GR_N + di, j = Math.floor(k / GR_N) + dj; return i < 0 || j < 0 || i >= GR_N || j >= GR_N ? 0 : g[j * GR_N + i]; };
    let b = 1, o = 1, vis = 0, n = 0, spill = 0;
    for (const part of SHAPE_PARTS[z]) {
      let pb = 0, po = 0;
      for (const k of part) { const m = at(k); if (m === 1) pb++; else if (m === 2) po++; if (m) vis++; n++; }
      b = Math.min(b, pb / part.length); o = Math.min(o, po / part.length); // 가장 덜 채워진 조각 기준
    }
    const rc = RING_CELLS[z];
    for (const k of rc) { const m = at(k); if (m === 1 || m === 2) spill++; }
    return [b, o, vis / n, spill / rc.length];
  }
  function markFeatures(g) {
    // 위치 보정: 모양 틀 안 표시 − 주변 번짐 합이 가장 큰 이동 (작은 이동을 약간 우대)
    let best = null;
    for (let dj = -SHIFT; dj <= SHIFT; dj++) for (let di = -SHIFT; di <= SHIFT; di++) {
      let sc = -0.02 * (Math.abs(di) + Math.abs(dj));
      for (let z = 0; z < NZ; z++) { const [b, o, , sp] = shapeStats(g, z, di, dj); sc += Math.max(b, o) - sp; }
      if (!best || sc > best.sc) best = { sc, di, dj };
    }
    const f = [];
    for (let z = 0; z < NZ; z++) {
      // 번짐은 보정한 위치 기준으로만 잰다. 보정 전 위치로 재면, 영역이 어긋난 칸에서는
      // 진짜 표시가 둘레에 걸려 번짐으로 잡히므로 오히려 나빠진다 (실제 화면에서 확인)
      f.push(...shapeStats(g, z, best.di, best.dj));
    }
    return f;
  }
  function cellFeature(img, H, r, c, rows, cols) {
    const f = markFeatures(tileGrid(img, H, r, c, rows, cols));
    // 모자 창
    const [cx, cy] = tilePoint(H, r, c, rows, cols, 0.5, 0.5);
    const top = tilePoint(H, r, c, rows, cols, 0.5, 0), bot = tilePoint(H, r, c, rows, cols, 0.5, 1);
    const lft = tilePoint(H, r, c, rows, cols, 0, 0.5), rgt = tilePoint(H, r, c, rows, cols, 1, 0.5);
    const tH = Math.max(1, bot[1] - top[1]), tW = Math.max(1, rgt[0] - lft[0]);
    const x0 = cx - HAT_HALF_W * tW, x1 = cx + HAT_HALF_W * tW, y0 = cy - (rows === 4 ? HAT_TOP_W * tW : HAT_TOP * tH), y1 = cy - (rows === 4 ? HAT_BOT_W * tW : HAT_BOT * tH);
    const hat = new Array(NHAT).fill(0), hh = new Array(HUE_BINS).fill(0);
    const step = Math.max(1, Math.sqrt((x1 - x0) * (y1 - y0) / 700));
    let n = 0;
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
      n++;
      const p = px(img, x, y);
      if (!p) continue;
      const k = hatClass(p[0], p[1], p[2]);
      if (k >= 0) hat[k]++;
      const [h, s, v] = rgb2hsv(p[0], p[1], p[2]);
      if (s < 0.35 || v < 0.3) continue;
      const t = h / 360 * HUE_BINS - 0.5, a = Math.floor(t), w = t - a;
      hh[(a + HUE_BINS) % HUE_BINS] += 1 - w; hh[(a + 1) % HUE_BINS] += w;
    }
    for (const v of hat) f.push(n ? v / n : 0);
    for (const v of hh) f.push(n ? v / n : 0);
    return f.map((v) => Math.round(v * 1000) / 1000);
  }

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

  // 표시가 "있다"고 볼 정도: 모양 틀이 충분히 채워졌고, 주변으로 번지지 않았을 때 (덩어리는 표시가 아님)
  function markPresence(fill, spill) { return clamp01((fill - 0.12) / 0.3) * (1 - clamp01((spill - 0.25) / 0.25)); }

  // 발판 표시로 본 각 칸 값의 로그 가능도
  //  - 있어야 할 자리에 표시가 보이면 +, 보이는 발판인데 표시가 없으면 −, 가려져 있으면 중립
  //  - 없어야 할 자리에 표시(같은 색이든 다른 색이든)가 있으면 −
  const MISS = 0.25; // 보이는 발판인데 있어야 할 표시가 없을 때의 가능도 (흰 옷·머리카락을 발판으로 착각할 수 있어 0이 아님)
  function markLogLik(f) {
    const zb = [], zo = [], zv = [];
    for (let z = 0; z < NZ; z++) {
      zb.push(markPresence(f[z * ZF], f[z * ZF + 3]));
      zo.push(markPresence(f[z * ZF + 1], f[z * ZF + 3]));
      zv.push(clamp01(f[z * ZF + 2] / 0.6));
    }
    const out = new Array(CLASSES.length).fill(0);
    CLASSES.forEach((v, ci) => {
      const pat = v ? PATTERN[v] : [];
      const own = v ? (v & 8 ? zo : zb) : null, oth = v ? (v & 8 ? zb : zo) : null;
      let s = 0;
      for (let z = 0; z < NZ; z++) {
        if (!v) { s += Math.log(0.92 - 0.84 * zb[z]) + Math.log(0.92 - 0.84 * zo[z]); continue; }
        if (pat.includes(z)) s += Math.log(MISS + (0.92 - MISS) * Math.max(own[z], 0.5 * (1 - zv[z])));
        else s += Math.log(0.92 - 0.84 * own[z]);
        s += Math.log(0.92 - 0.84 * oth[z]);
      }
      out[ci] = s;
    });
    return out;
  }

  const softmax = (xs) => { const m = Math.max(...xs); const e = xs.map((x) => Math.exp(x - m)); const s = e.reduce((a, b) => a + b, 0); return e.map((x) => x / s); };

  // 모자 색으로 본 확률 [빈칸(모자 없음), 리더, 고래, 돌고래, 거북이, 금거북이]
  // 모자 창은 앞줄 캐릭터에 가려지지 않으므로, 말이 있으면 그 모자가 보여야 한다.
  // 빈칸이면 뒷줄 캐릭터의 몸·물·발판이 보이므로 "모자 없음" 기본 점수(HAT_NONE)와 겨룬다.
  const HAT_NONE = 0.45;
  function hatProbs(f) {
    const h = f.slice(NZ * ZF, NZ * ZF + NHAT);
    const s = [
      HAT_NONE,
      h[0] * 2 + h[1] + Math.min(h[0], h[1]) * 8,     // 왕관: 빨강 + 금
      h[5] * 2.5,                                      // 고래: 짙은 파랑
      h[4] * 3,                                        // 돌고래: 분홍
      h[3] * 3,                                        // 거북이: 초록
      h[2] * 3 + Math.max(0, h[1] - h[0] * 1.5) * 2.5, // 금거북이: 노랑·금색 (빨강 없이 금색만 있으면 왕관이 아님)
    ];
    const pt = softmax(s.map((x) => x * 12));
    return pt.map((p) => 0.04 + 0.85 * p); // 모자가 가려지거나 색이 다를 수 있으므로 너무 확신하지 않게
  }

  // 학습 예시가 없을 때 쓰는 규칙 기반 추정 (확률 분포 반환)
  function heuristicProbs(f) {
    const ml = markLogLik(f), hp = hatProbs(f);
    return softmax(CLASSES.map((v, ci) => ml[ci] + Math.log(hp[v & 7])));
  }

  // 특징 거리 (가장자리 표시·모자 색 비율은 크게, 색상 히스토그램은 조금 작게)
  function dist(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) {
      const w = i < NZ * ZF ? 4 : i < NZ * ZF + NHAT ? 4 : 3;
      const d = a[i] - b[i];
      s += w * d * d;
    }
    return Math.sqrt(s);
  }

  // 학습 예시 k-NN 확률. 규칙 추정을 "기본 표(PRIOR_N)"로 두고, 학습 예시는 가까울수록 큰 표를 준다
  // (가우시안 가중: 거리 KERNEL_H 근처면 표가 크게 줄어듦). 그래서
  //  - 같은 모습의 칸을 학습했으면 예시가 이기고
  //  - 학습한 적 없는 모습(다른 종류의 말)은 예시들이 멀어서 규칙이 그대로 이긴다
  const PRIOR_N = 1, KERNEL_H = 0.5;
  function knnProbs(f, samples, heur) {
    if (!samples || !samples.length) return heur;
    const near = [];
    for (const s of samples) {
      if (!s || !s.f || s.f.length !== f.length) continue; // 특징 형식이 다른 옛 예시는 무시
      const d = dist(f, s.f);
      if (Number.isFinite(d)) near.push({ v: s.v, d });
    }
    if (!near.length) return heur;
    near.sort((a, b) => a.d - b.d);
    const out = heur.map((x) => x * PRIOR_N);
    for (const n of near.slice(0, 5)) {
      const ci = CLASSES.indexOf(n.v);
      if (ci >= 0) out[ci] += Math.exp(-(n.d / KERNEL_H) * (n.d / KERNEL_H));
    }
    const sum = out.reduce((a, b) => a + b, 0);
    return out.map((x) => x / sum);
  }

  // 한 판 인식: { probs[칸][11], board[], conf[], feats[] }
  function recognize(img, calib, rows, cols, samples) {
    const H = homography(quadPx(img, calib));
    const feats = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) feats.push(cellFeature(img, H, r, c, rows, cols));
    const probs = feats.map((f) => knnProbs(f, samples, heuristicProbs(f)));
    const board = [], conf = [];
    for (const p of probs) {
      let bi = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[bi]) bi = i;
      board.push(CLASSES[bi]); conf.push(p[bi]);
    }
    // 판 크기 고르기용 점수: 양쪽 리더가 또렷이 보일수록 높음 (빈칸 많은 판이 무조건 이기지 않도록)
    const lead = [1, 9].map((Ld) => Math.max(...probs.map((p) => p[CLASSES.indexOf(Ld)])));
    fixLeaders(board, conf, probs);
    const meanConf = conf.reduce((a, b) => a + b, 0) / conf.length;
    return { rows, cols, board, conf, probs, feats, meanConf, fitScore: meanConf + lead[0] + lead[1] };
  }

  // 리더는 양쪽에 정확히 1개. 여러 개면 확률이 가장 높은 하나만 남기고 나머지는 차선 값으로
  function fixLeaders(board, conf, probs) {
    for (const Ld of [1, 9]) {
      const li = CLASSES.indexOf(Ld);
      const idx = board.map((v, i) => (v === Ld ? i : -1)).filter((i) => i >= 0);
      if (idx.length > 1) {
        idx.sort((a, b) => probs[b][li] - probs[a][li]);
        for (const i of idx.slice(1)) {
          // 강등할 때 어느 쪽 리더로도 바꾸지 않는다 (다른 쪽 리더가 2개가 되는 것 방지)
          let bi = -1; for (let k = 0; k < CLASSES.length; k++) if (CLASSES[k] !== 1 && CLASSES[k] !== 9 && (bi < 0 || probs[i][k] > probs[i][bi])) bi = k;
          board[i] = CLASSES[bi]; conf[i] = probs[i][bi] * 0.8;
        }
      } else if (idx.length === 0) {
        let best = -1; for (let i = 0; i < probs.length; i++) if (board[i] !== (Ld ^ 8) && (best < 0 || probs[i][li] > probs[best][li])) best = i;
        if (best >= 0 && probs[best][li] > 0.15) { board[best] = Ld; conf[best] = probs[best][li]; }
      }
    }
  }

  // 인식 결과와 프리셋 판(같은 크기)들을 비교해 가장 그럴듯한 하나를 고른다.
  // 칸마다 "그 프리셋 값일 확률"을 보고, 모든 칸이 최소한 그럴듯하고 평균도 높을 때만 일치로 본다.
  function matchPreset(rec, candidates) {
    let best = null;
    for (const c of candidates) {
      if (!c || !c.board || c.board.length !== rec.probs.length) continue;
      let sumLog = 0, minP = 1, diff = 0;
      for (let i = 0; i < c.board.length; i++) {
        const ci = CLASSES.indexOf(c.board[i]);
        const p = ci >= 0 ? rec.probs[i][ci] : 0;
        sumLog += Math.log(Math.max(p, 1e-6)); minP = Math.min(minP, p);
        if (c.board[i] !== rec.board[i]) diff++;
      }
      const score = sumLog / c.board.length;
      if (!best || score > best.score) best = { id: c.id, score, minP, diff };
    }
    if (!best) return null;
    best.ok = best.diff === 0 ? best.minP > 0.05 : (best.diff <= 2 && best.minP > 0.2 && best.score > Math.log(0.4));
    return best;
  }

  // 학습 예시 추가 (오래된 것부터 버림)
  function addSamples(samples, feats, board) {
    const out = samples.slice();
    feats.forEach((f, i) => { if (CLASSES.includes(board[i])) out.push({ f: f.slice(), v: board[i] }); });
    return out.length > MAX_SAMPLES ? out.slice(out.length - MAX_SAMPLES) : out;
  }

  return {
    CLASSES, MAX_SAMPLES, FEATURE_LEN, GAP_X, GAP_Y, DEFAULT_CALIB, PATTERN, ZONES,
    rgb2hsv, colorClass, hatClass, markClass, homography, quadPx, tilePoint, cellGeometry,
    cellFeature, markLogLik, hatProbs, heuristicProbs, knnProbs, recognize, fixLeaders, matchPreset, addSamples, dist,
  };
});
