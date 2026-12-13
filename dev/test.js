// node test.js — 규칙 엔진·탐색기 검증
'use strict';
const E = require('../engine.js');
const { LEADER: L, WHALE: W, DOLPHIN: D, TURTLE: T, GOLD: G } = E;
const O = 8; // 상대 표시
let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; } else { fail++; console.log('FAIL:', name, info !== undefined ? JSON.stringify(info) : ''); }
}
function pos(rows, cols, cells, hand = [[0, 0, 0], [0, 0, 0]], turn = 0) {
  const board = new Array(rows * cols).fill(0);
  for (const [name, v] of Object.entries(cells)) {
    const c = name.charCodeAt(0) - 65, r = +name.slice(1) - 1;
    board[r * cols + c] = v;
  }
  return { rows, cols, board, hand, turn };
}
const mv = (p, text) => E.legalMoves(p).find((m) => E.moveText(p, m).startsWith(text));

// ---------- 독립 참조 구현 (엔진 코드를 쓰지 않음) ----------
const REF_DIRS = {
  1: () => [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]],
  2: () => [[-1,-1],[-1,1],[1,-1],[1,1]],
  3: () => [[-1,0],[1,0],[0,-1],[0,1]],
  4: (f) => [[0,f]],
  5: (f) => [[-1,0],[1,0],[0,-1],[0,1],[-1,f],[1,f]],
};
function refMoves(p) {
  const res = [], N = p.rows * p.cols, s = p.turn, f = s === 0 ? 1 : -1;
  for (let sq = 0; sq < N; sq++) {
    const c = p.board[sq];
    if (!c || (c >> 3) !== s) continue;
    const r = Math.floor(sq / p.cols), col = sq % p.cols;
    for (const [dr, dc] of REF_DIRS[c & 7](f)) {
      const nr = r + dr, nc = col + dc;
      if (nr < 0 || nr >= p.rows || nc < 0 || nc >= p.cols) continue;
      const to = nr * p.cols + nc, d = p.board[to];
      if (d && (d >> 3) === s) continue;
      res.push({ from: sq, to });
    }
  }
  for (let h = 0; h < 3; h++) if (p.hand[s][h] > 0) for (let sq = 0; sq < N; sq++) if (!p.board[sq]) res.push({ drop: h, to: sq });
  return res;
}
function refApply(p, m) {
  const q = { rows: p.rows, cols: p.cols, board: p.board.slice(), hand: [p.hand[0].slice(), p.hand[1].slice()], turn: 1 - p.turn };
  const s = p.turn, goal = s === 0 ? p.cols - 1 : 0;
  let capturedLeader = false;
  if (m.drop !== undefined) { q.hand[s][m.drop]--; q.board[m.to] = [W, D, T][m.drop] | (s << 3); }
  else {
    const c = p.board[m.from], d = p.board[m.to];
    if (d) {
      const t = d & 7;
      if (t === L) capturedLeader = true;
      else q.hand[s][{ 2: 0, 3: 1, 4: 2, 5: 2 }[t]]++;
    }
    let np = c;
    if ((c & 7) === T && m.to % p.cols === goal) np = G | (s << 3);
    q.board[m.to] = np; q.board[m.from] = 0;
  }
  return { q, capturedLeader };
}
const leaderOf = (p, o) => p.board.findIndex((c) => c === (L | (o << 3)));
const canCaptureLeader = (p) => refMoves(p).some((m) => m.drop === undefined && p.board[m.to] === (L | ((1 - p.turn) << 3)));
// side to move가 n 플라이 안에 강제 승리 가능한가
function refWin(p, n) {
  for (const m of refMoves(p)) {
    const { q, capturedLeader } = refApply(p, m);
    if (capturedLeader) return true;
    const myL = leaderOf(q, p.turn), goal = p.turn === 0 ? p.cols - 1 : 0;
    if (myL % p.cols === goal && !canCaptureLeader(q)) return true;
    if (n >= 3 && refLose(q, n - 1)) return true;
  }
  return false;
}
function refLose(q, n) {
  const ms = refMoves(q);
  for (const m of ms) {
    const { q: r, capturedLeader } = refApply(q, m);
    if (capturedLeader) return false;
    const myL = leaderOf(r, q.turn), goal = q.turn === 0 ? q.cols - 1 : 0;
    if (myL % q.cols === goal && !canCaptureLeader(r)) return false;
    if (!refWin(r, n - 1)) return false;
  }
  return true;
}

