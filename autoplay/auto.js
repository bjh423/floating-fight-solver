// 자동 플레이 화면 부분. FloatAutoPlay.exe가 index.html에 끼워 넣을 때만 실행된다 (웹 버전에는 없음)
(function () {
  'use strict';
  const A = window.FloatAuto, TOKEN = window.FLOAT_AUTO_TOKEN;
  const KEY = 'floating-fight-solver.auto';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { /* 무시 */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { /* 무시 */ } };

  async function call(name, params) {
    let r;
    try { r = await fetch('/api/' + name + '?' + new URLSearchParams(params || {}), { method: 'POST', headers: { 'X-Token': TOKEN, 'Content-Type': 'text/plain; charset=utf-8' } }); }
    catch (e) { throw Object.assign(new Error('자동 플레이 프로그램이 꺼졌어요. FloatAutoPlay.exe를 다시 실행해 주세요.'), { code: 'gone' }); }
    if (!r.ok) throw Object.assign(new Error(await r.text()), { code: r.status });
    return r;
  }

  const sec = document.createElement('section');
  sec.className = 'panel';
  sec.innerHTML = `<h2>🤖 자동 플레이</h2>
    <div class="row"><label style="flex:1">게임 창 <select id="auWin" style="max-width:300px"></select></label><button id="auRefresh" title="창 목록 새로 고침">🔄</button></div>
    <div class="row">
      <label>판 크기 <select id="auSize"><option value="auto">자동</option><option value="3x4">3×4</option><option value="4x4">4×4</option></select></label>
      <button id="auCalib" title="게임 창을 캡처해서 판 영역이 맞는지 확인">🔧 영역 확인</button>
    </div>
    <div class="row"><label><input type="checkbox" id="auNext" checked> <b>다음 스테이지 진행</b></label><label>피로도 <input type="number" id="auWater" min="20" max="999" step="1" value="20" style="width:70px"> 이상일 때 반복</label></div>
    <div class="row">신규 배열
      <div class="dropdown" id="auAlarmWrap">
        <button id="auAlarmBtn" aria-haspopup="true" aria-expanded="false" title="프리셋에 없는 새 배치가 나오면 알립니다">🔔 알림 <span id="auAlarmState"></span> <span class="caret">▾</span></button>
        <div class="menu" id="auAlarmMenu" hidden>
          <label><input type="checkbox" id="auSound" checked> 🔊 소리 알람</label>
          <label><input type="checkbox" id="auToast" checked> 🔔 윈도우 알림</label>
          <button id="auAlarmTest">🔈 알람 시험</button>
        </div>
      </div>
    </div>
    <div class="row"><button class="primary" id="auStart">▶ 자동 플레이 시작</button><button id="auStop" disabled>■ 정지</button><b>긴급 정지: F8</b></div>
    <div class="status" id="auStatus">게임에서 판을 시작해 둔 뒤 게임 창을 고르고 시작하세요.</div>
    <p class="meta">시작하면 게임 창이 앞으로 오고 마우스를 대신 움직입니다. 다른 창을 앞으로 꺼내면 잠시 멈췄다가, 게임 창으로 돌아가면 이어서 합니다. 생각 시간은 아래 분석 칸의 값을 씁니다.</p>`;
  document.querySelector('.side').prepend(sec);

  // 오류 제보용 기록
  const rep = window.FloatReport;
  let lastBlob = null, lastText = '';
  const status = (t) => { $('auStatus').textContent = t; if (t !== lastText) rep.log('상태: ' + t); lastText = t; };
  const grab = async () => { const b = await (await call('capture')).blob(); lastBlob = b; rep.shot('recent', b, ''); return b; };
  const tapNote = (what) => { rep.log(what); rep.shot('tap', lastBlob, what); };
  const at = (p) => p.map((v) => v.toFixed(3)).join(',');
  rep.openForm = (url) => call('open', { url });
  for (const [id, k] of [['auSize', 'size']]) {
    if ([...$(id).options].some((o) => o.value === saved[k])) $(id).value = saved[k];
    $(id).onchange = () => { saved[k] = $(id).value; save(); };
  }
  $('auNext').checked = saved.next !== false;
  const water = () => Math.min(999, Math.max(20, Math.round(+$('auWater').value) || 20)); // 한 판에 20개가 들어서 20이 최소
  if (saved.water) $('auWater').value = saved.water;
  $('auWater').value = water();
  $('auWater').onchange = () => { $('auWater').value = saved.water = water(); save(); };
  const nextUi = () => { $('auWater').disabled = !$('auNext').checked; $('auSize').title = $('auNext').checked ? '다음 스테이지 진행을 켜면 판 크기는 항상 자동으로 알아냅니다' : ''; };
  $('auNext').onchange = () => { saved.next = $('auNext').checked; save(); nextUi(); };
  nextUi();
  for (const [id, k] of [['auSound', 'sound'], ['auToast', 'toast']]) {
    $(id).checked = saved[k] !== false;
    $(id).onchange = () => { saved[k] = $(id).checked; save(); alarmLabel(); };
  }
  function alarmLabel() {
    const s = $('auSound').checked, t = $('auToast').checked;
    $('auAlarmState').textContent = s && t ? '켜짐' : s ? '소리만' : t ? '윈도우만' : '꺼짐';
  }
  alarmLabel();
  // 알림 메뉴: 버튼으로 열고, 바깥을 누르거나 Esc면 닫는다
  const alarmMenu = (open) => { $('auAlarmMenu').hidden = !open; $('auAlarmBtn').setAttribute('aria-expanded', String(open)); };
  $('auAlarmBtn').onclick = (e) => { e.stopPropagation(); const open = $('auAlarmMenu').hidden; document.dispatchEvent(new CustomEvent('menu-open', { detail: 'alarm' })); alarmMenu(open); };
  document.addEventListener('menu-open', (e) => { if (e.detail !== 'alarm') alarmMenu(false); });
  document.addEventListener('click', (e) => { if (!$('auAlarmMenu').hidden && !$('auAlarmWrap').contains(e.target)) alarmMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('auAlarmMenu').hidden && !document.querySelector('.modal')) alarmMenu(false); });
  // 알람: 켜 둔 것만 (소리는 이 화면에서, 윈도우 알림은 도우미가 소리 없이 띄운다)
  let audio = null;
  function beep() {
    audio = audio || new AudioContext();
    audio.resume();
    for (let i = 0; i < 6; i++) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + 0.05 + i * 0.28;
      o.type = 'triangle'; o.frequency.value = i % 2 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.35, t + 0.02); g.gain.setValueAtTime(0.35, t + 0.18); g.gain.linearRampToValueAtTime(0.0001, t + 0.24);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.26);
    }
  }
  async function alarm(title, text) {
    let err = '';
    if ($('auSound').checked) try { beep(); } catch (e) { err = '소리를 내지 못했어요: ' + e.message; }
    if ($('auToast').checked) try { await call('notify', { title, text: text.slice(0, 200) }); }
    catch (e) { err = e.code === 404 ? '윈도우 알림은 프로그램을 껐다 켜야 쓸 수 있어요.' : e.message; }
    return err;
  }
  $('auAlarmTest').onclick = async () => {
    if (!$('auSound').checked && !$('auToast').checked) { status('소리 알람과 윈도우 알림이 모두 꺼져 있어요.'); return; }
    status('알람을 시험합니다.');
    const e = await alarm('알람 시험', '프리셋에 없는 판이 나오면 이렇게 알려 드려요.');
    if (e) status(e);
  };
  async function refresh() {
    try {
      const list = await (await call('windows')).json(), sel = $('auWin'), keep = sel.value;
      sel.innerHTML = '<option value="">— 게임 창을 고르세요 —</option>';
      for (const w of list) { const o = document.createElement('option'); o.value = w.hwnd; o.textContent = w.title; sel.append(o); }
      const pick = list.find((w) => w.hwnd === keep) || list.find((w) => w.title === saved.title);
      if (pick) sel.value = pick.hwnd;
    } catch (e) { status(e.message); }
  }
  $('auRefresh').onclick = refresh;
  $('auWin').onchange = () => { saved.title = $('auWin').selectedOptions[0].textContent; save(); };

  // 계산 전용 워커
  let worker = null;
  const killWorker = () => { if (worker) worker.terminate(); worker = null; };
  function think(pos, history) {
    const timeMs = Math.min(15, Math.max(0.2, +$('secs').value || 3)) * 1000;
    if (!worker) worker = makeWorker();
    const w = worker;
    if (!w) return Promise.resolve(E.think(pos, { timeMs, history }));
    return new Promise((ok, no) => {
      w.onmessage = (e) => ok(e.data);
      w.onerror = () => { killWorker(); no(new Error('계산 중 오류가 났어요.')); };
      w.postMessage({ pos, opts: { timeMs, history } });
      call('sleep', { ms: 2000 }).then(async () => { // 혹시 응답이 없으면 포기
        for (let t = 2000; t < timeMs + 8000; t += 2000) { if (w.pending !== pos || worker !== w) return; await call('sleep', { ms: 2000 }); }
        if (worker === w && w.pending === pos) { killWorker(); no(new Error('계산이 끝나지 않았어요.')); }
      }).catch(() => {});
      w.pending = pos;
    }).finally(() => { if (w) w.pending = null; });
  }

  const api = {
    async capture() { return (await imageFromBlob(await grab())).data; },
    tap: ([x, y]) => { tapNote('누름 ' + at([x, y])); return call('tap', { x, y }); },
    drag: ([x, y], [x2, y2]) => { tapNote('끌기 ' + at([x, y]) + ' → ' + at([x2, y2])); return call('drag', { x, y, x2, y2 }); },
    park: () => call('park').catch((e) => { if (e.code !== 409) throw e; }),
    debug: (tag, text) => { rep.log(tag + ': ' + text); rep.shot('fail', lastBlob, tag + ': ' + text); return call('debug', { tag, text: text.slice(0, 600) }).catch(() => {}); }, // 실패한 화면을 autoplay/debug에 저장
    alarm: async (title, text) => { status('🔔 ' + text); await alarm(title, text); }, // 실패해도 대국은 계속
    sleep: (ms) => call('sleep', { ms }), // 가려진 창의 setTimeout은 느려지므로 도우미에게 맡긴다
    think,
    // 저장된 영역이 있어도 기본 위치를 함께 시험해서 더 잘 맞는 쪽을 쓴다
    // 다음 스테이지는 3×4와 4×4가 섞여 나오므로 그때는 항상 둘 다 본다
    sizes: () => PRESET_SIZES.filter((s) => (player ? player.allSizes : $('auNext').checked) || $('auSize').value === 'auto' || $('auSize').value === s).flatMap((s) => {
      const [rows, cols] = s.split('x').map(Number);
      return [...new Set([calibFor(s), R.DEFAULT_CALIB[s]])].filter(Boolean).map((calib) => ({ rows, cols, calib }));
    }),
    calib34: () => calibFor('3x4'),
    samples: () => recogStore.samples,
    // 내 프리셋 + 기본 프리셋
    presets: () => PRESET_SIZES.flatMap((s) => (presetBySize[s] || []).concat((BUILTIN_PRESETS[s] || []).map((code) => ({ code })))).map(presetPos).filter(Boolean),
    opts: () => ({ input: 'click', // 조작은 항상 클릭 두 번
      next: $('auNext').checked, water: water() }),
    status,
    seen(pos) { rep.log('새 판 ' + E.toCode(pos)); // 판을 알아보는 즉시 화면의 판 크기와 말을 맞춘다 (판 편집 중이었으면 대국 진행으로)
      stopThinking(); state.mode = 'play'; state.history = []; state.lastMove = null; state.unsure = new Set();
      state.pos = E.clonePos(pos); state.sel = null; state.result = null;
      render();
    },
    chosen(pos, m, r) { rep.log('수 ' + E.moveText(pos, m) + ' / ' + E.toCode(pos)); // 화면에도 같은 판과 추천 수를 보여 준다
      stopThinking(); state.mode = 'play'; state.history = []; state.lastMove = null; state.unsure = new Set();
      state.pos = E.clonePos(pos); state.sel = null;
      state.result = Object.assign({}, r, { best: m, pos, forKey: E.keyOf(pos) });
      render();
    },
    moved(pos, m) { if (E.keyOf(state.pos) === E.keyOf(pos)) playMove(m, true); },
  };

  let player = null, last = null;
  function ui(on) {
    $('btnRecog').disabled = on; $('btnNewGame').disabled = on; $('auStart').disabled = on; $('auCalib').disabled = on; $('auStop').disabled = !on;
    for (const id of ['auWin', 'auRefresh', 'auSize']) $(id).disabled = on;
  }
  async function arm() {
    const hwnd = $('auWin').value;
    if (!hwnd) throw new Error('게임 창을 먼저 골라 주세요.');
    await call('arm', { hwnd });
  }
  // 게임 창이 앞으로 안 나왔으면 바로 포기하지 않고, 사용자가 게임 창을 누를 때까지 15초 기다린다
  async function captureWait() {
    for (let i = 0; ; i++) {
      try { return await grab(); }
      catch (e) {
        if (e.code !== 409 || i >= 30) throw e;
        status('게임 창을 한 번 눌러 주세요. 자동으로 이어집니다. (' + Math.ceil((30 - i) / 2) + '초)');
        await call('sleep', { ms: 500 });
      }
    }
  }
  $('auStart').onclick = async () => {
    if (player) return;
    try { audio = audio || new AudioContext(); audio.resume(); } catch (e) { /* 소리 없이 */ } // 나중에 소리를 낼 수 있게 미리 연다
    const me = player = new A.Player(api);
    if (last) { me.newGame = last.newGame; me.alarmed = last.alarmed; if (!last.newGame) me.history = last.history.slice(); } // 반복 기록도 이어 간다 // 대국 도중 멈췄다 다시 시작한 것을 새 판으로 보지 않는다
    last = me;
    me.allSizes = $('auNext').checked; // 도중에 체크를 풀어도 이 판의 크기 인식은 그대로
    ui(true);
    let msg = '정지했어요.';
    try {
      const sz = $('auSize').value;
      if (sz !== 'auto' && !$('auNext').checked && !calibFor(sz)) throw new Error(sizeLabel(sz) + ' 판은 먼저 🔧 영역 확인에서 판 크기를 바꿔 영역을 지정해 주세요.');
      await arm();
      await me.run();
    } catch (e) { msg = '⏹ ' + e.message; }
    me.stop();
    try { await call('stop'); } catch (e) { msg = '⏹ ' + e.message; }
    killWorker();
    player = null; ui(false); status(me.why || msg);
  };
  $('auStop').onclick = () => { if (player) { player.stop(); call('stop').catch(() => {}); } };
  $('auCalib').onclick = async () => {
    ui(true); $('auStop').disabled = true;
    try {
      await arm();
      const blob = await captureWait();
      await call('back');
      const img = await imageFromBlob(blob);
      state.recog = { img: img.data, canvas: img.canvas, rec: null, size: $('auSize').value === 'auto' ? null : $('auSize').value, learnable: false };
      $('btnRecogAdjust').disabled = false;
      openCalib(false);
      status('캡처했어요. 이 창의 “판 영역 지정”에서 맞춰 주세요.');
    } catch (e) { status(e.message); call('stop').catch(() => {}); }
    ui(false);
  };

  // 이 프로그램에서는 “화면 캡처로 인식”도 브라우저 화면 공유 대신 도우미 캡처를 쓴다 (화면 공유는 윈도우를 느리게 만들 수 있음)
  $('btnRecog').onclick = async () => {
    if (player || $('auStart').disabled) return;
    ui(true); $('auStop').disabled = true;
    try {
      await arm();
      const blob = await captureWait();
      await call('back');
      await recognizeBlob(blob);
    } catch (e) { setRecogMsg('err', ''); status(e.message); $('auStatus').scrollIntoView({ block: 'nearest' }); call('stop').catch(() => {}); }
    ui(false);
  };

  rep.extra(() => {
    const set = Object.assign({}, saved); delete set.title; // 창 이름은 넣지 않는다
    return { app: 'auto', settings: set, player: last ? { games: last.games, played: !!last.played, tries: last.tries, before: last.ctx && last.ctx.before ? E.toCode(last.ctx.before) : null, after: last.ctx && last.ctx.after ? E.toCode(last.ctx.after) : null } : null };
  });

  // 살아 있음을 알리고, F8로 멈췄는지 확인
  setInterval(async () => {
    try {
      const s = await (await call('state')).json();
      if (player && player.running && !s.armed) { player.why = '⏹ ' + (s.stop || '정지했어요.'); player.stop(); }
    } catch (e) { if (player) { player.why = '⏹ ' + e.message; player.stop(); } else status(e.message); }
  }, 1500);
  refresh();
})();
