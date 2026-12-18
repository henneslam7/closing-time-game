'use strict';
// Game logic: world data, story access, rooms. The server is the single source of truth
// and does all information hiding (PC payloads and phone payloads are built separately).

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const WORLD_PATH = path.join(DATA_DIR, 'world.json');
const STORY_PATH = path.join(DATA_DIR, 'story.json');

const world = JSON.parse(fs.readFileSync(WORLD_PATH, 'utf8'));

// ---------------------------------------------------------------- codes

function computeCodes() {
  const lobby = world.scenes.lobby;
  const order = ['I', 'II', 'III'];
  const lobbyCode = order
    .map((m) => (lobby.plaques.find((p) => p.mark === m) || {}).digit)
    .join('');
  const cp = world.scenes.carpark;
  const carpark = cp.cars
    .slice()
    .sort((a, b) => a.rank - b.rank)
    .map((c) => (cp.pillars.find((p) => p.id === c.pillar) || {}).digit)
    .join('');
  return { lobby: lobbyCode, carpark };
}
const CODES = computeCodes();
for (const k of ['lobby', 'carpark']) {
  if (CODES[k] !== String(world.scenes[k].code)) {
    console.warn(`[warn] computed ${k} code ${CODES[k]} != world.json code ${world.scenes[k].code}`);
  }
}

// ---------------------------------------------------------------- story

function loadStory() {
  try {
    const o = JSON.parse(fs.readFileSync(STORY_PATH, 'utf8'));
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    return {};
  }
}
function getPath(obj, p) {
  let cur = obj;
  for (const k of String(p).split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[k];
  }
  return cur;
}
function S(story, p, fb) {
  const v = getPath(story, p);
  if (typeof v === 'string' && v.length) return v;
  return fb === undefined ? p : fb;
}
function lines(story, p, fbLines) {
  const v = getPath(story, p);
  if (Array.isArray(v) && v.length) {
    return v.map((l) =>
      l && typeof l === 'object'
        ? { who: String(l.who == null ? '' : l.who), text: String(l.text == null ? '' : l.text) }
        : { who: '', text: String(l) }
    );
  }
  if (fbLines) return fbLines.map((l) => ({ who: l[0], text: l[1] }));
  return [{ who: '', text: p }];
}

// ---------------------------------------------------------------- timing (env overridable for tests)

function cutsceneTimeoutMs() {
  const v = Number(process.env.CT_CUTSCENE_TIMEOUT_MS);
  return v > 0 ? v : 60000;
}
function bc1DelayMs(ms) {
  const v = Number(process.env.CT_BC_DELAY_MS);
  return v >= 0 && process.env.CT_BC_DELAY_MS !== undefined && process.env.CT_BC_DELAY_MS !== '' ? v : ms;
}
function dollCfg() {
  return world.scenes.mall.dolls;
}
function envMs(name, dflt) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return dflt;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : dflt;
}
function creepMs() {
  return envMs('CT_CREEP_MS', dollCfg().creepMs);
}
function minSwitchMs() {
  return envMs('CT_MIN_SWITCH_MS', dollCfg().minSwitchMs);
}
function fill(str, vars) {
  let out = String(str);
  for (const k of Object.keys(vars)) out = out.split('{' + k + '}').join(String(vars[k]));
  return out;
}
const BC_COOLDOWN_MS = 5000;
const TELL_CHOICES = ['tell', 'hide'];
// Fallbacks (standard written Traditional Chinese) used only when story.json lacks a key.
const FB = {
  caught: '公仔抓住了你。你回到了起點。',
  caught_ph: '他被公仔抓住了，已經送回起點。',
  doll_unwatched: '它沒有被人盯著。你不敢碰它。',
  key_taken: '你拿到了一把鑰匙。',
  lock_open: '鎖打開了，鐵閘緩緩升起。',
  lock_need_keys: '還需要更多鑰匙（{have}/{need}）。',
  jumpscare1: '門後有一張臉。',
  tell_b_told: '手機那邊的人告訴你：你的背後有一個發光的符號。',
  tut_ok: '步驟完成。',
};
const FB_TPL = {
  doll_label: '{n} 號公仔',
  doll_title: '{n} 號公仔',
  doll_key: '公仔的懷裡藏著一把鑰匙。你把它拿走了。',
  doll_empty: '公仔的懷裡什麼也沒有。',
};
const TUT_TOTAL = 6;
const FB_TUT_STEPS = [
  { title: '基本操作', a: '點擊任一個鏡頭畫面，將它放大或縮小。', b: '用移動鍵走一段路，並轉動滑鼠，讓手電筒照向四周。' },
  { title: '互動與廣播', a: '按下「廣播測試」按鈕一次。', b: '走近操作說明板，按互動鍵閱讀上面的內容。' },
  { title: '鐵閘', a: '按下「鐵閘」控制，把鐵閘打開。', b: '等同伴打開鐵閘，然後走進鐵閘後面的區域。' },
  { title: '夜視', a: '切換到夜視模式，讀出牆上發光的三個數字並告訴同伴。', b: '走到門旁的鎖前，輸入同伴讀出的三位數密碼。' },
  { title: '錄影帶', a: '切換到錄影帶模式，看看舊錄影裡有什麼，並告訴同伴。', b: '等待同伴回報錄影帶畫面中的內容。' },
  { title: '出口', a: '看著同伴走出教學區的大門。', b: '走出已經打開的大門，離開訓練區。' },
];
const FB_TUT_INTRO = [
  ['', '這是一段培訓。在正式開始之前，請先熟悉操作。'],
  ['', '本遊戲沒有語音功能，請兩位玩家用電話或通話軟體保持交談。'],
];
const FB_TUT_END = [
  ['', '培訓完成。現在，開始今天的工作。'],
];
const FB_NOTE_GUIDE = {
  title: '操作說明板',
  text: '移動鍵：走動。滑鼠：決定手電筒的方向。互動鍵：調查或使用眼前的東西。Tab：跳過教學。你的同伴看得到監控畫面，請用通話和他溝通。',
};
const EMPTY_ROOM_TTL_MS = 5 * 60 * 1000;
const MODES = ['normal', 'night', 'tape'];
const CHOICES = ['accept', 'refuse', 'ignore'];

