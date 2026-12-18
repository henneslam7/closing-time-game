/* 關門時間 — phone client (A 眼, CCTV operator). Plain JS + canvas. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ strings
  var story = null;
  var BUILTIN = {
    ui: {
      phoneJoinTitle: '眼 A · 監控室', phoneConnecting: '連線中……', phoneWaitStart: '已連線，等待 PC 開始',
      phoneControls: '控制', phoneObjective: '目前任務', phoneWatchMonitor: '請看電腦畫面',
      phoneRecorded: '已記錄', phoneJoinGo: '連線', phoneRoomNotFound: '找不到這個房間，請再試一次',
      phoneUnknownNumber: '未知號碼', phoneSender: '司閘',
      phoneWatch: '監視 {n}/{max}', phoneWatchHint: '點選畫面中的公仔，即可盯住它，被盯住的公仔不會移動。最多同時盯住兩個。',
      phonePromptTitle: '請做出選擇',
      lobbyVoiceHint: '本遊戲沒有語音功能，請與隊友另外開啟語音通話，邊玩邊溝通。',
      hudTut: '教學 {n}/{total}',
      modes: { normal: '普通', night: '夜視', tape: '錄影帶' }, camOffline: '訊號中斷', devPanel: '開發面板'
    }
  };
  function lookup(obj, path) {
    var cur = obj, parts = String(path).split('.');
    for (var i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }
  function S(path, fallback) {
    if (fallback === undefined) fallback = path;
    var v = lookup(story, path);
    if (typeof v === 'string' && v) return v;
    v = lookup(BUILTIN, path);
    if (typeof v === 'string' && v) return v;
    return fallback;
  }

  // ------------------------------------------------------------------ helpers
  var $ = function (id) { return document.getElementById(id); };
  function sfx(name, a) { try { if (window.Sfx && typeof window.Sfx[name] === 'function') window.Sfx[name](a); } catch (e) {} }
  function vib(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  var qs = new URLSearchParams(location.search);
  var DEV = qs.get('dev') === '1' || qs.get('dev') === 'true';
  var room = (qs.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  // ------------------------------------------------------------------ state
  var ws = null, wsOpen = false, retryTimer = null, stopReconnect = false, pingTimer = null;
  var lobby = null, phscene = null, ph = null, welcome = null;
  var cutsceneActive = false, cutsceneTimer = null;
  var localMode = null, localModeUntil = 0;
  var enlarged = null;
  var bcCooldownUntil = 0;
  var specialSeen = {}, specialLocalChosen = null;
  var worldRects = null; // {scene:{shutters:{id:rect}, doors:{id:rect}}} — geometry only
  var subTimer = null, toastTimer = null;
  var tutLastStep = -1;
  var promptLocal = {}, promptRecTimer = null, renderedPrompt = null;

  window.__ph = {
    get state() { return { ph: ph, phscene: phscene, lobby: lobby, welcome: welcome, cutscene: cutsceneActive, room: room }; },
    get ws() { return ws; }
  };

  // ------------------------------------------------------------------ network
  function wsUrl() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; }
  function send(o) { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); } catch (e) {} }

  function connect() {
    if (!room) { showJoin(''); return; }
    clearTimeout(retryTimer);
    stopReconnect = false;
    try { if (ws) { ws.onclose = null; ws.close(); } } catch (e) {}
    try { ws = new WebSocket(wsUrl()); } catch (e) { retryTimer = setTimeout(connect, 1000); return; }
    ws.onopen = function () {
      wsOpen = true; updateConn();
      send({ t: 'hello', role: 'phone', room: room, dev: DEV });
    };
    ws.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMsg(m);
    };
    ws.onclose = function () {
      wsOpen = false; updateConn(); refreshOverlays();
      if (!stopReconnect) { clearTimeout(retryTimer); retryTimer = setTimeout(connect, 1000); }
    };
    ws.onerror = function () {};
  }
  clearInterval(pingTimer);
  pingTimer = setInterval(function () { send({ t: 'ping' }); }, 15000);

  function onMsg(m) {
    switch (m.t) {
      case 'welcome':
        welcome = m; if (m.room) { room = m.room; $('roomCode').textContent = room; }
        hideJoin(); break;
      case 'error':
        if (m.msg === 'ROOM_NOT_FOUND') {
          stopReconnect = true; clearTimeout(retryTimer);
          showJoin(S('ui.phoneRoomNotFound', '找不到這個房間，請再試一次'));
        }
        break;
      case 'lobby': lobby = m; refreshOverlays(); break;
      case 'phscene':
        phscene = m; enlarged = null; buildScene(); buildControls(true); break;
      case 'ph': onPh(m); break;
      case 'special': handleSpecialArrival(m); if (ph) { ph.special = ph.special || { id: m.id, text: m.text, choices: m.choices }; } refreshOverlays(); break;
      case 'vibrate': if (Array.isArray(m.pattern)) vib(m.pattern); break;
      case 'caught': onCaught(); break;
      case 'broadcast': showSubtitle(m.text, m.ms || 3000); vib([300, 100, 300]); break;
      case 'toast': showToast(m.text); break;
      case 'cutscene':
        cutsceneActive = !!m.active;
        clearTimeout(cutsceneTimer);
        if (cutsceneActive) cutsceneTimer = setTimeout(function () { cutsceneActive = false; refreshOverlays(); }, 65000);
        refreshOverlays(); break;
      case 'pong': break;
    }
  }

  function onPh(m) {
    var firstScene = !ph || ph.scene !== m.scene;
    ph = m;
    if (m.mode && (!localModeUntil || Date.now() > localModeUntil || m.mode === localMode)) { localMode = null; localModeUntil = 0; }
    if (firstScene) { buildControls(true); }
    $('objective').textContent = m.objective || '';
    if (m.special && !m.chosen) handleSpecialArrival(m.special);
    updateModes(); buildControls(false); updateWatchInfo(); updateTut(); refreshOverlays();
  }

  // ------------------------------------------------------------------ UI: overlays
  function showJoin(msg) {
    $('join').hidden = false; $('joinMsg').textContent = msg || ''; $('joinTitle').textContent = S('ui.phoneJoinTitle');
    $('joinHint').textContent = S('ui.lobbyVoiceHint');
    $('roomInput').value = room || '';
    setTimeout(function () { try { $('roomInput').focus(); } catch (e) {} }, 50);
  }
  function hideJoin() { $('join').hidden = true; }

  function curMode() { return localMode || (ph && ph.mode) || 'normal'; }

  function refreshOverlays() {
    var started = !!(ph && ph.phase && ph.phase !== 'lobby');
    var waiting = $('join').hidden && (!wsOpen || !started);
    $('waiting').hidden = !waiting;
    var wt = !wsOpen ? S('ui.phoneConnecting') : S('ui.phoneWaitStart', '已連線，等待 PC 開始');
    if (wsOpen && lobby && lobby.pc === false) wt += '\n(PC 未連線)';
    $('waitingText').textContent = wt; $('waitingText').style.whiteSpace = 'pre-line';
    $('waitingHint').textContent = S('ui.lobbyVoiceHint');
    $('watch').hidden = !(cutsceneActive && started);
    var sp = ph && ph.special && !ph.chosen && !specialLocalChosen;
    if (sp) renderSpecial(ph.special);
    $('special').hidden = !sp;
    var pr = ph && ph.prompt && !promptLocal[ph.prompt.id];
    if (pr) renderPrompt(ph.prompt);
    $('prompt').hidden = !pr;
    var rec = !!(ph && (ph.chosen || specialLocalChosen)) || !!promptRecTimer;
    $('recorded').hidden = !rec;
    if (rec) $('recorded').textContent = S('ui.phoneRecorded', '已記錄');
  }

  var renderedSpecial = null;
  function renderSpecial(sp) {
    var key = sp.id + '|' + sp.text;
    if (renderedSpecial === key) return;
    renderedSpecial = key;
    $('spText').textContent = sp.text || '';
    var box = $('spChoices'); box.innerHTML = '';
    (sp.choices || []).forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'pbtn'; b.textContent = c.label || c.id; b.setAttribute('data-choice', c.id);
      b.addEventListener('click', function () {
        sfx('click');
        specialLocalChosen = c.id;
        send({ t: 'choice', id: sp.id, choice: c.id });
        $('special').hidden = true;
        refreshOverlays();
      });
      box.appendChild(b);
    });
  }

  function renderPrompt(pr) {
    var key = pr.id + '|' + pr.text;
    if (renderedPrompt === key) return;
    renderedPrompt = key;
    $('prTitle').textContent = S('ui.phonePromptTitle', '請做出選擇');
    $('prText').textContent = pr.text || '';
    var box = $('prChoices'); box.innerHTML = '';
    (pr.choices || []).forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'pbtn'; b.textContent = c.label || c.id; b.setAttribute('data-choice', c.id);
      b.addEventListener('click', function () {
        sfx('click');
        promptLocal[pr.id] = c.id;
        send({ t: 'choice', id: pr.id, choice: c.id });
        $('prompt').hidden = true;
        clearTimeout(promptRecTimer);
        promptRecTimer = setTimeout(function () { promptRecTimer = null; refreshOverlays(); }, 2500);
        refreshOverlays();
      });
      box.appendChild(b);
    });
  }

  function onCaught() {
    vib([400, 100, 400]);
    if (window.Sfx && typeof window.Sfx.caught === 'function') sfx('caught'); else sfx('bad');
    var f = $('flash'); f.hidden = true; void f.offsetWidth; f.hidden = false;
    setTimeout(function () { f.hidden = true; }, 700);
  }

  // chapter 0 tutorial banner
  function updateTut() {
    var el = $('tutHud'), t = ph && ph.phase === 'ch0' && ph.tut ? ph.tut : null;
    if (!t) { el.hidden = true; el.setAttribute('data-step', ''); tutLastStep = -1; return; }
    var step = +t.step || 0, total = +t.total || 6;
    var tpl = S('ui.hudTut', '教學 {n}/{total}');
    var badge = tpl.indexOf('{total}') >= 0 ? tpl.replace('{n}', step + 1).replace('{total}', total) : tpl.replace('{n}', (step + 1) + '/' + total);
    var title = t.title || '';
    if (badge.indexOf('{title}') >= 0) { badge = badge.replace('{title}', title); title = ''; }
    $('tutBadge').textContent = badge; $('tutTitle').textContent = title;
    el.setAttribute('data-step', String(step));
    el.hidden = false;
    if (tutLastStep >= 0 && step > tutLastStep) sfx('ok');
    tutLastStep = step;
  }

  // power indicator + hint (mall only)
  function updateWatchInfo() {
    var inMall = !!(ph && ph.scene === 'mall');
    var box = $('watchInfo');
    box.hidden = !inMall;
    if (!inMall) return;
    var w = ph.watch || {}, max = w.max || 2, n = (w.ids || []).length;
    $('watchLabel').textContent = S('ui.phoneWatch', '監視 {n}/{max}').replace('{n}', n).replace('{max}', max);
    var dots = $('watchDots');
    if (dots.childNodes.length !== max) {
      dots.innerHTML = '';
      for (var i = 0; i < max; i++) { var d = document.createElement('span'); d.className = 'wi-dot'; dots.appendChild(d); }
    }
    for (var k = 0; k < max; k++) dots.childNodes[k].classList.toggle('on', k < n);
    $('watchHint').textContent = S('ui.phoneWatchHint', '點選畫面中的公仔，即可盯住它，被盯住的公仔不會移動。最多同時盯住兩個。');
  }

  function handleSpecialArrival(sp) {
    if (!sp || specialSeen[sp.id]) return;
    specialSeen[sp.id] = true;
    vib([200, 80, 200, 80, 500]);
    sfx('stinger');
    setTimeout(function () { sfx('chime'); }, 450);
  }

  function showSubtitle(text, ms) {
    var el = $('subtitle'); el.textContent = text || ''; el.hidden = !text;
    clearTimeout(subTimer); subTimer = setTimeout(function () { el.hidden = true; }, ms);
  }
  function showToast(text) {
    var el = $('toast'); el.textContent = text || ''; el.hidden = !text;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.hidden = true; }, 2500);
  }

  function updateConn() { $('conn').className = 'ph-conn' + (wsOpen ? ' ok' : ''); }

  // ------------------------------------------------------------------ modes + controls
  function updateModes() {
    var m = curMode();
    ['normal', 'night', 'tape'].forEach(function (k) {
      var b = $('mode' + k[0].toUpperCase() + k.slice(1));
      b.textContent = S('ui.modes.' + k);
      b.classList.toggle('sel', m === k);
    });
  }
  ['normal', 'night', 'tape'].forEach(function (k) {
    $('mode' + k[0].toUpperCase() + k.slice(1)).addEventListener('click', function () {
      sfx('click'); localMode = k; localModeUntil = Date.now() + 700; updateModes();
      send({ t: 'setMode', mode: k });
    });
  });

  var ctlSig = '';
  function buildControls(force) {
    var list = (ph && ph.controls) || (phscene && phscene.controls) || [];
    var sig = list.map(function (c) { return c.id + ':' + c.kind; }).join(',');
    var box = $('controls');
    if (force || sig !== ctlSig) {
      ctlSig = sig; box.innerHTML = '';
      list.forEach(function (c) {
        var b = document.createElement('button');
        b.className = 'pbtn'; b.setAttribute('data-id', c.id); b.setAttribute('data-kind', c.kind || '');
        b.innerHTML = '<span class="lbl"></span><small class="st"></small>';
        b.addEventListener('click', function () { onCtl(c, b); });
        box.appendChild(b);
      });
    }
    var now = Date.now();
    list.forEach(function (c) {
      var b = box.querySelector('[data-id="' + c.id + '"]'); if (!b) return;
      b.querySelector('.lbl').textContent = c.label || c.id;
      var st = b.querySelector('.st'), on = !!c.on;
      if (c.kind === 'shutter') { b.classList.toggle('on', on); st.textContent = on ? '已開 ▲' : '已關 ▼'; }
      else if (c.kind === 'light') { b.classList.toggle('on', on); st.textContent = on ? '亮' : '熄'; }
      else if (c.kind === 'broadcast') {
        var left = Math.ceil((bcCooldownUntil - now) / 1000);
        b.disabled = left > 0; st.textContent = left > 0 ? left + 's' : '';
      } else { b.classList.toggle('on', on); st.textContent = ''; }
    });
    $('ctlLab').textContent = S('ui.phoneControls');
    $('objLab').textContent = S('ui.phoneObjective');
  }
  function onCtl(c, b) {
    if (c.kind === 'broadcast') {
      if (Date.now() < bcCooldownUntil) return;
      bcCooldownUntil = Date.now() + 5000; b.disabled = true;
    }
    sfx('click');
    send({ t: 'ctl', id: c.id });
  }
  setInterval(function () { if (Date.now() < bcCooldownUntil + 1100) buildControls(false); }, 250);

  // ------------------------------------------------------------------ join form
  $('joinForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('roomInput').value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (v.length < 4) { $('joinMsg').textContent = '房間碼 4 個字母'; return; }
    room = v;
    try { var u = new URL(location.href); u.searchParams.set('room', room); history.replaceState(null, '', u); } catch (err) {}
    $('roomCode').textContent = room; $('joinMsg').textContent = '';
    hideJoin(); connect();
  });

  // dev
  if (DEV) {
    $('devBtn').hidden = false;
    $('devTitle').textContent = S('ui.devPanel');
    $('devBtn').addEventListener('click', function () { $('devDrawer').hidden = !$('devDrawer').hidden; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-dev]'), function (b) {
      b.addEventListener('click', function () { send({ t: 'dev', cmd: b.getAttribute('data-dev') }); });
    });
  }

  // Sfx.init on first gesture
  var inited = false;
  function initAudio() { if (inited) return; inited = true; sfx('init'); }
  document.addEventListener('pointerdown', initAudio, { passive: true });
  document.addEventListener('touchstart', initAudio, { passive: true });
  document.addEventListener('click', initAudio);

  // ------------------------------------------------------------------ CCTV rendering
  var canvas = $('cctvCanvas'), ctx = canvas.getContext('2d');
  var off = document.createElement('canvas'), octx = off.getContext('2d');
  var cssW = 0, cssH = 0, dpr = 1;
  function resize() {
    var r = $('cctv').getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cssW = Math.max(1, Math.floor(r.width)); cssH = Math.max(1, Math.floor(r.height));
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 100); });
  if (window.ResizeObserver) new ResizeObserver(resize).observe($('cctv'));

  var GAP = 3;
  function tileRects() {
    var cams = (phscene && phscene.cameras) || [];
    var out = [];
    if (enlarged != null && cams[enlarged]) { out.push({ i: enlarged, x: 0, y: 0, w: cssW, h: cssH }); return out; }
    var w = (cssW - GAP) / 2, h = (cssH - GAP) / 2;
    for (var i = 0; i < Math.min(4, cams.length); i++) {
      out.push({ i: i, x: (i % 2) * (w + GAP), y: Math.floor(i / 2) * (h + GAP), w: w, h: h });
    }
    return out;
  }
  // convert a tap in tile `tl` to world coords (same maths as drawCam)
  function camLayout(cam, w, h) {
    var r = cam.rect, sc = Math.min(w / r[2], h / r[3]), vw = r[2] * sc, vh = r[3] * sc;
    return { r: r, sc: sc, vw: vw, vh: vh, ox: (w - vw) / 2, oy: (h - vh) / 2 };
  }
  function dollAt(tl, x, y) {
    if (!ph || ph.scene !== 'mall' || !phscene.cameras) return null;
    var cam = phscene.cameras[tl.i]; if (!cam) return null;
    var L = camLayout(cam, tl.w, tl.h), lx = x - tl.x - L.ox, ly = y - tl.y - L.oy;
    if (lx < 0 || ly < 0 || lx > L.vw || ly > L.vh) return null;
    var wx = L.r[0] + lx / L.sc, wy = L.r[1] + ly / L.sc;
    // hit radius: 28 world px, but never smaller than ~20 css px (touch-friendly on small tiles)
    var rad = Math.max(28, 20 / L.sc), best = null, bd = 1e9;
    ((ph.entities) || []).forEach(function (e, i) {
      if (e.kind !== 'doll') return;
      var s = smooth['doll' + e.id], ex = s ? s.x : e.x, ey = s ? s.y : e.y;
      // doll body sits above its feet anchor: test against the body centre
      var d = Math.min(Math.hypot(ex - wx, ey - wy), Math.hypot(ex - wx, ey - 24 - wy));
      if (d <= rad && d < bd) { bd = d; best = e; }
    });
    return best;
  }
  function tutEnlarge() { if (ph && ph.phase === 'ch0') send({ t: 'tutEv', ev: 'enlarge' }); }
  canvas.addEventListener('click', function (e) {
    if (!phscene) return;
    var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    var t = tileRects();
    for (var k = 0; k < t.length; k++) {
      if (x >= t[k].x && x <= t[k].x + t[k].w && y >= t[k].y && y <= t[k].y + t[k].h) {
        var d = dollAt(t[k], x, y);
        if (d) { sfx('click'); vib(15); send({ t: 'watch', id: d.id }); return; }
        break;
      }
    }
    if (enlarged != null) { enlarged = null; sfx('click'); tutEnlarge(); return; }
    for (var k2 = 0; k2 < t.length; k2++) {
      if (x >= t[k2].x && x <= t[k2].x + t[k2].w && y >= t[k2].y && y <= t[k2].y + t[k2].h) { enlarged = t[k2].i; sfx('click'); tutEnlarge(); return; }
    }
  });

  // --- rough shapes (cached Path2D, seeded) ---
  function rng(seed) { var s = (seed >>> 0) || 1; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  var pathCache = {};
  function roughRect(x, y, w, h, j, passes) {
    var key = [x, y, w, h, j, passes].join(',');
    if (pathCache[key]) return pathCache[key];
    var p = new Path2D(), r = rng(Math.floor(x * 7 + y * 13 + w * 31 + h * 17 + 1));
    for (var k = 0; k < (passes || 2); k++) {
      var pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
      p.moveTo(x + (r() - .5) * j, y + (r() - .5) * j);
      for (var e = 0; e < 4; e++) {
        var a = pts[e], b = pts[e + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / 36));
        for (var s = 1; s <= n; s++) {
          var tt = s / n;
          p.lineTo(a[0] + (b[0] - a[0]) * tt + (r() - .5) * j, a[1] + (b[1] - a[1]) * tt + (r() - .5) * j);
        }
      }
    }
    pathCache[key] = p; return p;
  }
  function roughCircle(cx, cy, rad, j, seed) {
    var key = 'c' + [cx, cy, rad, j, seed].join(',');
    if (pathCache[key]) return pathCache[key];
    var p = new Path2D(), r = rng(seed || Math.floor(cx * 3 + cy * 5 + rad)), N = Math.max(16, Math.round(rad / 3));
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i <= N + 2; i++) {
        var a = (i / N) * Math.PI * 2 + pass * 0.4, rr = rad + (r() - .5) * j;
        var px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
        if (i === 0) p.moveTo(px, py); else p.lineTo(px, py);
      }
    }
    pathCache[key] = p; return p;
  }

  var PAL = {
    normal: { floor: '#2a323a', floor2: '#323b44', wall: '#0e1216', wallLn: '#5b6a76', ink: '#aab9c4', decor: '#3c4852', chalk: 'rgba(210,220,230,.28)', glow: '#cfe6ff', paper: '#c9cfcb', paperInk: '#1c2024', bg: '#050709', tint: 'rgba(110,150,190,.10)' },
    night: { floor: '#071509', floor2: '#0a1c0d', wall: '#020803', wallLn: '#2a8a45', ink: '#6dff9a', decor: '#0f2b16', chalk: 'rgba(110,255,150,.22)', glow: '#7dff9a', paper: '#0c2a14', paperInk: '#8dffb0', bg: '#010401', tint: 'rgba(40,255,100,.12)' },
    tape: { floor: '#3a2e1f', floor2: '#43361f', wall: '#1b140c', wallLn: '#8a6a3c', ink: '#dbb77c', decor: '#4d3b22', chalk: 'rgba(230,200,140,.2)', glow: '#e8c078', paper: '#5a4527', paperInk: '#f0d6a0', bg: '#0d0905', tint: 'rgba(190,130,60,.15)' }
  };
  var FONT_HAND = '"Kaiti TC","BiauKai","DFKai-SB","Noto Serif TC","Songti TC",serif';

  // geometry for shutters/doors (not in phscene; prefer rects from messages, fall back to world.json geometry only)
  function loadWorld() {
    return; // world.json is no longer served (holds codes/digits); rects come from phscene
    fetch('/data/world.json').then(function (r) { return r.json(); }).then(function (w) {
      worldRects = {};
      Object.keys(w.scenes || {}).forEach(function (k) {
        var s = w.scenes[k]; worldRects[k] = { shutters: {}, doors: {} };
        (s.shutters || []).forEach(function (x) { worldRects[k].shutters[x.id] = x.rect; });
        (s.doors || []).forEach(function (x) { worldRects[k].doors[x.id] = x.rect; });
      });
    }).catch(function () {});
  }
  function rectFor(kind, item) {
    if (item.rect) return item.rect;
    if (phscene && Array.isArray(phscene[kind]) ) { for (var i = 0; i < phscene[kind].length; i++) if (phscene[kind][i].id === item.id && phscene[kind][i].rect) return phscene[kind][i].rect; }
    var sc = (ph && ph.scene) || (phscene && phscene.id);
    return worldRects && worldRects[sc] && worldRects[sc][kind][item.id] || null;
  }

  function buildScene() { pathCache = {}; smooth = {}; }

  var smooth = {};
  function sm(key, x, y) {
    var s = smooth[key];
    if (!s || Math.hypot(s.x - x, s.y - y) > 160) { s = smooth[key] = { x: x, y: y }; return s; }
    s.x += (x - s.x) * 0.4; s.y += (y - s.y) * 0.4; return s;
  }

  // ---- world drawing (g = ctx, in world coords, sc = px per world unit)
  function drawWorld(g, mode, t, sc, view) {
    var P = PAL[mode] || PAL.normal;
    var W = phscene.w || 960, H = phscene.h || 640, theme = phscene.theme || phscene.id;
    var bgId = 'bg_' + (phscene.id || theme), hasBg = hasAsset(bgId);
    var carpark = theme === 'carpark', training = theme === 'training';
    if (hasBg) {
      drawBg(g, bgId, mode, W, H);
      if (carpark && hasAsset('car')) (phscene.walls || []).forEach(function (w) { if (w[2] === 100 && w[3] === 52) Assets.sprite(g, 'car', w[0] + 50, w[1] + 26); });
    } else {
    g.fillStyle = P.floor; g.fillRect(0, 0, W, H);
    g.lineWidth = 1 / sc;
    // floor texture
    g.strokeStyle = P.floor2; g.beginPath();
    var step = theme === 'lobby' ? 80 : theme === 'mall' ? 60 : training ? 40 : 120;
    for (var x = 0; x <= W; x += step) { g.moveTo(x, 0); g.lineTo(x, H); }
    for (var y = 0; y <= H; y += step) { g.moveTo(0, y); g.lineTo(W, y); }
    g.stroke();
    if (theme === 'mall') {
      g.fillStyle = P.floor2; g.globalAlpha = .45;
      for (var cx = 0; cx < W; cx += step) for (var cy = 0; cy < H; cy += step) if (((cx / step) + (cy / step)) % 2 === 0) g.fillRect(cx, cy, step, step);
      g.globalAlpha = 1;
    }
    if (training) drawTrainingFloor(g, P, mode, sc, W, H);
    if (carpark) {
      g.strokeStyle = mode === 'normal' ? 'rgba(190,170,70,.38)' : mode === 'night' ? 'rgba(80,200,110,.22)' : 'rgba(210,170,90,.3)';
      g.lineWidth = 3 / sc; g.beginPath();
      for (var bx = 90; bx <= 830; bx += 200) { g.moveTo(bx, 380); g.lineTo(bx, 470); g.moveTo(bx, 120); g.lineTo(bx, 150); }
      g.moveTo(90, 380); g.lineTo(830, 380); g.stroke();
    }
    // decor (under walls)
    var decor = phscene.decor || [];
    decor.forEach(function (d, i) { drawDecor(g, d, P, mode, sc, i); });
    // walls
    (phscene.walls || []).forEach(function (w, i) {
      if (carpark && w[2] === 100 && w[3] === 52) { drawCar(g, w, P, sc, i); return; }
      g.fillStyle = P.wall; g.fillRect(w[0], w[1], w[2], w[3]);
      g.strokeStyle = P.wallLn; g.lineWidth = 2 / sc; g.stroke(roughRect(w[0], w[1], w[2], w[3], 3, 2));
    });
    }
    // shutters & doors
    ((ph && ph.shutters) || []).forEach(function (s) { drawGate(g, rectFor('shutters', s), !!s.open, true, P, sc); });
    ((ph && ph.doors) || []).forEach(function (d) { drawGate(g, rectFor('doors', d), !!d.open, false, P, sc); });
    // entities
    var ents = (ph && ph.entities) || [];
    var order = { tape_box: 0, glyph_eye: 1, plaque: 2, glyph_digit: 3, tape_text: 3, doll: 3.5, player: 4, glyph_mark: 5, shadow: 6 };
    ents.map(function (e, i) { return [e, i]; }).sort(function (a, b) { return ((order[a[0].kind] || 0) - (order[b[0].kind] || 0)) || (a[0].kind === 'doll' ? a[0].y - b[0].y : 0); })
      .forEach(function (p) { drawEntity(g, p[0], p[1], P, mode, t, sc); });
  }

  // chapter 0 training room: pale tiled floor, safety stripes along the shutter / door gaps
  function drawTrainingFloor(g, P, mode, sc, W, H) {
    var s = (phscene && phscene.shutters) || [], d = (phscene && phscene.doors) || [];
    g.save();
    g.fillStyle = mode === 'night' ? '#0d2a14' : mode === 'tape' ? '#5a4628' : '#3d4a56'; g.fillRect(0, 0, W, H);
    g.fillStyle = mode === 'night' ? '#123a1c' : mode === 'tape' ? '#6a5430' : '#4a5966'; g.globalAlpha = .8;
    for (var cx = 0; cx < W; cx += 80) for (var cy = 0; cy < H; cy += 80) if (((cx + cy) / 80) % 2 === 0) g.fillRect(cx, cy, 80, 80);
    g.globalAlpha = .55; g.strokeStyle = mode === 'night' ? 'rgba(80,200,110,.5)' : mode === 'tape' ? 'rgba(210,170,90,.5)' : 'rgba(210,190,80,.55)';
    g.lineWidth = 5 / sc; g.setLineDash([14 / sc, 10 / sc]);
    s.concat(d).forEach(function (it) {
      var r = it.rect; if (!r) return;
      g.beginPath();
      if (r[3] >= r[2]) { g.moveTo(r[0] - 22, r[1]); g.lineTo(r[0] - 22, r[1] + r[3]); g.moveTo(r[0] + r[2] + 22, r[1]); g.lineTo(r[0] + r[2] + 22, r[1] + r[3]); }
      else { g.moveTo(r[0], r[1] - 22); g.lineTo(r[0] + r[2], r[1] - 22); g.moveTo(r[0], r[1] + r[3] + 22); g.lineTo(r[0] + r[2], r[1] + r[3] + 22); }
      g.stroke();
    });
    g.restore();
  }

  function hasAsset(id) { try { return !!(window.Assets && Assets.has && Assets.has(id)); } catch (e) { return false; } }
  // background art: world-sized image; mode colouring is done with blend ops (no ctx.filter, for old Safari)
  function drawBg(g, id, mode, W, H) {
    g.save();
    g.beginPath(); g.rect(0, 0, W, H); g.clip();
    Assets.draw(g, id, 0, 0, W, H);
    if (mode === 'night') {
      g.globalCompositeOperation = 'saturation'; g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = '#5dff86'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(0,12,2,.28)'; g.fillRect(0, 0, W, H);
    } else if (mode === 'tape') {
      g.globalCompositeOperation = 'saturation'; g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = '#e8b878'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(30,15,0,.18)'; g.fillRect(0, 0, W, H);
    } else {
      g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(8,14,22,.22)'; g.fillRect(0, 0, W, H);
    }
    g.restore();
  }

  function drawCar(g, w, P, sc, i) {
    if (hasAsset('car')) { Assets.sprite(g, 'car', w[0] + w[2] / 2, w[1] + w[3] / 2); return; }
    g.fillStyle = P.wall; g.fillRect(w[0], w[1], w[2], w[3]);
    g.strokeStyle = P.wallLn; g.lineWidth = 2 / sc; g.stroke(roughRect(w[0], w[1], w[2], w[3], 3, 2));
    g.fillStyle = P.decor; g.fillRect(w[0] + 22, w[1] + 7, 50, w[3] - 14);
    g.strokeStyle = P.wallLn; g.globalAlpha = .5; g.strokeRect(w[0] + 22, w[1] + 7, 50, w[3] - 14); g.globalAlpha = 1;
  }

  function drawDecor(g, d, P, mode, sc, i) {
    g.lineWidth = 2 / sc;
    if (d.kind === 'pillar' && d.rect) {
      var r = d.rect; g.fillStyle = P.decor; g.fillRect(r[0], r[1], r[2], r[3]);
      g.strokeStyle = P.wallLn; g.stroke(roughRect(r[0], r[1], r[2], r[3], 2.5, 2));
    } else if (d.kind === 'desk' && d.rect) {
      var q = d.rect; g.fillStyle = P.decor; g.fillRect(q[0], q[1], q[2], q[3]);
      g.strokeStyle = P.wallLn; g.stroke(roughRect(q[0], q[1], q[2], q[3], 3, 2));
      g.beginPath(); for (var x = q[0] + 30; x < q[0] + q[2]; x += 40) { g.moveTo(x, q[1] + 4); g.lineTo(x + 6, q[1] + q[3] - 4); } g.globalAlpha = .4; g.stroke(); g.globalAlpha = 1;
    } else if (d.kind === 'room' && d.rect) {
      var m = d.rect; g.strokeStyle = P.wallLn; g.setLineDash([10 / sc, 8 / sc]); g.globalAlpha = .6; g.stroke(roughRect(m[0] + 4, m[1] + 4, m[2] - 8, m[3] - 8, 2, 1)); g.setLineDash([]); g.globalAlpha = 1;
      if (d.label) { g.fillStyle = P.ink; g.globalAlpha = .55; g.font = '16px ' + FONT_HAND; g.textAlign = 'center'; g.fillText(d.label, m[0] + m[2] / 2, (phscene && phscene.theme === 'training') ? m[1] + 28 : m[1] + m[3] / 2); g.globalAlpha = 1; }
    } else if (d.kind === 'rolldown' && d.rect) {
      var rd = d.rect; g.fillStyle = P.wall; g.fillRect(rd[0], rd[1], rd[2], rd[3]);
      g.strokeStyle = P.wallLn; g.stroke(roughRect(rd[0], rd[1], rd[2], rd[3], 2, 2));
      g.globalAlpha = .55; g.lineWidth = 1.2 / sc; g.beginPath();
      for (var ry = rd[1] + 4; ry < rd[1] + rd[3] - 1; ry += 4) { g.moveTo(rd[0] + 2, ry); g.lineTo(rd[0] + rd[2] - 2, ry); }
      g.stroke(); g.globalAlpha = 1;
    } else if (d.kind === 'signboard' && d.text) {
      var fz = 15; g.font = fz + 'px ' + FONT_HAND;
      var sw = Math.max(40, g.measureText(d.text).width + 16), sh = 24, sx = d.x - sw / 2, sy = d.y - sh / 2;
      g.fillStyle = P.paper; g.globalAlpha = .85; g.fillRect(sx, sy, sw, sh); g.globalAlpha = 1;
      g.strokeStyle = P.wallLn; g.lineWidth = 2 / sc; g.stroke(roughRect(sx, sy, sw, sh, 2, 2));
      g.fillStyle = P.paperInk; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(d.text, d.x, d.y + 1);
    } else if (d.kind === 'chalk_line') {
      g.strokeStyle = P.chalk; g.lineWidth = 3 / sc; var cr = rng(7 + i);
      g.beginPath(); g.moveTo(d.x, d.y + d.h / 2);
      for (var k = 1; k <= 8; k++) g.lineTo(d.x + d.w * k / 8, d.y + d.h / 2 + (cr() - .5) * d.h);
      g.stroke();
    } else if (d.kind === 'chalk_circle') {
      g.strokeStyle = P.chalk; g.lineWidth = 3 / sc; g.stroke(roughCircle(d.x, d.y, d.r, 6, 99));
    }
  }

  function drawGate(g, rect, open, shutter, P, sc) {
    if (!rect) return;
    var x = rect[0], y = rect[1], w = rect[2], h = rect[3];
    if (open) {
      g.strokeStyle = P.wallLn; g.globalAlpha = .45; g.lineWidth = 1.5 / sc; g.setLineDash([6 / sc, 6 / sc]); g.strokeRect(x, y, w, h); g.setLineDash([]); g.globalAlpha = 1;
      return;
    }
    g.fillStyle = shutter ? '#3b3320' : '#2c2118'; if (P === PAL.night) g.fillStyle = '#0f2a16'; if (P === PAL.tape) g.fillStyle = '#4a3820';
    g.fillRect(x, y, w, h);
    g.strokeStyle = shutter ? '#d9a441' : '#b2634a'; if (P === PAL.night) g.strokeStyle = '#5fe08a'; if (P === PAL.tape) g.strokeStyle = '#d9b277';
    g.lineWidth = 2 / sc; g.strokeRect(x, y, w, h);
    g.beginPath();
    if (shutter) { for (var yy = y + 8; yy < y + h; yy += 10) { g.moveTo(x, yy); g.lineTo(x + w, yy); } }
    else { g.moveTo(x, y); g.lineTo(x + w, y + h); g.moveTo(x + w, y); g.lineTo(x, y + h); g.globalAlpha = .4; }
    g.stroke(); g.globalAlpha = 1;
  }

  function glowText(g, txt, x, y, size, color, glow, sc, bold) {
    g.save(); g.font = (bold ? 'bold ' : '') + size + 'px ' + FONT_HAND; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = glow; g.shadowBlur = 14 * sc * dpr; g.fillStyle = color;
    g.fillText(txt, x, y); g.shadowBlur = 4 * sc * dpr; g.fillText(txt, x, y); g.restore();
  }

  function eyePath(g, x, y, rx, ry) {
    g.beginPath(); g.moveTo(x - rx, y);
    g.quadraticCurveTo(x, y - ry * 1.6, x + rx, y); g.quadraticCurveTo(x, y + ry * 1.6, x - rx, y); g.closePath();
  }
  function drawEye(g, x, y, rx, col, sc, t) {
    g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = Math.max(2, rx / 7);
    g.shadowColor = col; g.shadowBlur = 12 * sc * dpr;
    eyePath(g, x, y, rx, rx * .5); g.stroke();
    var pr = rx * (.28 + .04 * Math.sin(t * 2)); g.beginPath(); g.arc(x, y, pr, 0, 6.3); g.fill();
    g.restore();
  }

  function drawEntity(g, e, idx, P, mode, t, sc) {
    switch (e.kind) {
      case 'player': {
        var p = sm('player' + idx, e.x, e.y);
        if (window.Assets && Assets.sprite(g, 'player_b', p.x, p.y)) break;
        g.save(); g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(p.x + 2, p.y + 4, 15, 11, 0, 0, 6.3); g.fill();
        g.fillStyle = mode === 'night' ? '#6dff9a' : '#d6dee4'; g.strokeStyle = '#05080a'; g.lineWidth = 2 / sc;
        g.beginPath(); g.ellipse(p.x, p.y + 2, 14, 9, 0, 0, 6.3); g.fill(); g.stroke();
        g.beginPath(); g.arc(p.x, p.y - 3, 7.5, 0, 6.3); g.fill(); g.stroke();
        g.restore(); break;
      }
      case 'plaque': {
        var x = e.x, y = e.y, w = 54, h = 72;
        g.save();
        g.fillStyle = P.paper; g.fillRect(x - w / 2, y - h / 2, w, h);
        g.strokeStyle = P.wallLn; g.lineWidth = 2.5 / sc; g.stroke(roughRect(x - w / 2, y - h / 2, w, h, 2.5, 2));
        g.fillStyle = P.paperInk; g.font = 'bold 46px ' + FONT_HAND; g.textAlign = 'center'; g.textBaseline = 'middle';
        if (mode === 'night') { g.shadowColor = '#7dff9a'; g.shadowBlur = 10 * sc * dpr; }
        g.fillText(String(e.digit), x, y - 8); g.fillText(String(e.digit), x + .8, y - 7.4);
        g.shadowBlur = 0; g.font = '16px ' + FONT_HAND; g.fillText(String(e.mark || ''), x, y + 26);
        g.restore(); break;
      }
      case 'glyph_digit': {
        glowText(g, String(e.digit), e.x, e.y, 46, '#b8ffcc', '#3f8', sc, true); break;
      }
      case 'glyph_eye': {
        var r = e.r || 40, flick = .75 + .25 * Math.sin(t * 3 + r);
        g.save(); g.globalAlpha = flick; g.strokeStyle = '#7dff9a'; g.lineWidth = 4 / sc; g.shadowColor = '#4f8'; g.shadowBlur = 16 * sc * dpr;
        g.stroke(roughCircle(e.x, e.y, r, 5, 123));
        if (r >= 30) drawEye(g, e.x, e.y, r * .5, '#7dff9a', sc, t);
        g.restore(); break;
      }
      case 'glyph_mark': {
        var m = sm('mark', e.x, e.y); drawEye(g, m.x, m.y - 2, 11, '#9bff6a', sc, t); break;
      }
      case 'shadow': {
        var s = sm('shadow', e.x, e.y), glitch = Math.random() < .35, dx = glitch ? (Math.random() * 10 - 5) : 0;
        var body = function (ox, fill, alpha) {
          g.save(); g.globalAlpha = alpha; g.fillStyle = fill; g.translate(s.x + ox, s.y);
          g.beginPath(); g.ellipse(0, -96, 9, 12, 0, 0, 6.3); g.fill();
          g.beginPath(); g.moveTo(-10, -84); g.lineTo(10, -84); g.lineTo(18, -10); g.lineTo(8, 0); g.lineTo(-8, 0); g.lineTo(-18, -10); g.closePath(); g.fill();
          g.fillRect(-30, -80 + (glitch ? 6 : 0), 10, 62); g.fillRect(20, -80, 10, 70);
          g.restore();
        };
        if (glitch) { body(dx + 5, 'rgba(255,40,70,1)', .35); body(dx - 5, 'rgba(60,230,255,1)', .3); }
        g.save(); g.shadowColor = 'rgba(255,255,255,.55)'; g.shadowBlur = 8 * sc * dpr; body(dx, '#000', 1); g.restore();
        g.fillStyle = mode === 'night' ? '#cfc' : '#ddd'; g.fillRect(s.x + dx - 5, s.y - 98, 3, 3); g.fillRect(s.x + dx + 2, s.y - 98, 3, 3);
        break;
      }
      case 'doll': drawDoll(g, e, P, mode, t, sc); break;
      case 'tape_box': {
        var rr = e.rect; if (!rr) break;
        g.save(); g.strokeStyle = P.glow; g.fillStyle = 'rgba(230,190,120,.08)'; g.lineWidth = 2.5 / sc;
        g.fillRect(rr[0], rr[1], rr[2], rr[3]); g.setLineDash([9 / sc, 5 / sc]); g.stroke(roughRect(rr[0], rr[1], rr[2], rr[3], 3, 2)); g.setLineDash([]);
        if (e.label) { g.fillStyle = P.ink; g.font = '18px ' + FONT_HAND; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(e.label, rr[0] + rr[2] / 2, rr[1] + rr[3] / 2); }
        g.restore(); break;
      }
      case 'tape_text': {
        g.save(); g.fillStyle = P.ink; g.font = '24px ' + FONT_HAND; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        g.shadowColor = P.glow; g.shadowBlur = 5 * sc * dpr; g.fillText(e.text || '', e.x, e.y); g.restore(); break;
      }
    }
  }

  function drawDoll(g, e, P, mode, t, sc) {
    var p = sm('doll' + e.id, e.x, e.y), x = p.x, y = p.y, w = !!e.watched, night = mode === 'night';
    var body = w ? (night ? '#c9ffd9' : '#f1efe2') : (night ? '#1d5a30' : '#6e655a');
    var face = w ? (night ? '#eafff0' : '#fffaf0') : (night ? '#2c7a44' : '#8f867a');
    var edge = w ? '#ffffff' : '#0a0c0e';
    g.save();
    g.fillStyle = 'rgba(0,0,0,.4)'; g.beginPath(); g.ellipse(x, y + 1, 17, 6, 0, 0, 6.3); g.fill();
    if (w) { g.shadowColor = night ? '#7dff9a' : '#cfe6ff'; g.shadowBlur = 16 * sc * dpr; }
    if (!(window.Assets && Assets.sprite(g, 'doll', x, y, { alpha: w ? 1 : .8 }))) {
      g.lineWidth = 2 / sc; g.strokeStyle = edge; g.fillStyle = body;
      // legs + body + arms
      g.fillRect(x - 9, y - 12, 7, 12); g.fillRect(x + 2, y - 12, 7, 12);
      g.beginPath(); g.moveTo(x - 11, y - 14); g.lineTo(x + 11, y - 14); g.lineTo(x + 8, y - 38); g.lineTo(x - 8, y - 38); g.closePath(); g.fill(); g.stroke();
      g.fillRect(x - 19, y - 36, 8, 20); g.fillRect(x + 11, y - 36, 8, 20);
      // head
      g.fillStyle = face; g.beginPath(); g.arc(x, y - 48, 11, 0, 6.3); g.fill(); g.stroke();
      g.shadowBlur = 0; g.fillStyle = w ? '#111' : '#0a0a0a';
      g.fillRect(x - 5, y - 51, 3, 3); g.fillRect(x + 2, y - 51, 3, 3);
    }
    g.restore();
    if (w) {
      // frozen ring + eye mark
      g.save(); g.strokeStyle = night ? '#7dff9a' : '#cfe6ff'; g.lineWidth = 3 / sc; g.shadowColor = g.strokeStyle; g.shadowBlur = 10 * sc * dpr;
      g.beginPath(); g.ellipse(x, y + 1, 27, 11, 0, 0, 6.3); g.stroke(); g.restore();
      drawEye(g, x, y - 70, 10, night ? '#7dff9a' : '#ffffff', sc, t);
    }
    // number tag
    var fz = Math.max(14, Math.min(24, 12 / sc)), tw = fz * (String(e.n).length > 1 ? 1.5 : 1.15), th = fz * 1.2, ty = y + 9 + th / 2;
    g.save(); g.fillStyle = w ? '#f5f1e0' : 'rgba(10,12,14,.82)'; g.strokeStyle = w ? '#fff' : P.wallLn; g.lineWidth = 1.5 / sc;
    g.fillRect(x - tw / 2, ty - th / 2, tw, th); g.strokeRect(x - tw / 2, ty - th / 2, tw, th);
    g.fillStyle = w ? '#111' : P.ink; g.font = 'bold ' + fz + 'px "Courier New",monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(e.n), x, ty + 1); g.restore();
  }

  // ---- per-tile OSD + effects
  var grainC = null, grainPat = null, scanPat = null;
  function makeFx() {
    grainC = document.createElement('canvas'); grainC.width = grainC.height = 128;
    var gc = grainC.getContext('2d'), id = gc.createImageData(128, 128);
    for (var i = 0; i < id.data.length; i += 4) { var v = Math.random() * 255; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 40; }
    gc.putImageData(id, 0, 0);
    var sc = document.createElement('canvas'); sc.width = 4; sc.height = 3;
    var s = sc.getContext('2d'); s.fillStyle = 'rgba(0,0,0,.28)'; s.fillRect(0, 0, 4, 1);
    scanPat = sc;
  }
  makeFx();

  var T0 = Date.now();
  function timestamp() {
    var s = Math.floor((Date.now() - T0) / 1000) + 23 * 3600 + 40 * 60, hh = Math.floor(s / 3600) % 24, mm = Math.floor(s / 60) % 60, ss = s % 60;
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
  }

  // draw one camera into g (origin top-left of tile, size w x h in css px)
  function drawCam(g, cam, w, h, mode, t, fs) {
    var P = PAL[mode] || PAL.normal, r = cam.rect;
    g.fillStyle = P.bg; g.fillRect(0, 0, w, h);
    var L = camLayout(cam, w, h), sc = L.sc, vw = L.vw, vh = L.vh, ox = L.ox, oy = L.oy;
    g.save(); g.beginPath(); g.rect(ox, oy, vw, vh); g.clip();
    g.translate(ox - r[0] * sc, oy - r[1] * sc); g.scale(sc, sc);
    g.beginPath(); g.rect(r[0], r[1], r[2], r[3]); g.clip();
    drawWorld(g, mode, t, sc, r);
    g.restore();
    // tint
    g.fillStyle = P.tint; g.fillRect(ox, oy, vw, vh);
    // grain
    g.save(); g.beginPath(); g.rect(ox, oy, vw, vh); g.clip();
    var gp = g.createPattern(grainC, 'repeat'); g.translate(Math.random() * 128, Math.random() * 128); g.fillStyle = gp; g.globalAlpha = mode === 'night' ? 1 : .8;
    g.fillRect(-128, -128, w + 256, h + 256); g.restore();
    // scanlines
    g.save(); g.beginPath(); g.rect(ox, oy, vw, vh); g.clip();
    g.fillStyle = g.createPattern(scanPat, 'repeat'); g.save(); g.scale(1 / dpr, 1 / dpr); g.fillRect(ox * dpr, oy * dpr, vw * dpr, vh * dpr); g.restore();
    // rolling band
    var by = ((t * 40) % (vh + 60)) - 30; g.fillStyle = 'rgba(255,255,255,.035)'; g.fillRect(ox, oy + by, vw, 22);
    // vignette
    var gr = g.createRadialGradient(w / 2, h / 2, Math.min(vw, vh) * .25, w / 2, h / 2, Math.max(vw, vh) * .72);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.72)');
    g.fillStyle = gr; g.fillRect(ox, oy, vw, vh);
    // tape glitch lines
    if (mode === 'tape') {
      g.fillStyle = 'rgba(255,240,210,.22)';
      for (var i = 0; i < 3; i++) { var gy = oy + ((t * 70 + i * 97) % vh); g.fillRect(ox, gy, vw, 1.5); }
      if (Math.random() < .08) { g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(ox, oy + Math.random() * vh, vw, 3 + Math.random() * 6); }
    }
    g.restore();
    // OSD
    var fz = Math.max(10, Math.min(15, w / 22));
    g.font = 'bold ' + fz + 'px "Courier New",monospace'; g.textBaseline = 'top';
    g.fillStyle = P.ink; g.shadowColor = '#000'; g.shadowBlur = 3;
    g.textAlign = 'left'; g.fillText(cam.label || cam.id, 6, 5);
    if (Math.floor(t * 1.2) % 2 === 0) { g.fillStyle = '#ff3b30'; g.textAlign = 'right'; g.fillText('REC ●', w - 6, 5); }
    g.fillStyle = P.ink; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(timestamp(), 6, h - 5);
    g.textAlign = 'right'; g.fillText(mode === 'night' ? 'NV' : mode === 'tape' ? 'VHS' : '', w - 6, h - 5);
    g.shadowBlur = 0;
    if (!phscene || !ph) { g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = P.ink; g.fillText(S('ui.camOffline'), w / 2, h / 2); }
  }

  var lastFrame = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (document.hidden || ts - lastFrame < 30) return;
    lastFrame = ts;
    if (!cssW) resize();
    var t = ts / 1000, mode = curMode();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cssW, cssH);
    if (!phscene) return;
    var tiles = tileRects();
    for (var i = 0; i < tiles.length; i++) {
      var tl = tiles[i], cam = phscene.cameras[tl.i];
      ctx.save(); ctx.beginPath(); ctx.rect(tl.x, tl.y, tl.w, tl.h); ctx.clip();
      if (mode === 'tape') {
        var ow = Math.ceil(tl.w * dpr), oh = Math.ceil(tl.h * dpr);
        if (off.width !== ow || off.height !== oh) { off.width = ow; off.height = oh; }
        octx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawCam(octx, cam, tl.w, tl.h, mode, t, true);
        var strip = 6;
        for (var y = 0; y < tl.h; y += strip) {
          var jit = Math.sin(t * 2.2 + y * .045) * 2.2 + (Math.sin(t * .7 + y * .01) > .97 ? 4 : 0) + (y > tl.h * .9 ? Math.sin(t * 20 + y) * 5 : 0);
          ctx.drawImage(off, 0, y * dpr, ow, Math.min(strip, tl.h - y) * dpr, tl.x + jit, tl.y + y, tl.w, Math.min(strip, tl.h - y));
        }
      } else {
        ctx.translate(tl.x, tl.y);
        drawCam(ctx, cam, tl.w, tl.h, mode, t, false);
      }
      ctx.restore();
      // night/normal subtle border
      ctx.strokeStyle = '#1a2026'; ctx.lineWidth = 1; ctx.strokeRect(tl.x + .5, tl.y + .5, tl.w - 1, tl.h - 1);
    }
  }

  // ------------------------------------------------------------------ boot
  fetch('/data/story.json').then(function (r) { return r.json(); }).then(function (j) {
    story = j; updateModes(); buildControls(false); refreshOverlays();
    $('joinTitle').textContent = S('ui.phoneJoinTitle'); $('devTitle').textContent = S('ui.devPanel'); $('joinHint').textContent = S('ui.lobbyVoiceHint');
    $('watchText').textContent = S('ui.phoneWatchMonitor');
  }).catch(function () {});
  loadWorld();
  try { if (window.Assets) Assets.load(); } catch (e) {}
  $('roomCode').textContent = room || '----';
  $('watchText').textContent = S('ui.phoneWatchMonitor');
  $('joinTitle').textContent = S('ui.phoneJoinTitle');
  updateModes(); updateConn(); refreshOverlays();
  resize(); requestAnimationFrame(frame);
  if (room) connect(); else showJoin('');
})();
