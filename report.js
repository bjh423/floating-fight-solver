// 오류 제보: 최근 게임 화면과 기록을 zip 파일 하나로 저장하고 구글 폼을 연다.
// 이 파일은 아무것도 전송하지 않는다. 저장한 zip을 사용자가 구글 폼에 직접 올린다.
(function (root) {
  'use strict';
  const VERSION = '1.4';
  const FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSejg4y7wBMsoDpBR63VBLVj80mlV4kgaHk-E12FSci8GrauzQ/viewform'; // 구글 폼 주소 (비어 있으면 파일만 저장)
  const MAX_LOG = 300;
  const KEEP = { recog: 4, tap: 8, fail: 6, recent: 8 }; // 종류별로 남겨 두는 화면 수
  const RECENT_MS = 1500;
  // 닉네임이 나오는 이름표 자리 (게임 화면 비율): 자동으로 가린다
  const NAME_TAGS = [[0.01, 0.745, 0.165, 0.055], [0.825, 0.745, 0.165, 0.055]];

  // ───────── 기록 ─────────
  const logs = [], shots = { recog: [], tap: [], fail: [], recent: [] };
  let lastRecent = 0, infoFn = () => ({}), extraFn = () => ({});
  const stamp = (t) => new Date(t).toISOString();
  function log(text) {
    logs.push(stamp(Date.now()) + ' ' + String(text).slice(0, 800));
    if (logs.length > MAX_LOG) logs.shift();
  }
  // src: Blob 또는 canvas
  function shot(kind, src, note) {
    const now = Date.now();
    if (!src || !shots[kind]) return;
    if (kind === 'recent') { if (now - lastRecent < RECENT_MS) return; lastRecent = now; }
    shots[kind].push({ kind, src, t: now, note: String(note || '') });
    if (shots[kind].length > KEEP[kind]) shots[kind].shift();
  }
  // 시간순으로, 같은 화면은 한 번만 (더 자세한 설명을 남긴다)
  function collect() {
    const bySrc = new Map();
    for (const k of ['recent', 'recog', 'tap', 'fail']) for (const s of shots[k]) {
      const old = bySrc.get(s.src);
      bySrc.set(s.src, old ? Object.assign({}, s, { t: old.t, note: [old.note, s.note].filter(Boolean).join(' | ') }) : Object.assign({}, s));
    }
    return [...bySrc.values()].sort((a, b) => a.t - b.t);
  }

  // 이름표를 가릴 자리 (그림 비율). 게임 화면만 찍힌 그림(16:9, 또는 위에 제목줄이 붙은 것)에서만 알 수 있다
  function autoMasks(w, h) {
    const gh = w * 9 / 16 / h;
    if (gh < 0.85 || gh > 1.02) return null;
    const g = Math.min(1, gh);
    return NAME_TAGS.map(([x, y, rw, rh]) => [x, 1 - g + y * g, rw, rh * g]);
  }

  // ───────── zip (압축 없이 묶기) ─────────
  const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  // files: [{ name, bytes: Uint8Array }] → Uint8Array
  function zip(files, date) {
    const d = date || new Date(), enc = new TextEncoder(), parts = [], central = [];
    const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), crc = crc32(f.bytes), n = f.bytes.length;
      const common = (v, p) => { v.setUint16(p, 20, true); v.setUint16(p + 2, 0x800, true); v.setUint16(p + 4, 0, true); v.setUint16(p + 6, time, true); v.setUint16(p + 8, day, true); v.setUint32(p + 10, crc, true); v.setUint32(p + 14, n, true); v.setUint32(p + 18, n, true); v.setUint16(p + 22, name.length, true); };
      const lh = new Uint8Array(30 + name.length), lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); common(lv, 4); lh.set(name, 30);
      const ch = new Uint8Array(46 + name.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); common(cv, 6); cv.setUint32(42, off, true); ch.set(name, 46);
      parts.push(lh, f.bytes); central.push(ch); off += lh.length + n;
    }
    const size = central.reduce((a, c) => a + c.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, size, true); ev.setUint32(16, off, true);
    const out = new Uint8Array(off + size + 22);
    let p = 0;
    for (const x of parts.concat(central, [end])) { out.set(x, p); p += x.length; }
    return out;
  }

  // ───────── 제보 창 ─────────
  async function toCanvas(src) {
    const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
    const cv = document.createElement('canvas');
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) bmp.close();
    return cv;
  }
  function paint(cv, item) { // 원본 + 가림
    const c = cv.getContext('2d');
    c.drawImage(item.canvas, 0, 0, cv.width, cv.height);
    c.fillStyle = '#000';
    for (const [x, y, w, h] of item.masks) c.fillRect(x * cv.width, y * cv.height, w * cv.width, h * cv.height);
  }

  async function open() {
    if (document.querySelector('.modal')) return;
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `<div class="box" style="width:900px">
      <h3>🐞 오류 제보</h3>
      <p class="meta" style="margin:0 0 8px">게임 화면과 기록을 파일로 저장한 뒤 구글 폼에 올려 주세요. <b>저절로 전송되는 것은 없습니다.</b> 폼을 제출하면 구글 계정의 이름·이메일·사진이 제작자에게 함께 전달됩니다.</p>
      <label><b>① 무엇이 잘못됐나요?</b><textarea id="rpText" rows="3" maxlength="2000" style="width:100%;font:inherit;font-size:14px" placeholder="예: 상대 거북이가 있는 칸을 빈칸으로 읽었어요."></textarea></label>
      <div style="margin:8px 0 4px"><b>② 보낼 화면 확인</b> <span class="meta">이름표는 자동으로 가립니다. 다른 개인정보가 보이면 <b>큰 그림에서 끌어서</b> 가리거나 체크를 푸세요.</span></div>
      <div id="rpWarn"></div>
      <canvas id="rpBig" style="display:none;max-width:100%;touch-action:none;cursor:crosshair;border-radius:8px"></canvas>
      <div class="row" id="rpTools" style="display:none;margin:4px 0"><button id="rpClear">직접 가린 것 지우기</button><button id="rpNone">모두 체크 풀기</button></div>
      <div id="rpList" style="display:flex;gap:8px;overflow-x:auto;padding:4px 0 8px"><span class="meta">화면을 준비하는 중…</span></div>
      <div class="row" style="margin:8px 0 0"><button class="primary" id="rpSave" disabled>③ 파일 저장하고 구글 폼 열기</button><button id="rpClose">닫기</button></div>
      <div class="meta" id="rpMsg" style="margin-top:8px"></div></div>`;
    document.body.append(modal);
    const q = (id) => modal.querySelector('#' + id), big = q('rpBig');
    // 창을 연 순간의 기록으로 고정한다
    const at = Date.now(), logCopy = logs.slice();
    let info = {};
    try { info = Object.assign({}, infoFn(), extraFn()); } catch (e) { info = { error: String(e && e.message || e) }; }
    const close = () => modal.remove();
    q('rpClose').onclick = close;
    if (!FORM_URL) q('rpSave').textContent = '③ 파일 저장';

    const items = [];
    for (const s of collect()) {
      try {
        const canvas = await toCanvas(s.src), auto = autoMasks(canvas.width, canvas.height);
        // 화면 공유·붙여넣기 화면은 바탕화면 전체일 수 있으므로 사용자가 직접 확인하고 체크해야 넣는다
        items.push({ kind: s.kind, t: s.t, note: s.note, canvas, auto, masks: (auto || []).slice(), use: !!auto && s.kind !== 'recog' });
      } catch (e) { /* 못 읽는 화면은 뺀다 */ }
    }
    if (!modal.isConnected) return;
    let cur = -1;
    const show = (i) => {
      cur = i; const it = items[i];
      big.style.display = 'block'; q('rpTools').style.display = '';
      big.width = it.canvas.width; big.height = it.canvas.height;
      big.style.maxHeight = '42vh';
      paint(big, it);
      [...q('rpList').children].forEach((el, k) => { el.style.outline = k === i ? '3px solid var(--hl)' : ''; });
    };
    const thumb = (i) => paint(q('rpList').children[i].querySelector('canvas'), items[i]);
    q('rpList').innerHTML = items.length ? '' : '<span class="meta">저장된 화면이 없어요. 화면 인식이나 자동 플레이를 한 번 한 뒤에 누르면 화면도 함께 저장됩니다.</span>';
    items.forEach((it, i) => {
      const el = document.createElement('div');
      el.style.cssText = 'flex:0 0 auto;border-radius:8px;padding:2px';
      el.innerHTML = '<canvas width="160" height="90" style="display:block;border-radius:6px;cursor:pointer"></canvas><label class="meta"><input type="checkbox"> <span></span></label>';
      const cb = el.querySelector('input');
      cb.checked = it.use; cb.onchange = () => { it.use = cb.checked; };
      el.querySelector('span').textContent = new Date(it.t).toLocaleTimeString('ko-KR') + ({ fail: ' ⚠️실패', tap: ' 👆누름' }[it.kind] || '');
      el.querySelector('canvas').onclick = () => show(i);
      q('rpList').append(el); thumb(i);
    });
    if (items.some((it) => !it.use)) q('rpWarn').innerHTML = '<div class="recog-msg warn">체크가 풀린 화면은 <b>다른 창이나 개인정보가 보이지 않는지 확인한 뒤</b> 체크해야 함께 저장됩니다.</div>';
    if (items.length) { show(items.length - 1); q('rpList').scrollLeft = 1e6; }

    // 큰 그림에서 끌어서 가리기
    let start = null;
    const pt = (e) => { const b = big.getBoundingClientRect(), c = (v) => Math.max(0, Math.min(1, v)); return [c((e.clientX - b.left) / b.width), c((e.clientY - b.top) / b.height)]; };
    const rect = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
    big.onpointerdown = (e) => { if (e.button) return; start = pt(e); try { big.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ } };
    big.onpointermove = (e) => { if (!start) return; paint(big, items[cur]); const r = rect(start, pt(e)); big.getContext('2d').fillRect(r[0] * big.width, r[1] * big.height, r[2] * big.width, r[3] * big.height); };
    big.onpointerup = big.onpointercancel = (e) => {
      if (!start) return;
      const r = rect(start, pt(e)); start = null;
      if (e.type === 'pointerup' && r[2] > 0.005 && r[3] > 0.005) items[cur].masks.push(r);
      paint(big, items[cur]); thumb(cur);
    };
    q('rpClear').onclick = () => { items[cur].masks = (items[cur].auto || []).slice(); paint(big, items[cur]); thumb(cur); };
    q('rpNone').onclick = () => { items.forEach((it) => { it.use = false; }); modal.querySelectorAll('#rpList input').forEach((c) => { c.checked = false; }); };

    q('rpSave').disabled = false;
    q('rpSave').onclick = async () => {
      q('rpSave').disabled = true;
      try {
        const files = [], list = [], enc = new TextEncoder();
        for (const it of items.filter((x) => x.use)) {
          const cv = document.createElement('canvas');
          cv.width = it.canvas.width; cv.height = it.canvas.height;
          paint(cv, it);
          const blob = await new Promise((ok) => cv.toBlob(ok, 'image/webp', 0.95));
          if (!blob) throw new Error('화면을 저장하지 못했어요.');
          const name = `screen-${String(files.length + 1).padStart(2, '0')}.webp`;
          files.push({ name, bytes: new Uint8Array(await blob.arrayBuffer()) });
          list.push({ name, time: stamp(it.t), kind: it.kind, note: it.note, masks: it.masks });
        }
        const rep = Object.assign({ version: VERSION, time: stamp(at), text: q('rpText').value.trim(), screens: list }, info, { log: logCopy });
        files.unshift({ name: 'report.json', bytes: enc.encode(JSON.stringify(rep, null, 1)) });
        const out = zip(files);
        if (out.length > 10e6) throw new Error('파일이 10MB를 넘어 폼에 올릴 수 없어요. 화면 몇 장의 체크를 풀고 다시 저장해 주세요.');
        const d = new Date(at), p2 = (n) => String(n).padStart(2, '0');
        const fname = `오류제보_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.zip`;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([out], { type: 'application/zip' }));
        a.download = fname; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        if (FORM_URL) {
          q('rpMsg').innerHTML = `✅ <b>다운로드</b> 폴더에 <b>${fname}</b>을 저장했어요. 열린 구글 폼에 이 파일을 올려 주세요. (구글 로그인 필요) 폼이 안 열렸으면 <a href="${FORM_URL}" target="_blank" rel="noopener">여기를 누르세요</a>.`;
          try { await api.openForm(FORM_URL); } catch (e) { q('rpMsg').append(' (폼을 자동으로 열지 못했어요: ' + (e && e.message || e) + ')'); }
        } else q('rpMsg').innerHTML = `✅ <b>다운로드</b> 폴더에 <b>${fname}</b>을 저장했어요.`;
      } catch (e) { q('rpMsg').textContent = '⚠️ ' + (e && e.message || e); }
      q('rpSave').disabled = false;
    };
  }

  const api = {
    VERSION, log, shot, zip, autoMasks, collect, open,
    info(fn) { infoFn = fn; },
    extra(fn) { extraFn = fn; }, // 자동 플레이가 덧붙이는 정보
    // 자동 플레이 프로그램은 평소 쓰는 브라우저로 열도록 바꿔 끼운다
    openForm(url) { window.open(url, '_blank', 'noopener'); },
  };
  root.FloatReport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
