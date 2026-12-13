/* 둥실둥실 파이트 규칙 엔진 + 승리 수 탐색기 (브라우저·Node 공용)
 *
 * 좌표: sq = r * cols + c. 열 0(A)이 왼쪽. 판 크기는 rows x cols (3x4, 4x4 등).
 * 소유자 0 = 나(왼쪽 출발, 목표 = 마지막 열), 1 = 상대(오른쪽 출발, 목표 = 0열).
 * 칸 값 = 종류 | (소유자 << 3), 0 = 빈 칸.
 * 수(move) = from * 32 + to. from >= N 이면 배치(손 패 인덱스 = from - N).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.FloatEngine = api; root.FloatEngineFactory = factory; } // Web Worker 생성용
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LEADER = 1, WHALE = 2, DOLPHIN = 3, TURTLE = 4, GOLD = 5;
  const NAMES = { 1: '리더', 2: '고래', 3: '돌고래', 4: '거북이', 5: '거북이(금)' };
  const HAND_TYPES = [WHALE, DOLPHIN, TURTLE]; // 손 패 인덱스 0,1,2
  const MAX_HAND = 4;
  const WIN = 100000, MATE_BOUND = WIN - 1000, INF = 1000000;

  const owner = (c) => c >> 3;
  const kind = (c) => c & 7;
  const handIndex = (t) => (t === GOLD ? TURTLE : t) - 2;

  function dirs(type, o) {
    const f = o === 0 ? 1 : -1; // 앞 = 열 증가(나) / 감소(상대)
    switch (type) {
      case LEADER: return [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
      case WHALE: return [[-1,-1],[-1,1],[1,-1],[1,1]];
      case DOLPHIN: return [[-1,0],[1,0],[0,-1],[0,1]];
      case TURTLE: return [[0,f]];
      case GOLD: return [[-1,0],[1,0],[0,-1],[0,1],[-1,f],[1,f]];
    }
    return [];
  }

  // ---------- 판 기하 (크기별 사전 계산) ----------
  const geoCache = {};
  function geometry(rows, cols) {
    const key = rows + 'x' + cols;
    if (geoCache[key]) return geoCache[key];
    const N = rows * cols;
    if (rows < 2 || cols < 3 || N > 25) throw new Error('지원하지 않는 판 크기: ' + key);
    const targets = [[], []];      // targets[o][type][sq] = 이동 가능한 칸 배열
    const reach = [[], []];        // reach[o][type][from*N+to] = 1
    for (let o = 0; o < 2; o++) {
      for (let t = 0; t <= GOLD; t++) {
        targets[o][t] = [];
        reach[o][t] = new Uint8Array(N * N);
        for (let sq = 0; sq < N; sq++) {
          const r = Math.floor(sq / cols), c = sq % cols, list = [];
          if (t) for (const [dr, dc] of dirs(t, o)) {
            const nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
              list.push(nr * cols + nc);
              reach[o][t][sq * N + nr * cols + nc] = 1;
            }
          }
          targets[o][t][sq] = list;
        }
      }
    }
    const neighbors = [];
    for (let sq = 0; sq < N; sq++) neighbors[sq] = targets[0][LEADER][sq];
    const g = { rows, cols, N, targets, reach, neighbors,
      col: (sq) => sq % cols,
      goal: (o) => (o === 0 ? cols - 1 : 0) };
    geoCache[key] = g;
    return g;
  }

  // ---------- Zobrist ----------
  // mulberry32: 비선형 PRNG. (xorshift처럼 선형이면 hi가 lo의 함수가 되어 해시가 사실상 32비트가 된다)
  let seed = 0x2545F491;
  function rnd() {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) | 0;
  }
  const Z_SQ_LO = new Int32Array(25 * 16), Z_SQ_HI = new Int32Array(25 * 16);
  const Z_H_LO = new Int32Array(2 * 3 * (MAX_HAND + 1)), Z_H_HI = new Int32Array(2 * 3 * (MAX_HAND + 1));
  for (let i = 0; i < Z_SQ_LO.length; i++) { Z_SQ_LO[i] = rnd(); Z_SQ_HI[i] = rnd(); }
  for (let i = 0; i < Z_H_LO.length; i++) { Z_H_LO[i] = rnd(); Z_H_HI[i] = rnd(); }
  const Z_SIDE_LO = rnd(), Z_SIDE_HI = rnd();
  const zh = (o, h, n) => (o * 3 + h) * (MAX_HAND + 1) + n;

  // ---------- 공개 국면 객체 ----------
  // pos = { rows, cols, board: number[N], hand: [[w,d,t],[w,d,t]], turn: 0|1 }
  function initialPosition(rows = 3, cols = 4) {
    const N = rows * cols, board = new Array(N).fill(0);
    const mid = Math.floor((rows - 1) / 2);
    const at = (r, c) => r * cols + c;
    // 나: 0열에 고래/리더/돌고래, 1열 가운데 거북이. 상대는 점대칭.
    board[at(mid - 1 < 0 ? 0 : mid - 1, 0)] = WHALE;
    board[at(mid, 0)] = LEADER;
    board[at(Math.min(rows - 1, mid + 1), 0)] = DOLPHIN;
    board[at(mid, 1)] = TURTLE;
    const rr = (r) => rows - 1 - r, cc = (c) => cols - 1 - c;
    board[at(rr(mid - 1 < 0 ? 0 : mid - 1), cc(0))] = WHALE | 8;
    board[at(rr(mid), cc(0))] = LEADER | 8;
    board[at(rr(Math.min(rows - 1, mid + 1)), cc(0))] = DOLPHIN | 8;
    board[at(rr(mid), cc(1))] = TURTLE | 8;
    return { rows, cols, board, hand: [[0, 0, 0], [0, 0, 0]], turn: 0 };
  }

  function clonePos(p) {
    return { rows: p.rows, cols: p.cols, board: p.board.slice(), hand: [p.hand[0].slice(), p.hand[1].slice()], turn: p.turn };
  }

  function hashOf(p) {
    let lo = 0, hi = 0;
    for (let sq = 0; sq < p.board.length; sq++) if (p.board[sq]) { lo ^= Z_SQ_LO[sq * 16 + p.board[sq]]; hi ^= Z_SQ_HI[sq * 16 + p.board[sq]]; }
    for (let o = 0; o < 2; o++) for (let h = 0; h < 3; h++) { const n = Math.min(MAX_HAND, p.hand[o][h]); lo ^= Z_H_LO[zh(o, h, n)]; hi ^= Z_H_HI[zh(o, h, n)]; }
    if (p.turn) { lo ^= Z_SIDE_LO; hi ^= Z_SIDE_HI; }
    return [lo | 0, hi | 0];
  }
  const keyOf = (p) => { const [lo, hi] = hashOf(p); return (hi >>> 0).toString(36) + ':' + (lo >>> 0).toString(36) + ':' + p.rows + 'x' + p.cols; };

  function validate(p) {
    const errs = [];
    const N = p.rows * p.cols;
    if (p.board.length !== N) errs.push('판 크기가 맞지 않습니다.');
    for (let o = 0; o < 2; o++) {
      const leaders = p.board.filter((c) => c && owner(c) === o && kind(c) === LEADER).length;
      if (leaders !== 1) errs.push((o === 0 ? '내' : '상대') + ' 리더는 정확히 1개여야 합니다 (현재 ' + leaders + ').');
      for (let h = 0; h < 3; h++) if (p.hand[o][h] < 0 || p.hand[o][h] > MAX_HAND) errs.push('손 패 개수는 0~' + MAX_HAND + '입니다.');
    }
    return errs;
  }

  // ---------- 탐색기 (make/unmake 기반) ----------
  const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const ttKey = new Int32Array(TT_SIZE), ttScore = new Int32Array(TT_SIZE), ttMove = new Int16Array(TT_SIZE);
  const ttDepth = new Int8Array(TT_SIZE), ttFlag = new Uint8Array(TT_SIZE); // flag 0=없음 1=EXACT 2=LOWER 3=UPPER
  let ttGeoKey = '';

  const PIECE_VAL = [0, 0, 30, 34, 10, 40];
  const HAND_VAL = [32, 36, 12];

  class Abort extends Error {}

  class Board {
    constructor(p) {
      this.g = geometry(p.rows, p.cols);
      const N = this.g.N;
      this.N = N;
      this.b = new Int8Array(N);
      this.hand = [new Int8Array(3), new Int8Array(3)];
      this.leader = [-1, -1];
      for (let sq = 0; sq < N; sq++) {
        const c = p.board[sq] | 0; this.b[sq] = c;
        if (c && kind(c) === LEADER) this.leader[owner(c)] = sq;
      }
      for (let o = 0; o < 2; o++) for (let h = 0; h < 3; h++) this.hand[o][h] = Math.min(MAX_HAND, p.hand[o][h] | 0);
      this.turn = p.turn | 0;
      const [lo, hi] = hashOf({ board: Array.from(this.b), hand: [Array.from(this.hand[0]), Array.from(this.hand[1])], turn: this.turn });
      this.lo = lo; this.hi = hi;
      this.undo = []; // [move, captured, movedPiece]
    }

    attacked(sq, by) {
      if (sq < 0) return false;
      const g = this.g, N = this.N, nb = g.neighbors[sq], b = this.b;
      for (let i = 0; i < nb.length; i++) {
        const c = b[nb[i]];
        if (c && owner(c) === by && g.reach[by][kind(c)][nb[i] * N + sq]) return true;
      }
      return false;
    }

    // out 배열에 수를 채우고 개수 반환. mode: 0=전체, 1=잡기+리더 이동(회피/정적탐색)
    gen(out, mode) {
      const g = this.g, N = this.N, b = this.b, side = this.turn;
      let n = 0;
      for (let sq = 0; sq < N; sq++) {
        const c = b[sq];
        if (!c || owner(c) !== side) continue;
        const t = kind(c), list = g.targets[side][t][sq];
        for (let i = 0; i < list.length; i++) {
          const to = list[i], d = b[to];
          if (d && owner(d) === side) continue;
          if (mode === 1 && !d && t !== LEADER) continue;
          out[n++] = sq * 32 + to;
        }
      }
      if (mode === 0) {
        for (let h = 0; h < 3; h++) {
          if (!this.hand[side][h]) continue;
          for (let sq = 0; sq < N; sq++) if (!b[sq]) out[n++] = (N + h) * 32 + sq;
        }
      }
      return n;
    }

    make(m) {
      const N = this.N, side = this.turn, from = m >> 5, to = m & 31, b = this.b;
      let cap = 0, piece, grew = 0;
      if (from >= N) {
        const h = from - N;
        piece = HAND_TYPES[h] | (side << 3);
        let k = this.hand[side][h];
        this.lo ^= Z_H_LO[zh(side, h, k)] ^ Z_H_LO[zh(side, h, k - 1)];
        this.hi ^= Z_H_HI[zh(side, h, k)] ^ Z_H_HI[zh(side, h, k - 1)];
        this.hand[side][h] = k - 1;
        b[to] = piece;
        this.lo ^= Z_SQ_LO[to * 16 + piece]; this.hi ^= Z_SQ_HI[to * 16 + piece];
      } else {
        piece = b[from]; cap = b[to];
        const t = kind(piece);
        if (cap) {
          this.lo ^= Z_SQ_LO[to * 16 + cap]; this.hi ^= Z_SQ_HI[to * 16 + cap];
          const ct = kind(cap);
          if (ct === LEADER) this.leader[1 - side] = -1;
          else {
            const h = handIndex(ct), k = this.hand[side][h];
            if (k < MAX_HAND) {
              this.lo ^= Z_H_LO[zh(side, h, k)] ^ Z_H_LO[zh(side, h, k + 1)];
              this.hi ^= Z_H_HI[zh(side, h, k)] ^ Z_H_HI[zh(side, h, k + 1)];
              this.hand[side][h] = k + 1;
              grew = 256;
            }
          }
        }
        const np = (t === TURTLE && this.g.col(to) === this.g.goal(side)) ? (GOLD | (side << 3)) : piece;
        this.lo ^= Z_SQ_LO[from * 16 + piece] ^ Z_SQ_LO[to * 16 + np];
        this.hi ^= Z_SQ_HI[from * 16 + piece] ^ Z_SQ_HI[to * 16 + np];
        b[from] = 0; b[to] = np;
        if (t === LEADER) this.leader[side] = to;
      }
      this.turn = 1 - side;
      this.lo ^= Z_SIDE_LO; this.hi ^= Z_SIDE_HI;
      this.undo.push(m, cap | grew, piece);
    }

    unmake() {
      const piece = this.undo.pop(), capRec = this.undo.pop(), m = this.undo.pop();
      const cap = capRec & 255, grew = capRec & 256;
      const N = this.N, from = m >> 5, to = m & 31, b = this.b;
      this.turn = 1 - this.turn;
      const side = this.turn;
      this.lo ^= Z_SIDE_LO; this.hi ^= Z_SIDE_HI;
      if (from >= N) {
        const h = from - N, k = this.hand[side][h];
        this.lo ^= Z_SQ_LO[to * 16 + piece]; this.hi ^= Z_SQ_HI[to * 16 + piece];
        b[to] = 0;
        this.lo ^= Z_H_LO[zh(side, h, k)] ^ Z_H_LO[zh(side, h, k + 1)];
        this.hi ^= Z_H_HI[zh(side, h, k)] ^ Z_H_HI[zh(side, h, k + 1)];
        this.hand[side][h] = k + 1;
      } else {
        const np = b[to];
        this.lo ^= Z_SQ_LO[from * 16 + piece] ^ Z_SQ_LO[to * 16 + np];
        this.hi ^= Z_SQ_HI[from * 16 + piece] ^ Z_SQ_HI[to * 16 + np];
        b[from] = piece; b[to] = cap;
        if (kind(piece) === LEADER) this.leader[side] = from;
        if (cap) {
          this.lo ^= Z_SQ_LO[to * 16 + cap]; this.hi ^= Z_SQ_HI[to * 16 + cap];
          const ct = kind(cap);
          if (ct === LEADER) this.leader[1 - side] = to;
          else {
            const h = handIndex(ct), k = this.hand[side][h];
            if (grew) { // make에서 손 패가 늘어난 경우에만 되돌린다
              this.lo ^= Z_H_LO[zh(side, h, k)] ^ Z_H_LO[zh(side, h, k - 1)];
              this.hi ^= Z_H_HI[zh(side, h, k)] ^ Z_H_HI[zh(side, h, k - 1)];
              this.hand[side][h] = k - 1;
            }
          }
        }
      }
    }

    // 이동 후 목표 열에서 잡히지 않는 리더 이동(TRY)이 있으면 그 수, 없으면 -1
    safeTry() {
      const side = this.turn, L = this.leader[side];
      if (L < 0) return -1;
      const g = this.g, list = g.targets[side][LEADER][L], goal = g.goal(side);
      for (let i = 0; i < list.length; i++) {
        const to = list[i], d = this.b[to];
        if (g.col(to) !== goal || (d && owner(d) === side)) continue;
        // 리더가 L을 비워도 미끄러지는 말이 없으므로 to에 대한 공격만 보면 된다.
        if (!this.attacked(to, 1 - side)) return L * 32 + to;
      }
      return -1;
    }

    evaluate() {
      const g = this.g, b = this.b, side = this.turn, N = this.N;
      let s = 0;
      for (let sq = 0; sq < N; sq++) {
        const c = b[sq];
        if (!c) continue;
        const o = owner(c), t = kind(c);
        let v = PIECE_VAL[t];
        const progress = o === 0 ? g.col(sq) : g.cols - 1 - g.col(sq);
        if (t === LEADER) v = progress * 6;
        else if (t === TURTLE) v += progress;
        v += g.targets[o][t][sq].length; // 기동성
        s += o === side ? v : -v;
      }
      for (let h = 0; h < 3; h++) s += (this.hand[side][h] - this.hand[1 - side][h]) * HAND_VAL[h];
      return s + 3; // 둘 차례 보너스
    }
  }

  const NONE = -INF - 1;

  class Searcher {
    constructor(p, opts = {}) {
      this.bd = new Board(p);
      const gk = p.rows + 'x' + p.cols;
      // 기보가 있으면 지난 계산의 점수가 지금 반복 상황과 맞지 않을 수 있으므로 치환표를 비운다
      if (gk !== ttGeoKey || (opts.history && opts.history.length)) { ttFlag.fill(0); ttGeoKey = gk; }
      this.deadline = Date.now() + (opts.timeMs ?? 2000);
      this.nodes = 0;
      this.maxNodes = opts.maxNodes ?? Infinity;
      // 반복 판정용 해시 스택: 실제 기보 + 탐색 경로
      this.hLo = []; this.hHi = [];
      for (const k of opts.history || []) { this.hLo.push(k[0]); this.hHi.push(k[1]); }
      this.moveBuf = [];
      for (let i = 0; i < 128; i++) this.moveBuf.push(new Int32Array(160));
      this.scoreBuf = [];
      for (let i = 0; i < 128; i++) this.scoreBuf.push(new Int32Array(160));
      this.killers = new Int32Array(256).fill(-1);
      this.historyTbl = new Int32Array(32 * 32);
      this.repHits = 0;
    }

    tick() {
      if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw new Abort();
      if (this.nodes > this.maxNodes) throw new Abort();
    }

    // 지금 국면이 기보·탐색 경로에 이미 몇 번 나왔는지 (지금 것은 빼고)
    repeats() {
      const lo = this.bd.lo, hi = this.bd.hi, n = this.hLo.length;
      let c = 0;
      for (let i = n - 2; i >= 0; i -= 2) if (this.hLo[i] === lo && this.hHi[i] === hi) c++;
      return c;
    }

    // 노드 진입 시 승패 판정. 결정되면 점수, 아니면 NONE.
    terminal(ply, allowShortcut) {
      const bd = this.bd, side = bd.turn, enemy = 1 - side;
      if (bd.leader[side] < 0) return -(WIN - ply);
      // 내 리더가 상대 턴을 버티고 목표 열에 남아 있으면 TRY 성공 (루트 직후에만 생길 수 있음)
      if (bd.g.col(bd.leader[side]) === bd.g.goal(side)) return WIN - ply;
      if (bd.attacked(bd.leader[enemy], side)) return WIN - (ply + 1);
      if (bd.g.col(bd.leader[enemy]) === bd.g.goal(enemy)) return -(WIN - ply);
      if (ply > 0) {
        const c = this.repeats();
        // 같은 상황 반복: 3회째가 되면 내(파랑)가 진다 (게임 규칙) → 실제 패배와 같게 친다.
        // 2회째는 아직 끝나지 않았으므로 계속 읽는다 (상대가 반복을 강요할 수 있는지 끝까지 본다).
        // 어느 쪽이든 점수가 지나온 길에 따라 달라지므로 치환표에 점수로 저장하지 않게 표시한다
        if (c > 0) this.repHits++;
        if (c >= 2) return side === 0 ? -(WIN - ply) : WIN - ply;
      }
      if (allowShortcut && bd.safeTry() >= 0) return WIN - (ply + 1);
      return NONE;
    }

    order(moves, scores, n, ttm, ply) {
      const b = this.bd.b, N = this.bd.N;
      for (let i = 0; i < n; i++) {
        const m = moves[i], to = m & 31, from = m >> 5;
        let s;
        if (m === ttm) s = 1 << 29;
        else if (from < N && b[to]) s = (1 << 24) + PIECE_VAL[kind(b[to])] * 64 - PIECE_VAL[kind(b[from])];
        else if (m === this.killers[ply * 2] || m === this.killers[ply * 2 + 1]) s = 1 << 23;
        else s = this.historyTbl[(from % 32) * 32 + to];
        scores[i] = s;
      }
    }

    pick(moves, scores, n, i) {
      let bi = i;
      for (let j = i + 1; j < n; j++) if (scores[j] > scores[bi]) bi = j;
      if (bi !== i) {
        let t = moves[i]; moves[i] = moves[bi]; moves[bi] = t;
        t = scores[i]; scores[i] = scores[bi]; scores[bi] = t;
      }
      return moves[i];
    }

    pushHash() { this.hLo.push(this.bd.lo); this.hHi.push(this.bd.hi); }
    popHash() { this.hLo.pop(); this.hHi.pop(); }

    qsearch(alpha, beta, ply, qd) {
      this.tick();
      const t = this.terminal(ply, true);
      if (t !== NONE) return t;
      const bd = this.bd;
      const inCheck = bd.attacked(bd.leader[bd.turn], 1 - bd.turn);
      let best = -INF;
      if (!inCheck) {
        best = bd.evaluate();
        if (best >= beta || qd >= 10) return best;
        if (best > alpha) alpha = best;
      } else if (qd >= 16 || ply >= 120) return bd.evaluate();
      const moves = this.moveBuf[ply], scores = this.scoreBuf[ply];
      const n = bd.gen(moves, 1);
      this.order(moves, scores, n, -1, ply);
      for (let i = 0; i < n; i++) {
        const m = this.pick(moves, scores, n, i);
        this.pushHash(); bd.make(m);
        const s = -this.qsearch(-beta, -alpha, ply + 1, qd + 1);
        bd.unmake(); this.popHash();
        if (s > best) { best = s; if (s > alpha) { alpha = s; if (s >= beta) break; } }
      }
      if (best === -INF) return -(WIN - ply); // 회피 수 없음
      return best;
    }

    negamax(depth, alpha, beta, ply) {
      this.tick();
      const t = this.terminal(ply, true);
      if (t !== NONE) return t;
      if (depth <= 0 || ply >= 120) return this.qsearch(alpha, beta, ply, 0);
      const bd = this.bd;
      const idx = bd.lo & TT_MASK;
      let ttm = -1;
      if (ttFlag[idx] && ttKey[idx] === bd.hi) {
        ttm = ttMove[idx];
        if (ttDepth[idx] >= depth) {
          let s = ttScore[idx];
          if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
          const f = ttFlag[idx];
          if (f === 1 || (f === 2 && s >= beta) || (f === 3 && s <= alpha)) return s;
        }
      }
      const alpha0 = alpha, rep0 = this.repHits;
      const moves = this.moveBuf[ply], scores = this.scoreBuf[ply];
      const n = bd.gen(moves, 0);
      if (n === 0) return -(WIN - ply);
      this.order(moves, scores, n, ttm, ply);
      let best = -INF, bm = moves[0];
      for (let i = 0; i < n; i++) {
        const m = this.pick(moves, scores, n, i);
        this.pushHash(); bd.make(m);
        const s = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
        bd.unmake(); this.popHash();
        if (s > best) {
          best = s; bm = m;
          if (s > alpha) {
            alpha = s;
            if (s >= beta) {
              const from = m >> 5, to = m & 31;
              if (!(from < bd.N && bd.b[to])) {
                if (this.killers[ply * 2] !== m) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m; }
                this.historyTbl[(from % 32) * 32 + to] += depth * depth;
              }
              break;
            }
          }
        }
      }
      let st = best;
      if (st > MATE_BOUND) st += ply; else if (st < -MATE_BOUND) st -= ply;
      // 아래에서 반복을 만났으면 점수는 이 경로에서만 맞으므로 수 순서용으로만 남긴다 (깊이 0 = 점수로는 안 씀)
      ttKey[idx] = bd.hi; ttScore[idx] = st; ttMove[idx] = bm; ttDepth[idx] = this.repHits === rep0 ? depth : 0;
      ttFlag[idx] = best <= alpha0 ? 3 : best >= beta ? 2 : 1;
      return best;
    }

    pv(first, maxLen) {
      const bd = this.bd, line = [first], seen = new Set();
      bd.make(first);
      let made = 1;
      const buf = new Int32Array(160);
      while (line.length < maxLen) {
        const k = bd.lo + ':' + bd.hi;
        if (seen.has(k) || this.terminal(0, false) !== NONE) break;
        seen.add(k);
        const idx = bd.lo & TT_MASK;
        if (!ttFlag[idx] || ttKey[idx] !== bd.hi) break;
        const m = ttMove[idx], n = bd.gen(buf, 0);
        let ok = false;
        for (let i = 0; i < n; i++) if (buf[i] === m) { ok = true; break; }
        if (!ok) break;
        bd.make(m); made++; line.push(m);
      }
      while (made--) bd.unmake();
      return line;
    }
  }

  /**
   * 최선의 수 계산.
   * opts: { timeMs=2000, maxDepth=40, history: [[lo,hi],...] (현재 국면 이전 기보), allExact=false }
   * 반환: { best, score, depth, verdict, pv:[move], moves:[{move, score, exact}], nodes, timeMs }
   */
  function think(p, opts = {}) {
    const errs = validate(p);
    if (errs.length) return { error: errs.join(' ') };
    const t0 = Date.now();
    const S = new Searcher(p, opts);
    const bd = S.bd;
    const rootMoves = new Int32Array(160);
    const n = bd.gen(rootMoves, 0);
    const status = gameStatus(p, opts.history ? opts.history.map((h) => h) : []);
    if (status.over) return { error: '이미 끝난 국면입니다: ' + status.text };
    if (n === 0) return { best: -1, score: -WIN, depth: 0, pv: [], moves: [], verdict: verdictText(-WIN), nodes: 0, timeMs: 0 };

    let list = [];
    for (let i = 0; i < n; i++) list.push({ move: rootMoves[i], score: 0, exact: false });
    let result = null;
    const maxDepth = opts.maxDepth ?? 40;
    S.pushHash(); // 루트 자신도 반복 판정 대상

    for (let depth = 1; depth <= maxDepth; depth++) {
      let alpha = -INF;
      const cur = [];
      try {
        for (let i = 0; i < list.length; i++) {
          const m = list[i].move;
          bd.make(m);
          const a = opts.allExact ? -INF : alpha;
          let s;
          if (i === 0 || opts.allExact) s = -S.negamax(depth - 1, -INF, -a, 1);
          else {
            s = -S.negamax(depth - 1, -alpha - 1, -alpha, 1); // null window
            if (s > alpha) s = -S.negamax(depth - 1, -INF, -alpha, 1);
          }
          bd.unmake();
          const exact = opts.allExact || i === 0 || s > alpha;
          cur.push({ move: m, score: s, exact });
          if (s > alpha) alpha = s;
        }
      } catch (e) {
        if (!(e instanceof Abort)) throw e;
        while (bd.undo.length) bd.unmake();
        // 미완료 반복이라도 첫 수(이전 최선) 이후 더 나은 수가 확정되면 채택
        // 비교 기준은 이번 깊이에서 다시 잰 이전 최선 수(cur[0])의 점수다 (반박됐을 수 있으므로)
        if (result && cur.length > 1) {
          const top = cur.reduce((a, b) => (b.score > a.score ? b : a));
          if (top.exact && top.move !== cur[0].move && top.score > cur[0].score) {
            result.best = top.move; result.score = top.score;
            result.pv = S.pv(top.move, 24);
            result.verdict = verdictText(top.score);
            result.partial = true;
          }
        }
        break;
      }
      cur.sort((a, b) => b.score - a.score);
      list = cur;
      result = { best: cur[0].move, score: cur[0].score, depth, pv: S.pv(cur[0].move, depth + 4), moves: cur.map((x) => ({ ...x })), verdict: verdictText(cur[0].score) };
      // 강제 승리가 증명됐거나 모든 수가 강제 패배면 종료
      if (cur[0].score > MATE_BOUND && WIN - cur[0].score <= depth) break;
      if (cur[0].score < -MATE_BOUND && cur.every((x) => x.score < -MATE_BOUND)) {
        if (WIN + cur[0].score <= depth) break;
      }
      if (Date.now() > S.deadline) break;
    }
    if (!result) {
      // 깊이 1조차 끝내지 못한 경우: 즉시 승리 수만 확인
      const m = list[0].move;
      result = { best: m, score: 0, depth: 0, pv: [m], moves: list, verdict: '시간 부족 — 생각 시간을 늘려 주세요' };
    }
    result.nodes = S.nodes;
    result.timeMs = Date.now() - t0;
    return result;
  }

  function verdictText(s) {
    if (s > MATE_BOUND) {
      const plies = WIN - s, mine = Math.ceil(plies / 2);
      return mine <= 1 ? '이 수로 승리 확정!' : `강제 승리 — 내 수 ${mine}수 안에 이김 (상대가 최선을 다해도)`;
    }
    if (s < -MATE_BOUND) {
      const plies = WIN - -s, theirs = Math.ceil(plies / 2);
      return `강제 패배 — 상대가 최선이면 상대 ${theirs}수 안에 짐 (가장 오래 버티는 수)`;
    }
    if (s === 0) return '확정 승패는 아직 못 찾음 — 균형';
    const adv = s > 0 ? '유리' : '불리';
    const mag = Math.abs(s);
    const deg = mag < 15 ? '약간 ' : mag < 40 ? '' : '크게 ';
    return `확정 승패는 아직 못 찾음 — 평가상 ${deg}${adv} (${s > 0 ? '+' : ''}${s})`;
  }

  // ---------- UI용 헬퍼 ----------
  function legalMoves(p) {
    const bd = new Board(p), buf = new Int32Array(160), n = bd.gen(buf, 0);
    return Array.from(buf.subarray(0, n));
  }

  function applyMove(p, m) {
    const bd = new Board(p);
    bd.make(m);
    const q = { rows: p.rows, cols: p.cols, board: Array.from(bd.b), hand: [Array.from(bd.hand[0]), Array.from(bd.hand[1])], turn: bd.turn };
    return q;
  }

  /** history: 현재 국면 이전 국면들의 [lo,hi] 배열 */
  function gameStatus(p, history = []) {
    const bd = new Board(p), side = bd.turn, enemy = 1 - side;
    const who = (o) => (o === 0 ? '나' : '상대');
    if (bd.leader[side] < 0) return { over: true, winner: enemy, text: `${who(enemy)} 승리 — 리더를 물에 빠뜨림` };
    if (bd.leader[enemy] < 0) return { over: true, winner: side, text: `${who(side)} 승리` };
    if (bd.g.col(bd.leader[side]) === bd.g.goal(side)) return { over: true, winner: side, text: `${who(side)} 승리 — TRY 성공 (리더가 목표 열에서 살아남음)` };
    const enemyOnGoal = bd.g.col(bd.leader[enemy]) === bd.g.goal(enemy);
    const canCapture = bd.attacked(bd.leader[enemy], side);
    if (enemyOnGoal && !canCapture) return { over: true, winner: enemy, text: `${who(enemy)} 승리 — TRY 성공 (리더가 목표 열에서 살아남음)` };
    let count = 1;
    for (const h of history) if (h[0] === bd.lo && h[1] === bd.hi) count++;
    if (count >= 3) return { over: true, winner: 1, text: '상대 승리 — 같은 상황 3회 반복 (반복하면 내가 짐)' };
    const notes = [];
    if (canCapture) notes.push(side === 0 ? '상대 리더를 바로 잡을 수 있음!' : '상대가 내 리더를 바로 잡을 수 있음!');
    if (enemyOnGoal) notes.push(enemy === 0 ? '내 리더 TRY 중 — 상대가 잡지 못하면 승리' : '상대 리더 TRY 중 — 지금 잡지 못하면 패배');
    return { over: false, text: notes.join(' / '), repeat: count };
  }

  function sqName(g, sq) { return 'ABCDE'[sq % g.cols] + (Math.floor(sq / g.cols) + 1); }

  function moveText(p, m) {
    const g = geometry(p.rows, p.cols), N = g.N, from = m >> 5, to = m & 31;
    if (from >= N) return `${NAMES[HAND_TYPES[from - N]]} 배치 → ${sqName(g, to)}`;
    const c = p.board[from], d = p.board[to], t = kind(c);
    let s = `${NAMES[t]} ${sqName(g, from)} → ${sqName(g, to)}`;
    if (d) s += ` (${NAMES[kind(d)]} 빠뜨림)`;
    if (t === TURTLE && g.col(to) === g.goal(owner(c))) s += ' ★파워업';
    if (t === LEADER && g.col(to) === g.goal(owner(c))) s += ' ⚑TRY';
    return s;
  }

  function pvText(p, line) {
    const out = [];
    let q = p;
    for (const m of line) { out.push(moveText(q, m)); q = applyMove(q, m); }
    return out;
  }

  // ---------- 국면 코드 (복사/붙여넣기·URL 저장용) ----------
  // 형식: "<행>x<열>:<1행>/<2행>/...:<내 동료>:<상대 동료>:<둘 차례 0|1>"
  //   칸 문자: 나 = L W D T G, 상대 = l w d t g, 빈 칸 = .   동료: 말 문자 나열, 없으면 -
  //   예) "3x4:.W.d/L.tw/..l.:DT:-:0"
  const CODE_CH = '.LWDTG';
  function toCode(p) {
    const rows = [];
    for (let r = 0; r < p.rows; r++) {
      let s = '';
      for (let c = 0; c < p.cols; c++) {
        const v = p.board[r * p.cols + c], ch = CODE_CH[kind(v)];
        s += v && owner(v) === 1 ? ch.toLowerCase() : ch;
      }
      rows.push(s);
    }
    const hand = (o) => HAND_TYPES.map((t, h) => CODE_CH[t].repeat(p.hand[o][h])).join('') || '-';
    return `${p.rows}x${p.cols}:${rows.join('/')}:${hand(0)}:${hand(1)}:${p.turn}`;
  }

  function fromCode(code) {
    const parts = String(code).trim().replace(/^#/, '').split(':');
    if (parts.length !== 5) throw new Error('국면 코드는 "3x4:행/행/행:내동료:상대동료:차례" 형식이어야 합니다.');
    const m = /^(\d)x(\d)$/.exec(parts[0]);
    if (!m) throw new Error('판 크기 표기가 잘못됐습니다 (예: 3x4).');
    const rows = +m[1], cols = +m[2];
    if (cols > 5) throw new Error('열은 최대 5개까지 지원합니다.');
    geometry(rows, cols); // 지원 크기 확인
    const lines = parts[1].split('/');
    if (lines.length !== rows || lines.some((l) => l.length !== cols)) throw new Error(`판 내용이 ${rows}행 × ${cols}열과 맞지 않습니다.`);
    const board = [];
    for (const line of lines) for (const ch of line) {
      const t = CODE_CH.indexOf(ch.toUpperCase());
      if (t < 0) throw new Error(`알 수 없는 칸 문자: "${ch}"`);
      board.push(t === 0 ? 0 : t | (ch === ch.toLowerCase() ? 8 : 0));
    }
    const hand = [[0, 0, 0], [0, 0, 0]];
    [parts[2], parts[3]].forEach((s, o) => {
      if (s === '-' || s === '') return;
      for (const ch of s.toUpperCase()) {
        const t = CODE_CH.indexOf(ch), h = HAND_TYPES.indexOf(t === GOLD ? TURTLE : t);
        if (h < 0) throw new Error(`동료로 가질 수 없는 말: "${ch}"`);
        if (++hand[o][h] > MAX_HAND) throw new Error(`동료는 종류별 최대 ${MAX_HAND}개입니다.`);
      }
    });
    if (parts[4] !== '0' && parts[4] !== '1') throw new Error('둘 차례는 0(나) 또는 1(상대)입니다.');
    return { rows, cols, board, hand, turn: +parts[4] };
  }

  function emptyPosition(rows = 3, cols = 4) {
    return { rows, cols, board: new Array(rows * cols).fill(0), hand: [[0, 0, 0], [0, 0, 0]], turn: 0 };
  }

  return {
    toCode, fromCode, emptyPosition,
    LEADER, WHALE, DOLPHIN, TURTLE, GOLD, NAMES, HAND_TYPES, MAX_HAND, WIN, MATE_BOUND,
    owner, kind, geometry, initialPosition, clonePos, hashOf, keyOf, validate,
    think, legalMoves, applyMove, gameStatus, moveText, pvText, sqName, verdictText,
  };
});