// ---------------------------------------------------------------- geometry

function circleRect(cx, cy, r, rc) {
  const nx = Math.max(rc[0], Math.min(cx, rc[0] + rc[2]));
  const ny = Math.max(rc[1], Math.min(cy, rc[1] + rc[3]));
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < r * r;
}
function inRect(x, y, rc) {
  return x >= rc[0] && x <= rc[0] + rc[2] && y >= rc[1] && y <= rc[1] + rc[3];
}
function r1(n) {
  return Math.round(n * 10) / 10;
}
function num(v, d) {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(obj));
    } catch (e) {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------- room

class Room {
  constructor(code, dev) {
    this.code = code;
    this.dev = !!dev;
    this.pc = null;
    this.phone = null;
    this.emptySince = Date.now();
    this.tickNo = 0;
    this.story = loadStory();
    this.mode = 'normal';
    this.resetGame();
  }

  S(p, fb) {
    return S(this.story, p, fb);
  }

  resetGame() {
    this.phase = 'lobby';
    this.scene = null;
    this.player = { x: 0, y: 0, aim: 0 };
    this.input = { mx: 0, my: 0 };
    this.sh = {};
    this.dr = {};
    this.lights = true;
    this.overlay = null;
    this.cutscene = null;
    this.timers = [];
    this.busy = false;
    this.bc1Done = false;
    this.shadowTriggered = false;
    this.shadow = null;
    this.bcLast = 0;
    this.specialSent = false;
    this.choice = null;
    this.ending = false;
    this.nearby = null;
    this.choices = {};
    this.tellOn = false;
    this.tut = null;
    this.resetCh2();
  }

  resetCh2() {
    this.dolls = [];
    this.watched = [];
    this.keys = 0;
    this.keyTaken = {};
    this.lastAdvance = 0;
    this.creepAt = 0;
    this.wasSafe = false;
    this.jump1Done = false;
  }

  initDolls() {
    this.dolls = dollCfg().list.map((d) => ({ id: d.id, n: d.n, x: d.x, y: d.y }));
    this.watched = [];
    this.creepAt = Date.now() + creepMs();
    this.wasSafe = false;
  }

  // -------------------------------------------------- membership

  get hasClients() {
    return !!(this.pc || this.phone);
  }

  attach(role, ws) {
    const old = this[role];
    this[role] = ws;
    this.emptySince = null;
    return old && old !== ws ? old : null;
  }

  detach(role, ws) {
    if (this[role] === ws) {
      this[role] = null;
      if (!this.hasClients) this.emptySince = Date.now();
      this.sendLobby();
      return true;
    }
    return false;
  }

  expired(now) {
    return !this.hasClients && this.emptySince != null && now - this.emptySince > EMPTY_ROOM_TTL_MS;
  }

  sendLobby() {
    const m = {
      t: 'lobby',
      pc: !!this.pc,
      phone: !!this.phone,
      canStart: !!(this.pc && this.phone && this.phase === 'lobby'),
    };
    send(this.pc, m);
    send(this.phone, m);
  }

  // Send everything a (re)joining client needs.
  sendInitial(role) {
    if (this.phase === 'lobby') return;
    if (role === 'pc') {
      send(this.pc, this.sceneMsg());
      send(this.pc, this.pcState());
    } else {
      send(this.phone, this.phsceneMsg());
      send(this.phone, { t: 'cutscene', active: !!this.cutscene });
      send(this.phone, this.phState());
      if (this.specialSent && !this.choice) send(this.phone, this.specialMsg());
    }
  }

  // -------------------------------------------------- scene helpers

  sc() {
    return this.scene ? world.scenes[this.scene] : null;
  }

  sceneMsg() {
    const sc = this.sc();
    return {
      t: 'scene',
      id: this.scene,
      w: sc.w,
      h: sc.h,
      theme: sc.theme,
      start: sc.start,
      walls: sc.walls,
      decor: sc.decor,
      interactables: sc.interactables.map((i) => ({ id: i.id, kind: i.kind, x: i.x, y: i.y, r: i.r, label: i.label })),
      shutters: sc.shutters.map((s) => ({ id: s.id, rect: s.rect })),
      doors: sc.doors.map((d) => ({ id: d.id, rect: d.rect })),
    };
  }

  phsceneMsg() {
    const sc = this.sc();
    return {
      t: 'phscene',
      id: this.scene,
      w: sc.w,
      h: sc.h,
      theme: sc.theme,
      walls: sc.walls,
      decor: sc.decor,
      cameras: sc.cameras.map((c) => ({ id: c.id, label: c.label, rect: c.rect })),
      controls: sc.controls.map((c) => ({ id: c.id, kind: c.kind, label: c.label })),
      shutters: sc.shutters.map((x) => ({ id: x.id, rect: x.rect })),
      doors: sc.doors.map((x) => ({ id: x.id, rect: x.rect })),
    };
  }

  enterScene(id) {
    const sc = world.scenes[id];
    this.scene = id;
    this.player = { x: sc.start[0], y: sc.start[1], aim: this.player.aim || 0 };
    this.input = { mx: 0, my: 0 };
    this.sh = {};
    this.dr = {};
    for (const s of sc.shutters) this.sh[s.id] = !!s.open;
    for (const d of sc.doors) this.dr[d.id] = !!d.open;
    this.overlay = null;
    this.shadow = null;
    this.nearby = null;
    send(this.pc, this.sceneMsg());
    send(this.phone, this.phsceneMsg());
  }

  blockers() {
    const sc = this.sc();
    const out = sc.walls.slice();
    for (const s of sc.shutters) if (!this.sh[s.id]) out.push(s.rect);
    for (const d of sc.doors) if (!this.dr[d.id]) out.push(d.rect);
    return out;
  }

  collides(x, y, rects) {
    const r = world.player.radius;
    for (const rc of rects) if (circleRect(x, y, r, rc)) return true;
    return false;
  }

  // -------------------------------------------------- flow

  startGame(skipTutorial) {
    this.story = loadStory();
    const dev = this.dev;
    this.resetGame();
    this.dev = dev;
    if (skipTutorial) {
      this.startPrologue();
    } else {
      this.phase = 'ch0';
      this.enterScene('training');
      this.tutInit();
      this.startCutscene('tut_intro');
    }
    this.sendLobby();
    this.pushState();
  }

  startPrologue() {
    this.tut = null;
    this.phase = 'prologue';
    this.enterScene('lobby');
    this.startCutscene('intro');
  }

  // ---- chapter 0 (tutorial)

  tutInit() {
    this.tut = {
      step: 0,
      dist: 0,
      aimAcc: 0,
      lastAim: this.player.aim,
      enlarged: false,
      guide: false,
      bc: false,
      used: {},
      finished: false,
    };
  }

  tutActive() {
    return this.phase === 'ch0' && !!this.tut && !this.tut.finished;
  }

  tutCfg() {
    return world.scenes.training.tut;
  }

  skipTutorial() {
    if (this.phase !== 'ch0') return;
    this.timers = [];
    this.busy = false;
    if (this.cutscene) {
      this.cutscene = null;
      send(this.phone, { t: 'cutscene', active: false });
    }
    this.startPrologue();
    this.pushState();
  }

  tutText(side) {
    const t = this.tut;
    const i = Math.max(0, Math.min(TUT_TOTAL - 1, t ? (t.finished ? TUT_TOTAL - 1 : t.step) : 0));
    return {
      i,
      title: this.S(`tut.steps.${i}.title`, FB_TUT_STEPS[i].title),
      help: this.S(`tut.steps.${i}.${side}`, FB_TUT_STEPS[i][side]),
    };
  }

  tutMsg(side) {
    if (!this.tutActive()) return null;
    const x = this.tutText(side);
    return { step: x.i, total: TUT_TOTAL, title: x.title, help: x.help };
  }

  checkTut() {
    if (!this.tutActive() || this.cutscene || this.busy) return;
    const t = this.tut;
    const cfg = this.tutCfg();
    let done = false;
    switch (t.step) {
      case 0:
        done = t.dist >= cfg.moveDist && t.aimAcc >= cfg.aimRad && t.enlarged;
        break;
      case 1:
        done = t.guide && t.bc;
        break;
      case 2:
        done = !!this.sh.S_T && this.zoneHit('z_t2');
        break;
      case 3:
        done = !!this.dr.D_T && !!t.used.night;
        break;
      case 4:
        done = !!t.used.tape;
        break;
      case 5:
        done = !!this.dr.D_T && this.zoneHit('z_t_exit');
        break;
      default:
        break;
    }
    if (done) this.tutAdvance();
  }

  tutAdvance() {
    const t = this.tut;
    t.step += 1;
    t.used = {};
    t.guide = false;
    t.bc = false;
    this.toastPc('tut_ok');
    send(this.phone, { t: 'toast', text: this.toastText('tut_ok') });
    if (t.step >= TUT_TOTAL) {
      t.finished = true;
      this.input = { mx: 0, my: 0 };
      this.startCutscene('tut_end');
      return;
    }
    if (t.step === 1) this.bcLast = 0;
    this.pushState();
  }

  onTutEv(msg) {
    if (!this.tutActive() || msg.ev !== 'enlarge') return;
    if (this.tut.step === 0) this.tut.enlarged = true;
    this.checkTut();
  }

  startCarpark(withIntro) {
    this.tut = null;
    this.phase = 'ch1';
    this.enterScene('carpark');
    this.lights = true;
    this.resetCh2();
    if (withIntro) this.startCutscene('ch1_intro');
    this.pushState();
  }

  startMall(withIntro) {
    this.tut = null;
    this.phase = 'ch2';
    this.enterScene('mall');
    this.lights = true;
    this.resetCh2();
    this.initDolls();
    if (withIntro) this.startCutscene('ch2_intro');
    this.pushState();
  }

  startCutscene(id) {
    let ls;
    let card = null;
    switch (id) {
      case 'intro':
        ls = lines(this.story, 'intro');
        break;
      case 'tut_intro':
        ls = lines(this.story, 'tut_intro', FB_TUT_INTRO);
        break;
      case 'tut_end':
        ls = lines(this.story, 'tut_end', FB_TUT_END);
        break;
      case 'title':
        ls = lines(this.story, 'title_lines');
        card = { title: this.S('title_card.title'), line: this.S('title_card.line') };
        break;
      case 'ch1_intro':
        ls = lines(this.story, 'ch1_intro');
        break;
      case 'ch2_intro':
        ls = lines(this.story, 'ch2_intro');
        break;
      case 'ch2_end':
        ls = lines(this.story, 'ch2_end');
        break;
      default:
        ls = lines(this.story, 'ch1_end');
    }
    this.cutscene = { id, idx: 0, lines: ls, titleCard: card, startedAt: Date.now() };
    this.overlay = null;
    this.input = { mx: 0, my: 0 };
    send(this.phone, { t: 'cutscene', active: true });
    this.pushState();
  }

  endCutscene() {
    const cs = this.cutscene;
    if (!cs) return;
    this.cutscene = null;
    send(this.phone, { t: 'cutscene', active: false });
    switch (cs.id) {
      case 'tut_end':
        this.startPrologue();
        this.pushState();
        return;
      case 'title':
        this.startCarpark(true);
        return;
      case 'ch1_end':
        this.startMall(true);
        return;
      case 'ch2_end':
        this.phase = 'end';
        this.ending = true;
        this.sendSpecial();
        break;
      default:
        break;
    }
    this.pushState();
  }

  sendSpecial() {
    if (!this.specialSent) {
      this.specialSent = true;
      send(this.phone, this.specialMsg());
      send(this.phone, { t: 'vibrate', pattern: [200, 100, 200] });
    }
  }

  specialMsg() {
    return {
      t: 'special',
      id: 'special_demo',
      text: this.S('special.text'),
      choices: CHOICES.map((id) => ({ id, label: this.S('special.choices.' + id) })),
    };
  }

  schedule(ms, fn) {
    this.timers.push({ at: Date.now() + ms, fn });
  }

  toastText(key, vars) {
    const t = this.S('toasts.' + key, FB[key]);
    return vars ? fill(t, vars) : t;
  }

  toastPc(key, vars) {
    send(this.pc, { t: 'toast', text: this.toastText(key, vars) });
  }

  tplText(key) {
    return this.S('templates.' + key, FB_TPL[key]);
  }

  broadcast(n, text, ms) {
    const m = { t: 'broadcast', n, text, ms };
    send(this.pc, m);
    send(this.phone, m);
    send(this.phone, { t: 'vibrate', pattern: [300, 100, 300] });
  }

  // -------------------------------------------------- simulation

  tick(now, dt) {
    if (this.phase === 'lobby') return;
    // timers
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= now);
      if (due.length) {
        this.timers = this.timers.filter((t) => t.at > now);
        for (const t of due) {
          try {
            t.fn();
          } catch (e) {
            console.error('timer error', e);
          }
        }
      }
    }
    if (this.cutscene && now - this.cutscene.startedAt > cutsceneTimeoutMs()) this.endCutscene();
    if (this.shadow && now >= this.shadow.until) this.shadow = null;

    const locked = !!this.cutscene || this.busy;
    if (!locked) this.move(dt);
    this.updateZones();
    this.checkTut();
    this.updateDolls(now);
    this.latchTell();
    this.nearby = !this.cutscene ? this.findNearby() : null;
  }

  // -------------------------------------------------- chapter 2 dolls

  ch2Active() {
    return this.phase === 'ch2' && this.scene === 'mall';
  }

  playerSafe() {
    const sc = world.scenes.mall;
    for (const id of dollCfg().safeZones) {
      const z = sc.zones.find((zz) => zz.id === id);
      if (z && inRect(this.player.x, this.player.y, z.rect)) return true;
    }
    return false;
  }

  // every doll not in keepIds moves one step straight toward B (stops at catchR, ignores walls)
  advanceDolls(keepIds) {
    const cfg = dollCfg();
    const sc = world.scenes.mall;
    const { x, y } = this.player;
    for (const d of this.dolls) {
      if (keepIds.includes(d.id)) continue;
      const dx = x - d.x;
      const dy = y - d.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= cfg.catchR) continue;
      const mv = Math.min(cfg.stepPx, dist - cfg.catchR);
      d.x = Math.max(0, Math.min(sc.w, d.x + (dx / dist) * mv));
      d.y = Math.max(0, Math.min(sc.h, d.y + (dy / dist) * mv));
    }
  }

  updateDolls(now) {
    if (!this.ch2Active() || this.cutscene || this.busy) return;
    const safe = this.playerSafe();
    if (this.wasSafe && !safe) this.creepAt = now + creepMs();
    this.wasSafe = safe;
    if (now >= this.creepAt) {
      this.creepAt = now + creepMs();
      if (!safe) this.advanceDolls(this.watched);
    }
    if (safe) return;
    const cfg = dollCfg();
    for (const d of this.dolls) {
      if (this.watched.includes(d.id)) continue;
      if (Math.hypot(this.player.x - d.x, this.player.y - d.y) <= cfg.catchR + 1e-6) {
        this.onCaught(now);
        return;
      }
    }
  }

  onCaught(now) {
    const sc = world.scenes.mall;
    this.player.x = sc.start[0];
    this.player.y = sc.start[1];
    this.initDolls();
    this.creepAt = now + creepMs();
    this.overlay = null;
    send(this.pc, { t: 'caught' });
    this.toastPc('caught');
    send(this.phone, { t: 'caught' });
    send(this.phone, { t: 'toast', text: this.toastText('caught_ph') });
    this.pushState();
  }

  onWatch(msg) {
    if (!this.ch2Active() || this.cutscene || this.busy) return;
    const id = msg.id;
    if (typeof id !== 'string' || !this.dolls.some((d) => d.id === id)) return;
    const cfg = dollCfg();
    const set = this.watched.slice();
    const i = set.indexOf(id);
    if (i >= 0) set.splice(i, 1);
    else {
      set.push(id);
      while (set.length > cfg.maxWatch) set.shift();
    }
    this.watched = set;
    const now = Date.now();
    if (now - this.lastAdvance >= minSwitchMs() && !this.playerSafe()) {
      this.lastAdvance = now;
      this.advanceDolls(set);
    }
    this.pushState();
  }

  move(dt) {
    const { mx, my } = this.input;
    if (!mx && !my) return;
    let vx = mx;
    let vy = my;
    const len = Math.hypot(vx, vy);
    if (len > 1) {
      vx /= len;
      vy /= len;
    }
    const step = world.player.speed * dt;
    const rects = this.blockers();
    const sc = this.sc();
    const r = world.player.radius;
    const p = this.player;
    const ox = p.x;
    const oy = p.y;
    const nx = Math.max(r, Math.min(sc.w - r, p.x + vx * step));
    if (!this.collides(nx, p.y, rects) || this.collides(p.x, p.y, rects)) p.x = nx;
    const ny = Math.max(r, Math.min(sc.h - r, p.y + vy * step));
    if (!this.collides(p.x, ny, rects) || this.collides(p.x, p.y, rects)) p.y = ny;
    if (this.tutActive() && this.tut.step === 0) this.tut.dist += Math.hypot(p.x - ox, p.y - oy);
  }

  zoneHit(id) {
    const z = this.sc().zones.find((zz) => zz.id === id);
    return !!z && inRect(this.player.x, this.player.y, z.rect);
  }

  updateZones() {
    if (this.cutscene || this.busy) return;
    if (this.phase === 'prologue' && this.scene === 'lobby') {
      if (!this.bc1Done && this.dr.D_SEC && this.zoneHit('z_monitor')) {
        this.bc1Done = true;
        const b = world.broadcasts[0];
        const ms = bc1DelayMs(b.ms);
        this.broadcast(b.n, this.S('broadcast1'), b.ms);
        this.busy = true;
        this.input = { mx: 0, my: 0 };
        this.overlay = null;
        this.schedule(ms, () => {
          this.busy = false;
          this.startCutscene('title');
        });
      }
    } else if (this.phase === 'ch1' && this.scene === 'carpark') {
      if (!this.shadowTriggered && this.zoneHit('z_shadow')) {
        this.shadowTriggered = true;
        const sh = world.scenes.carpark.shadow;
        this.shadow = {
          x: this.player.x + sh.offset[0],
          y: this.player.y + sh.offset[1],
          until: Date.now() + sh.ms,
        };
        send(this.phone, { t: 'vibrate', pattern: [80, 60, 200] });
      }
      if (this.dr.D_GEN && this.zoneHit('z_gen')) {
        this.input = { mx: 0, my: 0 };
        this.startCutscene('ch1_end');
      }
    } else if (this.phase === 'ch2' && this.scene === 'mall') {
      if (this.sh.S_UP && this.zoneHit('z_up')) {
        this.input = { mx: 0, my: 0 };
        this.startCutscene('ch2_end');
      }
    }
  }

  findNearby() {
    const sc = this.sc();
    let best = null;
    let bd = Infinity;
    for (const it of sc.interactables) {
      const d = Math.hypot(this.player.x - it.x, this.player.y - it.y);
      if (d <= it.r && d < bd) {
        bd = d;
        best = it;
      }
    }
    if (this.ch2Active()) {
      // dynamic doll interactables: nearest wins against static ones (ties go to the doll)
      const takeR = dollCfg().takeR;
      for (const dl of this.dolls) {
        const d = Math.hypot(this.player.x - dl.x, this.player.y - dl.y);
        if (d <= takeR && d <= bd) {
          bd = d;
          best = {
            id: dl.id,
            kind: 'doll',
            n: dl.n,
            label: fill(this.tplText('doll_label'), { n: dl.n }),
          };
        }
      }
    }
    return best;
  }

  // -------------------------------------------------- messages

  handle(role, msg) {
    if (!msg || typeof msg.t !== 'string') return;
    const t = msg.t;
    if (t === 'dev') return this.onDev(msg);
    if (role === 'pc') {
      switch (t) {
        case 'start':
          if (this.pc && this.phone && this.phase === 'lobby') this.startGame(msg.skipTutorial === true);
          return;
        case 'skipTutorial':
          return this.skipTutorial();
        case 'input':
          return this.onInput(msg);
        case 'interact':
          return this.onInteract();
        case 'closeOverlay':
          if (this.overlay) {
            this.overlay = null;
            this.pushState();
          }
          return;
        case 'submitCode':
          return this.onSubmit(msg);
        case 'cutsceneDone':
          if (this.cutscene && (msg.id == null || msg.id === this.cutscene.id)) this.endCutscene();
          return;
        default:
          return;
      }
    } else if (role === 'phone') {
      switch (t) {
        case 'setMode':
          if (MODES.includes(msg.mode) && this.mode !== msg.mode) {
            this.mode = msg.mode;
            if (this.tutActive()) this.tut.used[msg.mode] = true;
            this.latchTell();
            this.pushState();
          }
          return;
        case 'ctl':
          return this.onCtl(msg);
        case 'choice':
          return this.onChoice(msg);
        case 'watch':
          return this.onWatch(msg);
        case 'tutEv':
          return this.onTutEv(msg);
        default:
          return;
      }
    }
  }

  latchTell() {
    if (this.phase === 'ch2' && this.mode === 'night') this.tellOn = true;
  }

  onInput(msg) {
    if (this.phase === 'lobby') return;
    const c = (v) => Math.max(-1, Math.min(1, num(v, 0)));
    this.input = { mx: c(msg.mx), my: c(msg.my) };
    this.player.aim = num(msg.aim, this.player.aim);
    if (this.tutActive()) {
      const t = this.tut;
      if (t.step === 0 && !this.cutscene && !this.busy) {
        t.aimAcc += Math.abs(Math.atan2(Math.sin(this.player.aim - t.lastAim), Math.cos(this.player.aim - t.lastAim)));
      }
      t.lastAim = this.player.aim;
    }
  }

  onInteract() {
    if (this.phase === 'lobby' || this.cutscene || this.busy) return;
    const it = this.findNearby();
    if (!it) return;
    if (it.kind === 'note') {
      const fbn = it.id === 'n_guide' ? FB_NOTE_GUIDE : null;
      this.overlay = {
        type: 'inspect',
        title: this.S('notes.' + it.id + '.title', fbn ? fbn.title : it.label),
        text: this.S('notes.' + it.id + '.text', fbn ? fbn.text : undefined),
      };
      if (it.id === 'n_guide' && this.tutActive() && this.tut.step === 1) this.tut.guide = true;
    } else if (it.kind === 'plate') {
      const car = world.scenes.carpark.cars.find((c) => c.id === it.id);
      if (!car) return;
      const tpl = this.S('templates.plate', '車牌 {plate}（等級 {rank}，對應柱 {pillar}）');
      const text = tpl
        .split('{plate}').join(car.plate)
        .split('{rank}').join(String(car.rank))
        .split('{pillar}').join(car.pillar);
      this.overlay = { type: 'inspect', title: it.label, text };
    } else if (it.kind === 'keypad') {
      if (this.dr[it.door]) {
        this.toastPc('already_open');
        return;
      }
      this.overlay = { type: 'keypad', id: it.id, len: it.len, title: this.S('ui.keypadTitle') };
    } else if (it.kind === 'doll') {
      this.interactDoll(it);
    } else if (it.kind === 'door') {
      if (this.dr[it.door]) {
        this.toastPc('already_open');
        return;
      }
      this.dr[it.door] = true;
      if (it.jumpscare && !this.jump1Done) {
        this.jump1Done = true;
        send(this.pc, { t: 'jumpscare', kind: 'doll_face', ms: 900 });
        this.toastPc('jumpscare1');
        send(this.phone, { t: 'vibrate', pattern: [200, 80, 200, 80, 400] });
      }
    } else if (it.kind === 'lock') {
      const need = dollCfg().keysNeeded;
      if (this.sh[it.shutter]) {
        this.toastPc('already_open');
        return;
      }
      if (this.keys >= need) {
        this.sh[it.shutter] = true;
        this.toastPc('lock_open');
      } else {
        this.toastPc('lock_need_keys', { have: this.keys, need });
        return;
      }
    }
    this.pushState();
  }

  interactDoll(it) {
    if (!this.watched.includes(it.id)) {
      this.toastPc('doll_unwatched');
      return;
    }
    const title = fill(this.tplText('doll_title'), { n: it.n });
    if (dollCfg().keyDolls.includes(it.id) && !this.keyTaken[it.id]) {
      this.keyTaken[it.id] = true;
      this.keys += 1;
      this.overlay = { type: 'inspect', title, text: fill(this.tplText('doll_key'), { n: it.n }) };
      this.toastPc('key_taken');
    } else {
      this.overlay = { type: 'inspect', title, text: fill(this.tplText('doll_empty'), { n: it.n }) };
    }
  }

  onSubmit(msg) {
    if (this.phase === 'lobby' || this.cutscene || this.busy) return;
    const id = typeof msg.id === 'string' ? msg.id : this.overlay && this.overlay.id;
    const it = id && this.sc().interactables.find((i) => i.id === id && i.kind === 'keypad');
    if (!it) return;
    const expect = this.scene === 'lobby' ? CODES.lobby : this.scene === 'training' ? String(world.scenes.training.code) : CODES.carpark;
    const code = typeof msg.code === 'string' || typeof msg.code === 'number' ? String(msg.code) : '';
    const ok = !this.dr[it.door] && code.length === it.len && code === expect;
    send(this.pc, { t: 'codeResult', id: it.id, ok });
    if (ok) {
      this.dr[it.door] = true;
      this.overlay = null;
      this.toastPc('code_ok');
    } else if (!this.dr[it.door]) {
      this.toastPc('code_wrong');
    }
    this.pushState();
  }

  onCtl(msg) {
    if (this.phase === 'lobby') return;
    const sc = this.sc();
    const c = sc.controls.find((cc) => cc.id === msg.id);
    if (!c) return;
    if (c.kind === 'shutter') {
      const tgt = c.target;
      if (!(tgt in this.sh)) return;
      if (this.sh[tgt]) {
        // closing: refuse if B stands in the way
        const rc = sc.shutters.find((s) => s.id === tgt).rect;
        if (circleRect(this.player.x, this.player.y, world.player.radius, rc)) return;
      }
      this.sh[tgt] = !this.sh[tgt];
      const key = this.sh[tgt] ? 'shutter_open' : 'shutter_closed';
      send(this.pc, { t: 'toast', text: this.S('toasts.' + key) });
      send(this.phone, { t: 'toast', text: this.S('toasts.' + key) });
    } else if (c.kind === 'light') {
      this.lights = !this.lights;
      this.toastPc(this.lights ? 'light_on' : 'light_off');
    } else if (c.kind === 'broadcast') {
      const now = Date.now();
      if (now - this.bcLast < BC_COOLDOWN_MS) return;
      this.bcLast = now;
      this.broadcast(0, this.S('broadcast_test'), 3000);
      if (this.tutActive() && this.tut.step === 1) this.tut.bc = true;
    }
    this.pushState();
    this.checkTut();
  }

  onChoice(msg) {
    if (msg.id === 'tell_b') {
      if (!this.tellOn || this.choices.tell_b || !TELL_CHOICES.includes(msg.choice)) return;
      this.choices.tell_b = msg.choice;
      if (msg.choice === 'tell') this.toastPc('tell_b_told');
      this.pushState();
      return;
    }
    if (!this.specialSent || this.choice) return;
    if (msg.id !== 'special_demo' || !CHOICES.includes(msg.choice)) return;
    this.choice = msg.choice;
    this.pushState();
  }

  onDev(msg) {
    if (!this.dev) return;
    switch (msg.cmd) {
      case 'skipToCh1': {
        this.timers = [];
        this.busy = false;
        if (this.cutscene) {
          this.cutscene = null;
          send(this.phone, { t: 'cutscene', active: false });
        }
        this.bc1Done = true;
        this.ending = false;
        this.tut = null;
        this.startCarpark(false);
        break;
      }
      case 'skipToCh2': {
        this.timers = [];
        this.busy = false;
        if (this.cutscene) {
          this.cutscene = null;
          send(this.phone, { t: 'cutscene', active: false });
        }
        this.bc1Done = true;
        this.ending = false;
        this.tut = null;
        this.startMall(false);
        break;
      }
      case 'skipTutorial':
        this.skipTutorial();
        break;
      case 'giveKeys':
        if (!this.ch2Active()) return;
        this.keys = dollCfg().keysNeeded;
        for (const id of dollCfg().keyDolls) this.keyTaken[id] = true;
        this.pushState();
        break;
      case 'special':
        this.sendSpecial();
        this.pushState();
        break;
      case 'reset':
        this.startGame(true);
        break;
      case 'teleport': {
        if (this.phase === 'lobby') return;
        const sc = this.sc();
        const x = num(msg.x, null);
        const y = num(msg.y, null);
        if (x == null || y == null) return;
        this.player.x = Math.max(0, Math.min(sc.w, x));
        this.player.y = Math.max(0, Math.min(sc.h, y));
        this.pushState();
        break;
      }
      default:
        break;
    }
  }

  // -------------------------------------------------- state payloads

  objectiveB() {
    if (this.phase === 'ch0') return this.tutText('b').help;
    if (this.phase === 'end') return this.S('objectives.ch2_done');
    if (this.phase === 'ch2') {
      if (this.sh.S_UP) return this.S('objectives.ch2_b_open');
      return this.S(this.keys >= dollCfg().keysNeeded ? 'objectives.ch2_b_lock' : 'objectives.ch2_b');
    }
    if (this.phase === 'ch1') return this.S(this.dr.D_GEN ? 'objectives.ch1_b_open' : 'objectives.ch1_b');
    if (this.dr.D_SEC) return this.S('objectives.lobby_b_code');
    if (this.sh.S1) return this.S('objectives.lobby_b_shutter');
    return this.S('objectives.lobby_b');
  }

  objectiveA() {
    if (this.phase === 'ch0') return this.tutText('a').help;
    if (this.phase === 'end') return this.S('objectives.ch2_done');
    if (this.phase === 'ch2') return this.S('objectives.ch2_a');
    if (this.phase === 'ch1') return this.S('objectives.ch1_a');
    return this.S('objectives.lobby_a');
  }

  pcState() {
    const near = this.nearby;
    let ending = null;
    if (this.phase === 'end' && this.ending) {
      ending = {
        title: this.S('ui.endTitle'),
        body: this.S('ui.endBody'),
        choice: this.choice,
        debrief: this.choice ? this.S('ui.debrief.' + this.choice) : null,
      };
    }
    return {
      t: 'pc',
      phase: this.phase,
      scene: this.scene,
      player: { x: r1(this.player.x), y: r1(this.player.y), aim: Math.round(this.player.aim * 1000) / 1000 },
      shutters: Object.keys(this.sh).map((id) => ({ id, open: this.sh[id] })),
      doors: Object.keys(this.dr).map((id) => ({ id, open: this.dr[id] })),
      lights: this.lights,
      nearby: near ? { id: near.id, label: near.label, kind: near.kind } : null,
      objective: this.objectiveB(),
      tut: this.tutMsg('b'),
      overlay: this.overlay,
      cutscene: this.cutscene
        ? { id: this.cutscene.id, idx: this.cutscene.idx, lines: this.cutscene.lines, titleCard: this.cutscene.titleCard }
        : null,
      ending,
      dolls: this.ch2Active() ? this.dolls.map((d) => ({ id: d.id, n: d.n, x: r1(d.x), y: r1(d.y) })) : [],
      keys: this.keys,
      keysNeeded: dollCfg().keysNeeded,
    };
  }

  inBlind() {
    const sc = this.sc();
    return !!sc.blind && sc.blind.some((rc) => inRect(this.player.x, this.player.y, rc));
  }

  phEntities() {
    const sc = this.sc();
    const out = [];
    if (this.mode === 'tape') {
      for (const t of sc.tape || []) {
        if (t.kind === 'box') out.push({ kind: 'tape_box', id: t.id, rect: t.rect, label: t.label });
        else out.push({ kind: 'tape_text', id: t.id, x: t.x, y: t.y, text: t.text });
      }
      return out;
    }
    const night = this.mode === 'night';
    const blind = this.inBlind();
    if (!blind) out.push({ kind: 'player', x: r1(this.player.x), y: r1(this.player.y) });
    if (this.scene === 'mall') {
      const wset = this.watched;
      for (const d of this.dolls) out.push({ kind: 'doll', id: d.id, n: d.n, x: r1(d.x), y: r1(d.y), watched: wset.includes(d.id) });
    }
    if (this.scene === 'lobby') {
      for (const p of sc.plaques) out.push({ kind: 'plaque', id: p.id, mark: p.mark, digit: p.digit, x: p.x, y: p.y });
    }
    if (night) {
      if (this.scene === 'carpark') {
        for (const p of sc.pillars) out.push({ kind: 'glyph_digit', id: p.id, digit: p.digit, x: p.x, y: p.y });
      } else if (this.scene === 'training') {
        for (const g of sc.glyphs || []) out.push({ kind: 'glyph_digit', id: g.id, digit: g.digit, x: g.x, y: g.y });
      }
      for (const d of sc.decor) {
        if (d.kind === 'chalk_circle') out.push({ kind: 'glyph_eye', x: d.x, y: d.y, r: d.r });
        else if (d.kind === 'chalk_line') out.push({ kind: 'glyph_eye', x: d.x + d.w / 2, y: d.y + d.h / 2, r: d.w / 2 });
      }
      if (!blind && (this.phase === 'ch1' || this.phase === 'ch2' || this.phase === 'end')) {
        out.push({ kind: 'glyph_mark', x: r1(this.player.x), y: r1(this.player.y) });
      }
    }
    if (this.shadow) out.push({ kind: 'shadow', x: r1(this.shadow.x), y: r1(this.shadow.y) });
    return out;
  }

  phState() {
    const sc = this.sc();
    const controls = sc.controls.map((c) => {
      const o = { id: c.id, kind: c.kind, label: c.label };
      if (c.kind === 'shutter') o.on = !!this.sh[c.target];
      else if (c.kind === 'light') o.on = this.lights;
      return o;
    });
    return {
      t: 'ph',
      phase: this.phase,
      scene: this.scene,
      mode: this.mode,
      entities: this.phEntities(),
      controls,
      objective: this.objectiveA(),
      tut: this.tutMsg('a'),
      special: this.specialSent && !this.choice ? this.specialMsg() : null,
      chosen: this.choice,
      shutters: Object.keys(this.sh).map((id) => ({ id, open: this.sh[id] })),
      doors: Object.keys(this.dr).map((id) => ({ id, open: this.dr[id] })),
      lights: this.lights,
      watch: { max: dollCfg().maxWatch, ids: this.ch2Active() ? this.watched.slice() : [], cooldownMs: minSwitchMs() },
      prompt: this.promptMsg(),
    };
  }

  promptMsg() {
    if (this.phase !== 'ch2' || !this.tellOn || this.choices.tell_b) return null;
    return {
      id: 'tell_b',
      text: this.S('prompts.tell_b.text', '你在夜視畫面中看見了他背後發光的符號。要告訴他嗎？'),
      choices: [
        { id: 'tell', label: this.S('prompts.tell_b.choices.tell', '告訴他') },
        { id: 'hide', label: this.S('prompts.tell_b.choices.hide', '瞞著他') },
      ],
    };
  }

  pushState() {
    if (this.phase === 'lobby') return;
    if (this.pc) send(this.pc, this.pcState());
    if (this.phone) send(this.phone, this.phState());
  }

  broadcastTick() {
    this.tickNo++;
    if (this.tickNo % 2 === 0) this.pushState();
  }
}