// ---------- 1. 초기 국면 ----------
const init = E.initialPosition(3, 4);
check('초기 국면 합법 수 4개 (동물장기와 동일)', E.legalMoves(init).length === 4, E.legalMoves(init).map((m) => E.moveText(init, m)));
check('초기 국면 유효', E.validate(init).length === 0);
const init44 = E.initialPosition(4, 4);
check('4x4 초기 국면 유효', E.validate(init44).length === 0, E.validate(init44));

// ---------- 2. 리더 잡기 = 즉시 승리 ----------
{
  const p = pos(3, 4, { A2: L, B2: D, C2: L | O, A1: W | O }, undefined, 0);
  const r = E.think(p, { timeMs: 500 });
  check('리더 잡기 1수 승리', r.score === E.WIN - 1 && E.moveText(p, r.best).includes('리더 빠뜨림'), [r.verdict, E.moveText(p, r.best)]);
}
// ---------- 3. TRY 승리 ----------
{
  const p = pos(4, 4, { C1: L, B4: L | O }, undefined, 0);
  const r = E.think(p, { timeMs: 500 });
  check('TRY 1수 승리', r.score === E.WIN - 1 && E.moveText(p, r.best).includes('TRY'), [r.verdict, E.moveText(p, r.best)]);
}
// ---------- 4. TRY 판정 / 막힌 TRY ----------
{
  const p = pos(3, 4, { D2: L, B2: L | O }, undefined, 1); // 내 리더가 목표 열, 상대 차례, 못 잡음
  const st = E.gameStatus(p);
  check('TRY 성공 판정', st.over && st.winner === 0, st);
  const p2 = pos(3, 4, { D2: L, C2: D | O, B1: L | O }, undefined, 1); // 상대 돌고래가 잡을 수 있음
  check('잡을 수 있으면 아직 진행 중', !E.gameStatus(p2).over);
  const r = E.think(p2, { timeMs: 300 });
  check('TRY 리더를 잡는 수 선택', E.moveText(p2, r.best).includes('리더 빠뜨림'), E.moveText(p2, r.best));
}
// ---------- 5. 파워업 / 강등 ----------
{
  const p = pos(3, 4, { C1: T, A2: L, D3: L | O }, undefined, 0);
  const q = E.applyMove(p, mv(p, '거북이 C1 → D1'));
  check('거북이가 목표 열 도착 시 금거북이', q.board[3] === G, q.board);
  const p2 = pos(3, 4, { B1: W | O, A2: L, C3: L | O }, [[0, 0, 0], [0, 0, 1]], 1);
  const dropTurtleD = E.legalMoves(p2).find((m) => E.moveText(p2, m) === '거북이 배치 → A1');
  const q2 = E.applyMove(p2, dropTurtleD);
  check('배치로는 파워업 안 됨', q2.board[0] === (T | O), q2.board);
  const p3 = pos(3, 4, { C2: G | O, B2: D, A1: L, D3: L | O }, undefined, 0);
  const q3 = E.applyMove(p3, mv(p3, '돌고래 B2 → C2'));
  check('금거북이 잡으면 거북이로 손 패', q3.hand[0][2] === 1, q3.hand);
  check('상대 거북이 방향(왼쪽)', E.legalMoves(pos(3, 4, { C2: T | O, A1: L, D3: L | O }, undefined, 1)).some((m) => (m >> 5) === 6 && (m & 31) === 5));
}
// ---------- 6. 같은 상황 3회 반복 = 내 패배 ----------
{
  const p = pos(3, 4, { A2: L, D2: L | O }, undefined, 0);
  const k = E.hashOf(p);
  const st = E.gameStatus(p, [k, [1, 2], k]);
  check('3회 반복이면 끝나고 내가 짐', st.over === true && st.winner === 1, st);
  check('2회는 진행', E.gameStatus(p, [k]).over === false);
}
// ---------- 6b. 확정 승리가 없으면 3회 반복이 되는 수를 피한다 ----------
{
  const html = require('fs').readFileSync(require('path').join(__dirname, '../index.html'), 'utf8');
  const codes = [...html.matchAll(/'(\dx4:[^']+:\d)'/g)].map((x) => x[1]);
  let tried = 0, avoided = 0, forced = 0, wins = 0;
  for (const c of codes) {
    const p = E.fromCode(c), r0 = E.think(p, { timeMs: 250 });
    if (r0.error || r0.best < 0) continue;
    if (r0.score > 99000 - 100) { // 확정 승리 수는 반복과 상관없이 그대로 둔다
      const q = E.hashOf(E.applyMove(p, r0.best)), r = E.think(p, { timeMs: 250, history: [q, [1, 2], q] });
      if (r.score > 90000) wins++;
      continue;
    }
    tried++;
    const q = E.hashOf(E.applyMove(p, r0.best));
    const r1 = E.think(p, { timeMs: 250, history: [q, [1, 2], q] }); // 이 수를 두면 같은 상황 3회째
    // 3회째 반복은 바로 패배이므로, 둘 수 있는 다른 수가 있으면 (지는 판이라도 더 오래 버티는) 다른 수를 골라야 한다
    if (r1.best !== r0.best) { avoided++; if (r1.score < -90000) forced++; }
    else if (E.legalMoves(p).length === 1) avoided++;
    else console.log('  반복을 피하지 못함', c, E.moveText(p, r0.best), r1.score);
  }
  check(`반복(3회째)이 되는 수를 피함 ${avoided}/${tried} (그중 ${forced}개는 어떤 수를 둬도 지는 판)`, tried > 0 && avoided === tried);
  console.log(`  (확정 승리 판 ${wins}개는 반복 기록이 있어도 승리 유지)`);
}
// ---------- 7. 랜덤 국면: 수 생성 vs 참조 구현, 탐색 결과 vs 완전탐색 ----------
let rs = 12345;
const rand = (n) => { rs = (Math.imul(rs, 1103515245) + 12345) & 0x7fffffff; return rs % n; };
function randomPos(rows, cols) {
  for (;;) {
    const N = rows * cols, board = new Array(N).fill(0);
    const put = (v) => { let s; do { s = rand(N); } while (board[s]); board[s] = v; };
    put(L); put(L | O);
    const pieces = [W, W, D, D, T, T];
    const hand = [[0, 0, 0], [0, 0, 0]];
    for (const t of pieces) {
      const o = rand(2), where = rand(3);
      if (where === 0) hand[o][t - 2]++;
      else put((t === T && rand(4) === 0 ? G : t) | (o << 3));
    }
    const p = { rows, cols, board, hand, turn: rand(2) };
    // 거북이가 자기 목표 열에 있는 비정상 배치는 허용(배치로 생길 수 있음). 끝난 국면은 제외
    if (E.validate(p).length) continue;
    const st = E.gameStatus(p);
    if (st.over) continue;
    if (canCaptureLeader(p)) continue;
    return p;
  }
}
let genOk = 0, soundOk = 0, complOk = 0, cases = 0;
for (let i = 0; i < 300; i++) {
  const rows = i % 3 === 0 ? 4 : 3;
  const p = randomPos(rows, 4);
  const a = E.legalMoves(p).length, b = refMoves(p).length;
  if (a === b) genOk++; else check('수 개수 일치', false, { a, b, p });
  // 해시 일관성: applyMove 후 hashOf가 Board 내부 증분 해시와 같은지는 gameStatus 반복 판정으로 간접 확인
  if (i < 120) {
    cases++;
    const r = E.think(p, { timeMs: 400 });
    const engineWin = r.score > E.MATE_BOUND ? E.WIN - r.score : Infinity;
    // 건전성: 엔진이 d플라이 승리라 하면 참조 구현도 동의해야 함 (d<=3일 때만 검증)
    if (engineWin <= 3) { if (refWin(p, engineWin)) soundOk++; else check('승리 주장 건전성', false, { p, engineWin, v: r.verdict }); }
    else soundOk++;
    // 완전성: 참조 구현이 3플라이 내 승리를 찾으면 엔진도 찾아야 함
    const ref3 = refWin(p, 3);
    if (!ref3 || engineWin <= 3) complOk++; else check('3플라이 승리 탐지', false, { p, engineWin, v: r.verdict });
  }
}
check('랜덤 300국면 수 생성 일치', genOk === 300, genOk);
check('승리 주장 건전성 전부', soundOk === cases, soundOk);
check('3플라이 승리 전부 탐지', complOk === cases, complOk);

