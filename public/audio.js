/* 關門時間 — fully synthesized WebAudio. window.Sfx. Everything guarded; silent if unsupported. */
(function () {
  'use strict';
  var AC = null;
  try { AC = window.AudioContext || window.webkitAudioContext || null; } catch (e) { AC = null; }

  var ctx = null, master = null;
  var ambOn = false, ambNodes = [], ambTimer = null;
  var noiseBuf = null;

  function ensure() {
    try {
      if (!AC) return false;
      if (!ctx) {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.22;
        var comp = ctx.createDynamicsCompressor();
        master.connect(comp);
        comp.connect(ctx.destination);
      }
      if (ctx.state === 'suspended' && ctx.resume) { var p = ctx.resume(); if (p && p.catch) p.catch(function () {}); }
      return true;
    } catch (e) { return false; }
  }

  function getNoise() {
    if (noiseBuf) return noiseBuf;
    var len = ctx.sampleRate * 2;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  function noiseSrc() {
    var s = ctx.createBufferSource();
    s.buffer = getNoise();
    s.loop = true;
    return s;
  }

  // simple enveloped oscillator
  function tone(type, freq, t0, dur, peak, dest, freqEnd) {
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.02, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest || master);
    o.start(t0); o.stop(t0 + dur + 0.05);
    return o;
  }

  function noiseBurst(t0, dur, peak, filterType, freq, q, dest) {
    var s = noiseSrc();
    var f = ctx.createBiquadFilter();
    var g = ctx.createGain();
    f.type = filterType; f.frequency.value = freq; f.Q.value = q || 1;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.01, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(dest || master);
    s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  }

  function safe(fn) {
    return function () {
      try { if (!ensure()) return; return fn.apply(null, arguments); } catch (e) { /* silent */ }
    };
  }

  var Sfx = {};

  Sfx.init = function () { try { ensure(); } catch (e) {} };

  Sfx.click = safe(function () {
    var t = ctx.currentTime;
    tone('square', 900, t, 0.04, 0.12, master, 400);
    noiseBurst(t, 0.03, 0.08, 'highpass', 2500, 1);
  });

  Sfx.chime = safe(function () {
    var t = ctx.currentTime;
    tone('sine', 880, t, 1.0, 0.18);
    tone('sine', 1320, t, 0.8, 0.07);
  });

  Sfx.ok = safe(function () {
    var t = ctx.currentTime;
    tone('triangle', 523.25, t, 0.18, 0.18);
    tone('triangle', 783.99, t + 0.12, 0.35, 0.18);
  });

  Sfx.bad = safe(function () {
    var t = ctx.currentTime;
    tone('sawtooth', 160, t, 0.32, 0.14, master, 90);
    tone('square', 150, t + 0.02, 0.3, 0.07, master, 80);
  });

  Sfx.stinger = safe(function () {
    // brief jump-scare hit, capped well under 0.5 overall
    var t = ctx.currentTime;
    var g = ctx.createGain();
    g.gain.value = 1.6; // master 0.22 * 1.6 * per-voice peaks => <= ~0.45
    g.connect(master);
    tone('sawtooth', 70, t, 0.6, 0.55, g, 38);
    tone('square', 233, t, 0.35, 0.18, g, 110);
    tone('sawtooth', 2100, t, 0.25, 0.1, g, 700);
    noiseBurst(t, 0.45, 0.6, 'lowpass', 1800, 0.7, g);
  });

  // B is caught by a doll: harsh low hit + rising shriek-like noise, under 1.2 s
  Sfx.caught = safe(function () {
    var t = ctx.currentTime;
    var g = ctx.createGain();
    g.gain.value = 1.3;
    g.connect(master);
    tone('sawtooth', 62, t, 0.55, 0.5, g, 34);
    tone('square', 124, t, 0.3, 0.16, g, 60);
    noiseBurst(t, 0.25, 0.5, 'lowpass', 900, 0.8, g);
    // rising shriek: two detuned saws sweeping up, plus bandpassed noise sweeping up
    tone('sawtooth', 520, t + 0.08, 0.95, 0.12, g, 2600);
    tone('sawtooth', 548, t + 0.08, 0.95, 0.09, g, 2750);
    var s = noiseSrc();
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 5;
    bp.frequency.setValueAtTime(900, t + 0.05);
    bp.frequency.exponentialRampToValueAtTime(4200, t + 1.0);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t + 0.05);
    ng.gain.exponentialRampToValueAtTime(0.22, t + 0.4);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
    s.connect(bp); bp.connect(ng); ng.connect(g);
    s.start(t + 0.05, Math.random()); s.stop(t + 1.1);
  });

  // soft wood/plastic creak
  Sfx.creak = safe(function () {
    var t = ctx.currentTime;
    var o = ctx.createOscillator(); o.type = 'sawtooth';
    var f0 = 150 + Math.random() * 70;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * 1.5, t + 0.18);
    o.frequency.linearRampToValueAtTime(f0 * 0.8, t + 0.5);
    var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700 + Math.random() * 400; bp.Q.value = 7;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    o.connect(bp); bp.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.6);
    noiseBurst(t + 0.05, 0.3, 0.02, 'bandpass', 1500, 3);
  });

  // tiny tick when A starts watching a doll
  Sfx.freeze = safe(function () {
    var t = ctx.currentTime;
    tone('square', 1500, t, 0.03, 0.07, master, 700);
    noiseBurst(t, 0.02, 0.05, 'highpass', 3500, 1);
    tone('sine', 420, t + 0.035, 0.07, 0.05, master, 300);
  });

  var utter = null;
  function speak(text) {
    try {
      if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
      try { speechSynthesis.cancel(); } catch (e) {}
      var u = new SpeechSynthesisUtterance(String(text || ''));
      u.lang = 'zh-HK';
      u.rate = 0.8;
      u.pitch = 0.6;
      u.volume = 0.8;
      var vs = [];
      try { vs = speechSynthesis.getVoices() || []; } catch (e) {}
      var pick = null, i;
      for (i = 0; i < vs.length && !pick; i++) if (/zh[-_]HK|yue/i.test(vs[i].lang + ' ' + vs[i].name)) pick = vs[i];
      for (i = 0; i < vs.length && !pick; i++) if (/zh[-_]TW/i.test(vs[i].lang)) pick = vs[i];
      if (pick) { u.voice = pick; u.lang = pick.lang || 'zh-HK'; }
      utter = u;
      speechSynthesis.speak(u);
    } catch (e) { /* never throw */ }
  }

  Sfx.broadcast = function (text) {
    try {
      if (ensure()) {
        var t = ctx.currentTime;
        var bus = ctx.createGain();
        bus.gain.value = 0.9;
        bus.connect(master);
        // low announcement drone
        var d1 = tone('sawtooth', 55, t, 2.6, 0.12, bus);
        var d2 = tone('sawtooth', 55.8, t, 2.6, 0.1, bus); // detuned
        // two descending chime notes
        tone('sine', 987.77, t + 0.1, 1.1, 0.2, bus);
        tone('sine', 783.99, t + 0.75, 1.5, 0.2, bus);
        tone('sine', 1975.5, t + 0.1, 0.6, 0.04, bus);
        tone('sine', 1567.98, t + 0.75, 0.8, 0.04, bus);
        // tremolo intercom hiss
        var s = noiseSrc();
        var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.8;
        var trem = ctx.createGain(); trem.gain.value = 0.5;
        var lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 11.3;
        var lg = ctx.createGain(); lg.gain.value = 0.45;
        lfo.connect(lg); lg.connect(trem.gain);
        var hg = ctx.createGain();
        hg.gain.setValueAtTime(0.0001, t);
        hg.gain.exponentialRampToValueAtTime(0.05, t + 0.15);
        hg.gain.setValueAtTime(0.05, t + 2.2);
        hg.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
        s.connect(bp); bp.connect(trem); trem.connect(hg); hg.connect(bus);
        s.start(t, Math.random()); s.stop(t + 2.9);
        lfo.start(t); lfo.stop(t + 2.9);
      }
    } catch (e) { /* silent */ }
    speak(text);
  };

  // ---- ambience ----
  function scheduleCreak() {
    if (!ambOn) return;
    var wait = 6000 + Math.random() * 14000;
    ambTimer = setTimeout(function () {
      ambTimer = null;
      try {
        if (ambOn && ctx) {
          var t = ctx.currentTime;
          if (Math.random() < 0.5) {
            // creak: slow wavering saw through bandpass
            var o = ctx.createOscillator(); o.type = 'sawtooth';
            var f0 = 120 + Math.random() * 90;
            o.frequency.setValueAtTime(f0, t);
            o.frequency.linearRampToValueAtTime(f0 * (0.6 + Math.random() * 0.9), t + 1.2);
            var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 600 + Math.random() * 500; bp.Q.value = 6;
            var g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(0.05, t + 0.3);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
            o.connect(bp); bp.connect(g); g.connect(master);
            o.start(t); o.stop(t + 1.4);
          } else {
            // drip
            var fr = 1100 + Math.random() * 700;
            tone('sine', fr, t, 0.18, 0.07, master, fr * 0.45);
            tone('sine', fr * 0.8, t + 0.35, 0.14, 0.03, master, fr * 0.35);
          }
        }
      } catch (e) {}
      scheduleCreak();
    }, wait);
  }

  function stopAmbience() {
    ambOn = false;
    if (ambTimer) { clearTimeout(ambTimer); ambTimer = null; }
    var nodes = ambNodes; ambNodes = [];
    try {
      var t = ctx ? ctx.currentTime : 0;
      nodes.forEach(function (n) {
        try {
          if (n.gain && ctx) { n.gain.cancelScheduledValues(t); n.gain.setValueAtTime(n.gain.value, t); n.gain.linearRampToValueAtTime(0, t + 0.5); }
          if (n.stop) n.stop(t + 0.6);
        } catch (e) {}
      });
    } catch (e) {}
  }

  Sfx.ambience = function (on) {
    try {
      if (!on) { stopAmbience(); return; }
      if (ambOn) return;
      if (!ensure()) return;
      ambOn = true;
      var t = ctx.currentTime;
      var bed = ctx.createGain();
      bed.gain.setValueAtTime(0, t);
      bed.gain.linearRampToValueAtTime(0.35, t + 2);
      bed.connect(master);
      // low sine drone, two slightly detuned
      var o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 48;
      var o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 48.7;
      var og = ctx.createGain(); og.gain.value = 0.18;
      o1.connect(og); o2.connect(og); og.connect(bed);
      // quiet filtered noise bed
      var n = noiseSrc();
      var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
      var ng = ctx.createGain(); ng.gain.value = 0.12;
      n.connect(lp); lp.connect(ng); ng.connect(bed);
      o1.start(t); o2.start(t); n.start(t);
      ambNodes = [bed, o1, o2, n];
      scheduleCreak();
    } catch (e) { /* silent */ }
  };

  Sfx.stop = function () {
    try { stopAmbience(); } catch (e) {}
    try { if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); } catch (e) {}
  };

  window.Sfx = Sfx;
})();
