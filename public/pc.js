/* 關門時間 — PC client (B 行者). Plain JS, one canvas, procedural hand-drawn-dark look. */
(function () {
  'use strict';

  var W = 960, H = 640;
  var $ = function (id) { return document.getElementById(id); };
  var DEV = /[?&]dev=1(&|$)/.test(location.search);

  /* ------------------------------------------------------------------ strings */
  var story = null;
  var FB = {
    'ui.title': '關門時間',
    'ui.subtitle': '碧海廣場 · 閉店之後',
    'ui.disclaimer': '故事純屬虛構，請於安全環境下遊玩。',
    'ui.pcLobbyTitle': 'B 行者 · 主機畫面',
    'ui.pcLobbyScan': '請用手機掃描 QR code，加入擔任 A（眼）',
    'ui.pcLobbyWaitPhone': '等待 A 的手機連線……',
    'ui.pcLobbyReady': '雙方都已就緒，按「開始」入場',
    'ui.pcStart': '開始',
    'ui.pcStartTut': '開始（先做新手培訓）',
    'ui.pcStartSkip': '略過培訓，直接開始',
    'ui.lobbyVoiceHint': '本遊戲沒有語音功能，請先與搭檔通話（電話或語音軟體）。',
    'ui.hudTut': '培訓 {n} / {total}',
    'ui.pcTutSkipHint': '按 Tab 鍵略過培訓',
    'ui.pcKeyHelp': 'WASD / 方向鍵 移動 · 滑鼠 照向 · E / 空白 互動 · Esc 關閉 · Enter 繼續',
    'ui.interactPrompt': '按 E 調查：{label}',
    'ui.keypadTitle': '輸入密碼',
    'ui.keypadOk': '密碼正確',
    'ui.keypadWrong': '密碼錯誤',
    'ui.close': '關閉',
    'ui.cutsceneNext': 'Enter 繼續',
    'ui.endTitle': '第二章 完',
    'ui.endBody': '未完待續……',
    'ui.hudKeys': '鑰匙 {have} / {need}',
    'ui.debriefTitle': '揭曉',
    'ui.endWait': '等待 A 作出選擇……',
    'ui.devPanel': 'DEV',
    'ui.debrief.accept': 'A 接受了。',
    'ui.debrief.refuse': 'A 拒絕了。',
    'ui.debrief.ignore': 'A 沒有理會。',
    'ui.debrief.none': 'A 什麼都沒選。'
  };
  function getPath(o, path) {
    var parts = String(path).split('.');
    for (var i = 0; i < parts.length; i++) {
      if (o == null || typeof o !== 'object') return undefined;
      o = o[parts[i]];
    }
    return o;
  }
  function S(path, fallback) {
    var v = getPath(story, path);
    if (v != null && v !== '') return v;
    if (FB[path] != null) return FB[path];
    return fallback !== undefined ? fallback : path;
  }
  function sfx(name) {
    try {
      var s = window.Sfx;
      if (s && typeof s[name] === 'function') s[name].apply(s, Array.prototype.slice.call(arguments, 1));
    } catch (e) { /* ignore */ }
  }
  var storyLoaded = false;
  fetch('/data/story.json').then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { story = j; storyLoaded = true; applyStaticText(); updateLobby(); })
    .catch(function () { storyLoaded = true; applyStaticText(); });

  /* ------------------------------------------------------------------ state */
  var st = { scene: null, pc: null, lobby: { pc: false, phone: false, canStart: false }, welcome: null, room: null };
  var ws = null, wsOpen = false;
  var started = false, ambienceOn = false, gestureDone = false;

  /* ------------------------------------------------------------------ websocket */
  function send(obj) {
    if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(obj)); return true; } catch (e) { /* ignore */ } }
    return false;
  }
  function connect() {
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    try { ws = new WebSocket(proto + '//' + location.host + '/ws'); } catch (e) { setTimeout(connect, 1000); return; }
    var mine = ws;
    ws.onopen = function () {
      wsOpen = true;
      $('conn').classList.add('ok');
      var room = null;
      try { room = sessionStorage.getItem('ct_room'); } catch (e) { /* ignore */ }
      var hello = { t: 'hello', role: 'pc', dev: DEV };
      if (room) hello.room = room;
      send(hello);
    };
    ws.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      handle(m);
    };
    ws.onclose = function () {
      if (mine !== ws) return;
      wsOpen = false;
      $('conn').classList.remove('ok');
      $('conn').textContent = '連線中斷，重連中…';
      setTimeout(connect, 1000);
    };
    ws.onerror = function () { try { mine.close(); } catch (e) { /* ignore */ } };
  }

  function handle(m) {
    switch (m.t) {
      case 'welcome':
        st.welcome = m; st.room = m.room;
        try { sessionStorage.setItem('ct_room', m.room); } catch (e) { /* ignore */ }
        updateLobby(); updateDevVisible();
        break;
      case 'lobby':
        st.lobby = { pc: !!m.pc, phone: !!m.phone, canStart: !!m.canStart };
        updateLobby();
        break;
      case 'scene': onScene(m); break;
      case 'pc': onPc(m); break;
      case 'broadcast': onBroadcast(m); break;
      case 'toast': showToast(m.text); break;
      case 'codeResult': onCodeResult(m); break;
      case 'caught': onCaught(); break;
      case 'jumpscare': onJumpscare(m); break;
      case 'error':
        $('conn').classList.remove('ok'); $('conn').textContent = String(m.msg || 'error');
        break;
      default: break;
    }
  }

  /* ------------------------------------------------------------------ DOM text */
  function applyStaticText() {
    $('lbTitle').textContent = S('ui.title');
    $('lbSub').textContent = S('ui.subtitle');
    $('lbScan').textContent = S('ui.pcLobbyScan');
    $('lbKeys').textContent = S('ui.pcKeyHelp');
    $('lbDisc').textContent = S('ui.disclaimer');
    $('startBtn').textContent = S('ui.pcStartTut');
    $('skipTutBtn').textContent = S('ui.pcStartSkip');
    $('lbVoice').textContent = S('ui.lobbyVoiceHint');
    $('tutHint').textContent = S('ui.pcTutSkipHint');
    $('inClose').textContent = S('ui.close');
    $('cutNext').textContent = S('ui.cutsceneNext');
    $('devTitle').textContent = S('ui.devPanel');
    document.title = S('ui.title');
  }

  function updateDevVisible() {
    var on = DEV || (st.welcome && st.welcome.dev);
    $('devpanel').hidden = !on;
  }

  function phase() { return st.pc ? st.pc.phase : 'lobby'; }

  function updateLobby() {
    var ph = phase();
    $('lobby').hidden = ph !== 'lobby';
    var w = st.welcome;
    $('roomCode').textContent = (w && w.room) || (st.room || '----');
    if (w && w.qrSvg && $('qr').getAttribute('data-src') !== w.qrSvg) {
      $('qr').innerHTML = w.qrSvg; $('qr').setAttribute('data-src', w.qrSvg);
    }
    $('joinUrl').textContent = (w && w.joinUrl) || '';
    $('chipPc').classList.toggle('on', !!st.lobby.pc);
    $('chipPhone').classList.toggle('on', !!st.lobby.phone);
    $('chipPc').textContent = 'PC B ' + (st.lobby.pc ? '●' : '○');
    $('chipPhone').textContent = 'Phone A ' + (st.lobby.phone ? '●' : '○');
    $('lbStatus').textContent = st.lobby.canStart ? S('ui.pcLobbyReady') : (!st.lobby.phone ? S('ui.pcLobbyWaitPhone') : '');
    $('startBtn').disabled = !st.lobby.canStart;
    $('skipTutBtn').disabled = !st.lobby.canStart;
    applyStaticText();
  }

  /* ------------------------------------------------------------------ scene / pc messages */
  var cars = [];            // [x,y,w,h,id]
  var wallsBase = [];       // wall rects (no cars skipped; used for light blocking)
  var wallsDraw = [];       // wall rects to draw as plain walls
  var interMap = {};
  var anim = {};            // id -> 0..1 open amount
  var bgDirty = true;
  var sceneFade = 0;
  var rp = { x: 0, y: 0, init: false };   // rendered (smoothed) player pos
  var moving = 0;

  function onScene(m) {
    var changed = !st.scene || st.scene.id !== m.id;
    st.scene = m;
    cars = [];
    interMap = {};
    (m.interactables || []).forEach(function (it) {
      interMap[it.id] = it;
      if (it.kind === 'plate') cars.push([it.x - 50, it.y - 66, 100, 52, it.id]);
    });
    wallsBase = m.walls || [];
    wallsDraw = wallsBase.filter(function (w) {
      return !cars.some(function (c) { return c[0] === w[0] && c[1] === w[1] && c[2] === w[2] && c[3] === w[3]; });
    });
    bgDirty = true;
    if (changed) { sceneFade = 1; rp.init = false; anim = {}; }
  }

  var lastCutId = null, lastOverlayKey = null;
  function onPc(m) {
    var prevPhase = st.pc ? st.pc.phase : 'lobby';
    st.pc = m;
    if (m.player) {
      if (!rp.init || Math.hypot(m.player.x - rp.x, m.player.y - rp.y) > 120) { rp.x = m.player.x; rp.y = m.player.y; rp.init = true; }
    }
    if (m.phase !== 'lobby' && !ambienceOn) { ambienceOn = true; sfx('ambience', true); }
    if (m.phase === 'lobby' && ambienceOn) { ambienceOn = false; sfx('ambience', false); }
    if (prevPhase !== m.phase) updateLobby();
    $('objective').textContent = (m.phase === 'lobby' || (m.phase === 'ch0' && m.tut)) ? '' : (m.objective || '');
    syncHudKeys(m);
    syncTut(m);
    syncOverlay(m.overlay);
    syncCutscene(m.cutscene);
    syncEnd(m);
  }

  /* ------------------------------------------------------------------ toast / broadcast */
  var toastTimer = null, bcTimer = null, bcUntil = 0;
  function showToast(text) {
    var el = $('subtitle');
    el.textContent = text || '';
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2500);
  }
  function onBroadcast(m) {
    var el = $('broadcast');
    el.textContent = m.text || '';
    el.classList.add('show');
    bcUntil = performance.now() + (m.ms || 3000);
    clearTimeout(bcTimer);
    bcTimer = setTimeout(function () { el.classList.remove('show'); }, m.ms || 3000);
    sfx('broadcast', m.text);
  }


  /* ------------------------------------------------------------------ chapter 2: HUD, caught, jumpscare */
  var hudKeysLast = null, titleImgApplied = false;
  function syncHudKeys(m) {
    var el = $('hudkeys');
    var show = !!(m.scene === 'mall' && m.phase === 'ch2' && !m.cutscene);
    el.hidden = !show;
    if (!show) { hudKeysLast = null; return; }
    var have = m.keys | 0, need = m.keysNeeded != null ? m.keysNeeded : 3;
    var key = have + '/' + need;
    if (key !== hudKeysLast) {
      el.textContent = String(S('ui.hudKeys')).replace('{have}', have).replace('{need}', need);
      if (hudKeysLast !== null && have > (parseInt(hudKeysLast, 10) || 0)) {
        el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
      }
      hudKeysLast = key;
    }
  }
  /* ------------------------------------------------------------------ chapter 0: tutorial HUD */
  var tutLastStep = null, tutDotsN = 0;
  function syncTut(m) {
    var hud = $('tutHud'), hint = $('tutHint');
    var inTut = m.phase === 'ch0';
    hint.hidden = !inTut;
    var t = inTut ? m.tut : null;
    if (!t) { hud.hidden = true; tutLastStep = null; return; }
    hud.hidden = !!m.cutscene;
    var step = t.step | 0, total = t.total || 6;
    hud.setAttribute('data-step', String(step));
    $('tutN').textContent = String(S('ui.hudTut')).replace('{n}', step + 1).replace('{total}', total);
    $('tutTitle').textContent = t.title || '';
    $('tutHelp').textContent = t.help || m.objective || '';
    var dots = $('tutDots');
    if (tutDotsN !== total) {
      tutDotsN = total; dots.innerHTML = '';
      for (var i = 0; i < total; i++) dots.appendChild(document.createElement('i'));
    }
    for (var j = 0; j < dots.children.length; j++) dots.children[j].className = j < step ? 'done' : (j === step ? 'cur' : '');
    if (tutLastStep !== null && step > tutLastStep) {
      sfx('ok');
      hud.classList.remove('pulse'); void hud.offsetWidth; hud.classList.add('pulse');
    }
    tutLastStep = step;
  }

  var shake = { until: 0, start: 0, mag: 0 };
  function startShake(ms, mag) { var n = performance.now(); shake.start = n; shake.until = n + ms; shake.mag = mag; }
  function onCaught() {
    var f = $('flash');
    f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
    if (window.Sfx && typeof window.Sfx.caught === 'function') sfx('caught'); else sfx('bad');
    startShake(450, 9);
    sceneFade = Math.max(sceneFade, 0.85);
    if (st.pc) st.pc.nearby = null;
  }
  var scare = { until: 0, start: 0, ms: 0, kind: null };
  function onJumpscare(m) {
    var ms = Math.max(200, Math.min(4000, +m.ms || 900)), n = performance.now();
    scare.start = n; scare.until = n + ms; scare.ms = ms; scare.kind = m.kind || 'doll_face';
    var cv = $('scare');
    cv.width = Math.min(1600, window.innerWidth); cv.height = Math.min(900, Math.round(window.innerHeight * (cv.width / window.innerWidth)));
    cv.hidden = false;
    sfx('stinger');
    startShake(ms, 16);
  }
  function drawScareFace(c, w, h, prog, t) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    var rg = c.createRadialGradient(w / 2, h / 2, h * 0.1, w / 2, h / 2, h * 0.9);
    rg.addColorStop(0, 'rgba(120,0,0,.55)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = rg; c.fillRect(0, 0, w, h);
    var jx = (hsh(Math.floor(t * 30), 1) - 0.5) * 14, jy = (hsh(Math.floor(t * 30), 2) - 0.5) * 14;
    var zoom = 0.82 + prog * 0.36;
    c.save();
    c.translate(w / 2 + jx, h * 0.5 + jy); c.scale(zoom, zoom);
    var fh = h * 0.9, fw = fh * 0.72;
    // hair behind
    c.fillStyle = '#060506';
    c.beginPath(); c.ellipse(0, -fh * 0.02, fw * 0.66, fh * 0.56, 0, 0, 6.3); c.fill();
    c.beginPath(); c.moveTo(-fw * 0.62, 0); c.quadraticCurveTo(-fw * 0.78, fh * 0.55, -fw * 0.42, fh * 0.7);
    c.lineTo(-fw * 0.3, fh * 0.1); c.fill();
    c.beginPath(); c.moveTo(fw * 0.62, 0); c.quadraticCurveTo(fw * 0.78, fh * 0.55, fw * 0.42, fh * 0.7);
    c.lineTo(fw * 0.3, fh * 0.1); c.fill();
    // face
    var fg = c.createRadialGradient(-fw * 0.1, -fh * 0.15, fh * 0.05, 0, 0, fh * 0.55);
    fg.addColorStop(0, '#ece6d6'); fg.addColorStop(0.7, '#c9c1ad'); fg.addColorStop(1, '#8a826f');
    c.fillStyle = fg; c.beginPath(); c.ellipse(0, 0, fw * 0.5, fh * 0.5, 0, 0, 6.3); c.fill();
    // bangs
    c.fillStyle = '#060506';
    c.beginPath(); c.moveTo(-fw * 0.52, -fh * 0.05); c.quadraticCurveTo(0, -fh * 0.62, fw * 0.52, -fh * 0.05);
    c.quadraticCurveTo(fw * 0.2, -fh * 0.28, 0, -fh * 0.2); c.quadraticCurveTo(-fw * 0.2, -fh * 0.3, -fw * 0.52, -fh * 0.05); c.fill();
    // cracks
    c.strokeStyle = 'rgba(30,20,15,.7)'; c.lineWidth = 3; c.lineCap = 'round';
    c.beginPath(); c.moveTo(fw * 0.18, -fh * 0.2); c.lineTo(fw * 0.12, -fh * 0.1); c.lineTo(fw * 0.2, -fh * 0.02); c.lineTo(fw * 0.14, fh * 0.06); c.stroke();
    c.beginPath(); c.moveTo(-fw * 0.3, fh * 0.12); c.lineTo(-fw * 0.22, fh * 0.2); c.lineTo(-fw * 0.27, fh * 0.28); c.stroke();
    // cheeks
    c.fillStyle = 'rgba(180,60,60,.45)';
    c.beginPath(); c.ellipse(-fw * 0.3, fh * 0.12, fw * 0.1, fh * 0.05, 0, 0, 6.3); c.fill();
    c.beginPath(); c.ellipse(fw * 0.3, fh * 0.12, fw * 0.1, fh * 0.05, 0, 0, 6.3); c.fill();
    // eyes: huge hollow sockets, tiny glints
    [-1, 1].forEach(function (sd) {
      var ex = sd * fw * 0.2, ey = -fh * 0.03;
      c.fillStyle = '#000'; c.beginPath(); c.ellipse(ex, ey, fw * 0.13, fh * 0.1, 0, 0, 6.3); c.fill();
      c.strokeStyle = 'rgba(0,0,0,.8)'; c.lineWidth = 6;
      c.beginPath(); c.ellipse(ex, ey, fw * 0.15, fh * 0.115, 0, 0, 6.3); c.stroke();
      c.fillStyle = 'rgba(255,255,255,.9)'; c.beginPath(); c.arc(ex - fw * 0.03, ey - fh * 0.025, fh * 0.012, 0, 6.3); c.fill();
    });
    // mouth: wide stitched grin
    c.strokeStyle = '#120808'; c.lineWidth = 9;
    c.beginPath(); c.moveTo(-fw * 0.3, fh * 0.28); c.quadraticCurveTo(0, fh * 0.42, fw * 0.3, fh * 0.28); c.stroke();
    c.lineWidth = 3;
    for (var i = -6; i <= 6; i++) {
      var tx = i / 6 * fw * 0.29, ty = fh * 0.28 + (1 - Math.pow(i / 6, 2)) * fh * 0.062;
      c.beginPath(); c.moveTo(tx, ty - fh * 0.035); c.lineTo(tx + 3, ty + fh * 0.035); c.stroke();
    }
    c.restore();
    // red flicker / vignette
    var vg = c.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, h * 0.85);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.85)');
    c.fillStyle = vg; c.fillRect(0, 0, w, h);
    if (hsh(Math.floor(t * 40), 7) > 0.8) { c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(0, 0, w, h); }
  }
  function drawScare(now) {
    var cv = $('scare');
    if (!scare.until) return;
    if (now >= scare.until) { scare.until = 0; cv.hidden = true; return; }
    var c = cv.getContext('2d'), prog = (now - scare.start) / scare.ms, w = cv.width, h = cv.height;
    var im = (window.Assets && Assets.has('doll_face')) ? Assets.img('doll_face') : null;
    if (im) {
      c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
      var sc2 = Math.max(w / im.width, h / im.height) * (1 + prog * 0.12);
      var dw = im.width * sc2, dh = im.height * sc2;
      var jx = (hsh(Math.floor(now / 33), 1) - 0.5) * 12, jy = (hsh(Math.floor(now / 33), 2) - 0.5) * 12;
      try { c.drawImage(im, (w - dw) / 2 + jx, (h - dh) / 2 + jy, dw, dh); } catch (e) { drawScareFace(c, w, h, prog, now / 1000); }
    } else drawScareFace(c, w, h, prog, now / 1000);
    var left = scare.until - now;
    cv.style.opacity = left < 150 ? String(Math.max(0, left / 150)) : '1';
  }

  /* ------------------------------------------------------------------ overlays: keypad / inspect */
  var kp = { id: null, len: 4, buf: '', locked: false, cells: [], since: 0 };
  var kpBuilt = false;
  function buildKeypad() {
    if (kpBuilt) return; kpBuilt = true;
    var grid = $('kpGrid');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '<', '0', 'OK'].forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = k === '<' ? '⌫' : (k === 'OK' ? '確定' : k);
      b.setAttribute('data-k', k);
      b.addEventListener('click', function () { gesture(); sfx('click'); kpKey(k); });
      grid.appendChild(b);
    });
  }
  function kpRender(state) {
    var d = $('kpDisplay');
    d.className = 'pc-kp-display' + (state ? ' ' + state : '');
    d.innerHTML = '';
    for (var i = 0; i < kp.len; i++) {
      var c = document.createElement('div');
      c.className = 'pc-kp-cell' + (i === kp.buf.length && !state ? ' cur' : '');
      c.textContent = kp.buf[i] || '';
      d.appendChild(c);
    }
  }
  function kpKey(k) {
    if (kp.locked) return;
    if (k === '<') { kp.buf = kp.buf.slice(0, -1); }
    else if (k === 'OK') { kpSubmit(); return; }
    else if (/^[0-9]$/.test(k) && kp.buf.length < kp.len) { kp.buf += k; }
    $('kpMsg').textContent = ''; $('kpMsg').className = 'pc-kp-msg';
    kpRender();
  }
  function kpSubmit() {
    if (kp.locked || kp.buf.length !== kp.len) return;
    kp.locked = true;
    send({ t: 'submitCode', id: kp.id, code: kp.buf });
    setTimeout(function () { if (kp.locked && !kpResultSeen) { kp.locked = false; } }, 2000);
    kpResultSeen = false;
  }
  var kpResultSeen = false;
  function onCodeResult(m) {
    kpResultSeen = true;
    var msg = $('kpMsg');
    if (m.ok) {
      kp.locked = true;
      kpRender('ok'); msg.textContent = S('ui.keypadOk'); msg.className = 'pc-kp-msg ok';
      sfx('ok');
      setTimeout(function () { if (st.pc && st.pc.overlay && st.pc.overlay.type === 'keypad') send({ t: 'closeOverlay' }); }, 900);
    } else {
      kp.locked = true;
      kpRender('bad'); msg.textContent = S('ui.keypadWrong'); msg.className = 'pc-kp-msg bad';
      sfx('bad');
      setTimeout(function () { kp.buf = ''; kp.locked = false; kpRender(); msg.textContent = ''; msg.className = 'pc-kp-msg'; }, 650);
    }
  }

  function syncOverlay(ov) {
    var key = ov ? ov.type + ':' + (ov.id || ov.title || '') : null;
    var isKp = ov && ov.type === 'keypad', isIn = ov && ov.type === 'inspect';
    $('keypad').hidden = !isKp;
    $('inspect').hidden = !isIn;
    if (key !== lastOverlayKey) {
      lastOverlayKey = key;
      if (ov) sfx('click');
      if (isKp) {
        buildKeypad();
        kp.id = ov.id; kp.len = ov.len || 4; kp.buf = ''; kp.locked = false; kp.since = performance.now();
        $('kpTitle').textContent = ov.title || S('ui.keypadTitle');
        $('kpMsg').textContent = ''; $('kpMsg').className = 'pc-kp-msg';
        kpRender();
      }
      if (isIn) {
        kp.since = performance.now();
        $('inTitle').textContent = ov.title || '';
        $('inText').textContent = ov.text || '';
      }
    }
  }
  function closeOverlay() { send({ t: 'closeOverlay' }); }

  /* ------------------------------------------------------------------ cutscene */
  var cut = { id: null, lines: [], idx: 0, shown: 0, full: '', sent: false, since: 0, card: false };
  function syncCutscene(c) {
    var box = $('cutscene');
    if (!c) {
      if (cut.id !== null) { cut.id = null; box.hidden = true; box.classList.remove('titlecard'); }
      return;
    }
    if (c.id !== cut.id) {
      cut.id = c.id; cut.lines = c.lines || []; cut.idx = 0; cut.sent = false; cut.since = performance.now();
      cut.card = !!c.titleCard;
      box.hidden = false;
      box.classList.toggle('titlecard', cut.card);
      try {
        var ti = (cut.card && window.Assets && Assets.has('ui_title')) ? Assets.img('ui_title') : null;
        box.style.backgroundImage = ti ? 'linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.35)),url("' + ti.src + '")' : '';
        box.style.backgroundSize = ti ? 'cover' : ''; box.style.backgroundPosition = ti ? 'center' : '';
      } catch (e) { /* ignore */ }
      $('cutCard').hidden = !cut.card;
      if (cut.card) {
        $('cutCardTitle').textContent = c.titleCard.title || '';
        $('cutCardLine').textContent = c.titleCard.line || '';
        sfx('stinger');
        // restart css animation
        var t = $('cutCardTitle'); t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
        var l = $('cutCardLine'); l.style.animation = 'none'; void l.offsetWidth; l.style.animation = '';
      }
      cutShowLine();
    }
  }
  function cutShowLine() {
    var ln = cut.lines[cut.idx];
    $('cutBox').hidden = !ln;
    if (ln) {
      var whoName = ln.who === 'A' || ln.who === 'B' ? (S('names.' + ln.who, '') || ln.who) : (ln.who || '');
      $('cutWho').textContent = whoName;
      $('cutWho').style.display = whoName ? '' : 'none';
      cut.full = String(ln.text || ''); cut.shown = 0;
      $('cutText').textContent = '';
    }
  }
  function cutAdvance() {
    if (cut.id === null || cut.sent) return;
    if (performance.now() - cut.since < 350) return;
    var ln = cut.lines[cut.idx];
    if (ln && cut.shown < cut.full.length) { cut.shown = cut.full.length; $('cutText').textContent = cut.full; return; }
    cut.idx++;
    if (cut.idx >= cut.lines.length) {
      cut.sent = true;
      send({ t: 'cutsceneDone' });
      $('cutBox').hidden = true;
    } else { sfx('click'); cutShowLine(); }
  }

  /* ------------------------------------------------------------------ end card */
  function syncEnd(m) {
    var show = m.phase === 'end' && !m.cutscene;
    $('endcard').hidden = !show;
    if (!show) return;
    var e = m.ending || {};
    $('endTitle').textContent = e.title || S('ui.endTitle');
    $('endBody').textContent = e.body || S('ui.endBody');
    var hasDeb = !!(e.choice || e.debrief);
    $('debrief').hidden = !hasDeb;
    $('endWait').textContent = hasDeb ? '' : S('ui.endWait');
    if (hasDeb) {
      $('debTitle').textContent = S('ui.debriefTitle');
      $('debText').textContent = e.debrief || S('ui.debrief.' + (e.choice || 'none'));
    }
  }

  /* ------------------------------------------------------------------ input */
  var keys = {};
  var mouse = { x: 0, y: 0, seen: false };
  var lastSent = { mx: 9, my: 9, aim: 99, t: 0 };
  var localAim = 0;

  function gesture() {
    if (gestureDone) return; gestureDone = true;
    sfx('init');
    if (ambienceOn) sfx('ambience', true);
  }
  function overlayActive() { return !!(st.pc && (st.pc.overlay || st.pc.cutscene)); }
  function playing() { var p = phase(); return p === 'ch0' || p === 'prologue' || p === 'ch1' || p === 'ch2'; }

  function doStart(skip) {
    if (st.lobby.canStart && phase() === 'lobby') send(skip ? { t: 'start', skipTutorial: true } : { t: 'start' });
  }

  window.addEventListener('keydown', function (e) {
    gesture();
    var tg = e.target;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA')) return;
    var c = e.code;
    var pc = st.pc;
    var ov = pc && pc.overlay;
    if (phase() === 'lobby') {
      if (c === 'Enter' && !e.repeat) {
        if (document.activeElement === $('skipTutBtn')) return;   // native click handles it
        e.preventDefault(); doStart(false);
      }
      return;
    }
    if (c === 'Tab' && phase() === 'ch0') {
      e.preventDefault();
      if (!e.repeat) send({ t: 'skipTutorial' });
      return;
    }
    if (pc && pc.cutscene) {
      if ((c === 'Enter' || c === 'Space' || c === 'NumpadEnter') && !e.repeat) { e.preventDefault(); cutAdvance(); }
      return;
    }
    if (ov) {
      e.preventDefault();
      if (c === 'Escape') { if (!e.repeat) closeOverlay(); return; }
      if (ov.type === 'keypad') {
        if (e.repeat && c !== 'Backspace') return;
        var m = /^(?:Digit|Numpad)([0-9])$/.exec(c);
        if (m) { sfx('click'); kpKey(m[1]); }
        else if (c === 'Backspace') kpKey('<');
        else if (c === 'Enter' || c === 'NumpadEnter') kpSubmit();
      } else if (ov.type === 'inspect') {
        if (e.repeat) return;
        if (c === 'Enter' || c === 'NumpadEnter' || ((c === 'KeyE' || c === 'Space') && performance.now() - kp.since > 300)) closeOverlay();
      }
      return;
    }
    if (c === 'KeyE' || c === 'Space') {
      e.preventDefault();
      if (!e.repeat && pc && pc.nearby && playing()) send({ t: 'interact' });
      return;
    }
    if (c === 'ArrowUp' || c === 'ArrowDown' || c === 'ArrowLeft' || c === 'ArrowRight') e.preventDefault();
    keys[c] = true;
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { keys = {}; });
  window.addEventListener('mousedown', function () { gesture(); });
  window.addEventListener('mousemove', function (e) { mouse.x = e.clientX; mouse.y = e.clientY; mouse.seen = true; });
  window.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function readMove() {
    if (!playing() || overlayActive()) return [0, 0];
    var mx = 0, my = 0;
    if (keys.KeyA || keys.ArrowLeft) mx -= 1;
    if (keys.KeyD || keys.ArrowRight) mx += 1;
    if (keys.KeyW || keys.ArrowUp) my -= 1;
    if (keys.KeyS || keys.ArrowDown) my += 1;
    if (mx && my) { mx *= 0.7071; my *= 0.7071; }
    return [mx, my];
  }
  function computeAim() {
    if (!mouse.seen) return st.pc && st.pc.player ? st.pc.player.aim || 0 : 0;
    var r = canvas.getBoundingClientRect();
    var sx = r.left + rp.x * (r.width / W), sy = r.top + rp.y * (r.height / H);
    return Math.atan2(mouse.y - sy, mouse.x - sx);
  }
  setInterval(function () {
    if (!st.pc || !playing() || !wsOpen) return;
    var mv = readMove();
    var aim = overlayActive() ? (lastSent.aim === 99 ? 0 : lastSent.aim) : computeAim();
    var now = performance.now();
    var changed = mv[0] !== lastSent.mx || mv[1] !== lastSent.my || Math.abs(aim - lastSent.aim) > 0.01;
    if (changed || now - lastSent.t >= 250) {
      send({ t: 'input', mx: +mv[0].toFixed(3), my: +mv[1].toFixed(3), aim: +aim.toFixed(3) });
      lastSent = { mx: mv[0], my: mv[1], aim: aim, t: now };
    }
  }, 33);

  /* ------------------------------------------------------------------ UI wiring */
  $('startBtn').addEventListener('click', function () { gesture(); sfx('click'); doStart(false); });
  $('skipTutBtn').addEventListener('click', function () { gesture(); sfx('click'); doStart(true); });
  $('inClose').addEventListener('click', function () { gesture(); closeOverlay(); });
  $('cutscene').addEventListener('click', function () { gesture(); cutAdvance(); });
  $('devpanel').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-cmd]') : null;
    if (!b) return;
    var cmd = b.getAttribute('data-cmd');
    var msg = { t: 'dev', cmd: cmd };
    if (cmd === 'teleport') {
      var p = $('devXY').value.split(',').map(function (s) { return parseFloat(s); });
      if (p.length < 2 || isNaN(p[0]) || isNaN(p[1])) return;
      msg.x = p[0]; msg.y = p[1];
    }
    send(msg);
    b.blur();
  });
  ['keydown', 'keyup'].forEach(function (n) { $('devXY').addEventListener(n, function (e) { e.stopPropagation(); }); });

  /* ================================================================== RENDERING */
  var canvas = $('game');
  var ctx = canvas.getContext('2d');
  var bgc = document.createElement('canvas'), bgx = bgc.getContext('2d');
  var dkc = document.createElement('canvas'), dkx = dkc.getContext('2d');
  var pxScale = 1, cssScale = 1;
  var fontFam = '"Kaiti TC","BiauKai","DFKai-SB","Noto Serif TC","Songti TC",serif';
  try {
    var ff = getComputedStyle(document.documentElement).getPropertyValue('--font-hand');
    if (ff && ff.trim()) fontFam = ff.trim();
  } catch (e) { /* ignore */ }

  function resize() {
    var iw = window.innerWidth, ih = window.innerHeight;
    cssScale = Math.min(iw / W, ih / H);
    var dpr = window.devicePixelRatio || 1;
    var cw = Math.max(2, Math.round(W * cssScale * dpr)), ch = Math.max(2, Math.round(H * cssScale * dpr));
    canvas.style.width = (W * cssScale) + 'px';
    canvas.style.height = (H * cssScale) + 'px';
    canvas.width = cw; canvas.height = ch;
    bgc.width = dkc.width = cw; bgc.height = dkc.height = ch;
    pxScale = cw / W;
    bgDirty = true;
  }
  window.addEventListener('resize', resize);

  /* ---- seeded hash helpers (no per-frame randomness for outlines) */
  function hsh(s, i) {
    var n = (s + Math.imul(i + 1, 0x9e3779b1)) | 0;
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    n ^= n >>> 16;
    return (n >>> 0) / 4294967296;
  }
  function seedOf() {
    var s = 0x811c9dc5 | 0;
    for (var i = 0; i < arguments.length; i++) s = Math.imul(s ^ (Math.round(arguments[i] * 10) | 0), 16777619);
    return s | 0;
  }
  function strSeed(str) {
    var s = 0x811c9dc5 | 0;
    for (var i = 0; i < str.length; i++) s = Math.imul(s ^ str.charCodeAt(i), 16777619);
    return s | 0;
  }
  function roughLine(c, x1, y1, x2, y2, seed, amp) {
    var len = Math.hypot(x2 - x1, y2 - y1);
    var n = Math.max(1, Math.round(len / 22));
    c.beginPath();
    for (var i = 0; i <= n; i++) {
      var t = i / n;
      var jx = (hsh(seed, i * 2) - 0.5) * amp * 2, jy = (hsh(seed, i * 2 + 1) - 0.5) * amp * 2;
      var x = x1 + (x2 - x1) * t + jx, y = y1 + (y2 - y1) * t + jy;
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.stroke();
  }
  function roughRect(c, x, y, w, h, seed, amp, passes) {
    amp = amp == null ? 1.3 : amp; passes = passes || 2;
    for (var p = 0; p < passes; p++) {
      var s = seed + p * 977;
      var o = function (k) { return (hsh(s, 90 + k) - 0.5) * 5 + 1.5; };
      roughLine(c, x - o(0), y, x + w + o(1), y + (hsh(s, 95) - 0.5) * 2, s + 1, amp);
      roughLine(c, x + w, y - o(2), x + w + (hsh(s, 96) - 0.5) * 2, y + h + o(3), s + 2, amp);
      roughLine(c, x + w + o(4), y + h, x - o(5), y + h + (hsh(s, 97) - 0.5) * 2, s + 3, amp);
      roughLine(c, x, y + h + o(6), x + (hsh(s, 98) - 0.5) * 2, y - o(7), s + 4, amp);
    }
  }
  function rrect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }

  /* ---- grain tiles */
  function makeNoise(size, maxA, seed) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    var x = c.getContext('2d'), img = x.createImageData(size, size), d = img.data;
    for (var i = 0; i < size * size; i++) {
      var v = hsh(seed, i), g = v > 0.5 ? 255 : 0;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g;
      d[i * 4 + 3] = Math.floor(hsh(seed + 7, i) * maxA);
    }
    x.putImageData(img, 0, 0);
    return c;
  }
  var grainFloor = makeNoise(160, 26, 11);
  var grainTop = makeNoise(200, 34, 29);
  var grainPatTop = ctx.createPattern(grainTop, 'repeat');

  /* ---- static world layer */
  function drawEye(c, x, y, s, col, lw) {
    c.strokeStyle = col; c.lineWidth = lw || 2; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x - s, y); c.quadraticCurveTo(x, y - s * 0.75, x + s, y);
    c.quadraticCurveTo(x, y + s * 0.75, x - s, y); c.stroke();
    c.beginPath(); c.arc(x, y, s * 0.3, 0, Math.PI * 2); c.stroke();
    c.fillStyle = col; c.beginPath(); c.arc(x, y, s * 0.1, 0, Math.PI * 2); c.fill();
    for (var i = -2; i <= 2; i++) {
      var a = -Math.PI / 2 + i * 0.35;
      c.beginPath(); c.moveTo(x + Math.cos(a) * s * 0.85, y - Math.abs(Math.sin(a)) * s * 0.55 - s * 0.1);
      c.lineTo(x + Math.cos(a) * s * 1.1, y - s * 0.95 + Math.abs(i) * s * 0.12); c.stroke();
    }
  }

  var CAR_COLS = ['#3a3f4a', '#4a3333', '#2f3d38', '#44412f', '#38334a', '#41454a'];
  function drawCar(c, r, id) {
    var x = r[0], y = r[1], w = r[2], h = r[3], sd = strSeed(String(id));
    var col = CAR_COLS[Math.floor(hsh(sd, 1) * CAR_COLS.length)];
    c.fillStyle = 'rgba(0,0,0,.45)'; rrect(c, x + 3, y + 5, w, h, 9); c.fill();
    c.fillStyle = '#0b0b0d'; // tyres
    [[x + 12, y - 2], [x + w - 28, y - 2], [x + 12, y + h - 4], [x + w - 28, y + h - 4]].forEach(function (p) { c.fillRect(p[0], p[1], 16, 6); });
    c.fillStyle = col; rrect(c, x, y + 2, w, h - 4, 10); c.fill();
    c.fillStyle = 'rgba(255,255,255,.07)'; rrect(c, x + 3, y + 4, w - 6, 8, 5); c.fill();
    c.fillStyle = '#16181c'; rrect(c, x + 24, y + 8, w - 50, h - 16, 6); c.fill();   // cabin
    c.fillStyle = '#2b3138'; c.fillRect(x + w - 34, y + 10, 8, h - 20);               // windscreen
    c.fillStyle = '#23282e'; c.fillRect(x + 26, y + 10, 6, h - 20);
    c.fillStyle = 'rgba(220,210,150,.55)'; c.fillRect(x + w - 4, y + 7, 4, 7); c.fillRect(x + w - 4, y + h - 14, 4, 7);
    c.fillStyle = 'rgba(160,40,40,.6)'; c.fillRect(x, y + 7, 3, 7); c.fillRect(x, y + h - 14, 3, 7);
    c.strokeStyle = '#050506'; c.lineWidth = 2;
    roughRect(c, x, y + 2, w, h - 4, sd, 1.1, 2);
    c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 1;
    roughLine(c, x + 6, y + 4, x + w - 8, y + 4, sd + 5, 0.8);
    // dust
    c.fillStyle = 'rgba(120,115,100,.10)'; rrect(c, x, y + 2, w, h - 4, 10); c.fill();
  }

  function drawWall(c, r) {
    var x = r[0], y = r[1], w = r[2], h = r[3], sd = seedOf(x, y, w, h);
    var tr = st.scene && st.scene.theme === 'training';
    if (tr) {
      c.fillStyle = '#7d8999'; c.fillRect(x, y, w, h);
      c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
      c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 1;
      for (var ti = 0; ti < Math.ceil((w + h) / 12); ti++) { c.beginPath(); c.moveTo(x + ti * 12, y); c.lineTo(x + ti * 12 - h, y + h); c.stroke(); }
      c.restore();
      c.strokeStyle = '#262d37'; c.lineWidth = 2.6; roughRect(c, x, y, w, h, sd, 1.2, 2);
      c.strokeStyle = 'rgba(235,240,248,.35)'; c.lineWidth = 1.4; roughLine(c, x + 2, y + 2, x + w - 2, y + 2, sd + 11, 0.7);
      return;
    }
    c.fillStyle = (st.scene && st.scene.theme === 'mall') ? '#2a2420' : '#1b1e26'; c.fillRect(x, y, w, h);
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.strokeStyle = 'rgba(190,200,215,.06)'; c.lineWidth = 1;
    var step = 9, n = Math.ceil((w + h) / step);
    for (var i = 0; i < n; i++) {
      var o = i * step + (hsh(sd, i) - 0.5) * 3;
      c.beginPath(); c.moveTo(x + o, y); c.lineTo(x + o - h, y + h); c.stroke();
    }
    c.restore();
    c.strokeStyle = '#030304'; c.lineWidth = 2.6; roughRect(c, x, y, w, h, sd, 1.4, 2);
    c.strokeStyle = 'rgba(150,160,180,.28)'; c.lineWidth = 1.2; roughLine(c, x + 2, y + 2, x + w - 2, y + 2, sd + 11, 0.7);
  }

  function floorLobby(c) {
    var g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#323d4a'); g.addColorStop(1, '#27303b');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(170,195,220,.16)'; c.lineWidth = 1.4;
    for (var x = 0; x <= W; x += 80) roughLine(c, x, 0, x, H, seedOf(x, 1), 1.6);
    for (var y = 0; y <= H; y += 80) roughLine(c, 0, y, W, y, seedOf(2, y), 1.6);
    for (var i = 0; i < 16; i++) {
      var cx = hsh(3, i) * W, cy = hsh(4, i) * H, r = 18 + hsh(5, i) * 50;
      var rg = c.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, 'rgba(8,10,14,.28)'); rg.addColorStop(1, 'rgba(8,10,14,0)');
      c.fillStyle = rg; c.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
  function floorTraining(c) {
    var g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#d2d9df'); g.addColorStop(1, '#bfc8d0');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    // worn vinyl tiles
    var ts = 40, x, y;
    for (y = 0; y < H; y += ts) for (x = 0; x < W; x += ts) {
      var v = hsh(51, (x / ts) * 40 + y / ts);
      if (v > 0.55) { c.fillStyle = 'rgba(255,255,255,' + ((v - 0.55) * 0.18).toFixed(3) + ')'; c.fillRect(x, y, ts, ts); }
      else if (v < 0.18) { c.fillStyle = 'rgba(60,70,85,' + ((0.18 - v) * 0.35).toFixed(3) + ')'; c.fillRect(x, y, ts, ts); }
    }
    c.strokeStyle = 'rgba(70,80,95,.2)'; c.lineWidth = 1.2;
    for (x = 0; x <= W; x += ts) roughLine(c, x, 0, x, H, seedOf(x, 71), 0.8);
    for (y = 0; y <= H; y += ts) roughLine(c, 0, y, W, y, seedOf(72, y), 0.8);
    // faint scuffs / wear
    for (var i = 0; i < 14; i++) {
      var cx = hsh(53, i) * W, cy = hsh(54, i) * H, r = 20 + hsh(55, i) * 46;
      var rg = c.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, 'rgba(60,66,76,.16)'); rg.addColorStop(1, 'rgba(60,66,76,0)');
      c.fillStyle = rg; c.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
  function drawTrainingMarks(c) {
    // painted guide arrows on the floor: room A -> shutter, room B -> door
    function arrow(x1, y, x2) {
      c.strokeStyle = 'rgba(200,160,40,.55)'; c.lineWidth = 5; c.lineCap = 'round';
      roughLine(c, x1, y, x2, y, seedOf(x1, y, x2), 1.2);
      c.beginPath(); c.moveTo(x2 - 16, y - 14); c.lineTo(x2, y); c.lineTo(x2 - 16, y + 14); c.stroke();
    }
    arrow(230, 320, 400, 320);
    arrow(560, 320, 760, 320);
    // start spot
    c.strokeStyle = 'rgba(200,160,40,.5)'; c.lineWidth = 3;
    c.beginPath(); c.arc(120, 320, 26, 0, 6.3); c.stroke();
    c.beginPath(); c.arc(120, 320, 4, 0, 6.3); c.stroke();
  }
  function drawPodium(c, r) {
    var sd = seedOf(r[0], r[1], r[2], r[3]);
    c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(r[0] + 4, r[1] + 5, r[2], r[3]);
    c.fillStyle = '#8c7a62'; c.fillRect(r[0], r[1], r[2], r[3]);
    c.fillStyle = '#a08c70'; c.fillRect(r[0] + 4, r[1] + 4, r[2] - 8, r[3] - 8);
    c.strokeStyle = '#3a3226'; c.lineWidth = 2; roughRect(c, r[0], r[1], r[2], r[3], sd, 1, 2);
  }
  function drawTrainingProp(c, it) {
    var sd = seedOf(it.x, it.y);
    if (it.id === 'n_guide') {            // standing whiteboard
      c.fillStyle = 'rgba(0,0,0,.2)'; c.fillRect(it.x - 34, it.y - 18, 72, 48);
      c.fillStyle = '#6b5a45'; c.fillRect(it.x - 38, it.y - 26, 76, 50);
      c.fillStyle = '#eef0ee'; c.fillRect(it.x - 33, it.y - 21, 66, 36);
      c.strokeStyle = '#2a2218'; c.lineWidth = 2; roughRect(c, it.x - 38, it.y - 26, 76, 50, sd, 0.9, 2);
      c.strokeStyle = 'rgba(40,70,130,.7)'; c.lineWidth = 1.6;
      for (var i = 0; i < 4; i++) roughLine(c, it.x - 27, it.y - 14 + i * 8, it.x + 12 + (i % 2) * 10, it.y - 14 + i * 8, sd + i, 0.8);
      c.strokeStyle = 'rgba(190,50,40,.8)'; c.beginPath(); c.arc(it.x + 22, it.y - 12, 4, 0, 6.3); c.stroke();
    } else if (it.id === 'keypad_tut') {  // bigger wall panel
      c.fillStyle = '#2b2f38'; c.fillRect(it.x - 12, it.y - 18, 24, 36);
      c.strokeStyle = '#0a0b0d'; c.lineWidth = 2; roughRect(c, it.x - 12, it.y - 18, 24, 36, sd, 0.7, 2);
      c.fillStyle = '#7ec48a'; c.fillRect(it.x - 8, it.y - 14, 16, 6);
      c.fillStyle = 'rgba(210,215,220,.75)';
      for (var ky = 0; ky < 3; ky++) for (var kx = 0; kx < 3; kx++) c.fillRect(it.x - 8 + kx * 6, it.y - 4 + ky * 6, 4, 4);
    }
  }

  function floorCarpark(c) {
    c.fillStyle = '#34353a'; c.fillRect(0, 0, W, H);
    for (var i = 0; i < 20; i++) {
      var cx = hsh(13, i) * W, cy = hsh(14, i) * H, r = 20 + hsh(15, i) * 60;
      var rg = c.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, i % 3 === 0 ? 'rgba(5,5,8,.5)' : 'rgba(60,60,64,.2)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = rg; c.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    // faded yellow bay lines
    c.strokeStyle = 'rgba(200,175,60,.32)'; c.lineWidth = 4; c.lineCap = 'butt';
    for (var k = 0; k < 5; k++) roughLine(c, 60 + k * 200, 378, 60 + k * 200, 484, seedOf(k, 77), 1.8);
    roughLine(c, 60, 378, 860, 378, 4242, 1.6);
    c.strokeStyle = 'rgba(200,175,60,.2)'; c.lineWidth = 3;
    for (var j = 0; j < 4; j++) roughLine(c, 150 + j * 240, 150, 150 + j * 240, 260, seedOf(j, 88), 1.5);
    // arrows / cracks
    c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 1.5;
    for (var q = 0; q < 8; q++) {
      var sx = hsh(21, q) * W, sy = hsh(22, q) * H;
      c.beginPath(); c.moveTo(sx, sy);
      for (var z = 1; z < 6; z++) c.lineTo(sx + (hsh(23, q * 9 + z) - 0.3) * 40 * z / 2, sy + (hsh(24, q * 9 + z) - 0.5) * 30);
      c.stroke();
    }
    // oil stain
    var og = c.createRadialGradient(330, 520, 0, 330, 520, 60);
    og.addColorStop(0, 'rgba(0,0,0,.4)'); og.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = og; c.fillRect(260, 450, 140, 140);
  }


  function floorMall(c) {
    var ts = 48, x, y;
    for (y = 0; y < H; y += ts) for (x = 0; x < W; x += ts) {
      var odd = ((x / ts) + (y / ts)) % 2 === 0;
      var v = hsh(31, (x / ts) * 40 + y / ts) * 8;
      c.fillStyle = odd ? 'rgb(' + Math.round(74 + v) + ',' + Math.round(64 + v) + ',' + Math.round(54 + v) + ')'
                        : 'rgb(' + Math.round(58 + v) + ',' + Math.round(50 + v) + ',' + Math.round(43 + v) + ')';
      c.fillRect(x, y, ts, ts);
    }
    c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 1.2;
    for (x = 0; x <= W; x += ts) roughLine(c, x, 0, x, H, seedOf(x, 61), 0.8);
    for (y = 0; y <= H; y += ts) roughLine(c, 0, y, W, y, seedOf(62, y), 0.8);
    // grime patches and old ceiling-light reflections
    for (var i = 0; i < 22; i++) {
      var cx = hsh(33, i) * W, cy = hsh(34, i) * H, r = 24 + hsh(35, i) * 70;
      var rg = c.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, i % 4 === 0 ? 'rgba(200,190,150,.10)' : 'rgba(6,5,4,.34)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = rg; c.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    // outline of the vanished fountain
    c.strokeStyle = 'rgba(20,16,12,.55)'; c.lineWidth = 3;
    c.beginPath(); c.ellipse(480, 380, 78, 54, 0, 0, 6.3); c.stroke();
    c.strokeStyle = 'rgba(160,150,120,.12)'; c.lineWidth = 1.4;
    c.beginPath(); c.ellipse(480, 380, 70, 47, 0, 0, 6.3); c.stroke();
    // cracks
    c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 1.5;
    for (var q = 0; q < 9; q++) {
      var sx = hsh(41, q) * W, sy = hsh(42, q) * H;
      c.beginPath(); c.moveTo(sx, sy);
      for (var z = 1; z < 6; z++) c.lineTo(sx + (hsh(43, q * 9 + z) - 0.4) * 36 * z / 2, sy + (hsh(44, q * 9 + z) - 0.5) * 30);
      c.stroke();
    }
  }
  function shelf(c, x, y, w, h, seed, kind) {
    c.fillStyle = '#2b221a'; c.fillRect(x, y, w, h);
    c.strokeStyle = '#050403'; c.lineWidth = 2; roughRect(c, x, y, w, h, seed, 1, 2);
    var rows = Math.max(1, Math.floor(Math.min(w, h) / 22));
    var horiz = w >= h, n = Math.floor((horiz ? w : h) / 14);
    for (var r = 0; r < rows; r++) {
      for (var i = 0; i < n; i++) {
        if (hsh(seed + r, i) < 0.28) continue;
        var cols = ['#7a3a32', '#3d5a6a', '#8a7b3c', '#4a6a45', '#6a4a6a', '#a89878'];
        c.fillStyle = cols[Math.floor(hsh(seed + 3, r * 31 + i) * cols.length)];
        c.globalAlpha = 0.7;
        var px = horiz ? x + 4 + i * 14 : x + 3 + r * 22, py = horiz ? y + 3 + r * 22 : y + 4 + i * 14;
        if (kind === 'toy') { c.beginPath(); c.arc(px + 5, py + 8, 5, 0, 6.3); c.fill(); }
        else if (kind === 'watch') { c.beginPath(); c.arc(px + 5, py + 8, 5, 0, 6.3); c.stroke(); c.fillRect(px + 4, py, 2, 3); }
        else c.fillRect(px, py + 2, 8, 12);
        c.globalAlpha = 1;
      }
    }
  }
  function drawShop(c, d) {
    var r = d.rect, sd = seedOf(r[0], r[1], r[2], r[3]), lab = d.label || '';
    var left = r[0] < 100, right = r[0] > 600, top = r[1] < 100;
    c.fillStyle = '#231d17'; c.fillRect(r[0], r[1], r[2], r[3]);
    c.strokeStyle = 'rgba(90,70,50,.22)'; c.lineWidth = 1.2;
    for (var i = 0; i < 16; i++) roughLine(c, r[0], r[1] + i * 13, r[0] + r[2], r[1] + i * 13 + 4, sd + i, 1);
    var kind = lab === '玩具店' ? 'toy' : (lab === '錶行' ? 'watch' : 'pen');
    if (top) { // shop 3: shelves on the back wall and sides
      shelf(c, r[0] + 8, r[1] + 8, r[2] - 16, 22, sd + 1, kind);
      shelf(c, r[0] + 8, r[1] + 34, 18, r[3] - 64, sd + 2, kind);
      shelf(c, r[0] + r[2] - 26, r[1] + 34, 18, r[3] - 64, sd + 3, kind);
      c.fillStyle = '#3a2c20'; c.fillRect(r[0] + 50, r[1] + 70, r[2] - 100, 28);
      c.strokeStyle = '#050403'; c.lineWidth = 2; roughRect(c, r[0] + 50, r[1] + 70, r[2] - 100, 28, sd + 4, 1, 2);
      c.fillStyle = 'rgba(160,190,200,.12)'; c.fillRect(r[0] + 54, r[1] + 73, r[2] - 108, 8);
    } else {
      var wallX = left ? r[0] + 8 : r[0] + r[2] - 28;
      shelf(c, wallX, r[1] + 8, 20, r[3] - 16, sd + 1, kind);
      shelf(c, left ? r[0] + 34 : r[0] + 8, r[1] + 8, r[2] - 42, 20, sd + 2, kind);
      c.fillStyle = '#3a2c20'; var cxp = r[0] + r[2] / 2 - 26;
      c.fillRect(cxp, r[1] + 90, 70, 36);
      c.strokeStyle = '#050403'; c.lineWidth = 2; roughRect(c, cxp, r[1] + 90, 70, 36, sd + 4, 1, 2);
      c.fillStyle = 'rgba(160,190,200,.1)'; c.fillRect(cxp + 4, r[1] + 93, 62, 8);
    }
    // dust
    c.fillStyle = 'rgba(120,110,95,.06)'; c.fillRect(r[0], r[1], r[2], r[3]);
  }
  function drawSignboard(c, d) {
    var txt = String(d.text || ''), sd = seedOf(d.x, d.y);
    c.font = '700 14px ' + fontFam;
    var w = Math.max(40, c.measureText(txt).width + 18), h = 22, x = d.x - w / 2, y = d.y - h / 2;
    c.strokeStyle = 'rgba(0,0,0,.7)'; c.lineWidth = 1.6;
    roughLine(c, x + 6, y - 7, x + 6, y, sd + 1, 0.4); roughLine(c, x + w - 6, y - 7, x + w - 6, y, sd + 2, 0.4);
    c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(x + 3, y + 4, w, h);
    c.fillStyle = '#4b3a28'; c.fillRect(x, y, w, h);
    c.fillStyle = 'rgba(255,255,255,.06)'; c.fillRect(x + 2, y + 2, w - 4, 4);
    c.strokeStyle = '#050403'; c.lineWidth = 2.2; roughRect(c, x, y, w, h, sd + 3, 0.9, 2);
    c.fillStyle = 'rgba(225,200,140,.8)'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(txt, d.x, d.y + 1);
  }
  function drawRolldown(c, d) {
    var r = d.rect, x = r[0], y = r[1], w = r[2], h = r[3], sd = seedOf(x, y, w, h);
    c.fillStyle = '#3a3d42'; c.fillRect(x, y, w, h);
    c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 1.4;
    for (var i = 4; i < h; i += 4) roughLine(c, x, y + i, x + w, y + i, sd + i, 0.4);
    c.strokeStyle = 'rgba(200,205,215,.12)'; c.lineWidth = 1;
    for (var k = 0; k < 3; k++) roughLine(c, x + 4, y + 2 + k * 5, x + w - 4, y + 2 + k * 5, sd + 30 + k, 0.4);
    c.strokeStyle = 'rgba(150,60,40,.35)'; c.lineWidth = 2;   // rust streaks
    for (var j = 0; j < 4; j++) { var rx = x + 10 + hsh(sd, j) * (w - 20); roughLine(c, rx, y, rx + 2, y + h, sd + 50 + j, 1); }
    c.fillStyle = '#17181a'; c.fillRect(x + w / 2 - 6, y + h - 6, 12, 4);
    c.strokeStyle = '#050506'; c.lineWidth = 2.4; roughRect(c, x, y, w, h, sd + 7, 0.9, 2);
  }
  // props that give the three mall notes a body
  function drawMallProp(c, it) {
    var sd = seedOf(it.x, it.y);
    if (it.id === 'n_diary') {            // old desk
      c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(it.x - 28, it.y - 14, 60, 38);
      c.fillStyle = '#3a2d20'; c.fillRect(it.x - 30, it.y - 18, 60, 38);
      c.strokeStyle = '#050403'; c.lineWidth = 2; roughRect(c, it.x - 30, it.y - 18, 60, 38, sd, 1, 2);
    } else if (it.id === 'n_notice') {    // cork notice board
      c.fillStyle = '#6b4f33'; c.fillRect(it.x - 26, it.y - 34, 52, 44);
      c.strokeStyle = '#2a1c10'; c.lineWidth = 3; roughRect(c, it.x - 26, it.y - 34, 52, 44, sd, 1, 1);
      c.fillStyle = 'rgba(215,205,170,.75)'; c.fillRect(it.x - 18, it.y - 28, 16, 20); c.fillRect(it.x + 2, it.y - 24, 14, 18);
    } else if (it.id === 'n_ledger') {    // counter
      c.fillStyle = '#2f241a'; c.fillRect(it.x - 40, it.y - 8, 80, 28);
      c.strokeStyle = '#050403'; c.lineWidth = 2; roughRect(c, it.x - 40, it.y - 8, 80, 28, sd, 1, 2);
    }
  }

  function renderBg() {
    bgDirty = false;
    var sc = st.scene;
    bgx.setTransform(1, 0, 0, 1, 0, 0);
    bgx.clearRect(0, 0, bgc.width, bgc.height);
    if (!sc) return;
    var c = bgx;
    c.setTransform(pxScale, 0, 0, pxScale, 0, 0);
    c.lineJoin = 'round'; c.lineCap = 'round';
    var theme = sc.theme;
    var useBg = !!(window.Assets && Assets.has('bg_' + sc.id));
    if (useBg) {
      Assets.draw(c, 'bg_' + sc.id, 0, 0, W, H);
    } else {
      if (theme === 'carpark') floorCarpark(c); else if (theme === 'mall') floorMall(c); else if (theme === 'training') floorTraining(c); else floorLobby(c);
      var pat = c.createPattern(grainFloor, 'repeat');
      c.fillStyle = pat; c.fillRect(0, 0, W, H);
    }

    var decor = useBg ? [] : (sc.decor || []);
    // floor-level decor first
    decor.forEach(function (d) {
      if (d.kind === 'room' && theme === 'mall') {
        drawShop(c, d);
      } else if (d.kind === 'room' && theme === 'training') {
        var tr = d.rect, tsd = seedOf(tr[0], tr[1], tr[2], tr[3]);
        c.strokeStyle = 'rgba(200,160,40,.45)'; c.lineWidth = 3; c.setLineDash([14, 10]);
        roughRect(c, tr[0] + 10, tr[1] + 10, tr[2] - 20, tr[3] - 20, tsd, 1, 1);
        c.setLineDash([]);
        if (d.label) {
          c.font = '700 22px ' + fontFam; c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillStyle = 'rgba(30,40,55,.7)'; c.fillText(d.label, tr[0] + tr[2] / 2, tr[1] + tr[3] - 34);
        }
      } else if (d.kind === 'room') {
        var r = d.rect, sd = seedOf(r[0], r[1], r[2], r[3]);
        c.fillStyle = '#16171a'; c.fillRect(r[0], r[1], r[2], r[3]);
        c.strokeStyle = 'rgba(120,120,110,.08)'; c.lineWidth = 1;
        for (var i = 0; i < 14; i++) roughLine(c, r[0], r[1] + i * 10, r[0] + r[2], r[1] + i * 10 + 6, sd + i, 1);
        // generator unit
        c.fillStyle = '#26291f'; c.fillRect(r[0] + 56, r[1] + 44, 64, 62);
        c.strokeStyle = '#050506'; c.lineWidth = 2; roughRect(c, r[0] + 56, r[1] + 44, 64, 62, sd + 40, 1.2, 2);
        c.strokeStyle = 'rgba(160,160,130,.3)'; c.beginPath(); c.arc(r[0] + 88, r[1] + 75, 18, 0, 6.3); c.stroke();
        for (var a = 0; a < 6; a++) { c.beginPath(); c.moveTo(r[0] + 88, r[1] + 75); c.lineTo(r[0] + 88 + Math.cos(a * 1.047) * 17, r[1] + 75 + Math.sin(a * 1.047) * 17); c.stroke(); }
        if (d.label) {
          c.fillStyle = 'rgba(190,80,50,.38)'; c.font = '700 15px ' + fontFam; c.textAlign = 'center';
          c.fillText(d.label, r[0] + r[2] / 2 + 6, r[1] + 36);
        }
      } else if (d.kind === 'chalk_line') {
        var cy = d.y + d.h / 2;
        c.lineCap = 'round';
        for (var p = 0; p < 3; p++) {
          c.strokeStyle = 'rgba(225,225,214,' + (0.5 - p * 0.12) + ')'; c.lineWidth = 3.4 - p;
          roughLine(c, d.x - 2, cy + (p - 1) * 1.4, d.x + d.w + 2, cy + (p - 1) * 1.2, seedOf(d.x, d.y, p), 1.8);
        }
        c.strokeStyle = 'rgba(225,225,214,.45)'; c.lineWidth = 2;
        roughLine(c, d.x + d.w + 6, cy - 4, d.x + d.w + 22, cy + 12, seedOf(d.x, 9), 1.4);
      } else if (d.kind === 'chalk_circle') {
        var sd2 = seedOf(d.x, d.y, d.r), n = 64;
        c.lineCap = 'round';
        for (var pass = 0; pass < 2; pass++) {
          c.strokeStyle = 'rgba(222,222,210,' + (pass ? 0.3 : 0.52) + ')'; c.lineWidth = pass ? 1.6 : 3.2;
          c.beginPath();
          var pen = false;
          for (var k = 0; k <= n; k++) {
            var ang = (k / n) * Math.PI * 2 + pass * 0.05;
            var rr = d.r + (hsh(sd2 + pass * 13, k) - 0.5) * 7;
            var px = d.x + Math.cos(ang) * rr, py = d.y + Math.sin(ang) * rr * 0.98;
            if (hsh(sd2 + 5, k + pass * 100) > 0.93) { pen = false; continue; }
            if (!pen) { c.moveTo(px, py); pen = true; } else c.lineTo(px, py);
          }
          c.stroke();
        }
        drawEye(c, d.x, d.y, d.r * 0.42, 'rgba(210,205,190,.26)', 2.4);
        c.strokeStyle = 'rgba(210,205,190,.22)'; c.lineWidth = 2;
        for (var t = 0; t < 8; t++) {
          var ta = t * Math.PI / 4 + 0.2, r1 = d.r * 0.62, r2 = d.r * 0.78;
          roughLine(c, d.x + Math.cos(ta) * r1, d.y + Math.sin(ta) * r1, d.x + Math.cos(ta) * r2, d.y + Math.sin(ta) * r2, sd2 + t, 1);
        }
      }
    });

    if (!useBg && theme === 'training') {
      drawTrainingMarks(c);
      (sc.tape || []).forEach(function (tp) { if (tp.kind === 'box' && tp.rect) drawPodium(c, tp.rect); });
    }

    // walls
    if (!useBg) wallsDraw.forEach(function (w) { drawWall(c, w); });

    // wall-level decor
    decor.forEach(function (d) {
      if (d.kind === 'pillar') {
        var r = d.rect, sd = seedOf(r[0], r[1], r[2], r[3]) + 5;
        c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(r[0] + 4, r[1] + 5, r[2], r[3]);
        c.fillStyle = '#3a3c42'; c.fillRect(r[0], r[1], r[2], r[3]);
        c.fillStyle = '#4a4d54'; c.fillRect(r[0] + 4, r[1] + 4, r[2] - 8, r[3] - 8);
        c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 1.2;
        roughLine(c, r[0] + 4, r[1] + 4, r[0] + r[2] - 4, r[1] + r[3] - 4, sd, 1);
        roughLine(c, r[0] + r[2] - 4, r[1] + 4, r[0] + 4, r[1] + r[3] - 4, sd + 1, 1);
        c.strokeStyle = '#040405'; c.lineWidth = 2.6; roughRect(c, r[0], r[1], r[2], r[3], sd, 1.2, 2);
        if (st.scene.theme === 'carpark') { // hazard stripe stubs
          c.fillStyle = 'rgba(200,175,60,.35)';
          for (var s = 0; s < 4; s++) c.fillRect(r[0] + 2 + s * 10, r[1] + r[3] - 8, 5, 6);
        }
      } else if (d.kind === 'desk') {
        var rr = d.rect, ss = seedOf(rr[0], rr[1], rr[2], rr[3]) + 9;
        c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(rr[0] + 5, rr[1] + 6, rr[2], rr[3]);
        c.fillStyle = '#2a2119'; c.fillRect(rr[0], rr[1], rr[2], rr[3]);
        c.fillStyle = '#3a2e22'; c.fillRect(rr[0] + 5, rr[1] + 5, rr[2] - 10, rr[3] - 10);
        c.strokeStyle = 'rgba(0,0,0,.28)'; c.lineWidth = 1;
        for (var gI = 0; gI < 5; gI++) roughLine(c, rr[0] + 8, rr[1] + 12 + gI * 7, rr[0] + rr[2] - 8, rr[1] + 12 + gI * 7, ss + gI, 1);
        c.fillStyle = 'rgba(200,190,160,.55)'; c.fillRect(rr[0] + 150, rr[1] + 12, 26, 18);
        c.fillStyle = 'rgba(200,190,160,.4)'; c.fillRect(rr[0] + 156, rr[1] + 16, 26, 18);
        c.fillStyle = '#17181a'; c.beginPath(); c.arc(rr[0] + 40, rr[1] + 26, 10, 0, 6.3); c.fill();
        c.fillStyle = 'rgba(210,190,120,.4)'; c.beginPath(); c.arc(rr[0] + 40, rr[1] + 26, 5, 0, 6.3); c.fill();
        c.strokeStyle = '#040405'; c.lineWidth = 2.6; roughRect(c, rr[0], rr[1], rr[2], rr[3], ss, 1.3, 2);
      } else if (d.kind === 'rolldown') {
        drawRolldown(c, d);
      } else if (d.kind === 'signboard') {
        drawSignboard(c, d);
      }
    });

    // cars
    cars.forEach(function (r) {
      if (!(window.Assets && Assets.sprite(c, 'car', r[0] + r[2] / 2, r[1] + r[3] / 2))) drawCar(c, r, r[4]);
    });

    // interactable props (keypads, notes)
    (sc.interactables || []).forEach(function (it) {
      if (theme === 'mall' && !useBg) drawMallProp(c, it);
      if (theme === 'training' && !useBg && (it.id === 'n_guide' || it.id === 'keypad_tut')) { drawTrainingProp(c, it); return; }
      if (it.kind === 'keypad') {
        c.fillStyle = '#1b1d22'; c.fillRect(it.x - 8, it.y - 12, 16, 24);
        c.strokeStyle = '#050506'; c.lineWidth = 1.8; roughRect(c, it.x - 8, it.y - 12, 16, 24, seedOf(it.x, it.y), 0.6, 2);
        c.fillStyle = 'rgba(160,170,150,.55)';
        for (var ky = 0; ky < 3; ky++) for (var kx = 0; kx < 2; kx++) c.fillRect(it.x - 5 + kx * 6, it.y - 2 + ky * 4, 4, 2);
      } else if (it.kind === 'note') {
        c.save(); c.translate(it.x, it.y - 4); c.rotate(-0.15);
        c.fillStyle = 'rgba(205,195,160,.8)'; c.fillRect(-9, -7, 18, 14);
        c.strokeStyle = 'rgba(40,30,20,.55)'; c.lineWidth = 1;
        for (var ln = 0; ln < 3; ln++) { c.beginPath(); c.moveTo(-6, -3 + ln * 4); c.lineTo(6, -3 + ln * 4); c.stroke(); }
        c.restore();
      }
    });
  }

  /* ---- dynamic items */
  function drawShutter(c, r, open) {
    var x = r[0], y = r[1], w = r[2], h = r[3], sd = seedOf(x, y, w, h);
    var cl = 1 - open;
    // coil at one end
    c.fillStyle = '#2c2f35'; c.fillRect(x - 3, y - 4, w + 6, 10);
    c.strokeStyle = '#050506'; c.lineWidth = 2; roughRect(c, x - 3, y - 4, w + 6, 10, sd, 0.8, 1);
    c.fillStyle = 'rgba(255,255,255,.1)'; c.fillRect(x - 2, y - 3, w + 4, 3);
    if (cl <= 0.02) {
      c.strokeStyle = 'rgba(120,125,135,.4)'; c.lineWidth = 2;
      roughLine(c, x, y + 6, x, y + h, sd + 1, 0.6); roughLine(c, x + w, y + 6, x + w, y + h, sd + 2, 0.6);
      return;
    }
    var gh = (h - 6) * cl, gy = y + 6;
    c.fillStyle = 'rgba(30,32,38,.92)'; c.fillRect(x, gy, w, gh);
    c.save(); c.beginPath(); c.rect(x, gy, w, gh); c.clip();
    c.strokeStyle = 'rgba(150,155,165,.55)'; c.lineWidth = 1.4;
    for (var i = -h; i < h; i += 9) {
      c.beginPath(); c.moveTo(x, gy + i); c.lineTo(x + w, gy + i + w); c.stroke();
      c.beginPath(); c.moveTo(x + w, gy + i); c.lineTo(x, gy + i + w); c.stroke();
    }
    c.restore();
    c.strokeStyle = '#08080a'; c.lineWidth = 2.6; roughRect(c, x, gy, w, gh, sd + 3, 1, 2);
    c.strokeStyle = 'rgba(150,155,165,.35)'; c.lineWidth = 2;
    roughLine(c, x - 1, gy, x - 1, gy + gh, sd + 4, 0.5);
  }
  function drawDoor(c, r, open) {
    var x = r[0], y = r[1], w = r[2], h = r[3], sd = seedOf(x, y, w, h) + 21;
    var vert = h >= w, k = 1 - 0.8 * open;
    var dx = x, dy = y, dw = vert ? w * k : w, dh = vert ? h : h * k;
    if (open > 0.5) { // dark gap
      c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(x, y, w, h);
    }
    c.fillStyle = '#3b2d22'; c.fillRect(dx, dy, dw, dh);
    c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 1.2;
    if (open < 0.5) {
      if (vert) { roughLine(c, dx + 4, dy + 8, dx + 4, dy + dh - 8, sd, 0.6); roughLine(c, dx + dw - 5, dy + 8, dx + dw - 5, dy + dh - 8, sd + 1, 0.6); }
      else { roughLine(c, dx + 8, dy + 4, dx + dw - 8, dy + 4, sd, 0.6); roughLine(c, dx + 8, dy + dh - 5, dx + dw - 8, dy + dh - 5, sd + 1, 0.6); }
      c.fillStyle = '#b9a56a'; c.beginPath(); c.arc(vert ? dx + dw - 6 : dx + dw - 12, vert ? dy + dh * 0.55 : dy + dh - 7, 2.4, 0, 6.3); c.fill();
    }
    c.strokeStyle = '#050506'; c.lineWidth = 2.4; roughRect(c, dx, dy, dw, dh, sd, 0.8, 2);
  }

  function drawPlayer(c, x, y, aim, mv, t) {
    var bob = mv ? Math.sin(t * 12) * 1.2 : 0;
    if (window.Assets && Assets.has('player_b')) {
      c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.ellipse(x + 1, y + 3, 14, 11, 0, 0, 6.3); c.fill();
      if (Assets.sprite(c, 'player_b', x, y, { rot: aim })) return;
    }
    c.save(); c.translate(x, y);
    c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.ellipse(1, 3, 14, 11, 0, 0, 6.3); c.fill();
    c.rotate(aim);
    c.fillStyle = '#2d313b'; c.beginPath(); c.ellipse(-1, 0, 7, 13 + bob * 0.3, 0, 0, 6.3); c.fill();
    c.strokeStyle = '#050506'; c.lineWidth = 1.8; c.stroke();
    // arm + flashlight
    c.strokeStyle = '#2d313b'; c.lineWidth = 5; c.lineCap = 'round';
    c.beginPath(); c.moveTo(0, 8); c.lineTo(13, 6); c.stroke();
    c.fillStyle = '#d8d2b0'; c.fillRect(11, 3, 10, 6);
    c.fillStyle = '#fff6c8'; c.fillRect(19, 3.5, 3, 5);
    c.strokeStyle = '#050506'; c.lineWidth = 1.2; c.strokeRect(11, 3, 10, 6);
    // head
    c.fillStyle = '#b4a58b'; c.beginPath(); c.arc(2, 0, 7, 0, 6.3); c.fill();
    c.fillStyle = '#17171a'; c.beginPath(); c.arc(0, 0, 7.2, Math.PI * 0.45, Math.PI * 1.55); c.fill();
    c.strokeStyle = '#050506'; c.lineWidth = 1.6; c.beginPath(); c.arc(2, 0, 7, 0, 6.3); c.stroke();
    c.restore();
  }


  /* ---- dolls (chapter 2): drawn on their own layer, masked by the light so they are only seen in the cone / near B */
  var dlc = document.createElement('canvas'), dlx = dlc.getContext('2d');
  var mkc = document.createElement('canvas'), mkx = mkc.getContext('2d');
  var rd = {};   // smoothed doll positions
  var DRESS = ['#5a2a2c', '#2f4054', '#4a4630', '#3d2f4a', '#33483c'];
  function drawDollBody(c, d, x, y, tx, ty) {
    var sd = strSeed(d.id);
    if (window.Assets && Assets.has('doll')) {
      Assets.sprite(c, 'doll', x, y);
    } else {
      var dress = DRESS[Math.floor(hsh(sd, 1) * DRESS.length)];
      c.fillStyle = 'rgba(0,0,0,.5)'; c.beginPath(); c.ellipse(x, y + 2, 17, 6, 0, 0, 6.3); c.fill();
      // legs + shoes
      c.fillStyle = '#d2cbb8'; c.fillRect(x - 8, y - 4, 5, 9); c.fillRect(x + 3, y - 4, 5, 9);
      c.fillStyle = '#111'; c.fillRect(x - 10, y + 4, 8, 4); c.fillRect(x + 2, y + 4, 8, 4);
      // dress
      c.fillStyle = dress; c.beginPath();
      c.moveTo(x - 8, y - 36); c.lineTo(x + 8, y - 36); c.lineTo(x + 15, y - 2); c.lineTo(x - 15, y - 2); c.closePath(); c.fill();
      c.strokeStyle = '#050506'; c.lineWidth = 1.8; c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x - 10, y - 8); c.lineTo(x + 10, y - 8); c.stroke();
      // arms
      c.strokeStyle = '#cfc7b3'; c.lineWidth = 4; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x - 8, y - 34); c.lineTo(x - 15, y - 18); c.stroke();
      c.beginPath(); c.moveTo(x + 8, y - 34); c.lineTo(x + 15, y - 18); c.stroke();
      // head
      var hx = x, hy = y - 48;
      var hg = c.createRadialGradient(hx - 4, hy - 4, 2, hx, hy, 15);
      hg.addColorStop(0, '#efe9d8'); hg.addColorStop(1, '#b7ae98');
      c.fillStyle = '#0d0b0b'; c.beginPath(); c.arc(hx, hy - 1, 16, Math.PI * 0.95, Math.PI * 2.05); c.fill();
      c.fillRect(hx - 16, hy - 2, 5, 22); c.fillRect(hx + 11, hy - 2, 5, 22);
      c.fillStyle = hg; c.beginPath(); c.arc(hx, hy, 14, 0, 6.3); c.fill();
      c.fillStyle = '#0d0b0b'; c.beginPath(); c.moveTo(hx - 14, hy - 3); c.quadraticCurveTo(hx, hy - 20, hx + 14, hy - 3);
      c.quadraticCurveTo(hx + 4, hy - 9, hx, hy - 8); c.quadraticCurveTo(hx - 6, hy - 10, hx - 14, hy - 3); c.fill();
      c.strokeStyle = '#050506'; c.lineWidth = 1.6; c.beginPath(); c.arc(hx, hy, 14, 0, 6.3); c.stroke();
      // eyes follow B
      var ang = Math.atan2(ty - hy, tx - hx), ex = Math.cos(ang) * 1.6, ey = Math.sin(ang) * 1.2;
      [-5.5, 5.5].forEach(function (o) {
        c.fillStyle = '#f2efe4'; c.beginPath(); c.ellipse(hx + o, hy + 1, 3.6, 4.4, 0, 0, 6.3); c.fill();
        c.fillStyle = '#050506'; c.beginPath(); c.arc(hx + o + ex, hy + 1 + ey, 2.3, 0, 6.3); c.fill();
      });
      c.fillStyle = 'rgba(190,70,70,.5)'; c.beginPath(); c.arc(hx - 9, hy + 7, 3, 0, 6.3); c.fill(); c.beginPath(); c.arc(hx + 9, hy + 7, 3, 0, 6.3); c.fill();
      c.strokeStyle = '#3a1111'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(hx - 3, hy + 9); c.lineTo(hx + 3, hy + 9); c.stroke();
      if (hsh(sd, 5) > 0.5) { c.strokeStyle = 'rgba(30,20,15,.6)'; c.lineWidth = 1; c.beginPath(); c.moveTo(hx + 6, hy - 9); c.lineTo(hx + 3, hy - 3); c.lineTo(hx + 7, hy + 3); c.stroke(); }
    }
    // number tag
    var tx2 = x - 12, ty2 = y - 30;
    c.strokeStyle = 'rgba(200,190,160,.7)'; c.lineWidth = 1; c.beginPath(); c.moveTo(x - 4, y - 38); c.lineTo(x - 2, ty2); c.stroke();
    c.fillStyle = '#e8e0c4'; c.fillRect(tx2, ty2, 24, 17);
    c.strokeStyle = '#2a1c10'; c.lineWidth = 1.4; c.strokeRect(tx2, ty2, 24, 17);
    c.fillStyle = '#7a1414'; c.font = '800 15px ' + fontFam; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(String(d.n), x, ty2 + 9);
  }
  function drawDollsLit(pc, ox, oy, aim, half, R, rects, t, dt) {
    var dolls = pc.dolls || [];
    if (!dolls.length) return;
    if (dlc.width !== canvas.width || dlc.height !== canvas.height) { dlc.width = mkc.width = canvas.width; dlc.height = mkc.height = canvas.height; }
    // smooth movement
    var k = Math.min(1, dt * 9);
    dolls.forEach(function (d) {
      var r = rd[d.id];
      if (!r || Math.hypot(r.x - d.x, r.y - d.y) > 120) r = rd[d.id] = { x: d.x, y: d.y };
      r.x += (d.x - r.x) * k; r.y += (d.y - r.y) * k;
    });
    // light mask: flashlight cone + a small circle around B (~60px)
    mkx.setTransform(1, 0, 0, 1, 0, 0); mkx.globalCompositeOperation = 'source-over'; mkx.clearRect(0, 0, mkc.width, mkc.height);
    mkx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
    var tp = litPolygon(ox, oy, aim - half, aim + half, R, 0.02, rects, true);
    var g = mkx.createRadialGradient(ox, oy, 0, ox, oy, R);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.7, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    mkx.fillStyle = g; polyPath(mkx, tp); mkx.fill();
    var cr = 72, cp = litPolygon(rp.x, rp.y, 0, Math.PI * 2, cr, 0.12, rects, false);
    var g2 = mkx.createRadialGradient(rp.x, rp.y, 0, rp.x, rp.y, cr);
    g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(0.8, 'rgba(0,0,0,1)'); g2.addColorStop(1, 'rgba(0,0,0,0)');
    mkx.fillStyle = g2; polyPath(mkx, cp); mkx.fill();
    // dolls
    dlx.setTransform(1, 0, 0, 1, 0, 0); dlx.globalCompositeOperation = 'source-over'; dlx.clearRect(0, 0, dlc.width, dlc.height);
    dlx.setTransform(pxScale, 0, 0, pxScale, 0, 0); dlx.lineJoin = 'round'; dlx.lineCap = 'round';
    dolls.slice().sort(function (a, b) { return a.y - b.y; }).forEach(function (d) {
      var r = rd[d.id] || d;
      drawDollBody(dlx, d, r.x, r.y, rp.x, rp.y);
    });
    dlx.setTransform(1, 0, 0, 1, 0, 0); dlx.globalCompositeOperation = 'destination-in'; dlx.drawImage(mkc, 0, 0);
    dlx.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(dlc, 0, 0);
    ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
  }
  function drawLockIcon(c, x, y, t) {
    c.save(); c.translate(x, y);
    c.strokeStyle = '#b9a56a'; c.lineWidth = 2.4;
    c.beginPath(); c.arc(0, -3, 5, Math.PI, 0); c.stroke();
    c.fillStyle = '#7a6a3a'; c.fillRect(-7, -3, 14, 10);
    c.strokeStyle = '#050506'; c.lineWidth = 1.4; c.strokeRect(-7, -3, 14, 10);
    c.fillStyle = '#050506'; c.fillRect(-1, 0, 2, 4);
    c.restore();
  }

  /* ---- light */
  function opaqueRects() {
    var sc = st.scene, out = wallsBase.slice();
    if (!sc) return out;
    var pc = st.pc || {};
    (sc.shutters || []).forEach(function (s) { if ((anim[s.id] || 0) < 0.6) out.push(s.rect); });
    (sc.doors || []).forEach(function (d) { if ((anim[d.id] || 0) < 0.6) out.push(d.rect); });
    return out;
  }
  function rayDist(ox, oy, dx, dy, R, rects) {
    var best = R;
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i], x0 = r[0], y0 = r[1], x1 = x0 + r[2], y1 = y0 + r[3];
      if (ox > x0 && ox < x1 && oy > y0 && oy < y1) continue;
      var tmin = 0, tmax = best, t1, t2, tmp;
      if (dx !== 0) {
        t1 = (x0 - ox) / dx; t2 = (x1 - ox) / dx; if (t1 > t2) { tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
      } else if (ox < x0 || ox > x1) continue;
      if (dy !== 0) {
        t1 = (y0 - oy) / dy; t2 = (y1 - oy) / dy; if (t1 > t2) { tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1; if (t2 < tmax) tmax = t2;
      } else if (oy < y0 || oy > y1) continue;
      if (tmin <= tmax && tmin < best) best = tmin;
    }
    return best;
  }
  // returns array of points; if cone, includes the origin as first point
  function litPolygon(ox, oy, a0, a1, R, step, rects, cone) {
    var pts = [], n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / step));
    if (cone) pts.push([ox, oy]);
    for (var i = 0; i <= n; i++) {
      var a = a0 + (a1 - a0) * (i / n), dx = Math.cos(a), dy = Math.sin(a);
      var d = Math.min(R, rayDist(ox, oy, dx, dy, R, rects) + 3);
      pts.push([ox + dx * d, oy + dy * d]);
    }
    return pts;
  }
  function polyPath(c, pts) {
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
  }

  var L = { alpha: 0.9, R: 260, r0: 70 };
  var lastT = 0, grainT = 0, grainOx = 0, grainOy = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    var t = now / 1000, dt = Math.min(0.1, (now - lastT) / 1000 || 0.016); lastT = now;
    if (now < shake.until) {
      var sk = shake.mag * ((shake.until - now) / (shake.until - shake.start));
      $('stage').style.transform = 'translate(' + ((hsh(Math.floor(now / 30), 11) - 0.5) * 2 * sk).toFixed(1) + 'px,' + ((hsh(Math.floor(now / 30), 12) - 0.5) * 2 * sk).toFixed(1) + 'px)';
    } else if (shake.until) { shake.until = 0; $('stage').style.transform = ''; }
    drawScare(now);
    var pc = st.pc, sc = st.scene;
    if (bgDirty) renderBg();

    // typewriter
    if (cut.id !== null && !cut.sent && cut.lines[cut.idx] && cut.shown < cut.full.length) {
      cut.shown = Math.min(cut.full.length, cut.shown + dt * 38);
      $('cutText').textContent = cut.full.slice(0, Math.floor(cut.shown));
    }

    // animation / smoothing
    if (pc && sc) {
      (pc.shutters || []).concat(pc.doors || []).forEach(function (o) {
        var tg = o.open ? 1 : 0, cur = anim[o.id];
        if (cur == null) cur = tg;
        cur += Math.sign(tg - cur) * Math.min(Math.abs(tg - cur), dt * 2.6);
        anim[o.id] = cur;
      });
      if (pc.player) {
        var k = Math.min(1, dt * 16), pdx = pc.player.x - rp.x, pdy = pc.player.y - rp.y;
        moving = Math.hypot(pdx, pdy) > 1.5 ? 1 : 0;
        rp.x += pdx * k; rp.y += pdy * k;
      }
    }
    var lightsOn = pc ? pc.lights !== false : true;
    var tgA = lightsOn ? 0.88 : 0.96, tgR = lightsOn ? 260 : 170, tgC = lightsOn ? 70 : 46;
    var inCh0 = !!(pc && pc.phase === 'ch0');
    if (inCh0) { tgA = 0.5; tgR = 310; tgC = 90; }
    var lk = Math.min(1, dt * 3);
    L.alpha += (tgA - L.alpha) * lk; L.R += (tgR - L.R) * lk; L.r0 += (tgC - L.r0) * lk;

    // ---- compose
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (sc && pc && pc.phase !== 'lobby') {
      ctx.drawImage(bgc, 0, 0);
      ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      (sc.shutters || []).forEach(function (s) { drawShutter(ctx, s.rect, anim[s.id] || 0); });
      (sc.doors || []).forEach(function (d) { drawDoor(ctx, d.rect, anim[d.id] || 0); });
      (sc.interactables || []).forEach(function (it) {
        if (it.kind === 'lock' && it.shutter && (anim[it.shutter] || 0) < 0.5) drawLockIcon(ctx, it.x, it.y + 4, t);
      });
      if (pc.phase === 'ch0' && !overlayActive()) {
        (sc.interactables || []).forEach(function (it) {
          if (it.id !== 'n_guide' && it.id !== 'keypad_tut') return;
          var pl = 0.5 + 0.5 * Math.sin(t * 3);
          ctx.strokeStyle = 'rgba(230,190,60,' + (0.25 + pl * 0.35).toFixed(2) + ')'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(it.x, it.y, 34 + pl * 6, 0, 6.3); ctx.stroke();
        });
      }
      var aim = pc.player ? (overlayActive() || !mouse.seen ? (pc.player.aim || 0) : computeAim()) : 0;
      if (st.pc && st.pc.player && !overlayActive() && mouse.seen) aim = computeAim();
      drawPlayer(ctx, rp.x, rp.y, aim, moving, t);

      // darkness layer
      var flick = 1 + 0.02 * Math.sin(t * 13) + 0.015 * Math.sin(t * 31.7 + 1);
      if (!lightsOn) flick -= Math.max(0, Math.sin(t * 7) * Math.sin(t * 3.1)) * 0.12;
      if (now < bcUntil && hsh(Math.floor(t * 14), 3) > 0.82) flick *= 0.55;
      var R = L.R * flick, r0 = L.r0 * flick;
      var rects = opaqueRects();
      var ox = rp.x + Math.cos(aim) * 9, oy = rp.y + Math.sin(aim) * 9;
      var half = (55 / 2) * Math.PI / 180;

      dkx.setTransform(1, 0, 0, 1, 0, 0);
      dkx.globalCompositeOperation = 'source-over';
      dkx.clearRect(0, 0, dkc.width, dkc.height);
      dkx.fillStyle = 'rgba(0,0,0,' + L.alpha.toFixed(3) + ')';
      dkx.fillRect(0, 0, dkc.width, dkc.height);
      dkx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
      dkx.globalCompositeOperation = 'destination-out';
      var layers = [[1.0, 0.6], [0.72, 0.55], [0.42, 0.7]];
      layers.forEach(function (ly) {
        var hf = half * ly[0];
        var pts = litPolygon(ox, oy, aim - hf, aim + hf, R, 0.014, rects, true);
        var g = dkx.createRadialGradient(ox, oy, 0, ox, oy, R);
        g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.65, 'rgba(0,0,0,.88)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        dkx.globalAlpha = ly[1]; dkx.fillStyle = g; polyPath(dkx, pts); dkx.fill();
      });
      dkx.globalAlpha = 1;
      var cpts = litPolygon(rp.x, rp.y, 0, Math.PI * 2, r0 * 1.9, 0.09, rects, false);
      var cg = dkx.createRadialGradient(rp.x, rp.y, 0, rp.x, rp.y, r0 * 1.9);
      cg.addColorStop(0, 'rgba(0,0,0,1)'); cg.addColorStop(0.45, 'rgba(0,0,0,.7)'); cg.addColorStop(1, 'rgba(0,0,0,0)');
      dkx.fillStyle = cg; polyPath(dkx, cpts); dkx.fill();
      dkx.globalCompositeOperation = 'source-over';

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(dkc, 0, 0);
      // warm tint in the cone
      ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
      ctx.globalCompositeOperation = 'screen';
      var tp = litPolygon(ox, oy, aim - half, aim + half, R, 0.02, rects, true);
      var tg2 = ctx.createRadialGradient(ox, oy, 0, ox, oy, R);
      tg2.addColorStop(0, lightsOn ? 'rgba(255,225,150,.16)' : 'rgba(255,170,120,.12)'); tg2.addColorStop(1, 'rgba(255,225,150,0)');
      ctx.fillStyle = tg2; polyPath(ctx, tp); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';

      // dolls (only visible inside the flashlight cone / near B)
      if (sc.theme === 'mall' && pc.dolls) drawDollsLit(pc, ox, oy, aim, half, R, rects, t, dt);

      // interact prompt
      if (pc.nearby && !overlayActive() && playing()) {
        var it = interMap[pc.nearby.id];
        if (!it && pc.nearby.kind === 'doll') {
          var dd = rd[pc.nearby.id] || (pc.dolls || []).filter(function (q) { return q.id === pc.nearby.id; })[0];
          if (dd) it = { x: dd.x, y: dd.y - 30 };
        }
        if (it) {
          var pulse = 0.5 + 0.5 * Math.sin(t * 5);
          ctx.strokeStyle = 'rgba(240,225,170,' + (0.25 + pulse * 0.35) + ')'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(it.x, it.y, 9 + pulse * 3, 0, 6.3); ctx.stroke();
        }
        var txt = String(S('ui.interactPrompt')).replace('{label}', pc.nearby.label || '');
        ctx.font = '600 16px ' + fontFam; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        var tw = ctx.measureText(txt).width + 22, bx = Math.max(6, Math.min(W - tw - 6, rp.x - tw / 2)), by = Math.max(6, rp.y - 52);
        ctx.fillStyle = 'rgba(6,6,8,.82)'; rrect(ctx, bx, by, tw, 28, 5); ctx.fill();
        ctx.strokeStyle = 'rgba(220,210,170,.6)'; ctx.lineWidth = 1.4; rrect(ctx, bx, by, tw, 28, 5); ctx.stroke();
        ctx.fillStyle = '#f0e8cc'; ctx.fillText(txt, bx + tw / 2, by + 15);
      }
    }

    // vignette
    ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
    var vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, H * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, (pc && pc.phase === 'ch0') ? 'rgba(0,0,0,.4)' : 'rgba(0,0,0,.72)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

    // grain (animated)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (now - grainT > 90) { grainT = now; grainOx = Math.floor(Math.random() * 200); grainOy = Math.floor(Math.random() * 200); }
    ctx.save(); ctx.translate(grainOx, grainOy); ctx.fillStyle = grainPatTop;
    ctx.globalAlpha = 0.28; ctx.fillRect(-grainOx, -grainOy, canvas.width, canvas.height); ctx.restore();

    // scene fade-in
    if (sceneFade > 0) {
      sceneFade = Math.max(0, sceneFade - dt * 0.9);
      ctx.fillStyle = 'rgba(0,0,0,' + sceneFade.toFixed(3) + ')'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  /* ------------------------------------------------------------------ boot */
  var _dummy = $('conn'); _dummy.textContent = '連線中…';
  resize();
  applyStaticText();
  updateLobby();
  updateDevVisible();
  try {
    if (window.Assets && Assets.load) Assets.load().then(function () { bgDirty = true; titleImgApplied = false; });
  } catch (e) { /* ignore */ }
  connect();
  requestAnimationFrame(frame);

  window.__pc = {
    get state() { return { scene: st.scene, pc: st.pc, lobby: st.lobby, welcome: st.welcome, room: st.room, anim: anim, render: { x: rp.x, y: rp.y } }; },
    get ws() { return ws; },
    send: send
  };
})();
