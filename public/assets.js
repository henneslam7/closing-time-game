/* 關門時間 — optional art loader. window.Assets. Missing/failed images are simply absent: callers MUST fall back to procedural drawing. */
(function () {
  'use strict';
  var A = { manifest: null, imgs: {}, meta: {}, ready: false };
  A.load = function () {
    if (A._p) return A._p;
    A._p = fetch('/assets/manifest.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { assets: {} }; })
      .catch(function () { return { assets: {} }; })
      .then(function (m) {
        A.manifest = m || { assets: {} };
        var table = A.manifest.assets || {};
        return Promise.all(Object.keys(table).map(function (id) {
          return new Promise(function (res) {
            var e = table[id];
            if (!e || !e.file) return res();
            var im = new Image();
            im.onload = function () { A.imgs[id] = im; A.meta[id] = e; res(); };
            im.onerror = function () { res(); };
            im.src = e.file + '?v=' + (A.manifest.version || 1);
          });
        }));
      })
      .then(function () { A.ready = true; })
      .catch(function () { A.ready = true; });
    return A._p;
  };
  A.has = function (id) { return !!A.imgs[id]; };
  A.img = function (id) { return A.imgs[id] || null; };
  // Full-rect image (backgrounds). Returns true if drawn.
  A.draw = function (ctx, id, x, y, w, h) {
    var im = A.imgs[id]; if (!im) return false;
    try { ctx.drawImage(im, x, y, w, h); return true; } catch (e) { return false; }
  };
  // Sprite at world position using manifest w/h/anchor. opts: {scale, rot, flip, alpha}. Returns true if drawn.
  A.sprite = function (ctx, id, x, y, opts) {
    var im = A.imgs[id]; if (!im) return false;
    opts = opts || {};
    var m = A.meta[id] || {}, w = (m.w || im.width) * (opts.scale || 1), h = (m.h || im.height) * (opts.scale || 1);
    var an = m.anchor || [0.5, 0.5];
    try {
      ctx.save(); ctx.translate(x, y);
      if (opts.rot) ctx.rotate(opts.rot);
      if (opts.flip) ctx.scale(-1, 1);
      if (opts.alpha != null) ctx.globalAlpha *= opts.alpha;
      ctx.drawImage(im, -an[0] * w, -an[1] * h, w, h);
      ctx.restore(); return true;
    } catch (e) { try { ctx.restore(); } catch (e2) {} return false; }
  };
  window.Assets = A;
})();