// ---------------------------------------------------------------- room registry

const rooms = new Map();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_ROOMS = 500;

function newCode() {
  for (let i = 0; i < 200; i++) {
    let c = '';
    for (let k = 0; k < 4; k++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
function normCode(c) {
  if (typeof c !== 'string') return null;
  const u = c.trim().toUpperCase();
  return /^[A-Z]{4}$/.test(u) ? u : null;
}
function getRoom(code) {
  return rooms.get(code) || null;
}
function createRoom(code, dev) {
  if (rooms.size >= MAX_ROOMS) return null;
  const c = code && !rooms.has(code) ? code : newCode();
  if (!c) return null;
  const r = new Room(c, dev);
  rooms.set(c, r);
  return r;
}

let lastTick = Date.now();
function stepAll() {
  const now = Date.now();
  const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000));
  lastTick = now;
  for (const [code, room] of rooms) {
    try {
      if (room.expired(now)) {
        rooms.delete(code);
        continue;
      }
      if (!room.hasClients) continue;
      room.tick(now, dt);
      room.broadcastTick();
    } catch (e) {
      console.error('tick error', e);
    }
  }
}

module.exports = { world, CODES, Room, rooms, getRoom, createRoom, normCode, stepAll, send, resetTickClock: () => { lastTick = Date.now(); } };
