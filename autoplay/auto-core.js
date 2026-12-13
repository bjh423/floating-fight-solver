// 자동 플레이 판단 부분 (브라우저·Node 공용, 화면 조작은 api로 주입)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../engine.js'), require('../recognize.js'));
  else root.FloatAuto = factory(root.FloatEngine, root.FloatRecog);
})(typeof self !== 'undefined' ? self : this, function (E, R) {
  'use strict';

  // ── 게임 화면 위치 ──
  // 게임 창은 16:9. 창 안에 다른 것(브라우저 주소줄 등)이 있으면 3×4 판 영역으로 거꾸로 계산한다
  function gameFrame(img, calib34) {
    const full = { x: 0, y: 0, w: img.width, h: img.height };
    if (Math.abs(img.width / img.height / (16 / 9) - 1) < 0.02 || !calib34) return full;
    const d = R.DEFAULT_CALIB['3x4'].quad, q = R.quadPx(img, calib34);
    const w = (q[2][0] - q[3][0]) / (d[2][0] - d[3][0]), h = (q[3][1] - q[0][1]) / (d[3][1] - d[0][1]);
    return { x: q[3][0] - d[3][0] * w, y: q[3][1] - d[3][1] * h, w, h };
  }

  // ── “내 턴” 글자 찾기 ── (폭 1050 화면에서 잰 글자 모양, 글자 왼쪽 위 = 화면 중앙에서 -15px, 위에서 18px)
  const MARGIN = 26; // 양옆 빈칸: “상대 턴”처럼 글자가 더 있으면 어긋나게
  const TPL = makeTemplate();
  function makeTemplate() {
    const rows = [
      '.......#+.##................#+...', '.+.....##.##.......#####+...#+...', '+#+....##.##.......##+++....#+...',
      '+#+....##.##.......#+......+#+...', '+#+....##.##......+#####.+###+...', '+#+....#####.......##++....+#+...',
      '+#+....#####......+##++++...#+...', '+#+....##.##.......######...#+...', '+##+++.##.##................#+...',
      '+#####.##.##.........+......#+...', '.......##.##........+#+..........', '.......##.##........+#+..........',
      '.......##.##........+#########...', '..........##........++++++++++...',
    ];
    const val = { '.': 0, '+': 0.6, '#': 1 }, out = [];
    const w = rows[0].length;
    for (let y = -2; y < rows.length + 2; y++) for (let x = -MARGIN; x < w + MARGIN; x++) {
      const ch = y >= 0 && y < rows.length && x >= 0 && x < w ? rows[y][x] : '.';
      out.push([x - 15, y + 18, val[ch]]);
    }
    const mean = out.reduce((a, t) => a + t[2], 0) / out.length;
    const norm = Math.sqrt(out.reduce((a, t) => a + (t[2] - mean) ** 2, 0));
    return out.map(([x, y, v]) => [x, y, (v - mean) / norm]);
  }
  function whiteAt(img, x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return 0;
    const i = (y * img.width + x) * 4, d = img.data;
    const m = Math.min(d[i], d[i + 1], d[i + 2]);
    return m <= 160 ? 0 : m >= 225 ? 1 : (m - 160) / 65;
  }
  /** “내 턴” 글자와 닮은 정도 (0~1) */
  function myTurnScore(img, frame) {
    const s = frame.w / 1050, cx = frame.x + frame.w / 2;
    const off = s > 1.4 ? [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] : [[0, 0]];
    let best = 0;
    for (let dy = -5; dy <= 5; dy++) for (let dx = -6; dx <= 6; dx++) {
      let sum = 0, sq = 0, dot = 0;
      for (const [x, y, t] of TPL) {
        let v = 0;
        for (const [ox, oy] of off) v += whiteAt(img, cx + (x + dx + ox) * s, frame.y + (y + dy + oy) * s);
        v /= off.length;
        sum += v; sq += v * v; dot += v * t;
      }
      const varr = sq - sum * sum / TPL.length;
      if (varr > 1) best = Math.max(best, dot / Math.sqrt(varr));
    }
    return best;
  }
  const TURN_MIN = 0.78;

  function pixelHSV(img, x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return [0, 0, 0];
    const i = (y * img.width + x) * 4;
    return R.rgb2hsv(img.data[i], img.data[i + 1], img.data[i + 2]);
  }

  // ── 말을 고른 화면 ── 말을 누르면 카메라가 위로 올라가 칸 위치가 달라지고, 갈 수 있는 칸이 파랗게 점멸한다
  // 실제 화면(16:9)에서 잰 판 네 모서리
  const SELECT_QUAD = { '3x4': [[0.2814, 0.2545], [0.7202, 0.2545], [0.7569, 0.7157], [0.2447, 0.7157]], '4x4': [[0.286, 0.181], [0.712, 0.181], [0.761, 0.795], [0.237, 0.795]] };
  function selectCalib(img, frame, rows, cols) {
    const q = SELECT_QUAD[rows + 'x' + cols];
    return q ? { quad: q.map(([x, y]) => [(frame.x + x * frame.w) / img.width, (frame.y + y * frame.h) / img.height]) } : null;
  }
  // 말을 고른 화면의 판 위치: 아는 크기면 그 값, 모르면 화면에서 찾는다
  function selectView(img, frame, rows, cols) {
    const c = selectCalib(img, frame, rows, cols);
    if (c) return c;
    const f = fitQuad(img, frame, rows, cols);
    return f && f.score > 0.4 ? f.calib : null;
  }
  // 왼쪽 위가 말 5종 목록이면 평소, 머리띠에 색이 있는 말 카드 한 장이면 말을 고른 상태
  function isSelected(img, frame) {
    const s = frame.w / 1050;
    const part = (x0, x1, y0, y1, test) => {
      let n = 0, hit = 0;
      for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) {
        const [h, sat, v] = pixelHSV(img, frame.x + x * s, frame.y + y * s);
        n++; if (test(h, sat, v)) hit++;
      }
      return hit / n;
    };
    const color = (h, sat, v) => sat > 0.2 && v > 0.4, white = (h, sat, v) => sat < 0.12 && v > 0.75;
    return part(24, 46, 58, 66, color) > 0.85 && part(128, 148, 58, 66, color) > 0.85 && part(32, 142, 198, 206, white) > 0.85;
  }
  // 칸이 점멸(파랗게)하고 있는 정도: 발판 테두리 띠에서, 캐릭터에 가려지지 않은 점 중 파란 점의 비율
  // 보이는 점이 너무 적으면(대부분 가려짐) null
  function litRatio(img, calib, rows, cols, sq) {
    const H = R.homography(R.quadPx(img, calib)), r = Math.floor(sq / cols), c = sq % cols;
    let seen = 0, hit = 0;
    for (let k = 0; k < 14; k++) {
      const t = 0.07 + 0.86 * k / 13;
      for (const [u, v] of [[t, 0.1], [t, 0.9], [0.09, t], [0.91, t]]) {
        const [x, y] = R.tilePoint(H, r, c, rows, cols, u, v), [h, sat, val] = pixelHSV(img, x, y);
        const blue = h >= 185 && h <= 215 && sat > 0.6 && val > 0.85;
        const orange = h >= 8 && h <= 28 && sat > 0.7 && val > 0.85;
        const floor = (sat < 0.15 && val > 0.7) || (h >= 185 && h <= 235 && sat < 0.5 && val > 0.6);
        if (blue || orange || floor) seen++;
        if (blue) hit++;
      }
    }
    // 점멸이 옅어지는 동안에는 테두리는 거의 흰색이고 가운데만 하늘색이다
    let seen2 = 0, hit2 = 0;
    for (let j = 0; j < 7; j++) for (let k = 0; k < 7; k++) {
      const [x, y] = R.tilePoint(H, r, c, rows, cols, 0.26 + 0.08 * k, 0.26 + 0.08 * j), [h, sat, val] = pixelHSV(img, x, y);
      const cyan = h >= 183 && h <= 202 && sat > 0.3 && val > 0.88;
      if (cyan || (sat < 0.16 && val > 0.75)) seen2++;
      if (cyan) hit2++;
    }
    const edge = seen < 10 ? null : hit / seen, mid = seen2 < 10 ? null : hit2 / seen2;
    return edge === null ? mid : mid === null ? edge : Math.max(edge, mid);
  }

  // 판 위치 자동 찾기: 좌우 대칭 사다리꼴을 움직여 “발판 자리는 발판 색, 사이 틈은 아닌 색”이 되는 곳을 찾는다
  // (4×4에서 말을 고른 화면처럼 위치를 미리 모르는 시점에 쓴다)
  function fitQuad(img, frame, rows, cols) {
    const toCalib = ([cx, t, b, wt, wb]) => ({ quad: [[cx - wt, t], [cx + wt, t], [cx + wb, b], [cx - wb, b]].map(([x, y]) => [(frame.x + x * frame.w) / img.width, (frame.y + y * frame.h) / img.height]) });
    const cell = (H, r, c, u, v) => { // 1 = 발판 윗면 색
      const [x, y] = R.tilePoint(H, r, c, rows, cols, u, v), px = Math.round(x), py = Math.round(y);
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) return 0;
      const i = (py * img.width + px) * 4;
      return R.markClass(img.data[i], img.data[i + 1], img.data[i + 2]) ? 1 : 0;
    };
    const IN = [[0.06, 0.06], [0.5, 0.06], [0.94, 0.06], [0.06, 0.5], [0.94, 0.5], [0.06, 0.94], [0.5, 0.94], [0.94, 0.94]];
    const OUT = [[-0.06, 0.3], [-0.06, 0.8], [1.06, 0.3], [1.06, 0.8], [0.2, 1.07], [0.5, 1.07], [0.8, 1.07], [0.2, -0.07], [0.5, -0.07], [0.8, -0.07]];
    const score = (p) => {
      const H = R.homography(R.quadPx(img, toCalib(p)));
      let a = 0, o = 0;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        for (const [u, v] of IN) a += cell(H, r, c, u, v);
        for (const [u, v] of OUT) o += cell(H, r, c, u, v);
      }
      return (a / IN.length - o / OUT.length) / (rows * cols);
    };
    const top = [];
    for (let t = 0.2; t <= 0.34; t += 0.02) for (let b = 0.66; b <= 0.84; b += 0.02) for (let wt = 0.17; wt <= 0.31; wt += 0.02) for (let k = 1.08; k <= 1.72; k += 0.08) {
      const p = [0.5, t, b, wt, wt * k];
      top.push([score(p), p]);
    }
    top.sort((x, y) => y[0] - x[0]);
    let best = null;
    for (const [s0, p0] of top.slice(0, 12)) {
      let s1 = s0, p = p0;
      for (const st of [0.01, 0.005, 0.0025]) for (let go = 0, imp = true; imp && go < 12; go++) {
        imp = false;
        for (let i = 0; i < 5; i++) for (const d of [st, -st]) { const q = p.slice(); q[i] += d; const s2 = score(q); if (s2 > s1 + 1e-6) { s1 = s2; p = q; imp = true; } }
      }
      if (!best || s1 > best.score) best = { score: s1, calib: toCalib(p), p };
    }
    return best;
  }

  // ── 대국이 끝난 뒤의 화면 ──
  const NEXT_COST = 20; // 다음 스테이지에 드는 피로도
  const rgbAt = (img, x, y) => {
    const px = Math.min(img.width - 1, Math.max(0, Math.round(x))), py = Math.min(img.height - 1, Math.max(0, Math.round(y))), i = (py * img.width + px) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  };
  const isCyan = ([r, g, b]) => r < 75 && g > 178 && g < 215 && b > 232;
  const isWhite = (c) => Math.min(...c) > 205;
  const isPink = ([r, g, b]) => r > 240 && g > 30 && g < 90 && b > 135 && b < 195;
  /**
   * 결과 화면인가?
   *  'ok'   = 오른쪽 아래 “다음 / OK!” 버튼이 있는 화면 (승패·보상·이벤트)
   *  'next' = “다음 스테이지 플레이 / 게임을 그만두기” 선택 화면
   * 돌려주는 tap은 누를 자리(화면 비율)
   */
  function endScreen(img, frame) {
    const at = (x, y) => rgbAt(img, frame.x + x * frame.w, frame.y + y * frame.h);
    const tap = (x, y) => [(frame.x + x * frame.w) / img.width, (frame.y + y * frame.h) / img.height];
    const any = (x0, y0, x1, y1, test) => { for (let k = 0; k <= 24; k++) if (test(at(x0 + (x1 - x0) * k / 24, y0 + (y1 - y0) * k / 24))) return true; return false; };
    const count = (x0, y0, x1, y1, test) => { let n = 0; for (let j = 0; j < 20; j++) for (let i = 0; i < 60; i++) if (test(at(x0 + (x1 - x0) * (i + 0.5) / 60, y0 + (y1 - y0) * (j + 0.5) / 20))) n++; return n / 1200; };
    // 선택 화면: 왼쪽 분홍 카드 + 하늘색 테두리를 두른 오른쪽 흰 카드
    if ([[0.311, 0.4], [0.311, 0.5], [0.311, 0.58], [0.381, 0.53], [0.458, 0.57]].every(([x, y]) => isPink(at(x, y)))
      && [[0.55, 0.4], [0.55, 0.7], [0.678, 0.4], [0.678, 0.7]].every(([x, y]) => isWhite(at(x, y)))
      && any(0.508, 0.54, 0.532, 0.54, isCyan) && any(0.695, 0.54, 0.715, 0.54, isCyan)) return { kind: 'next', tap: tap(0.381, 0.6) };
    // 다음 / OK! 버튼: 하늘색 바탕에 흰 테두리와 흰 글씨, 왼쪽 위에는 흰 글씨 제목
    const cx = 0.846, cy = 0.914;
    for (const dy of [0, -0.006, 0.006, -0.012, 0.012]) { // 화면마다 버튼 높이가 조금씩 다르다
      const y0 = cy + dy;
      if ([[0.785, -0.018], [0.815, -0.018], [0.846, -0.018], [0.846, 0.024], [0.9, 0.024], [0.8, 0.001]].every(([x, y]) => isCyan(at(x, y0 + y)))
        && any(0.735, y0, 0.765, y0, isWhite) && any(0.935, y0, 0.955, y0, isWhite) && any(cx, 0.85, cx, 0.89, isWhite) && any(cx, 0.945, cx, 0.98, isWhite)
        && count(0.81, y0 - 0.02, 0.885, y0 + 0.02, isWhite) > 0.03) {
        const t = count(0.08, 0.05, 0.252, 0.1, isWhite);
        if (t > 0.1 && t < 0.6) return { kind: 'ok', tap: tap(cx, y0) };
      }
    }
    return null;
  }

  // 숫자 모양 0~9: [가로세로 비율, 8×12칸의 밝기 0~9]
  const DIGITS = [
    [0.665, '016996100899998049811894795005978940049899400499994004998940049879600597498118940899998001699610'],
    [0.617, '015895005999950046799500002995000029950000299500002995000029950000299500113995119999999999999999'],
    [0.671, '048986106999997048315993000009940000199300004991000199500018970001798100179932227999999989999999'],
    [0.671, '047997204999999206302995000009950001599200599930004799810000189700000599383028987999999305899730'],
    [0.738, '000399700008997000498970019949700595497019914970695149719999999988889998000049700000497000004970'],
    [0.684, '089999940899999409941111099200000997873019999993022018980000059900000699483139967999999204899620'],
    [0.658, '004898510699999539951260697000008942541099799992999438978940049979500499399106970799899300589720'],
    [0.671, '999999999999999811113992000069500002991000079600001992000049900000698000007970000089600000896000'],
    [0.656, '027997202998899159700794597005943995079204999930179799816940289799200499895005984998899403799730'],
    [0.662, '037985003998997079601994993006979940059879834999289997990134159800000796062159925999995015898400'],
  ];
  /**
   * 선택 화면 오른쪽 위의 피로도 수가 need 이상인가? → { digits, value, enough } / 알 수 없으면 null
   * 숫자가 또렷하지 않으면 value는 null이고, 자릿수만으로 확실할 때만 답한다.
   */
  function stamina(img, frame, need) {
    const X0 = 925, X1 = 1027, Y0 = 38, Y1 = 68, W = X1 - X0, Hh = Y1 - Y0, v = new Float64Array(W * Hh); // 1092×606 기준
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      const fx = frame.x + (X0 + x) / 1092 * frame.w, fy = frame.y + (Y0 + y) / 606 * frame.h, ax = Math.floor(fx), ay = Math.floor(fy), u = fx - ax, w = fy - ay;
      const q = (i, j) => Math.min(...rgbAt(img, ax + i, ay + j));
      v[y * W + x] = (q(0, 0) * (1 - u) + q(1, 0) * u) * (1 - w) + (q(0, 1) * (1 - u) + q(1, 1) * u) * w;
    }
    const sorted = Array.from(v).sort((a, b) => a - b), bg = sorted[sorted.length >> 1], top = sorted[Math.floor(sorted.length * 0.996)];
    if (top - bg < 50) return null;
    // 지금 값은 밝고, “/200”은 그보다 어둡다
    const lv = (k) => (v[k] - bg) / (top - bg), seen = new Uint8Array(v.length), comps = [];
    for (let k = 0; k < v.length; k++) {
      if (seen[k] || lv(k) <= 0.75) continue;
      const c = { x0: W, x1: 0, y0: Hh, y1: 0, px: [] }, st = [k];
      seen[k] = 1;
      while (st.length) {
        const j = st.pop(), x = j % W, y = (j - x) / W;
        c.px.push([x, y]); c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, n = ny * W + nx;
          if (nx >= 0 && nx < W && ny >= 0 && ny < Hh && !seen[n] && lv(n) > 0.75) { seen[n] = 1; st.push(n); }
        }
      }
      c.h = c.y1 - c.y0 + 1; c.w = c.x1 - c.x0 + 1;
      comps.push(c);
    }
    const tall = comps.filter((c) => c.h >= 11 && c.h <= 16 && c.w >= 2 && c.w <= 14);
    if (!tall.length) return null;
    const base = Math.max(...tall.map((c) => c.y1));
    const d = tall.filter((c) => base - c.y1 <= 2).sort((a, b) => a.x0 - b.x0);
    // 같은 줄에 다른 덩어리(붙어 버린 글자 등)가 있거나 간격이 이상하면 믿지 않는다
    if (comps.some((c) => !d.includes(c) && c.px.length > 6 && c.y1 > base - 11 && c.y0 < base)) return null;
    for (let i = 1; i < d.length; i++) if (d[i].x0 - d[i - 1].x1 > 6) return null;
    if (d.length > 4) return null;
    // 오른쪽에 바로 “/200”이 이어져야 한다
    let mid = 0;
    const last = d[d.length - 1];
    for (let y = last.y0; y <= base; y++) for (let x = last.x1 + 2; x <= Math.min(W - 1, last.x1 + 14); x++) { const l = lv(y * W + x); if (l > 0.35 && l <= 0.75) mid++; }
    if (mid < 12) return null;
    const one = (c) => { // 가운데 부분이 가는 세로줄 하나뿐이면 1
      const xs = c.px.filter(([, y]) => y >= c.y0 + c.h * 0.3 && y <= c.y0 + c.h * 0.75).map(([x]) => x);
      return xs.length > 0 && Math.max(...xs) - Math.min(...xs) <= 4;
    };
    const read = (c) => {
      const cell = [];
      for (let gy = 0; gy < 12; gy++) for (let gx = 0; gx < 8; gx++) {
        let sum = 0;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
          const x = c.x0 + Math.min(c.w - 1, Math.floor((gx + (i + 0.5) / 4) / 8 * c.w)), y = c.y0 + Math.min(c.h - 1, Math.floor((gy + (j + 0.5) / 4) / 12 * c.h));
          sum += Math.min(1, Math.max(0, lv(y * W + x)));
        }
        cell.push(sum / 16);
      }
      const score = DIGITS.map(([ratio, t], n) => [Math.sqrt(cell.reduce((a, q, k) => a + (q - +t[k] / 9) ** 2, 0) / 96) + 0.3 * Math.abs(c.w / c.h - ratio), n]).sort((a, b) => a[0] - b[0]);
      return score[0][0] < 0.36 && score[1][0] - score[0][0] > 0.05 ? score[0][1] : null;
    };
    const ns = d.map(read), n = d.length;
    const value = ns.includes(null) ? null : +ns.join('');
    if (value !== null && (n === 1 || ns[0] !== 0)) return { digits: n, value, enough: value >= need };
    if (n > 1 && ns[0] === 0) return null;
    const low = n === 2 && !one(d[0]) ? 20 : 10 ** (n - 1), high = 10 ** n - 1;
    return low >= need ? { digits: n, value: null, enough: true } : high < need ? { digits: n, value: null, enough: false } : null;
  }

  // ── 손에 든 동료 ── 화면 아래 양쪽의 모자 색 덩어리를 찾는다
  // 결과: out[쪽][손패번호] = { area(폭 1050 기준 픽셀 수), x, y(화면 픽셀) } | null
  const HAND_CLASS = [5, 4, 3]; // 고래·돌고래·거북이 → R.hatClass 번호
  const HAND_MIN_AREA = 450;
  // 말 카드가 상대 말의 것인가? (이동 표시가 주황색, 이때는 시점이 바뀌지 않는다)
  function enemyCard(img, frame) {
    const s = frame.w / 1050;
    let n = 0, hit = 0;
    for (let y = 90; y < 195; y += 2) for (let x = 30; x < 146; x += 2) {
      const [h, sat, v] = pixelHSV(img, frame.x + x * s, frame.y + y * s);
      n++; if (h >= 22 && h <= 48 && sat > 0.7 && v > 0.8) hit++;
    }
    return hit / n > 0.05;
  }
  function scanHands(img, frame) {
    const s = frame.w / 1050, GW = 1050, y0 = 506, y1 = 590;
    const gh = y1 - y0, cls = new Int8Array(GW * gh).fill(-1);
    for (let y = 0; y < gh; y++) for (let x = 0; x < GW; x++) {
      if (x > 330 && x < 720) continue; // 가운데 시계·바닥 무늬
      const px = Math.round(frame.x + x * s), py = Math.round(frame.y + (y + y0) * frame.h / 590);
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const i = (py * img.width + px) * 4;
      cls[y * GW + x] = R.hatClass(img.data[i], img.data[i + 1], img.data[i + 2]);
    }
    const out = [[null, null, null], [null, null, null]];
    const seen = new Uint8Array(cls.length), st = [];
    for (let k = 0; k < cls.length; k++) {
      const h = HAND_CLASS.indexOf(cls[k]);
      if (h < 0 || seen[k]) continue;
      let area = 0, sx = 0, sy = 0;
      st.push(k); seen[k] = 1;
      while (st.length) {
        const j = st.pop(), x = j % GW, y = (j - x) / GW;
        area++; sx += x; sy += y;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, n = ny * GW + nx;
          if (nx >= 0 && nx < GW && ny >= 0 && ny < gh && !seen[n] && cls[n] === cls[k]) { seen[n] = 1; st.push(n); }
        }
      }
      if (area < HAND_MIN_AREA) continue;
      const side = sx / area < GW / 2 ? 0 : 1, cur = out[side][h];
      if (!cur || area > cur.area) out[side][h] = { area, x: frame.x + sx / area * s, y: frame.y + (sy / area + y0) * frame.h / 590 };
    }
    // 내 손패는 아이콘마다 위에 ▲ 표시가 있다 → 표시마다 아래 아이콘의 모자 색을 세면 개수까지 정확히 안다
    // (가운데 시계 쪽으로 넘어가는 4번째 이후 아이콘도 읽힌다)
    const slots = handSlots(img, frame);
    // 기존 방법으로 본 내 손패 종류를 ▲ 쪽이 모두 설명할 때만 쓴다 (▲ 하나가 가려졌을 수 있음)
    if (slots.length && [0, 1, 2].every((h) => !out[0][h] || slots.some((sl) => sl.h === h))) {
      out[0] = [null, null, null];
      for (const sl of slots) {
        const cur = out[0][sl.h];
        if (cur) { cur.count++; cur.area += sl.area; } else out[0][sl.h] = { area: sl.area, x: sl.x, y: sl.y, count: 1 };
      }
      out.slots = slots.length;
    }
    return out;
  }
  // ▲ 표시(노랑) 찾기 → 각 표시 아래 아이콘의 모자 색. 반환 [{ h(손패번호), area, x, y }]
  function handSlots(img, frame) {
    const s = frame.w / 1050, at = (X, Y) => {
      const px = Math.round(frame.x + X * s), py = Math.round(frame.y + Y * frame.h / 590);
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) return null;
      const i = (py * img.width + px) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };
    const runs = [];
    let run = null;
    for (let X = 0; X < 600; X++) {
      let n = 0;
      for (let Y = 480; Y < 505; Y++) { const p = at(X, Y); if (p && p[0] > 235 && p[1] > 180 && p[1] < 235 && p[2] > 25 && p[2] < 150) n++; }
      if (n >= 2) { if (!run) run = { a: X, b: X }; run.b = X; }
      else if (run) { runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    const out = [];
    for (const r of runs) {
      if (r.b - r.a < 6 || r.b - r.a > 30) return []; // ▲ 하나의 폭이 아니면(겹침·가림 등) 개수를 믿을 수 없다
      const cx = (r.a + r.b) / 2, cnt = [0, 0, 0], sum = [[0, 0], [0, 0], [0, 0]];
      for (let X = cx - 32; X <= cx + 32; X++) for (let Y = 508; Y < 560; Y++) {
        const p = at(X, Y); if (!p) continue;
        const h = HAND_CLASS.indexOf(R.hatClass(p[0], p[1], p[2]));
        if (h >= 0) { cnt[h]++; sum[h][0] += X; sum[h][1] += Y; }
      }
      const h = cnt.indexOf(Math.max(...cnt));
      // 한 가지 색이 뚜렷해야 한다. 하나라도 애매하면 개수를 믿을 수 없으므로 이 방법을 쓰지 않는다
      if (cnt[h] < 300 || cnt[h] < 2 * (cnt[0] + cnt[1] + cnt[2] - cnt[h])) return [];
      out.push({ h, area: cnt[h], x: frame.x + sum[h][0] / cnt[h] * s, y: frame.y + sum[h][1] / cnt[h] * frame.h / 590 });
    }
    return out;
  }

  // 이 게임은 고래·돌고래·거북이가 항상 2개씩(판 + 양쪽 손)이다 → 판에 없는 말은 누군가의 손에 있다
  function handsFrom(board, seen) {
    const hand = [[0, 0, 0], [0, 0, 0]];
    for (let h = 0; h < 3; h++) {
      const n = 2 - board.filter((v) => v && (E.kind(v) === E.GOLD ? E.TURTLE : E.kind(v)) === E.HAND_TYPES[h]).length;
      if (n < 0) return null;                  // 3개 이상 보이면 잘못 읽은 것
      if (seen.slots) { // ▲ 표시로 내 손패를 정확히 셌다 → 나머지는 상대 손
        const m = seen[0][h] ? seen[0][h].count : 0;
        if (m > n) return null;
        hand[0][h] = m; hand[1][h] = n - m;
        continue;
      }
      if (n === 0) continue;
      const a = seen[0][h] ? seen[0][h].area : 0, b = seen[1][h] ? seen[1][h].area : 0;
      if (!a && !b) return null;               // 없어진 말을 찾지 못함
      if (n === 1) {
        if (a && b && Math.max(a, b) < 1.6 * Math.min(a, b)) return null;
        hand[a > b ? 0 : 1][h] = 1;
      } else if (a && b) { hand[0][h] = 1; hand[1][h] = 1; }
      else hand[a ? 0 : 1][h] = 2;
    }
    return hand;
  }

  // 앞줄에 가려 애매한 칸이 있을 때: “리더는 하나씩, 나머지는 2개씩(판+손)”에 맞는 조합이 사실상 하나뿐이면 그것으로 정한다
  function decode(rec, seen) {
    const cells = [];
    rec.probs.forEach((p, i) => {
      const opt = p.map((x, k) => [x, R.CLASSES[k]]).filter(([x]) => x >= 0.05).sort((a, b) => b[0] - a[0]).slice(0, 3);
      if (!opt.length) opt.push([Math.max(...p), rec.board[i]]);
      if (opt.length > 1 && opt[0][0] < 0.97) cells.push({ i, opt });
    });
    cells.sort((a, b) => a.opt[0][0] - b.opt[0][0]);
    cells.length = Math.min(cells.length, 7);
    const b = rec.probs.map((p) => R.CLASSES[p.indexOf(Math.max(...p))]);
    let best = null, total = 0;
    const go = (k, w) => {
      if (k < cells.length) { for (const [p, v] of cells[k].opt) { b[cells[k].i] = v; go(k + 1, w * p); } return; }
      if (b.filter((v) => v === 1).length !== 1 || b.filter((v) => v === 9).length !== 1) return;
      const hand = handsFrom(b, seen);
      // 화면에 보이는 손패도 모두 설명돼야 한다
      if (!hand || [0, 1].some((o) => [0, 1, 2].some((h) => seen[o][h] && !hand[o][h]))) return;
      total += w;
      if (!best || w > best.w) best = { w, board: b.slice() };
    };
    go(0, 1);
    // 손패를 못 봐서 엉뚱한 말을 만들어 내지 않도록, 가장 그럴듯한 읽기보다 너무 무리한 조합은 버린다
    const top = cells.reduce((a, c) => a * c.opt[0][0], 1);
    return best && best.w / total > 0.8 && best.w >= 0.3 * top ? best.board : null;
  }

  const sameBoard = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  function boardFit(rec, board) {
    let log = 0, minP = 1, diff = 0, sure = 0; // sure = 다른 칸 가운데 화면에서 또렷하게 읽힌 것의 확신
    for (let i = 0; i < board.length; i++) {
      const p = rec.probs[i][R.CLASSES.indexOf(board[i])];
      log += Math.log(Math.max(p, 1e-4)); minP = Math.min(minP, p);
      if (board[i] !== rec.board[i]) { diff++; sure = Math.max(sure, rec.conf[i]); }
    }
    return { log, minP, diff, sure };
  }

  /**
   * 읽은 화면 → 국면.
   * ctx.before = 내가 마지막으로 둔 국면(두기 전), ctx.after = 둔 뒤 국면(끝난 판이면 null)
   * 반환 { pos, how: 'same'(아직 안 둬짐) | 'wait'(내 수는 두어졌고 상대가 아직) | 'next'(상대가 응수) | 'skip'(내 수 없이 차례가 넘어가 상대가 둠) | 'fresh'(처음부터 읽음) } 또는 { why }
   */
  function resolve(rec, seen, ctx, presets) {
    // 후보 국면 가운데 화면과 확실히 맞는 것을 고른다
    const pick = (cands, strict) => {
      if (!cands.length) return null;
      for (const c of cands) c.fit = boardFit(rec, c.pos.board);
      cands.sort((a, b) => b.fit.log - a.fit.log);
      const top = cands[0], second = cands.find((c) => !sameBoard(c.pos.board, top.pos.board));
      const gap = second ? top.fit.log - second.fit.log : 99;
      // 또렷하게 읽힌 칸이 다르면 그 국면이 아니다 (상대가 한 수 둔 판을 옛 판으로 착각하지 않도록)
      if (top.fit.sure >= 0.75) return null;
      if (strict) return top.fit.diff <= 1 && top.fit.minP >= 0.12 && gap > 3 ? top : null;
      return (top.fit.diff <= 1 && top.fit.minP >= 0.12 && gap > 1) || (top.fit.diff <= 2 && top.fit.minP >= 0.02 && gap > 3) ? top : null;
    };
    if (ctx && ctx.before && ctx.before.rows === rec.rows && ctx.before.cols === rec.cols) {
      const cands = [{ pos: ctx.before, how: 'same' }];
      if (ctx.after) cands.push({ pos: ctx.after, how: 'wait' }); // 내 수는 두어졌지만 상대가 아직 안 둠
      if (ctx.after) for (const m of E.legalMoves(ctx.after)) cands.push({ pos: E.applyMove(ctx.after, m), how: 'next' });
      let top = pick(cands, false);
      if (!top) { // 내 수가 두어지지 않은 채 차례가 넘어가 상대가 둔 경우(시간 초과 등): 위 후보가 모두 안 맞을 때만, 더 엄격하게
        const skip = Object.assign({}, ctx.before, { turn: 1 });
        top = pick(E.legalMoves(skip).map((m) => ({ pos: E.applyMove(skip, m), how: 'skip' })), true);
      }
      if (top) return { pos: top.pos, how: top.how };
    }
    let board = rec.board, hand = null;
    const worst = Math.min(...rec.conf);
    // 애매한 칸이 있거나, 같은 말이 3개 이상 읽혔으면(한 종류는 판+손 합쳐 2개뿐) 다시 따져 본다
    const over = E.HAND_TYPES.some((t) => board.filter((v) => v && (E.kind(v) === E.GOLD ? E.TURTLE : E.kind(v)) === t).length > 2);
    if (worst < 0.55 || over) {
      // 아는 시작 배치와 거의 같으면 그 배치로 본다
      const list = (presets || []).filter((p) => p.rows === rec.rows && p.cols === rec.cols);
      const pm = R.matchPreset(rec, list.map((p, id) => ({ id, board: p.board })));
      if (pm && pm.ok) { board = list[pm.id].board; hand = list[pm.id].hand.map((h) => h.slice()); }
      else board = decode(rec, seen);
      if (!board) return { why: `${rec.rows}×${rec.cols} 판의 ${E.sqName(E.geometry(rec.rows, rec.cols), rec.conf.indexOf(worst))} 칸이 애매해요 (확신 ${Math.round(worst * 100)}%)` };
    }
    if (!hand) hand = handsFrom(board, seen);
    if (!hand) { // 손패를 못 읽었어도 아는 시작 배치면 그 손패를 쓴다
      const pr = (presets || []).find((p) => p.rows === rec.rows && p.cols === rec.cols && sameBoard(p.board, board));
      if (pr) hand = [pr.hand[0].slice(), pr.hand[1].slice()];
    }
    if (!hand) return { why: '손에 든 동료를 확인하지 못했어요' };
    const pos = { rows: rec.rows, cols: rec.cols, board: board.slice(), hand, turn: 0 };
    const errs = E.validate(pos);
    if (errs.length) return { why: errs[0] };
    return { pos, how: 'fresh' };
  }

  // ── 누를 자리 ──
  // 게임은 캐릭터가 아니라 발판을 기준으로 클릭을 받는다 (모자를 누르면 두 칸 위의 말이 골라진다)
  // → 항상 발판 한가운데부터. 안 되면 같은 발판 안에서만 자리를 조금씩 바꾼다
  const SPOTS = [[0.5, 0.5], [0.5, 0.64], [0.5, 0.38], [0.84, 0.32]];
  function tileXY(img, calib, pos, sq, variant) {
    const H = R.homography(R.quadPx(img, calib)), [u, v] = SPOTS[(variant || 0) % SPOTS.length];
    const p = R.tilePoint(H, Math.floor(sq / pos.cols), sq % pos.cols, pos.rows, pos.cols, u, v);
    return [Math.min(0.99, Math.max(0.01, p[0] / img.width)), Math.min(0.99, Math.max(0.01, p[1] / img.height))];
  }
  function handXY(img, frame, h) {
    const it = scanHands(img, frame)[0][h];
    return it ? [it.x / img.width, it.y / img.height] : null;
  }
  function movePoints(img, calib, frame, pos, m, variant) {
    const N = pos.rows * pos.cols, from = m >> 5, to = m & 31;
    let a;
    if (from < N) a = tileXY(img, calib, pos, from, variant);
    else {
      a = handXY(img, frame, from - N);
      if (!a) return null;
    }
    return [a, tileXY(img, calib, pos, to, variant)];
  }

  // 말을 누르면 시점이 바뀌는 게임이라 드래그는 자동에서 쓰지 않는다
  const METHODS = { click: [0, 1, 2, 3], drag: ['drag'], auto: [0, 1, 2, 3] };

  /**
   * 자동 플레이 본체. api: capture() → {width,height,data}, tap(x,y), drag(x,y,x2,y2), sleep(ms), think(pos,history) → 결과,
   * sizes() → [{rows,cols,calib}], calib34(), samples(), presets(), opts() → {input}, status(text), moved(pos,m,결과)
   * 예외 e.code: 409 = 잠깐 기다렸다 다시, 그 밖 = 중단
   */
  class Player {
    constructor(api) { this.api = api; this.running = false; this.played = false; this.games = 0; this.resetGame(); }
    resetGame() { this.newGame = true; this.alarmed = false; this.ctx = null; this.history = []; this.tries = 0; this.lastKey = null; }
    stop() { this.running = false; }

    read(img) {
      let best = null;
      for (const z of this.api.sizes()) {
        const rec = R.recognize(img, z.calib, z.rows, z.cols, this.api.samples());
        rec.calib = z.calib;
        if (!best || rec.fitScore > best.fitScore) best = rec;
      }
      return best;
    }

    async run() {
      const api = this.api;
      this.running = true;
      let stable = 0, stableKey = null, idleSince = Date.now(), unread = 0, deselect = 0, endKind = null, okTaps = 0, nextTaps = 0, unreadSt = 0, waits = 0;
      while (this.running) {
        let img;
        try { img = await api.capture(); }
        catch (e) {
          if (e.code !== 409) throw e;
          api.status(e.message + ' 게임 창을 누르면 이어서 합니다.');
          idleSince = Date.now(); stable = 0; await api.sleep(800); continue;
        }
        if (!this.running) return;
        const frame = gameFrame(img, api.calib34());
        if (myTurnScore(img, frame) < TURN_MIN) {
          const end = endScreen(img, frame);
          if (end) { this.resetGame(); this.chosen = null; } // 다음에 읽는 판은 새 시작 배치
          if (end && api.opts().next && (end.kind === 'next' || this.played)) {
            stable = 0; unread = 0;
            // 나타나는 도중일 수 있으므로 같은 화면이 연달아 보일 때만 누른다
            if (endKind !== end.kind) { endKind = end.kind; await api.sleep(700); continue; }
            endKind = null;
            if (end.kind === 'ok') {
              if (okTaps++ >= 12) throw new Error('결과 화면이 넘어가지 않아 멈췄어요.');
              api.status('대국이 끝났어요. 결과 화면을 넘기는 중…');
            } else {
              const need = Math.max(NEXT_COST, api.opts().water || 0), st = stamina(img, frame, need);
              if (!st) {
                if (unreadSt++ >= 5) { if (api.debug) await api.debug('read', '피로도를 읽지 못함'); throw new Error('오른쪽 위의 피로도를 읽지 못해 멈췄어요. 다음 판은 직접 시작해 주세요.'); }
                api.status('피로도를 확인하는 중…'); await api.sleep(600); continue;
              }
              if (!st.enough) throw new Error(`피로도가 ${st.value === null ? '' : st.value + '(으)로 '}${need}보다 적어 멈췄어요. (이어서 시작한 판: ${this.games})`);
              if (nextTaps++ >= 2) throw new Error('“다음 스테이지 플레이”가 눌리지 않아 멈췄어요.');
              api.status(`피로도 ${st.value === null ? need + ' 이상' : st.value} 확인 — 다음 스테이지를 시작합니다.`);
            }
            try { await api.tap(end.tap); }
            catch (e) {
              if (e.code !== 409) throw e;
              if (end.kind === 'ok') okTaps--; else nextTaps--; // 누르지 못했으므로 횟수에 넣지 않는다
              api.status(e.message + ' 게임 창을 누르면 이어서 합니다.');
              await api.sleep(800); continue;
            }
            idleSince = Date.now();
            await this.park().catch((e) => { if (e.code !== 409) throw e; });
            if (end.kind === 'next') {
              this.games++; this.played = false; this.chosen = null; this.resetGame();
              // 화면이 넘어가는 동안 같은 화면(피로도가 이미 줄어든)을 다시 보지 않도록 8초 기다린다
              for (let k = 0; k < 4 && this.running; k++) await api.sleep(2000);
            } else await api.sleep(1500);
            continue;
          }
          endKind = null;
          api.status('내 차례를 기다리는 중…');
          if (Date.now() - idleSince > 10 * 60000) throw Object.assign(new Error('10분 동안 내 차례가 오지 않아 멈췄어요.'), { code: 'idle' });
          stable = 0; unread = 0; await api.sleep(900); continue;
        }
        idleSince = Date.now(); endKind = null; okTaps = nextTaps = unreadSt = 0;
        if (isSelected(img, frame)) {
          stable = 0;
          const c = this.ctx;
          if (c && c.before && this.chosen && this.chosen.key === E.keyOf(c.before)) { await this.turn({ pos: c.before, how: 'same' }); continue; }
          api.status('말이 선택된 상태예요. 선택이 풀리면 시작합니다.');
          if (deselect >= 20) throw new Error('말이 선택된 상태가 풀리지 않아 멈췄어요. 선택을 취소하고 다시 시작해 주세요.');
          if (deselect++ < 2) { try { await api.tap([0.07, 0.6]); } catch (e) { if (e.code !== 409) throw e; } } // 바다를 눌러 선택 해제 시도
          await api.sleep(1500); continue;
        }
        deselect = 0;
        const rec = this.read(img);
        if (!rec) throw new Error('판 영역이 지정되지 않았어요.');
        const res = resolve(rec, scanHands(img, frame), this.ctx, api.presets());
        if (!res.pos) {
          stable = 0; stableKey = null; unread++;
          api.status(`${res.why} — 다시 보는 중 (${unread})`);
          if (unread === 12 && this.newGame && !this.alarmed && api.alarm) { this.alarmed = true; await api.alarm('프리셋에 없는 판', '새 판을 읽지 못하고 있어요. 화면을 확인해 주세요.'); }
          if (api.debug && (unread === 8 || unread === 60)) await api.debug('read', `${res.why} / ${rec.board.join(',')} / ${rec.conf.map((x) => x.toFixed(2)).join(' ')}`);
          if (unread >= 60) throw new Error(`판을 확실히 읽지 못해 멈췄어요: ${res.why}. 이번 수를 직접 두거나 영역을 맞춘 뒤 다시 시작해 주세요.`);
          await api.sleep(600); continue;
        }
        // 말이 움직이는 도중일 수 있으므로 같은 판이 연달아 보일 때만 믿는다
        if (res.how === 'wait') {
          api.status('상대가 두기를 기다리는 중…'); stable = 0; unread = 0;
          // 너무 오래 그대로면 판을 처음부터 다시 읽는다
          if (++waits >= 40) { waits = 0; this.ctx = null; }
          await api.sleep(600); continue;
        }
        waits = 0;
        const key = res.how + E.keyOf(res.pos);
        stable = key === stableKey ? stable + 1 : 1; stableKey = key;
        if (stable < (res.how === 'fresh' ? 3 : 2)) { await api.sleep(350); continue; }
        stable = 0; unread = 0;
        res.seen = rec.board; // 화면에서 읽힌 그대로의 판 (누르기 직전 비교용)
        await this.turn(res);
      }
    }

    /**
     * 말을 누른 뒤: 갈 칸이 점멸하는 것을 확인하고 누를 자리를 돌려준다 (못 찾으면 null).
     * 갈 수 없는 칸이 점멸하면 다른 말이 골라진 것이므로 누르지 않는다.
     */
    async waitTarget(pos, m, alt, polls) {
      const api = this.api, from = m >> 5, to = m & 31;
      const legal = new Set(E.legalMoves(pos).filter((x) => x >> 5 === from).map((x) => x & 31));
      const free = []; // 점멸하면 안 되는 칸 (내 말이 있는 칸은 이동 표시가 파란색이라 제외)
      for (let sq = 0; sq < pos.board.length; sq++) if (!legal.has(sq) && !(pos.board[sq] && E.owner(pos.board[sq]) === 0)) free.push(sq);
      const open = [...legal].filter((sq) => !pos.board[sq] && !pos.board[sq + pos.cols]); // 캐릭터에 가려지지 않는 갈 칸
      let seen = 0, note = '내 차례 표시·말 카드 없음';
      for (let i = 0; i < polls && this.running; i++) {
        await api.sleep(400);
        const img = await api.capture(), frame = gameFrame(img, api.calib34());
        if (myTurnScore(img, frame) < TURN_MIN) { if (api.debug) await api.debug('select', `${E.moveText(pos, m)} / ${E.toCode(pos)} / 시도 ${alt} / 내 턴 표시가 사라짐`); return null; }
        const shown = isSelected(img, frame);
        if (!shown && i < 5) continue;
        if (!shown) { note = '말이 골라지지 않음'; break; } // 말·동료를 고르면 반드시 카드가 나온다
        if (shown && enemyCard(img, frame)) { if (i < 2) continue; note = '상대 말이 골라짐'; break; }
        const calib = selectView(img, frame, pos.rows, pos.cols);
        if (!calib) { note = '판 위치를 못 찾음'; continue; }
        const lit = (sq) => litRatio(img, calib, pos.rows, pos.cols, sq);
        const L = lit(to), openLit = open.map(lit), bad = free.filter((sq) => lit(sq) > 0.7);
        note = '점멸 ' + pos.board.map((v, sq) => { const x = lit(sq); return x === null ? '-' : x.toFixed(1); }).join(' ');
        // 갈 칸은 점멸하고, 가려지지 않은 다른 갈 칸도 점멸하고, 못 가는 칸은 점멸하지 않아야 한다
        if (bad.length) continue;
        if (openLit.some((x) => x !== null && x < 0.3)) continue;
        // 갈 칸이 캐릭터에 거의 다 가려졌으면 다른 갈 칸으로 판단하고, 그것도 없으면 말이 골라진 것만 확인한다
        if (L !== null ? L < 0.4 : !(openLit.some((x) => x >= 0.4) || (shown && open.length === 0 && i >= 5))) continue;
        // 카메라가 움직이는 중일 수 있으므로 한 번 더 확인 (느리게 점멸하므로 연달아 보이지 않아도 된다)
        if (++seen >= 2) return tileXY(img, calib, pos, to, alt);
      }
      if (this.running && api.debug) await api.debug('select', `${E.moveText(pos, m)} / ${E.toCode(pos)} / 시도 ${alt} / ${note}`);
      return null;
    }
    // 마우스를 바다 위로 치운다 (칸 위에 두면 게임이 화살표를 그려 인식을 방해한다)
    async park() { if (this.api.park) await this.api.park(); }

    // 새 판의 시작 배치가 프리셋에 없으면 알린다 (두는 것은 계속한다)
    async checkPreset(pos) {
      this.newGame = false;
      const key = E.keyOf(pos), api = this.api;
      if (!api.alarm || api.presets().some((p) => p.rows === pos.rows && p.cols === pos.cols && E.keyOf(Object.assign({}, p, { turn: 0 })) === key)) return;
      if (api.debug) await api.debug('preset', E.toCode(pos));
      if (this.alarmed) return;
      this.alarmed = true;
      await api.alarm('프리셋에 없는 판', `${pos.rows}×${pos.cols} 새 배치가 나왔어요. (${E.toCode(pos)})`);
    }
    async turn(res) {
      const api = this.api, pos = res.pos, key = E.keyOf(pos);
      // 이미 승부가 난 판(아직 결과 화면 전)이면 손대지 않고 다음 판을 기다린다
      const st = E.gameStatus(pos, []);
      if (st.over) { this.resetGame(); api.status(st.text + ' — 다음 판을 기다리는 중…'); await api.sleep(1000); return; }
      // 판을 처음부터 다시 읽어도 같은 대국이면 반복 기록(3회 반복 = 패배)은 남긴다. 새 판일 때만 비운다
      // 프리셋의 시작 배치가 보이면 (멈춘 사이에 새 판이 시작된 경우 등) 새 판으로 본다
      const start = res.how === 'fresh' && api.presets().some((p) => p.rows === pos.rows && p.cols === pos.cols && E.keyOf(Object.assign({}, p, { turn: 0 })) === key);
      if (res.how === 'fresh') { if (this.newGame || start) this.history = []; this.ctx = null; if (api.seen) api.seen(pos);
        if (this.newGame) await this.checkPreset(pos);
      }
      if (res.how === 'skip') { // 내 차례가 그냥 지나간 것도 기보에 넣는다 (반복 판정용, 차례 순서 유지)
        this.history.push(E.hashOf(this.ctx.before), E.hashOf(Object.assign({}, this.ctx.before, { turn: 1 })));
        this.ctx = { before: pos, after: null };
      }
      if (res.how === 'next') {
        this.history.push(E.hashOf(this.ctx.before), E.hashOf(this.ctx.after));
        this.ctx = { before: pos, after: null }; // 누르기 전에 중단돼도 같은 응수를 두 번 세지 않도록
      }
      this.tries = key === this.lastKey && res.how !== 'next' && res.how !== 'skip' ? this.tries + 1 : 0;
      this.lastKey = key;
      const methods = METHODS[api.opts().input] || METHODS.auto;
      if (this.tries >= methods.length * 2) throw new Error('수를 눌렀지만 게임에서 움직이지 않아 멈췄어요. 게임 창 크기가 바뀌지 않았는지, 게임이 관리자 권한으로 실행 중인지 확인해 주세요.');

      let m;
      if (this.chosen && this.chosen.key === key && res.how !== 'next' && res.how !== 'skip') m = this.chosen.m;
      else {
        api.status('계산 중…');
        const r = await api.think(pos, this.history.slice());
        if (!this.running) return;
        if (r.error || !(r.best >= 0)) { // 같은 상황 3회 등: 기록 없이 다시
          const r2 = await api.think(pos, []);
          if (!this.running) return;
          if (r2.error || !(r2.best >= 0)) throw new Error('둘 수를 찾지 못했어요: ' + (r2.error || r2.verdict));
          m = r2.best; api.chosen(pos, m, r2);
        } else { m = r.best; api.chosen(pos, m, r); }
        this.chosen = { key, m };
      }

      // 계산하는 동안 화면이 바뀌었는지 다시 확인하고 누른다
      let method;
      const after = E.applyMove(pos, m);
      const done = () => { this.chosen = null; api.moved(pos, m); };
      try {
        method = methods[this.tries % methods.length];
        const alt = method === 'drag' ? 0 : method, N = pos.rows * pos.cols, from = m >> 5, to = m & 31;
        const img = await api.capture(), frame = gameFrame(img, api.calib34());
        if (myTurnScore(img, frame) < TURN_MIN) { this.lastKey = null; return; }
        let target = null;
        // 누르기 전에 기록: 누르다 예외가 나도 다음에 읽을 때 '둬졌는지'를 가릴 수 있다
        const record = () => { this.played = true; this.ctx = { before: pos, after: E.gameStatus(after, []).over ? null : after }; api.status('두는 중: ' + E.moveText(pos, m)); };
        if (isSelected(img, frame)) {
          // 이미 말을 고른 화면: 우리가 고른 말이면 이어서, 아니면 그 말을 다시 고른다
          // (손에 든 동료는 어느 것을 골랐는지 점멸로 구별할 수 없으므로 항상 다시 고른다)
          record();
          if (from < N) target = await this.waitTarget(pos, m, alt, 11);
          if (!target && this.running) {
            const now = await api.capture(), f2 = gameFrame(now, api.calib34()), sc = enemyCard(now, f2) ? this.read(now).calib : selectView(now, f2, pos.rows, pos.cols);
            if (myTurnScore(now, f2) < TURN_MIN || !isSelected(now, f2)) return;
            if (!sc) return;
            const p = from < N ? tileXY(now, sc, pos, from, alt) : handXY(now, f2, from - N);
            if (p) { await api.tap(p); await this.park(); target = await this.waitTarget(pos, m, alt, 11); }
          }
        } else {
          const rec = this.read(img);
          const was = res.seen || pos.board;
          if (rec.board.length !== was.length || rec.board.filter((v, i) => v !== was[i]).length > 1 || rec.board.some((v, i) => v !== was[i] && rec.conf[i] >= 0.75)) { this.lastKey = null; return; }
          const pts = movePoints(img, rec.calib, frame, pos, m, alt);
          if (!pts) { await api.sleep(500); return; } // 손패 그림을 못 찾음 → 다음 바퀴에서 재시도(횟수 제한 있음)
          record();
          if (method === 'drag') await api.drag(pts[0], pts[1]);
          else { await api.tap(pts[0]); await this.park(); target = await this.waitTarget(pos, m, alt, 11); }
        }
        if (method !== 'drag') {
          if (!this.running) return;
          if (!target) { api.status('말이 제대로 선택되지 않아 다시 해 봅니다.'); return; }
          await api.tap(target); await this.park();
        }
      } catch (e) {
        if (e.code !== 409) throw e;
        this.tries--; // 못 누른 것이므로 시도로 세지 않는다
        api.status(e.message + ' 잠시 뒤 다시 합니다.'); await api.sleep(800); return;
      }

      // 내 차례 표시가 사라지거나 판이 바뀔 때까지 최대 4초 기다린다
      for (let i = 0; i < 8 && this.running; i++) {
        await api.sleep(500);
        let im; try { im = await api.capture(); } catch (e) { if (e.code === 409) return; throw e; }
        if (myTurnScore(im, gameFrame(im, api.calib34())) < TURN_MIN) { done(); return; }
        if (isSelected(im, gameFrame(im, api.calib34()))) continue; // 아직 말을 고른 화면
        const rec = this.read(im);
        if (rec.board.length === pos.board.length && boardFit(rec, pos.board).minP < 0.05 && boardFit(rec, after.board).log > boardFit(rec, pos.board).log) { done(); return; }
      }
      if (this.running && api.debug) await api.debug('move', `${E.moveText(pos, m)} / ${E.toCode(pos)} / 시도 ${method}`);
    }
  }

  return { enemyCard, endScreen, stamina, fitQuad, SELECT_QUAD, selectCalib, isSelected, litRatio, gameFrame, myTurnScore, TURN_MIN, scanHands, handsFrom, resolve, movePoints, tileXY, Player };
});