// ---------- 8. 해시 증분 일관성 (긴 무작위 대국) ----------
{
  let p = E.initialPosition(3, 4), ok = true;
  const hist = [];
  for (let i = 0; i < 400 && ok; i++) {
    const st = E.gameStatus(p, hist);
    if (st.over) { p = E.initialPosition(i % 2 ? 4 : 3, 4); hist.length = 0; continue; }
    const ms = E.legalMoves(p);
    hist.push(E.hashOf(p));
    p = E.applyMove(p, ms[rand(ms.length)]);
    // applyMove는 Board.make의 증분 해시를 쓰지 않으므로 think 내부와 비교
    const r = E.think(p, { timeMs: 30, maxDepth: 2 });
    if (r.error && !E.gameStatus(p).over) { ok = false; console.log(r.error); }
  }
  check('무작위 대국 중 탐색 오류 없음', ok);
}
// ---------- 8b. 국면 코드 왕복 ----------
{
  let ok = 0;
  for (let i = 0; i < 200; i++) {
    const p = randomPos(i % 2 ? 4 : 3, 4);
    const q = E.fromCode(E.toCode(p));
    if (JSON.stringify(q) === JSON.stringify(p)) ok++; else check('코드 왕복', false, { p, q, code: E.toCode(p) });
  }
  check('국면 코드 왕복 200건', ok === 200, ok);
  const ex = E.fromCode('3x4:.W.d/L.tw/..l.:DT:-:0');
  check('코드 예시 해석', ex.board[1] === W && ex.board[3] === (D | O) && ex.board[4] === L && ex.board[6] === (T | O) && ex.board[10] === (L | O) && ex.hand[0][1] === 1 && ex.hand[0][2] === 1 && ex.turn === 0, ex);
  for (const bad of ['3x4:..../....:-:-:0', '3x4:....x/..../....:-:-:0', '3x4:..../..../....:L:-:0', '9x9:.:-:-:0', 'hello', '3x4:L.../..../..l.:DDDDDD:-:0', '2x9:L......../........l:-:-:0'])
    { let threw = false; try { E.fromCode(bad); } catch (e) { threw = true; } check('잘못된 코드 거부: ' + bad, threw); }
  check('빈 판은 리더 없음 경고', E.validate(E.emptyPosition(4, 4)).length === 2);
}
// ---------- 9. 시간 제한 준수 / 초기 국면 탐색 ----------
for (const [rows, cols] of [[3, 4], [4, 4]]) {
  const p = E.initialPosition(rows, cols);
  const r = E.think(p, { timeMs: 1500 });
  check(`${rows}x${cols} 초기 국면 탐색`, !r.error && E.legalMoves(p).includes(r.best) && r.timeMs < 2500, r);
  console.log(`${rows}x${cols} 초기: ${E.moveText(p, r.best)} | ${r.verdict} | 깊이 ${r.depth} | ${r.nodes} 노드 ${r.timeMs}ms`);
}

console.log(`\n통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
