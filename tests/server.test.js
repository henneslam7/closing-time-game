'use strict';
// End-to-end server test: plain node, no framework. Exit code != 0 on failure.
// Usage: node tests/server.test.js

process.env.DEV = '1';
process.env.CT_BC_DELAY_MS = '400'; // shorten the broadcast #1 -> title cutscene delay
process.env.CT_CUTSCENE_TIMEOUT_MS = '2500'; // shorten the 60 s cutscene auto-timeout
process.env.CT_CREEP_MS = '100000'; // no background creeping unless a test asks for it
process.env.CT_MIN_SWITCH_MS = '700'; // doll advance cooldown (default 800)

const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const { start } = require('../server/index.js');

const ROOT = path.join(__dirname, '..');
const world = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'world.json'), 'utf8'));
let story = {};
try {
  story = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'story.json'), 'utf8'));
} catch (e) {
  /* story optional */
}

let passed = 0;
const failures = [];
function ok(cond, name) {
  if (cond) passed++;
  else {
    failures.push(name);
    console.log('  FAIL: ' + name);
  }
}
function eq(a, b, name) {
  ok(a === b, `${name} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function section(s) {
  console.log('- ' + s);
}

async function until(fn, ms, what) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try {
      v = fn();
    } catch (e) {
      v = false;
    }
    if (v) return v;
    if (Date.now() - t0 > (ms || 3000)) throw new Error('timeout waiting for ' + (what || fn.toString()));
    await sleep(15);
  }
}

class Client {
  constructor(url, role) {
    this.role = role;
    this.frames = [];
    this.last = {};
    this.raw = [];
    this.ws = new WebSocket(url);
    this.ws.on('message', (d) => {
      const s = d.toString();
      this.raw.push(s);
      let m;
      try {
        m = JSON.parse(s);
      } catch (e) {
        return;
      }
      this.frames.push(m);
      this.last[m.t] = m;
    });
    this.closed = false;
    this.ws.on('close', () => {
      this.closed = true;
    });
    this.ws.on('error', () => {});
  }
  open() {
    return new Promise((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('error', rej);
    });
  }
  send(o) {
    this.ws.send(typeof o === 'string' ? o : JSON.stringify(o));
  }
  count(t, pred) {
    return this.frames.filter((f) => f.t === t && (!pred || pred(f))).length;
  }
  mark() {
    return this.frames.length;
  }
  since(mark, t, pred) {
    return this.frames.slice(mark).filter((f) => f.t === t && (!pred || pred(f)));
  }
  waitFrame(t, pred, ms, from) {
    const start0 = from === undefined ? this.frames.length : from;
    return until(() => this.frames.slice(start0).find((f) => f.t === t && (!pred || pred(f))), ms, `frame ${t}`);
  }
  close() {
    try {
      this.ws.close();
    } catch (e) {
      /* ignore */
    }
  }
}

// every string (keys and values) inside a JSON value
function allStrings(v, out) {
  out = out || [];
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) {
      out.push(k);
      allStrings(v[k], out);
    }
  }
  return out;
}
function hasKey(v, key) {
  if (Array.isArray(v)) return v.some((x) => hasKey(x, key));
  if (v && typeof v === 'object') return Object.keys(v).some((k) => k === key || hasKey(v[k], key));
  return false;
}

function httpGet(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const srv = await start({ port: 0 });
  const port = srv.port;
  const WS = `ws://127.0.0.1:${port}/ws`;
  const clients = [];
  const mk = async (role) => {
    const c = new Client(WS, role);
    clients.push(c);
    await c.open();
    return c;
  };

  // ------------------------------------------------------------ static HTTP
  section('static http');
  {
    const pcHtml = fs.existsSync(path.join(ROOT, 'public', 'pc.html'));
    const r = await httpGet(port, '/');
    eq(r.status, pcHtml ? 200 : 404, '/ serves public/pc.html when present');
    const w = await httpGet(port, '/data/world.json');
    eq(w.status, 404, '/data/world.json hidden (holds codes and digits)');
    const s = await httpGet(port, '/data/story.json');
    eq(s.status, fs.existsSync(path.join(ROOT, 'data', 'story.json')) ? 200 : 404, '/data/story.json status matches file');
    for (const p of ['/etc/passwd', '/../server/index.js', '/%2e%2e/server/index.js', '/..%2fserver%2findex.js', '/server/index.js', '/data/', '/data/other.json', '/package.json', '/%00', '/../../etc/passwd', '/public/../server/game.js']) {
      const x = await httpGet(port, p);
      ok(x.status === 404, `traversal/forbidden ${p} -> 404 (got ${x.status})`);
    }
    const ws0 = await httpGet(port, '/theme.css');
    eq(ws0.status, fs.existsSync(path.join(ROOT, 'public', 'theme.css')) ? 200 : 404, '/theme.css status matches file');
  }

  // ------------------------------------------------------------ lobby
  section('lobby / welcome / qr');
  const pc = await mk('pc');
  pc.send({ t: 'hello', role: 'pc' });
  const welcome = await pc.waitFrame('welcome', null, 3000, 0);
  ok(/^[A-HJ-NP-Z]{4}$/.test(welcome.room), 'room code is 4 letters without I/O');
  eq(welcome.role, 'pc', 'welcome role');
  eq(welcome.dev, true, 'welcome dev under DEV=1');
  ok(/^http:\/\/[^/]+:\d+\/phone\.html\?room=[A-Z]{4}&dev=1$/.test(welcome.joinUrl), 'joinUrl format: ' + welcome.joinUrl);
  ok(welcome.joinUrl.includes(`:${port}/`), 'joinUrl uses the listening port');
  ok(typeof welcome.qrSvg === 'string' && welcome.qrSvg.includes('<svg'), 'qrSvg is an svg');
  const ROOM = welcome.room;
  let lob = await pc.waitFrame('lobby', null, 3000, 0);
  eq(lob.pc, true, 'lobby pc true');
  eq(lob.phone, false, 'lobby phone false');
  eq(lob.canStart, false, 'lobby canStart false without phone');

  const bad = await mk('phone');
  bad.send({ t: 'hello', role: 'phone', room: 'ZZZZ' });
  const err = await bad.waitFrame('error', null, 3000, 0);
  eq(err.msg, 'ROOM_NOT_FOUND', 'phone with unknown room');
  bad.close();

  const phone = await mk('phone');
  phone.send({ t: 'hello', role: 'phone', room: ROOM.toLowerCase() });
  const pw = await phone.waitFrame('welcome', null, 3000, 0);
  eq(pw.room, ROOM, 'phone welcome room (case-insensitive join)');
  ok(pw.joinUrl === undefined && pw.qrSvg === undefined, 'phone welcome has no joinUrl/qrSvg');
  lob = await pc.waitFrame('lobby', (m) => m.phone === true, 3000, 0);
  eq(lob.canStart, true, 'canStart true with both connected');
  lob = await phone.waitFrame('lobby', (m) => m.pc === true, 3000, 0);
  eq(lob.canStart, true, 'phone sees canStart');

  // robustness
  section('robustness');
  pc.send('this is not json');
  pc.send({ t: 'nonsense', foo: 1 });
  pc.send({ t: 'input', mx: 'x', my: null });
  pc.send({ t: 'submitCode' });
  pc.send({ t: 'interact' });
  phone.send({ t: 'input', mx: 1, my: 0 });
  phone.send({ t: 'start' });
  phone.send({ t: 'ctl', id: 'S1' }); // before start: ignored
  phone.send({ t: 'choice', id: 'special_demo', choice: 'accept' }); // before special: ignored
  pc.send({ t: 'ping' });
  await pc.waitFrame('pong', null, 2000, pc.mark() - 1);
  await sleep(200);
  eq(pc.count('scene'), 0, 'no scene before start (wrong-role start ignored)');

  // ------------------------------------------------------------ prologue
  section('prologue');
  phone.send({ t: 'start' });
  phone.send({ t: 'start', skipTutorial: true });
  await sleep(100);
  eq(pc.count('scene'), 0, 'phone cannot start the game');
  pc.send({ t: 'start', skipTutorial: true });
  const scene1 = await pc.waitFrame('scene', null, 3000, 0);
  eq(scene1.id, 'lobby', 'scene lobby');
  eq(scene1.w, 960, 'scene w');
  ok(Array.isArray(scene1.walls) && scene1.walls.length === world.scenes.lobby.walls.length, 'scene walls');
  ok(scene1.interactables.every((i) => Object.keys(i).sort().join() === 'id,kind,label,r,x,y'), 'interactables have only id,kind,x,y,r,label');
  eq(scene1.shutters[0].id, 'S1', 'scene shutters');
  eq(scene1.doors[0].id, 'D_SEC', 'scene doors');
  const ph1 = await phone.waitFrame('phscene', null, 3000, 0);
  eq(ph1.id, 'lobby', 'phscene lobby');
  eq(ph1.cameras.length, 4, 'phscene cameras');
  ok(ph1.controls.some((c) => c.id === 'S1') && ph1.controls.some((c) => c.id === 'BC'), 'phscene controls');
  let st = await until(() => pc.last.pc && pc.last.pc.phase === 'prologue' && pc.last.pc, 3000, 'pc prologue state');
  eq(st.tut, null, 'skipTutorial start: pc.tut null');
  eq(st.scene, 'lobby', 'pc scene lobby');
  ok(st.cutscene && st.cutscene.id === 'intro' && st.cutscene.lines.length >= 1, 'intro cutscene active');
  await phone.waitFrame('cutscene', (m) => m.active === true, 2000, 0);
  eq(st.player.x, 120, 'player starts at lobby start x');
  eq(st.player.y, 320, 'player starts at lobby start y');
  eq(st.shutters[0].open, false, 'S1 starts closed');
  eq(st.doors[0].open, false, 'D_SEC starts closed');
  eq(st.lights, true, 'lights default on');
  eq(st.objective, story.objectives ? story.objectives.lobby_b : 'objectives.lobby_b', 'B objective lobby_b');
  const ph0 = await until(() => phone.last.ph && phone.last.ph.phase === 'prologue' && phone.last.ph, 3000, 'ph state');
  eq(ph0.objective, story.objectives ? story.objectives.lobby_a : 'objectives.lobby_a', 'A objective lobby_a');
  eq(ph0.mode, 'normal', 'default mode normal');
  eq(ph0.tut, null, 'skipTutorial start: ph.tut null');
  // tutorial events / messages are ignored outside ch0
  phone.send({ t: 'tutEv', ev: 'enlarge' });
  pc.send({ t: 'skipTutorial' });
  await sleep(120);
  eq(pc.last.pc.phase, 'prologue', 'skipTutorial message outside ch0 ignored');
  ok(pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'intro', 'intro cutscene unaffected by tutEv/skipTutorial outside ch0');
  eq(phone.last.ph.tut, null, 'ph.tut stays null outside ch0');

  // controls locked during the cutscene
  pc.send({ t: 'input', mx: 1, my: 0, aim: 0 });
  await sleep(300);
  eq(pc.last.pc.player.x, 120, 'input ignored while cutscene active');
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });
  pc.send({ t: 'cutsceneDone', id: 'wrong' });
  await sleep(100);
  ok(pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'intro', 'cutsceneDone with wrong id ignored');
  pc.send({ t: 'cutsceneDone' });
  await until(() => pc.last.pc.cutscene === null, 2000, 'intro ended');
  await phone.waitFrame('cutscene', (m) => m.active === false, 2000, 0);

  // desk note
  pc.send({ t: 'dev', cmd: 'teleport', x: 240, y: 150 });
  await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === 'desk_note', 2000, 'nearby desk_note');
  eq(pc.last.pc.nearby.kind, 'note', 'nearby kind note');
  pc.send({ t: 'interact' });
  await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'inspect', 2000, 'note overlay');
  ok(pc.last.pc.overlay.text.length > 0, 'note has text');
  const noteText = pc.last.pc.overlay.text;
  pc.send({ t: 'closeOverlay' });
  await until(() => pc.last.pc.overlay === null, 2000, 'overlay closed');

  // closed shutter blocks
  pc.send({ t: 'dev', cmd: 'teleport', x: 580, y: 320 });
  await until(() => Math.abs(pc.last.pc.player.x - 580) < 1, 2000, 'teleported');
  pc.send({ t: 'input', mx: 1, my: 0, aim: 0 });
  await sleep(800);
  let px = pc.last.pc.player.x;
  ok(px > 600 && px <= 626.5, `B blocked by closed S1 (x=${px})`);
  // phone opens S1
  let mkP = pc.mark();
  let mkA = phone.mark();
  phone.send({ t: 'ctl', id: 'S1' });
  await until(() => pc.last.pc.shutters[0].open === true, 2000, 'S1 open');
  const t1 = await pc.waitFrame('toast', null, 2000, mkP);
  eq(t1.text, story.toasts ? story.toasts.shutter_open : 'toasts.shutter_open', 'PC toast shutter_open');
  await phone.waitFrame('toast', null, 2000, mkA);
  const pcl = await until(() => phone.last.ph && phone.last.ph.controls.find((c) => c.id === 'S1' && c.on === true), 2000, 'phone ctl on');
  ok(pcl, 'phone S1 control reflects on');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.lobby_b_shutter : 'objectives.lobby_b_shutter', 'B objective lobby_b_shutter');
  await sleep(1000);
  px = pc.last.pc.player.x;
  ok(px > 700, `B passes open S1 (x=${px})`);
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });

  // phone sees plaques in normal mode (lobby)
  const phl = await until(() => phone.last.ph && phone.last.ph.scene === 'lobby' && phone.last.ph, 2000, 'ph lobby');
  const plq = phl.entities.filter((e) => e.kind === 'plaque');
  eq(plq.length, 4, 'phone normal mode lobby: 4 plaques');
  eq(plq.filter((e) => ['I', 'II', 'III'].includes(e.mark)).sort((a, b) => a.mark.length - b.mark.length).map((e) => e.digit).join(''), '358', 'plaque digits I,II,III = 358');
  ok(phl.entities.some((e) => e.kind === 'player'), 'phone normal: player visible');
  ok(!phl.entities.some((e) => e.kind === 'glyph_digit'), 'lobby normal: no glyph_digit');

  // keypad
  pc.send({ t: 'dev', cmd: 'teleport', x: 800, y: 310 });
  await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === 'keypad_sec', 2000, 'nearby keypad_sec');
  pc.send({ t: 'interact' });
  await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'keypad', 2000, 'keypad overlay');
  eq(pc.last.pc.overlay.id, 'keypad_sec', 'keypad overlay id');
  eq(pc.last.pc.overlay.len, 3, 'keypad overlay len');
  mkP = pc.mark();
  pc.send({ t: 'submitCode', id: 'keypad_sec', code: '111' });
  let cr = await pc.waitFrame('codeResult', null, 2000, mkP);
  eq(cr.ok, false, 'wrong prologue code rejected');
  const tw = await pc.waitFrame('toast', null, 2000, mkP);
  eq(tw.text, story.toasts ? story.toasts.code_wrong : 'toasts.code_wrong', 'toast code_wrong');
  eq(pc.last.pc.doors[0].open, false, 'door still closed after wrong code');
  ok(pc.last.pc.overlay && pc.last.pc.overlay.type === 'keypad', 'keypad overlay stays after wrong code');
  mkP = pc.mark();
  pc.send({ t: 'submitCode', id: 'keypad_sec', code: '358' });
  cr = await pc.waitFrame('codeResult', null, 2000, mkP);
  eq(cr.ok, true, '358 accepted');
  eq(cr.id, 'keypad_sec', 'codeResult id');
  await until(() => pc.last.pc.doors[0].open === true && pc.last.pc.overlay === null, 2000, 'D_SEC open');
  const tok = await pc.waitFrame('toast', null, 2000, mkP);
  eq(tok.text, story.toasts ? story.toasts.code_ok : 'toasts.code_ok', 'toast code_ok');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.lobby_b_code : 'objectives.lobby_b_code', 'B objective lobby_b_code');
  mkP = pc.mark();
  pc.send({ t: 'interact' });
  const ao = await pc.waitFrame('toast', null, 2000, mkP);
  eq(ao.text, story.toasts ? story.toasts.already_open : 'toasts.already_open', 'toast already_open');

  // walk into monitor room -> broadcast 1 -> title cutscene -> carpark
  mkP = pc.mark();
  mkA = phone.mark();
  pc.send({ t: 'input', mx: 1, my: 0, aim: 0 });
  const bc1 = await pc.waitFrame('broadcast', (m) => m.n === 1, 4000, mkP);
  eq(bc1.ms, world.broadcasts[0].ms, 'broadcast #1 ms');
  eq(bc1.text, story.broadcast1 || 'broadcast1', 'broadcast #1 text');
  const pbc1 = await phone.waitFrame('broadcast', (m) => m.n === 1, 2000, mkA);
  eq(pbc1.n, 1, 'phone gets broadcast #1');
  const vib = await phone.waitFrame('vibrate', (m) => m.pattern.join() === '300,100,300', 2000, mkA);
  ok(vib, 'phone vibrate with broadcast');
  const bcIdx = pc.frames.indexOf(bc1);
  await until(() => pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'title', 4000, 'title cutscene');
  const titleSt = pc.last.pc;
  ok(titleSt.cutscene.titleCard && titleSt.cutscene.titleCard.title, 'title cutscene has titleCard');
  ok(pc.frames.indexOf(titleSt) > bcIdx, 'title cutscene after broadcast #1');
  eq(titleSt.scene, 'lobby', 'still in lobby scene during title');
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });
  pc.send({ t: 'cutsceneDone' });
  const scene2 = await pc.waitFrame('scene', (m) => m.id === 'carpark', 3000, mkP);
  eq(scene2.id, 'carpark', 'scene carpark');
  const phs2 = await phone.waitFrame('phscene', (m) => m.id === 'carpark', 3000, mkA);
  ok(phs2.controls.some((c) => c.id === 'L1'), 'carpark phone controls include L1');
  await until(() => pc.last.pc.phase === 'ch1' && pc.last.pc.scene === 'carpark', 2000, 'phase ch1');
  ok(pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'ch1_intro', 'ch1_intro cutscene');
  eq(pc.last.pc.player.x, 120, 'carpark start x');
  eq(pc.last.pc.player.y, 560, 'carpark start y');
  eq(pc.last.pc.doors[0].id, 'D_GEN', 'carpark door D_GEN');
  pc.send({ t: 'cutsceneDone' });
  await until(() => pc.last.pc.cutscene === null, 2000, 'ch1_intro done');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.ch1_b : 'objectives.ch1_b', 'B objective ch1_b');

  // ------------------------------------------------------------ chapter 1
  section('chapter 1');
  const ph2 = await until(() => phone.last.ph && phone.last.ph.scene === 'carpark' && phone.last.ph.phase === 'ch1' && phone.last.ph, 3000, 'ph ch1');
  eq(ph2.objective, story.objectives ? story.objectives.ch1_a : 'objectives.ch1_a', 'A objective ch1_a');
  ok(!ph2.entities.some((e) => e.kind === 'glyph_digit'), 'phone NORMAL mode carpark: no glyph_digit');
  ok(!ph2.entities.some((e) => e.kind === 'glyph_eye' || e.kind === 'glyph_mark'), 'phone normal: no glyph_eye/glyph_mark');
  ok(!ph2.entities.some((e) => e.kind === 'plaque'), 'carpark: no plaques');

  phone.send({ t: 'setMode', mode: 'night' });
  const phN = await until(() => phone.last.ph.mode === 'night' && phone.last.ph, 2000, 'night mode');
  const gd = phN.entities.filter((e) => e.kind === 'glyph_digit');
  eq(gd.length, 4, 'night mode: 4 glyph_digit');
  eq(['P1', 'P2', 'P3', 'P4'].map((id) => gd.find((g) => g.id === id).digit).join(''), '7294', 'pillar digits P1..P4 = 7,2,9,4');
  ok(phN.entities.some((e) => e.kind === 'glyph_eye'), 'night: glyph_eye (chalk circle)');
  eq(phN.prompt, null, 'no tell_b prompt in chapter 1 night mode');
  ok(phN.watch && phN.watch.max === 2 && phN.watch.ids.length === 0, 'ph.watch always present (max 2, no ids in ch1)');
  ok(phN.entities.some((e) => e.kind === 'glyph_mark'), 'night: glyph_mark follows B in ch1');
  const gm = phN.entities.find((e) => e.kind === 'glyph_mark');
  const pl = phN.entities.find((e) => e.kind === 'player');
  ok(gm && pl && Math.abs(gm.x - pl.x) < 40 && Math.abs(gm.y - pl.y) < 40, 'glyph_mark is at B');

  phone.send({ t: 'setMode', mode: 'tape' });
  const phT = await until(() => phone.last.ph.mode === 'tape' && phone.last.ph, 2000, 'tape mode');
  ok(phT.entities.length > 0 && phT.entities.every((e) => e.kind === 'tape_box' || e.kind === 'tape_text'), 'tape mode: only tape_* entities');
  phone.send({ t: 'setMode', mode: 'bogus' });
  await sleep(100);
  eq(phone.last.ph.mode, 'tape', 'invalid mode ignored');
  phone.send({ t: 'setMode', mode: 'normal' });
  await until(() => phone.last.ph.mode === 'normal', 2000, 'normal mode again');

  // plates
  const cars = world.scenes.carpark.cars;
  for (const c of cars) {
    const it = world.scenes.carpark.interactables.find((i) => i.id === c.id);
    pc.send({ t: 'dev', cmd: 'teleport', x: it.x, y: it.y + 10 });
    await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === c.id, 2000, 'nearby ' + c.id);
    pc.send({ t: 'interact' });
    await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'inspect', 2000, 'plate overlay ' + c.id);
    ok(pc.last.pc.overlay.text.includes(c.plate), `plate text for ${c.id} contains ${c.plate}`);
    ok(pc.last.pc.overlay.text.includes(c.pillar) && pc.last.pc.overlay.text.includes(String(c.rank)), `plate text for ${c.id} has rank + pillar`);
    ok(!/\{(plate|rank|pillar)\}/.test(pc.last.pc.overlay.text), 'plate template placeholders substituted');
    pc.send({ t: 'closeOverlay' });
    await until(() => pc.last.pc.overlay === null, 2000, 'overlay closed');
  }

  // shadow event (phone only)
  mkA = phone.mark();
  mkP = pc.mark();
  pc.send({ t: 'dev', cmd: 'teleport', x: 580, y: 280 });
  const phSh = await until(() => phone.last.ph.entities.some((e) => e.kind === 'shadow') && phone.last.ph, 2000, 'shadow entity');
  const shE = phSh.entities.find((e) => e.kind === 'shadow');
  const off = world.scenes.carpark.shadow.offset;
  ok(Math.abs(shE.x - (580 + off[0])) < 2 && Math.abs(shE.y - (280 + off[1])) < 2, 'shadow at player + offset');
  const shv = await phone.waitFrame('vibrate', (m) => m.pattern.join() === '80,60,200', 2000, mkA);
  ok(shv, 'phone vibrate on shadow');
  await until(() => !phone.last.ph.entities.some((e) => e.kind === 'shadow'), 3000, 'shadow disappears');
  phone.send({ t: 'setMode', mode: 'night' });
  pc.send({ t: 'dev', cmd: 'teleport', x: 120, y: 560 });
  pc.send({ t: 'dev', cmd: 'teleport', x: 580, y: 280 });
  await sleep(300);
  ok(!phone.last.ph.entities.some((e) => e.kind === 'shadow'), 'shadow only triggers the first time');
  phone.send({ t: 'setMode', mode: 'normal' });

  // lights + broadcast control with cooldown
  mkP = pc.mark();
  phone.send({ t: 'ctl', id: 'L1' });
  await until(() => pc.last.pc.lights === false && phone.last.ph.lights === false, 2000, 'lights off');
  ok(phone.last.ph.controls.find((c) => c.id === 'L1').on === false, 'L1 control on=false');
  phone.send({ t: 'ctl', id: 'L1' });
  await until(() => pc.last.pc.lights === true, 2000, 'lights on');
  mkP = pc.mark();
  mkA = phone.mark();
  phone.send({ t: 'ctl', id: 'BC' });
  const bct = await pc.waitFrame('broadcast', (m) => m.n === 0, 2000, mkP);
  eq(bct.ms, 3000, 'test broadcast ms');
  eq(bct.text, story.broadcast_test || 'broadcast_test', 'test broadcast text');
  await phone.waitFrame('broadcast', (m) => m.n === 0, 2000, mkA);
  phone.send({ t: 'ctl', id: 'BC' });
  await sleep(300);
  eq(pc.since(mkP, 'broadcast', (m) => m.n === 0).length, 1, 'BC cooldown: second press within 5 s ignored');
  phone.send({ t: 'ctl', id: 'S1' }); // not a carpark control
  phone.send({ t: 'ctl', id: 'nope' });

  // generator keypad
  pc.send({ t: 'dev', cmd: 'teleport', x: 770, y: 555 });
  await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === 'keypad_gen', 2000, 'nearby keypad_gen');
  pc.send({ t: 'interact' });
  await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'keypad' && pc.last.pc.overlay.len === 4, 2000, 'gen keypad');
  mkP = pc.mark();
  pc.send({ t: 'submitCode', id: 'keypad_gen', code: '358' });
  cr = await pc.waitFrame('codeResult', null, 2000, mkP);
  eq(cr.ok, false, 'prologue code rejected at generator');
  pc.send({ t: 'submitCode', id: 'keypad_gen', code: '2479' }); // right digits, wrong order
  cr = await pc.waitFrame('codeResult', (m) => true, 2000, pc.mark());
  eq(cr.ok, false, 'wrong order rejected');
  // walking into the closed generator door must not reach z_gen
  pc.send({ t: 'input', mx: 1, my: 0, aim: 0 });
  await sleep(500);
  ok(pc.last.pc.player.x < 800, `closed D_GEN blocks (x=${pc.last.pc.player.x})`);
  ok(pc.last.pc.cutscene === null, 'no ch1_end while D_GEN closed');
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });
  mkP = pc.mark();
  pc.send({ t: 'submitCode', id: 'keypad_gen', code: '9742' });
  cr = await pc.waitFrame('codeResult', null, 2000, mkP);
  eq(cr.ok, true, '9742 accepted');
  await until(() => pc.last.pc.doors.find((d) => d.id === 'D_GEN').open === true, 2000, 'D_GEN open');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.ch1_b_open : 'objectives.ch1_b_open', 'B objective ch1_b_open');
  // walk into generator room
  pc.pushed = pc.mark();
  pc.send({ t: 'dev', cmd: 'teleport', x: 770, y: 555 });
  await sleep(100);
  pc.send({ t: 'input', mx: 1, my: 0, aim: 0 });
  await until(() => pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'ch1_end', 4000, 'ch1_end cutscene');
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });
  ok(pc.last.pc.phase === 'ch1', 'still phase ch1 during ch1_end cutscene');
  await phone.waitFrame('cutscene', (m) => m.active === true, 2000, mkP - mkP);
  ok(phone.last.cutscene.active === true, 'phone sees ch1_end cutscene active');
  eq(pc.last.pc.ending, null, 'no ending yet during cutscene');
  mkA = phone.mark();
  const mkCh2P = pc.mark();
  const mkCh2A = phone.mark();
  pc.send({ t: 'cutsceneDone' });

  // ------------------------------------------------------------ chapter 2
  section('chapter 2: flow');
  await until(() => pc.last.pc.phase === 'ch2' && pc.last.pc.scene === 'mall' && pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'ch2_intro', 3000, 'ch1_end -> mall/ch2 + ch2_intro');
  eq(pc.last.pc.ending, null, 'no ending after ch1_end any more');
  const sceneMall = await pc.waitFrame('scene', (m) => m.id === 'mall', 2000, mkCh2P);
  ok(sceneMall.interactables.every((i) => Object.keys(i).sort().join() === 'id,kind,label,r,x,y'), 'mall interactables only id,kind,x,y,r,label');
  ok(['n_diary', 'n_notice', 'n_ledger', 'door_shop3', 'lock_up'].every((id) => sceneMall.interactables.some((i) => i.id === id)), 'mall static interactables present');
  const phsMall = await phone.waitFrame('phscene', (m) => m.id === 'mall', 2000, mkCh2A);
  eq(phsMall.controls.map((c) => c.id).join(), 'BC', 'mall phone controls = BC only');
  eq(pc.last.pc.player.x, 300, 'mall start x');
  eq(pc.last.pc.player.y, 570, 'mall start y');
  eq(pc.last.pc.keys, 0, 'keys 0 at mall start');
  eq(pc.last.pc.keysNeeded, 3, 'keysNeeded 3');
  eq(pc.last.pc.dolls.length, 12, '12 dolls');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.ch2_b : 'objectives.ch2_b', 'B objective ch2_b');
  await until(() => phone.last.ph.phase === 'ch2' && phone.last.ph.scene === 'mall', 2000, 'ph ch2');
  eq(phone.last.ph.objective, story.objectives ? story.objectives.ch2_a : 'objectives.ch2_a', 'A objective ch2_a');
  await phone.waitFrame('cutscene', (m) => m.active === true, 2000, mkCh2A);
  pc.send({ t: 'input', mx: 1, my: 0, aim: 0 });
  await sleep(200);
  eq(pc.last.pc.player.x, 300, 'B locked during ch2_intro');
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });
  pc.send({ t: 'cutsceneDone' });
  await until(() => pc.last.pc.cutscene === null, 2000, 'ch2_intro done');

  // -------- helpers for ch2
  const dolls = () => pc.last.pc.dolls;
  const dollOf = (id) => dolls().find((d) => d.id === id);
  const dd = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const cfgD = world.scenes.mall.dolls;
  const startP = world.scenes.mall.start;
  const near = (a, b, e) => Math.abs(a - b) <= (e || 0.35);
  const sameDolls = (a, b) => a.length === b.length && a.every((d, i) => d.id === b[i].id && near(d.x, b[i].x) && near(d.y, b[i].y));
  const snap = () => JSON.parse(JSON.stringify(dolls()));
  const isInit = () => dolls().every((d) => { const c = cfgD.list.find((x) => x.id === d.id); return c && near(d.x, c.x) && near(d.y, c.y); });
  async function freshCh2() {
    pc.send({ t: 'dev', cmd: 'skipToCh2' });
    await until(() => pc.last.pc.phase === 'ch2' && pc.last.pc.keys === 0 && pc.last.pc.player.x === startP[0] && pc.last.pc.player.y === startP[1] && pc.last.pc.cutscene === null && isInit() && phone.last.ph.watch.ids.length === 0 && phone.last.ph.entities.filter((e) => e.kind === 'doll').every((e) => !e.watched), 2000, 'fresh ch2');
  }
  async function tp(x, y) {
    pc.send({ t: 'dev', cmd: 'teleport', x, y });
    await until(() => near(pc.last.pc.player.x, x, 1) && near(pc.last.pc.player.y, y, 1), 2000, `teleport ${x},${y}`);
  }
  async function standNear(id, d) {
    const D = dollOf(id);
    const c = cfgD.center;
    const l = Math.hypot(D.x - c[0], D.y - c[1]) || 1;
    await tp(Math.round(D.x + ((D.x - c[0]) / l) * (d || 40)), Math.round(D.y + ((D.y - c[1]) / l) * (d || 40)));
    await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === id, 2000, 'nearby doll ' + id);
  }
  const watchIds = () => phone.last.ph.watch.ids.join();
  const phDolls = () => phone.last.ph.entities.filter((e) => e.kind === 'doll');
  const tellText = (k, fb) => (story.toasts && story.toasts[k]) || fb;

  // -------- watch set: cap 2, oldest dropped, advance + cooldown
  section('chapter 2: watch / advance / cooldown');
  await freshCh2();
  {
    const ph = phone.last.ph;
    eq(ph.watch.max, 2, 'ph.watch.max 2');
    eq(ph.watch.cooldownMs, 700, 'ph.watch.cooldownMs from env override');
    const pd = phDolls();
    eq(pd.length, 12, 'phone sees 12 dolls (normal mode)');
    ok(pd.every((d) => d.watched === false && typeof d.n === 'number'), 'no doll watched initially, n numbers present');
    eq(pd.map((d) => d.n).sort((a, b) => a - b).join(), '1,2,3,4,5,6,7,8,9,10,11,12', 'doll numbers 1..12');
    const init = snap();
    phone.send({ t: 'watch', id: 'nope' });
    phone.send({ t: 'watch' });
    pc.send({ t: 'watch', id: 'd1' }); // wrong role
    await sleep(150);
    ok(sameDolls(snap(), init) && watchIds() === '', 'invalid / wrong-role watch ignored');
    const t0 = Date.now();
    phone.send({ t: 'watch', id: 'd1' });
    await until(() => watchIds() === 'd1' && !sameDolls(snap(), init), 2000, 'first watch advances dolls');
    const after1 = snap();
    ok(near(dollOf('d1').x, init.find((d) => d.id === 'd1').x) && near(dollOf('d1').y, init.find((d) => d.id === 'd1').y), 'watched d1 frozen');
    for (const d of init) {
      if (d.id === 'd1') continue;
      const nd = dollOf(d.id);
      const before = dd(d, { x: startP[0], y: startP[1] });
      const after = dd(nd, { x: startP[0], y: startP[1] });
      ok(near(before - after, 18, 0.5), `unwatched ${d.id} advanced stepPx toward B (${(before - after).toFixed(2)})`);
    }
    ok(phDolls().find((d) => d.id === 'd1').watched === true, 'phone entity d1 watched:true');
    phone.send({ t: 'watch', id: 'd2' });
    await until(() => watchIds() === 'd1,d2', 2000, 'watch d2');
    phone.send({ t: 'watch', id: 'd3' });
    await until(() => watchIds() === 'd2,d3', 2000, 'watch cap 2: oldest (d1) dropped');
    await sleep(120);
    ok(Date.now() - t0 < 650, 'test timing sane (inside cooldown)');
    ok(sameDolls(snap(), after1), 'changes inside cooldown do not advance dolls');
    ok(phDolls().filter((d) => d.watched).map((d) => d.id).sort().join() === 'd2,d3', 'phone entities flag only d2,d3 watched');
    await sleep(Math.max(0, 760 - (Date.now() - t0)));
    const before2 = snap();
    phone.send({ t: 'watch', id: 'd3' }); // toggle off
    await until(() => watchIds() === 'd2' && !sameDolls(snap(), before2), 2000, 'unwatch after cooldown advances');
    const B = { x: startP[0], y: startP[1] };
    ok(near(dollOf('d2').x, before2.find((d) => d.id === 'd2').x) && near(dollOf('d2').y, before2.find((d) => d.id === 'd2').y), 'd2 (still watched) frozen');
    for (const id of ['d1', 'd3', 'd4']) {
      const o = before2.find((d) => d.id === id);
      ok(near(dd(o, B) - dd(dollOf(id), B), 18, 0.5), `${id} advanced after the set changed (incl. dropped d1 and just-unwatched d3)`);
    }
    // jumping straight to a third doll is a drop too
    await sleep(750);
    phone.send({ t: 'watch', id: 'd5' });
    phone.send({ t: 'watch', id: 'd6' });
    await until(() => watchIds() === 'd5,d6', 2000, 'second add drops d2 as oldest');
  }

  // -------- safe zones, creep, blind rects, tell_b (night)
  section('chapter 2: safe zones / creep / blind');
  process.env.CT_CREEP_MS = '400';
  await freshCh2();
  await tp(100, 300); // inside z_shop1 (safe + blind)
  {
    const init = snap();
    phone.send({ t: 'watch', id: 'd1' });
    await until(() => watchIds() === 'd1', 2000, 'watch inside shop');
    await sleep(1100);
    ok(sameDolls(snap(), init), 'no advance and no creep while B is inside a safe zone');
    ok(!phone.last.ph.entities.some((e) => e.kind === 'player'), 'phone: no player entity while B is in a blind rect (normal)');
    ok(phDolls().length === 12, 'phone still sees dolls while B is blind');
    const mkB = phone.mark();
    phone.send({ t: 'setMode', mode: 'night' });
    await until(() => phone.last.ph.mode === 'night', 2000, 'night');
    await sleep(120);
    ok(!phone.last.ph.entities.some((e) => e.kind === 'player' || e.kind === 'glyph_mark'), 'phone night: no player / glyph_mark in blind rect');
    ok(phone.last.ph.entities.some((e) => e.kind === 'doll'), 'phone night: dolls visible');
    // ---- tell_b prompt (first night mode in ch2)
    const pr = phone.last.ph.prompt;
    ok(pr && pr.id === 'tell_b' && typeof pr.text === 'string' && pr.text.length > 0, 'tell_b prompt appears in night mode in ch2');
    eq(pr.choices.map((c) => c.id).join(), 'tell,hide', 'tell_b choices tell,hide');
    ok(pr.choices.every((c) => typeof c.label === 'string' && c.label.length > 0), 'tell_b choice labels');
    if (story.prompts && story.prompts.tell_b) {
      eq(pr.text, story.prompts.tell_b.text, 'tell_b text from story');
      eq(pr.choices[0].label, story.prompts.tell_b.choices.tell, 'tell_b tell label from story');
    }
    phone.send({ t: 'choice', id: 'tell_b', choice: 'bogus' });
    await sleep(100);
    ok(phone.last.ph.prompt !== null, 'invalid tell_b choice ignored');
    const mkT = pc.mark();
    phone.send({ t: 'choice', id: 'tell_b', choice: 'tell' });
    await until(() => phone.last.ph.prompt === null, 2000, 'prompt cleared after choice');
    const tt = await pc.waitFrame('toast', null, 2000, mkT);
    const expectT = story.toasts && story.toasts.tell_b_told;
    ok(typeof tt.text === 'string' && tt.text.length > 0 && (!expectT || tt.text === expectT), 'PC toast on tell');
    phone.send({ t: 'choice', id: 'tell_b', choice: 'hide' });
    await sleep(150);
    eq(pc.since(mkT, 'toast').length, 1, 'tell_b: first choice wins, nothing more sent to PC');
    phone.send({ t: 'setMode', mode: 'normal' });
    await until(() => phone.last.ph.mode === 'normal', 2000, 'normal again');
    phone.send({ t: 'setMode', mode: 'night' });
    await sleep(150);
    eq(phone.last.ph.prompt, null, 'prompt does not come back after the choice');
    phone.send({ t: 'setMode', mode: 'normal' });
    void mkB;
  }
  // creep: leaving the shop resets the creep timer; creep skips watched dolls
  {
    const init = snap();
    await tp(startP[0], startP[1]);
    await sleep(180);
    ok(sameDolls(snap(), init), 'creep timer reset when B leaves the shop (no immediate creep)');
    await sleep(750);
    ok(!sameDolls(snap(), init), 'creep advances unwatched dolls');
    const d2o = init.find((d) => d.id === 'd2');
    const B = { x: startP[0], y: startP[1] };
    ok(dd(d2o, B) - dd(dollOf('d2'), B) >= 17, 'd2 crept at least one step');
    ok(near(dollOf('d1').x, init.find((d) => d.id === 'd1').x) && near(dollOf('d1').y, init.find((d) => d.id === 'd1').y), 'creep skips watched d1');
  }
  process.env.CT_CREEP_MS = '100000';

  // -------- caught
  section('chapter 2: caught');
  await freshCh2();
  pc.send({ t: 'dev', cmd: 'giveKeys' });
  await until(() => pc.last.pc.keys === 3, 2000, 'giveKeys');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.ch2_b_lock : 'objectives.ch2_b_lock', 'B objective ch2_b_lock with 3 keys');
  { const d1w = world.scenes.mall.dolls.list.find((d) => d.id === 'd1'); await tp(d1w.x, d1w.y + 32); } // 32 px from d1
  {
    const mkP2 = pc.mark();
    const mkA2 = phone.mark();
    await sleep(150);
    ok(pc.since(mkP2, 'caught').length === 0, 'not caught while no doll moves');
    phone.send({ t: 'watch', id: 'd5' }); // first change -> advance -> d1 reaches catchR
    const cu = await pc.waitFrame('caught', null, 2000, mkP2);
    ok(cu, 'PC gets caught event');
    const ct = await pc.waitFrame('toast', null, 2000, mkP2);
    ok(ct.text && ct.text.length > 0 && (!story.toasts || !story.toasts.caught || ct.text === story.toasts.caught), 'PC caught toast');
    await phone.waitFrame('caught', null, 2000, mkA2);
    const pt = await phone.waitFrame('toast', null, 2000, mkA2);
    ok(pt.text && (!story.toasts || !story.toasts.caught_ph || pt.text === story.toasts.caught_ph), 'phone caught_ph toast');
    await until(() => pc.last.pc.player.x === startP[0] && pc.last.pc.player.y === startP[1] && isInit() && watchIds() === '', 2000, 'caught resets B, dolls, watch set');
    eq(pc.last.pc.keys, 3, 'keys kept after being caught');
  }

  // -------- jump scare 1 (door_shop3)
  section('chapter 2: door_shop3 jump scare');
  await freshCh2();
  await tp(480, 197);
  await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === 'door_shop3', 2000, 'nearby door_shop3');
  eq(pc.last.pc.nearby.kind, 'door', 'door_shop3 kind door');
  eq(pc.last.pc.doors.find((d) => d.id === 'D_SHOP3').open, false, 'D_SHOP3 starts closed');
  {
    const mkP3 = pc.mark();
    const mkA3 = phone.mark();
    pc.send({ t: 'interact' });
    const js = await pc.waitFrame('jumpscare', null, 2000, mkP3);
    eq(js.kind, 'doll_face', 'jumpscare kind');
    eq(js.ms, 900, 'jumpscare ms');
    const jt = await pc.waitFrame('toast', null, 2000, mkP3);
    ok(jt.text && (!story.toasts || !story.toasts.jumpscare1 || jt.text === story.toasts.jumpscare1), 'jumpscare1 toast');
    await phone.waitFrame('vibrate', (m) => m.pattern.join() === '200,80,200,80,400', 2000, mkA3);
    await until(() => pc.last.pc.doors.find((d) => d.id === 'D_SHOP3').open === true && phone.last.ph.doors.find((d) => d.id === 'D_SHOP3').open === true, 2000, 'D_SHOP3 open');
    const mkP4 = pc.mark();
    pc.send({ t: 'interact' });
    const ao2 = await pc.waitFrame('toast', null, 2000, mkP4);
    eq(ao2.text, story.toasts ? story.toasts.already_open : 'toasts.already_open', 'already_open on the open door');
    await sleep(100);
    eq(pc.since(mkP3, 'jumpscare').length, 1, 'jump scare fires only once');
  }

  // -------- notes
  section('chapter 2: notes');
  const mallNoteTexts = [];
  for (const id of ['n_diary', 'n_notice', 'n_ledger']) {
    const it = world.scenes.mall.interactables.find((i) => i.id === id);
    await tp(it.x, it.y + 20);
    await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === id, 2000, 'nearby ' + id);
    pc.send({ t: 'interact' });
    await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'inspect', 2000, 'note overlay ' + id);
    const txt = pc.last.pc.overlay.text;
    ok(txt && txt.length > 0, `${id} has text`);
    if (story.notes && story.notes[id]) {
      eq(txt, story.notes[id].text, `${id} text from story`);
      eq(pc.last.pc.overlay.title, story.notes[id].title, `${id} title from story`);
    }
    mallNoteTexts.push(txt);
    pc.send({ t: 'closeOverlay' });
    await until(() => pc.last.pc.overlay === null, 2000, 'overlay closed');
  }
  if (story.notes && story.notes.n_notice) {
    const numerals = { d3: ['三號', '3號'], d7: ['七號', '7號'], d11: ['十一號', '11號'] };
    const hit = (txt) => Object.keys(numerals).filter((k) => numerals[k].some((n) => txt.includes(n)));
    ok(mallNoteTexts[1].includes('七樓自修室'), 'notice mentions 七樓自修室');
    ok(mallNoteTexts.every((t) => hit(t).length >= 1), 'each note names at least one key doll');
    eq([...new Set(mallNoteTexts.flatMap(hit))].sort().join(), 'd11,d3,d7', 'notes together name exactly the three key dolls');
  }

  // -------- dolls: unwatched cannot give keys, 3 key dolls only, lock
  section('chapter 2: doll interaction / keys / lock / exit');
  await freshCh2();
  await standNear('d3');
  {
    const mkP5 = pc.mark();
    pc.send({ t: 'interact' });
    const ut = await pc.waitFrame('toast', null, 2000, mkP5);
    ok(ut.text && (!story.toasts || !story.toasts.doll_unwatched || ut.text === story.toasts.doll_unwatched), 'unwatched doll: doll_unwatched toast');
    await sleep(150);
    eq(pc.last.pc.keys, 0, 'unwatched key doll gives no key');
    eq(pc.last.pc.overlay, null, 'unwatched doll: no overlay');
    ok(/^號|公仔|doll/.test(pc.last.pc.nearby.label) || pc.last.pc.nearby.label.length > 0, 'doll nearby label present');
    eq(pc.last.pc.nearby.kind, 'doll', 'nearby kind doll');
  }
  // first watch change advances once; afterwards the cooldown is pushed out so dolls hold still
  await tp(startP[0], startP[1]);
  phone.send({ t: 'watch', id: 'd1' });
  await until(() => watchIds() === 'd1' && !isInit(), 2000, 'initial advance');
  process.env.CT_MIN_SWITCH_MS = '1000000';
  const keyDolls = cfgD.keyDolls;
  for (let n = 1; n <= 12; n++) {
    const id = 'd' + n;
    await standNear(id, id === 'd1' ? -40 : 40); // d1 sits next to door_shop3: approach from inside the ring
    if (!phone.last.ph.watch.ids.includes(id)) {
      phone.send({ t: 'watch', id });
      await until(() => phone.last.ph.watch.ids.includes(id), 2000, 'watch ' + id);
    }
    const keysBefore = pc.last.pc.keys;
    const isKey = keyDolls.includes(id);
    const mkP6 = pc.mark();
    pc.send({ t: 'interact' });
    await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'inspect', 2000, 'doll overlay ' + id);
    eq(pc.last.pc.keys, keysBefore + (isKey ? 1 : 0), `${id}: ${isKey ? 'key doll gives exactly one key' : 'no key'}`);
    ok(pc.last.pc.overlay.title.includes(String(n)), `${id} overlay title carries the number`);
    if (isKey) {
      const kt = await pc.waitFrame('toast', null, 2000, mkP6);
      ok(kt.text && (!story.toasts || !story.toasts.key_taken || kt.text === story.toasts.key_taken), `${id}: key_taken toast`);
    }
    const firstText = pc.last.pc.overlay.text;
    pc.send({ t: 'closeOverlay' });
    await until(() => pc.last.pc.overlay === null, 2000, 'overlay closed');
    if (isKey) {
      pc.send({ t: 'interact' });
      await until(() => pc.last.pc.overlay && pc.last.pc.overlay.type === 'inspect', 2000, 'second overlay ' + id);
      eq(pc.last.pc.keys, keysBefore + 1, `${id}: key only given once`);
      ok(pc.last.pc.overlay.text !== firstText || !story.templates, `${id}: second look shows the empty text`);
      pc.send({ t: 'closeOverlay' });
      await until(() => pc.last.pc.overlay === null, 2000, 'overlay closed');
    }
    if (id === 'd7') {
      // 2 keys: the lock refuses
      await tp(480, 430);
      await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === 'lock_up', 2000, 'nearby lock_up');
      eq(pc.last.pc.nearby.kind, 'lock', 'lock kind');
      eq(pc.last.pc.objective, story.objectives ? story.objectives.ch2_b : 'objectives.ch2_b', 'objective still ch2_b with 2 keys');
      const mkL = pc.mark();
      pc.send({ t: 'interact' });
      const lt = await pc.waitFrame('toast', null, 2000, mkL);
      ok(lt.text && !/\{(have|need)\}/.test(lt.text), 'lock_need_keys toast, placeholders substituted');
      await sleep(100);
      eq(pc.last.pc.shutters.find((x) => x.id === 'S_UP').open, false, 'S_UP stays closed with 2 keys');
    }
  }
  process.env.CT_MIN_SWITCH_MS = '700';
  eq(pc.last.pc.keys, 3, 'exactly 3 keys from the 3 key dolls');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.ch2_b_lock : 'objectives.ch2_b_lock', 'objective ch2_b_lock');
  await tp(480, 430);
  await until(() => pc.last.pc.nearby && pc.last.pc.nearby.id === 'lock_up', 2000, 'nearby lock_up again');
  {
    const mkL2 = pc.mark();
    pc.send({ t: 'interact' });
    const lo = await pc.waitFrame('toast', null, 2000, mkL2);
    ok(lo.text && (!story.toasts || !story.toasts.lock_open || lo.text === story.toasts.lock_open), 'lock_open toast');
    await until(() => pc.last.pc.shutters.find((x) => x.id === 'S_UP').open === true && phone.last.ph.shutters.find((x) => x.id === 'S_UP').open === true, 2000, 'S_UP open');
    eq(pc.last.pc.objective, story.objectives ? story.objectives.ch2_b_open : 'objectives.ch2_b_open', 'objective ch2_b_open');
  }
  // walk through the open shutter into z_up
  pc.send({ t: 'input', mx: 0, my: -1, aim: -Math.PI / 2 });
  await until(() => pc.last.pc.cutscene && pc.last.pc.cutscene.id === 'ch2_end', 4000, 'ch2_end cutscene');
  pc.send({ t: 'input', mx: 0, my: 0, aim: 0 });
  eq(pc.last.pc.phase, 'ch2', 'still ch2 during ch2_end cutscene');
  eq(pc.last.pc.ending, null, 'no ending yet during ch2_end');
  mkA = phone.mark();
  pc.send({ t: 'cutsceneDone' });
  await until(() => pc.last.pc.phase === 'end' && pc.last.pc.ending, 2000, 'end phase');
  const end = pc.last.pc.ending;
  eq(end.title, story.ui ? story.ui.endTitle : 'ui.endTitle', 'ending title');
  eq(end.body, story.ui ? story.ui.endBody : 'ui.endBody', 'ending body');
  eq(end.choice, null, 'ending choice null initially');
  eq(end.debrief, null, 'ending debrief null initially');
  eq(pc.last.pc.objective, story.objectives ? story.objectives.ch2_done : 'objectives.ch2_done', 'B objective ch2_done');
  eq(phone.last.ph.objective, story.objectives ? story.objectives.ch2_done : 'objectives.ch2_done', 'A objective ch2_done');

  // special message
  const sp = await phone.waitFrame('special', null, 2000, mkA);
  eq(sp.id, 'special_demo', 'special id');
  eq(sp.text, story.special ? story.special.text : 'special.text', 'special text');
  eq(sp.choices.map((c) => c.id).join(), 'accept,refuse,ignore', 'special choices');
  ok(sp.choices.every((c) => typeof c.label === 'string'), 'special choice labels');
  await until(() => phone.last.ph.phase === 'end' && phone.last.ph.special && phone.last.ph.special.id === 'special_demo', 2000, 'ph.special');
  eq(phone.last.ph.chosen, null, 'ph.chosen null before choice');
  phone.send({ t: 'choice', id: 'special_demo', choice: 'bogus' });
  phone.send({ t: 'choice', id: 'other', choice: 'accept' });
  pc.send({ t: 'choice', id: 'special_demo', choice: 'accept' }); // wrong role
  await sleep(200);
  eq(pc.last.pc.ending.choice, null, 'invalid / wrong-role choices ignored');
  phone.send({ t: 'choice', id: 'special_demo', choice: 'refuse' });
  await until(() => pc.last.pc.ending.choice === 'refuse', 2000, 'choice reflected in pc');
  eq(pc.last.pc.ending.debrief, story.ui && story.ui.debrief ? story.ui.debrief.refuse : 'ui.debrief.refuse', 'debrief text for refuse');
  phone.send({ t: 'choice', id: 'special_demo', choice: 'accept' });
  await sleep(200);
  eq(pc.last.pc.ending.choice, 'refuse', 'first valid choice wins');
  eq(phone.last.ph.chosen, 'refuse', 'ph.chosen reflects choice');
  eq(phone.last.ph.special, null, 'ph.special cleared after choice');

  // ------------------------------------------------------------ reconnect + dev commands (same room)
  section('reconnect / dev commands');
  phone.close();
  await until(() => pc.last.lobby.phone === false, 2000, 'lobby phone false after disconnect');
  const phone2 = await mk('phone');
  phone2.send({ t: 'hello', role: 'phone', room: ROOM });
  await phone2.waitFrame('welcome', null, 2000, 0);
  const rs = await phone2.waitFrame('phscene', null, 2000, 0);
  eq(rs.id, 'mall', 'phone reconnect gets phscene');
  await phone2.waitFrame('ph', (m) => m.phase === 'end' && m.chosen === 'refuse', 2000, 0);
  ok(true, 'phone reconnect gets ph state');
  // pc reconnect while phone present
  pc.close();
  await until(() => phone2.last.lobby.pc === false, 2000, 'lobby pc false');
  const pc2 = await mk('pc');
  pc2.send({ t: 'hello', role: 'pc', room: ROOM });
  const w2 = await pc2.waitFrame('welcome', null, 2000, 0);
  eq(w2.room, ROOM, 'pc reconnect same room');
  ok(w2.qrSvg && w2.joinUrl, 'pc reconnect welcome has joinUrl/qr');
  const sc2 = await pc2.waitFrame('scene', null, 2000, 0);
  eq(sc2.id, 'mall', 'pc reconnect gets scene');
  await pc2.waitFrame('pc', (m) => m.phase === 'end' && m.ending && m.ending.choice === 'refuse', 2000, 0);
  ok(true, 'pc reconnect gets state');
  // second pc takes over the slot; old one is dropped
  const pc3 = await mk('pc');
  pc3.send({ t: 'hello', role: 'pc', room: ROOM });
  await pc3.waitFrame('welcome', null, 2000, 0);
  await until(() => pc2.closed, 2000, 'old pc socket closed on takeover');

  // dev: reset
  pc3.send({ t: 'dev', cmd: 'reset' });
  await until(() => pc3.last.pc && pc3.last.pc.phase === 'prologue' && pc3.last.pc.scene === 'lobby' && pc3.last.pc.cutscene && pc3.last.pc.cutscene.id === 'intro', 2000, 'reset to prologue');
  eq(pc3.last.pc.ending, null, 'reset clears ending');
  await until(() => phone2.last.ph.chosen === null && phone2.last.ph.special === null, 2000, 'reset clears choice');
  // dev: skipToCh1 (skips cutscene)
  phone2.send({ t: 'dev', cmd: 'skipToCh1' });
  await until(() => pc3.last.pc.phase === 'ch1' && pc3.last.pc.scene === 'carpark' && pc3.last.pc.cutscene === null, 2000, 'skipToCh1');
  eq(pc3.last.pc.doors[0].open, false, 'skipToCh1: D_GEN closed');
  eq(pc3.last.pc.dolls.length, 0, 'no dolls outside the mall');
  // dev: skipToCh2 / giveKeys (second pair of clients, tell_b 'hide' path after a full reset)
  pc3.send({ t: 'dev', cmd: 'giveKeys' });
  await sleep(150);
  eq(pc3.last.pc.keys, 0, 'giveKeys ignored outside chapter 2');
  phone2.send({ t: 'setMode', mode: 'night' });
  await until(() => phone2.last.ph.mode === 'night', 2000, 'night in ch1 (reset test)');
  eq(phone2.last.ph.prompt, null, 'no tell_b prompt in ch1');
  phone2.send({ t: 'choice', id: 'tell_b', choice: 'tell' }); // before the prompt: ignored
  pc3.send({ t: 'dev', cmd: 'skipToCh2' });
  await until(() => pc3.last.pc.phase === 'ch2' && pc3.last.pc.scene === 'mall' && pc3.last.pc.cutscene === null, 2000, 'skipToCh2');
  eq(pc3.last.pc.keys, 0, 'skipToCh2: keys 0');
  eq(pc3.last.pc.dolls.length, 12, 'skipToCh2: 12 dolls');
  const pr2 = await until(() => phone2.last.ph.scene === 'mall' && phone2.last.ph.prompt && phone2.last.ph.prompt, 2000, 'tell_b prompt (already in night mode when ch2 starts)');
  eq(pr2.id, 'tell_b', 'tell_b prompt id (after reset)');
  const mkH = pc3.mark();
  phone2.send({ t: 'choice', id: 'tell_b', choice: 'hide' });
  await until(() => phone2.last.ph.prompt === null, 2000, 'prompt cleared on hide');
  await sleep(150);
  eq(pc3.since(mkH, 'toast').length, 0, 'hide: nothing sent to PC');
  pc3.send({ t: 'dev', cmd: 'giveKeys' });
  await until(() => pc3.last.pc.keys === 3, 2000, 'giveKeys in ch2');
  // dev: special
  const mkS = phone2.mark();
  pc3.send({ t: 'dev', cmd: 'special' });
  await phone2.waitFrame('special', null, 2000, mkS);
  eq(pc3.last.pc.phase, 'ch2', 'dev special keeps phase');
  // teleport outside bounds is clamped
  pc3.send({ t: 'dev', cmd: 'teleport', x: -50, y: 9999 });
  await until(() => pc3.last.pc.player.x === 0 && pc3.last.pc.player.y === 640, 2000, 'teleport clamped');

  // ------------------------------------------------------------ info hiding scan
  section('information hiding scan');
  const pcFrames = [...pc.frames, ...pc2.frames, ...pc3.frames];
  const phFrames = [...phone.frames, ...phone2.frames];
  ok(pcFrames.length > 100 && phFrames.length > 100, `scanned many frames (pc ${pcFrames.length}, phone ${phFrames.length})`);
  // welcome frames carry joinUrl (random port) and the QR svg: digits there are coincidence, not leaks
  const pcStr = allStrings(pcFrames.filter((f) => f.t !== 'welcome'));
  const phStr = allStrings(phFrames);
  const has = (arr, sub) => arr.some((s) => s.includes(sub));
  for (const bad of ['glyph_digit', 'glyph_eye', 'glyph_mark', 'plaque', 'shadow', 'tape_', 'special', '358', '9742', 'phscene', '"ph"']) {
    ok(!has(pcStr, bad), `no PC frame string contains "${bad}"`);
  }
  for (const bad of ['watched', 'watch', 'tell_b', 'prompt', 'hasKey', 'keyDolls']) {
    ok(!has(pcStr, bad), `no PC frame string/key contains "${bad}"`);
  }
  for (const k of ['digit', 'mark', 'entities', 'pillars', 'cars', 'plate', 'codes', 'code', 'watched', 'watch', 'prompt', 'hasKey', 'keyDolls']) {
    ok(!hasKey(pcFrames, k), `no PC frame has key "${k}"`);
  }
  ok(pcFrames.some((f) => f.t === 'pc' && f.dolls && f.dolls.length === 12 && f.dolls.every((d) => Object.keys(d).sort().join() === 'id,n,x,y')), 'PC doll payload is exactly id,n,x,y');
  ok(pcFrames.every((f) => f.t !== 'pc' || (typeof f.keys === 'number' && f.keysNeeded === 3 && Array.isArray(f.dolls))), 'every pc frame carries dolls/keys/keysNeeded');
  ok(pcFrames.some((f) => f.t === 'jumpscare') && pcFrames.some((f) => f.t === 'caught'), 'PC got jumpscare + caught events during the run');
  ok(!pcFrames.some((f) => f.t === 'ph' || f.t === 'phscene' || f.t === 'special' || f.t === 'vibrate' || f.t === 'cutscene'), 'PC never receives phone-only frame types');
  // phone side
  for (const c of cars) ok(!has(phStr, c.plate), `no phone frame contains plate "${c.plate}"`);
  ok(noteText && !has(phStr, noteText), 'no phone frame contains the note text');
  ok(mallNoteTexts.length === 3 && mallNoteTexts.every((t) => t && !has(phStr, t)), 'no phone frame contains any mall note text');
  for (const bad of ['keys', 'keysNeeded', 'keyDolls', 'hasKey', 'door_shop3', 'lock_up', 'n_diary', 'n_notice', 'n_ledger']) {
    ok(!has(phStr, bad), `no phone frame string/key contains "${bad}"`);
  }
  for (const k of ['keys', 'keysNeeded', 'keyDolls', 'hasKey']) ok(!hasKey(phFrames, k), `no phone frame has key "${k}"`);
  ok(phFrames.every((f) => f.t !== 'ph' || f.scene !== 'mall' || f.mode === 'tape' || f.entities.filter((e) => e.kind === 'doll').every((e) => Object.keys(e).sort().join() === 'id,kind,n,watched,x,y')), 'phone doll entities carry exactly id,kind,n,watched,x,y');
  ok(!phFrames.some((f) => f.t === 'ph' && f.mode === 'tape' && f.entities.some((e) => e.kind === 'doll')), 'no dolls in tape mode');
  ok(phFrames.some((f) => f.t === 'ph' && f.scene === 'mall' && f.entities.some((e) => e.kind === 'doll' && e.watched)), 'phone saw watched dolls');
  ok(phFrames.some((f) => f.t === 'ph' && f.prompt && f.prompt.id === 'tell_b'), 'phone saw the tell_b prompt');
  ok(phFrames.some((f) => f.t === 'caught'), 'phone got caught event');
  for (const bad of ['keypad', '358', '9742', 'inspect', 'overlay', 'codeResult', 'interactables']) {
    ok(!has(phStr, bad), `no phone frame string contains "${bad}"`);
  }
  ok(!phFrames.some((f) => f.t === 'pc' || f.t === 'scene' || f.t === 'codeResult' || f.t === 'welcome' && f.joinUrl), 'phone never receives PC-only frame types');
  ok(!phFrames.some((f) => f.t === 'ph' && f.mode === 'tape' && f.entities.some((e) => !/^tape_/.test(e.kind))), 'phone tape frames contain only tape entities');
  ok(!phFrames.some((f) => f.t === 'ph' && f.mode === 'normal' && f.scene === 'carpark' && f.entities.some((e) => e.kind === 'glyph_digit')), 'no glyph_digit in any phone normal-mode carpark frame');
  ok(!phFrames.some((f) => f.t === 'ph' && f.mode !== 'night' && f.entities.some((e) => /^glyph_/.test(e.kind))), 'glyph_* only ever in night mode');
  ok(phFrames.some((f) => f.t === 'ph' && f.mode === 'night' && f.scene === 'carpark' && f.entities.some((e) => e.kind === 'glyph_digit')), 'night mode carpark frames do carry glyph_digit');

  // ------------------------------------------------------------ chapter 0 (tutorial)
  section('chapter 0: tutorial');
  const TUT_FB_STORY = (i, k) => (story.tut && story.tut.steps && story.tut.steps[i] && story.tut.steps[i][k]) || null;
  const sameStory = (actual, fromStory, name) => {
    if (fromStory) eq(actual, fromStory, name + ' (story text)');
    else ok(typeof actual === 'string' && actual.length > 0, name + ' (non-empty)');
  };
  const tcfg = world.scenes.training;
  async function newRoom(opts) {
    const rpc = await mk('pc');
    rpc.send({ t: 'hello', role: 'pc' });
    const w = await rpc.waitFrame('welcome', null, 3000, 0);
    const rph = await mk('phone');
    rph.send({ t: 'hello', role: 'phone', room: w.room });
    await rpc.waitFrame('lobby', (m) => m.canStart, 3000, 0);
    const R = { pc: rpc, ph: rph, room: w.room };
    if (!opts || !opts.noStart) {
      rpc.send({ t: 'start' });
      await until(() => rpc.last.pc && rpc.last.pc.phase === 'ch0' && rpc.last.pc.cutscene && rpc.last.pc.cutscene.id === 'tut_intro', 3000, 'ch0 tut_intro');
    }
    return R;
  }
  const tStep = (R) => (R.pc.last.pc && R.pc.last.pc.tut ? R.pc.last.pc.tut.step : null);
  const aStep = (R) => (R.ph.last.ph && R.ph.last.ph.tut ? R.ph.last.ph.tut.step : null);
  async function tTp(R, x, y) {
    R.pc.send({ t: 'dev', cmd: 'teleport', x, y });
    await until(() => Math.abs(R.pc.last.pc.player.x - x) < 1 && Math.abs(R.pc.last.pc.player.y - y) < 1, 2000, `tut teleport ${x},${y}`);
  }
  async function sweepAim(R, mx, my) {
    for (const a of [0.2, 1.0, 1.8, 2.6, 3.0, -2.5, -1.5, -0.5]) {
      R.pc.send({ t: 'input', mx: mx || 0, my: my || 0, aim: a });
      await sleep(40);
    }
  }
  async function walkFor(R, ms, mx, my, aim) {
    R.pc.send({ t: 'input', mx, my, aim: aim || 0 });
    await sleep(ms);
    R.pc.send({ t: 'input', mx: 0, my: 0, aim: aim || 0 });
  }
  async function waitStep(R, n, what) {
    await until(() => tStep(R) === n && aStep(R) === n, 3000, what || `tutorial step ${n}`);
  }
  async function endIntro(R) {
    R.pc.send({ t: 'cutsceneDone' });
    await until(() => R.pc.last.pc.cutscene === null, 2000, 'tut_intro done');
  }

  // ---- full run: every step with its negative cases
  const T = await newRoom();
  {
    const { pc: tp_, ph: th } = T;
    const sc0 = await tp_.waitFrame('scene', null, 3000, 0);
    eq(sc0.id, 'training', 'ch0: PC scene training');
    eq(sc0.theme, 'training', 'ch0: scene theme training');
    eq(sc0.shutters.map((x) => x.id).join(), 'S_T', 'ch0: PC scene shutters S_T');
    eq(sc0.doors.map((x) => x.id).join(), 'D_T', 'ch0: PC scene doors D_T');
    eq(sc0.interactables.map((x) => x.id).sort().join(), 'keypad_tut,n_guide', 'ch0: PC interactables');
    ok(sc0.interactables.every((i) => Object.keys(i).sort().join() === 'id,kind,label,r,x,y'), 'ch0: interactables only id,kind,x,y,r,label');
    const phs = await th.waitFrame('phscene', null, 3000, 0);
    eq(phs.id, 'training', 'ch0: phscene training');
    eq(phs.cameras.length, 4, 'ch0: 4 cameras');
    eq(phs.controls.map((c) => c.id).sort().join(), 'BC,S_T', 'ch0: phone controls S_T + BC');
    let st0 = tp_.last.pc;
    eq(st0.phase, 'ch0', 'ch0: phase');
    eq(st0.scene, 'training', 'ch0: pc scene');
    eq(st0.player.x, tcfg.start[0], 'ch0: start x');
    eq(st0.player.y, tcfg.start[1], 'ch0: start y');
    eq(st0.cutscene.id, 'tut_intro', 'ch0: tut_intro cutscene first');
    ok(st0.cutscene.lines.length >= 1, 'tut_intro has lines');
    if (story.tut_intro) eq(JSON.stringify(st0.cutscene.lines), JSON.stringify(story.tut_intro.map((l) => ({ who: l.who || '', text: l.text }))), 'tut_intro lines from story');
    await th.waitFrame('cutscene', (m) => m.active === true, 2000, 0);
    ok(st0.tut && st0.tut.step === 0 && st0.tut.total === 6, 'ch0: pc.tut step 0 of 6');
    ok(th.last.ph.tut && th.last.ph.tut.step === 0 && th.last.ph.tut.total === 6, 'ch0: ph.tut step 0 of 6');
    eq(Object.keys(tp_.last.pc.tut).sort().join(), 'help,step,title,total', 'pc.tut shape');
    eq(Object.keys(th.last.ph.tut).sort().join(), 'help,step,title,total', 'ph.tut shape');
    sameStory(tp_.last.pc.tut.title, TUT_FB_STORY(0, 'title'), 'pc.tut.title step 0');
    sameStory(tp_.last.pc.tut.help, TUT_FB_STORY(0, 'b'), 'pc.tut.help step 0');
    sameStory(th.last.ph.tut.help, TUT_FB_STORY(0, 'a'), 'ph.tut.help step 0');
    eq(tp_.last.pc.objective, tp_.last.pc.tut.help, 'pc.objective == pc.tut.help in ch0');
    eq(th.last.ph.objective, th.last.ph.tut.help, 'ph.objective == ph.tut.help in ch0');
    ok(tp_.last.pc.tut.help !== th.last.ph.tut.help, 'A and B get different instructions');
    eq(th.last.ph.mode, 'normal', 'ch0: phone starts in normal mode');

    // controls are locked during tut_intro; aim does not count; events before step 0 are free
    await walkFor(T, 300, 1, 0, 0);
    await sweepAim(T, 0, 0);
    eq(tp_.last.pc.player.x, tcfg.start[0], 'ch0: B locked during tut_intro');
    await endIntro(T);
    await sleep(150);
    eq(tStep(T), 0, 'ch0: still step 0 (aim during cutscene not counted)');

    // ---- step 0 basics
    // phone-side input / wrong-role events must not count
    th.send({ t: 'input', mx: 1, my: 0, aim: 3 });
    th.send({ t: 'input', mx: 1, my: 0, aim: -3 });
    tp_.send({ t: 'tutEv', ev: 'enlarge' }); // PC cannot send phone events
    th.send({ t: 'tutEv', ev: 'bogus' });
    await sleep(150);
    eq(tp_.last.pc.player.x, tcfg.start[0], 'phone input never moves B');
    // B does everything but A has not enlarged -> no completion
    await sweepAim(T, 0, 0);
    await walkFor(T, 1300, 1, 0, 0);
    await sleep(250);
    ok(tp_.last.pc.player.x - tcfg.start[0] > tcfg.tut.moveDist, 'B walked past moveDist');
    eq(tStep(T), 0, 'step 0: B done but no phone enlarge event -> not complete');
    eq(aStep(T), 0, 'step 0: phone also sees step 0');
    // an invalid tutEv does not complete either
    th.send({ t: 'tutEv', ev: 'shrink' });
    await sleep(150);
    eq(tStep(T), 0, 'step 0: unknown tutEv ignored');
    // interact with the guide board too early must not count for step 1
    await tTp(T, 240, 150);
    await until(() => tp_.last.pc.nearby && tp_.last.pc.nearby.id === 'n_guide', 2000, 'nearby n_guide');
    eq(tp_.last.pc.nearby.kind, 'note', 'n_guide is a note');
    tp_.send({ t: 'interact' });
    await until(() => tp_.last.pc.overlay && tp_.last.pc.overlay.type === 'inspect', 2000, 'n_guide overlay (early)');
    const guideText = tp_.last.pc.overlay.text;
    ok(guideText && guideText.length > 0, 'n_guide overlay has text');
    sameStory(guideText, story.notes && story.notes.n_guide && story.notes.n_guide.text, 'n_guide text');
    if (story.notes && story.notes.n_guide && story.notes.n_guide.title) eq(tp_.last.pc.overlay.title, story.notes.n_guide.title, 'n_guide title from story');
    tp_.send({ t: 'closeOverlay' });
    await until(() => tp_.last.pc.overlay === null, 2000, 'guide overlay closed');
    eq(tStep(T), 0, 'early n_guide interact does not complete step 0');
    const mkOk0P = tp_.mark();
    const mkOk0A = th.mark();
    th.send({ t: 'tutEv', ev: 'enlarge' });
    await waitStep(T, 1, 'step 0 -> 1');
    const ok0 = await tp_.waitFrame('toast', null, 2000, mkOk0P);
    sameStory(ok0.text, story.toasts && story.toasts.tut_ok, 'PC tut_ok toast on step 0');
    const ok0a = await th.waitFrame('toast', null, 2000, mkOk0A);
    eq(ok0a.text, ok0.text, 'phone gets the same tut_ok toast');
    sameStory(tp_.last.pc.tut.title, TUT_FB_STORY(1, 'title'), 'pc.tut.title step 1');
    sameStory(tp_.last.pc.tut.help, TUT_FB_STORY(1, 'b'), 'pc.tut.help step 1');
    sameStory(th.last.ph.tut.help, TUT_FB_STORY(1, 'a'), 'ph.tut.help step 1');
    eq(tp_.last.pc.objective, tp_.last.pc.tut.help, 'objective follows step 1 help (PC)');
    eq(th.last.ph.objective, th.last.ph.tut.help, 'objective follows step 1 help (phone)');

    // ---- step 1 interact + broadcast
    // interact alone is not enough (the interact from step 0 did not count)
    const mkB1P = tp_.mark();
    const mkB1A = th.mark();
    th.send({ t: 'ctl', id: 'BC' });
    const tb = await tp_.waitFrame('broadcast', (m) => m.n === 0, 2000, mkB1P);
    eq(tb.text, story.broadcast_test || 'broadcast_test', 'ch0 BC broadcast text (PC hears it)');
    await th.waitFrame('broadcast', (m) => m.n === 0, 2000, mkB1A);
    await sleep(250);
    eq(tStep(T), 1, 'step 1: BC alone does not complete (guide read in step 0 not counted)');
    tp_.send({ t: 'interact' });
    await waitStep(T, 2, 'step 1 -> 2');
    ok(tp_.last.pc.overlay && tp_.last.pc.overlay.type === 'inspect', 'guide overlay opened by the step-1 interact');
    tp_.send({ t: 'closeOverlay' });
    await until(() => tp_.last.pc.overlay === null, 2000, 'overlay closed');
    ok(tp_.count('toast', (m) => m.text === ok0.text) >= 2, 'tut_ok toast sent again for step 1');

    // ---- step 2 shutter
    // B in the zone with the shutter closed is not enough (B cannot even get there normally)
    await tTp(T, 500, 320);
    await sleep(250);
    eq(tStep(T), 2, 'step 2: B inside z_t2 but S_T closed -> not complete');
    await tTp(T, 200, 320);
    // closed S_T blocks B like a wall
    await tTp(T, 400, 320);
    await walkFor(T, 700, 1, 0, 0);
    ok(tp_.last.pc.player.x < 440 - world.player.radius + 1, `closed S_T blocks B (x=${tp_.last.pc.player.x})`);
    // A tries modes during this step (must not leak into step 3)
    th.send({ t: 'setMode', mode: 'night' });
    await until(() => th.last.ph.mode === 'night', 2000, 'night during step 2');
    th.send({ t: 'setMode', mode: 'tape' });
    await until(() => th.last.ph.mode === 'tape', 2000, 'tape during step 2');
    th.send({ t: 'setMode', mode: 'normal' });
    await until(() => th.last.ph.mode === 'normal', 2000, 'normal again');
    // A opens the shutter but B is not in the zone yet
    const mkS2P = tp_.mark();
    th.send({ t: 'ctl', id: 'S_T' });
    await until(() => tp_.last.pc.shutters.find((x) => x.id === 'S_T').open === true && th.last.ph.shutters.find((x) => x.id === 'S_T').open === true, 2000, 'S_T open');
    ok(th.last.ph.controls.find((c) => c.id === 'S_T').on === true, 'phone S_T control on');
    const sTo = await tp_.waitFrame('toast', (m) => m.text !== ok0.text, 2000, mkS2P);
    eq(sTo.text, story.toasts ? story.toasts.shutter_open : 'toasts.shutter_open', 'S_T open toast to PC');
    await sleep(250);
    eq(tStep(T), 2, 'step 2: shutter open but B not in z_t2 -> not complete');
    // B walks through the open shutter into z_t2
    await tTp(T, 400, 320);
    await walkFor(T, 900, 1, 0, 0);
    await waitStep(T, 3, 'step 2 -> 3');
    ok(tp_.last.pc.player.x > 470, 'B walked through the open shutter');

    // ---- step 3 night + keypad
    sameStory(tp_.last.pc.tut.title, TUT_FB_STORY(3, 'title'), 'pc.tut.title step 3');
    ok(!th.last.ph.entities.some((e) => e.kind === 'glyph_digit'), 'phone normal mode in training: no glyph_digit');
    eq(th.last.ph.entities.filter((e) => e.kind === 'player').length, 1, 'phone normal mode: player entity');
    ok(!th.last.ph.entities.some((e) => /^(glyph_|plaque|shadow|tape_)/.test(e.kind)), 'phone normal mode: only player entity in training');
    await tTp(T, 820, 310);
    await until(() => tp_.last.pc.nearby && tp_.last.pc.nearby.id === 'keypad_tut', 2000, 'nearby keypad_tut');
    tp_.send({ t: 'interact' });
    await until(() => tp_.last.pc.overlay && tp_.last.pc.overlay.type === 'keypad', 2000, 'tut keypad overlay');
    eq(tp_.last.pc.overlay.id, 'keypad_tut', 'tut keypad overlay id');
    eq(tp_.last.pc.overlay.len, 3, 'tut keypad len 3');
    let mkK = tp_.mark();
    tp_.send({ t: 'submitCode', id: 'keypad_tut', code: '111' });
    let cr0 = await tp_.waitFrame('codeResult', null, 2000, mkK);
    eq(cr0.ok, false, 'wrong tut code rejected');
    tp_.send({ t: 'submitCode', id: 'keypad_tut', code: '358' }); // the prologue code is not the tutorial code
    cr0 = await tp_.waitFrame('codeResult', null, 2000, tp_.mark());
    eq(cr0.ok, false, 'prologue code rejected by the tutorial keypad');
    eq(tp_.last.pc.doors.find((d) => d.id === 'D_T').open, false, 'D_T still closed');
    mkK = tp_.mark();
    tp_.send({ t: 'submitCode', id: 'keypad_tut', code: String(tcfg.code) });
    cr0 = await tp_.waitFrame('codeResult', null, 2000, mkK);
    eq(cr0.ok, true, 'tutorial code accepted');
    eq(cr0.id, 'keypad_tut', 'codeResult id keypad_tut');
    await until(() => tp_.last.pc.doors.find((d) => d.id === 'D_T').open === true && tp_.last.pc.overlay === null, 2000, 'D_T open');
    await until(() => th.last.ph.doors.find((d) => d.id === 'D_T').open === true, 2000, 'phone sees D_T open');
    const ktoast = await tp_.waitFrame('toast', null, 2000, mkK);
    eq(ktoast.text, story.toasts ? story.toasts.code_ok : 'toasts.code_ok', 'code_ok toast for tutorial keypad');
    await sleep(300);
    eq(tStep(T), 3, 'step 3: door open but A never used night during this step -> not complete');
    mkK = tp_.mark();
    tp_.send({ t: 'interact' });
    const aoT = await tp_.waitFrame('toast', null, 2000, mkK);
    eq(aoT.text, story.toasts ? story.toasts.already_open : 'toasts.already_open', 'already_open on solved tutorial keypad');
    // night mode: digits 5,2,9 as glyph_digit tg1..tg3
    th.send({ t: 'setMode', mode: 'night' });
    const nightFrame = await until(() => th.last.ph.mode === 'night' && th.last.ph.entities.some((e) => e.kind === 'glyph_digit') && th.last.ph, 2000, 'night frame');
    const tg = nightFrame.entities.filter((e) => e.kind === 'glyph_digit');
    eq(tg.map((g) => g.id).sort().join(), 'tg1,tg2,tg3', 'night training: glyph_digit tg1..tg3');
    eq(['tg1', 'tg2', 'tg3'].map((id) => tg.find((g) => g.id === id).digit).join(''), String(tcfg.code), 'tg1..tg3 digits spell the tutorial code');
    ok(!nightFrame.entities.some((e) => e.kind === 'glyph_eye' || e.kind === 'glyph_mark'), 'night training: no eyes / glyph_mark');
    ok(nightFrame.entities.some((e) => e.kind === 'player'), 'night training: player visible');
    await waitStep(T, 4, 'step 3 -> 4');

    // ---- step 4 tape
    sameStory(tp_.last.pc.tut.title, TUT_FB_STORY(4, 'title'), 'pc.tut.title step 4');
    await sleep(300);
    eq(th.last.ph.mode, 'night', 'phone still in night mode during step 4');
    eq(tStep(T), 4, 'step 4: night mode (even if left on) does not complete the tape step');
    th.send({ t: 'setMode', mode: 'tape' });
    const tapeFrame = await until(() => th.last.ph.mode === 'tape' && th.last.ph, 2000, 'tape frame');
    ok(tapeFrame.entities.length > 0 && tapeFrame.entities.every((e) => e.kind === 'tape_box' || e.kind === 'tape_text'), 'tape mode training: only tape entities');
    ok(tapeFrame.entities.some((e) => e.kind === 'tape_text' && e.id === 'tp_text' && e.text === tcfg.tape[0].text), 'tape layer shows tp_text');
    ok(tapeFrame.entities.some((e) => e.kind === 'tape_box' && e.id === 'tp_box'), 'tape layer shows tp_box');
    await waitStep(T, 5, 'step 4 -> 5');
    th.send({ t: 'setMode', mode: 'normal' });

    // ---- step 5 exit
    sameStory(tp_.last.pc.tut.title, TUT_FB_STORY(5, 'title'), 'pc.tut.title step 5');
    sameStory(tp_.last.pc.tut.help, TUT_FB_STORY(5, 'b'), 'pc.tut.help step 5');
    sameStory(th.last.ph.tut.help, TUT_FB_STORY(5, 'a'), 'ph.tut.help step 5');
    await sleep(250);
    eq(tStep(T), 5, 'step 5: B not yet in z_t_exit');
    const mkEndP = tp_.mark();
    const mkEndA = th.mark();
    await walkFor(T, 700, 1, 0, 0);
    await until(() => tp_.last.pc.cutscene && tp_.last.pc.cutscene.id === 'tut_end', 3000, 'tut_end cutscene');
    eq(tp_.last.pc.phase, 'ch0', 'phase still ch0 during tut_end');
    eq(tp_.last.pc.tut, null, 'pc.tut null during tut_end');
    eq(th.last.ph.tut, null, 'ph.tut null during tut_end');
    ok(tp_.last.pc.cutscene.lines.length >= 1, 'tut_end has lines');
    if (story.tut_end) eq(JSON.stringify(tp_.last.pc.cutscene.lines), JSON.stringify(story.tut_end.map((l) => ({ who: l.who || '', text: l.text }))), 'tut_end lines from story');
    await th.waitFrame('cutscene', (m) => m.active === true, 2000, mkEndA);
    eq(tp_.since(mkEndP, 'toast', (m) => m.text === ok0.text).length >= 1, true, 'tut_ok toast for the final step');
    const bxPos = tp_.last.pc.player.x;
    tp_.send({ t: 'input', mx: -1, my: 0, aim: 0 });
    await sleep(150);
    eq(tp_.last.pc.player.x, bxPos, 'B locked during tut_end');
    tp_.send({ t: 'input', mx: 0, my: 0, aim: 0 });
    tp_.send({ t: 'cutsceneDone' });
    await until(() => tp_.last.pc.phase === 'prologue' && tp_.last.pc.scene === 'lobby' && tp_.last.pc.cutscene && tp_.last.pc.cutscene.id === 'intro', 3000, 'tut_end -> prologue + intro');
    const lscene = await tp_.waitFrame('scene', (m) => m.id === 'lobby', 2000, mkEndP);
    eq(lscene.shutters[0].id, 'S1', 'prologue scene after tutorial');
    eq(tp_.last.pc.tut, null, 'pc.tut null in prologue');
    await until(() => th.last.ph.phase === 'prologue' && th.last.ph.scene === 'lobby', 2000, 'phone in prologue');
    eq(th.last.ph.tut, null, 'ph.tut null in prologue');
    eq(tp_.last.pc.player.x, 120, 'prologue start x after tutorial');
    eq(tp_.last.pc.objective, story.objectives ? story.objectives.lobby_b : 'objectives.lobby_b', 'objective lobby_b after tutorial');
    eq(tp_.last.pc.shutters.find((x) => x.id === 'S1').open, false, 'S1 closed after tutorial (fresh scene state)');
    // prologue puzzle still works after the tutorial (code 358)
    await tTp(T, 800, 310);
    tp_.send({ t: 'cutsceneDone' });
    await until(() => tp_.last.pc.cutscene === null, 2000, 'intro done');
    await until(() => tp_.last.pc.nearby && tp_.last.pc.nearby.id === 'keypad_sec', 2000, 'nearby keypad_sec after tutorial');
    tp_.send({ t: 'interact' });
    await until(() => tp_.last.pc.overlay && tp_.last.pc.overlay.type === 'keypad', 2000, 'prologue keypad');
    tp_.send({ t: 'submitCode', id: 'keypad_sec', code: String(tcfg.code) });
    await sleep(150);
    eq(tp_.last.pc.doors.find((d) => d.id === 'D_SEC').open, false, 'tutorial code does not open the prologue door');
    tp_.send({ t: 'submitCode', id: 'keypad_sec', code: '358' });
    await until(() => tp_.last.pc.doors.find((d) => d.id === 'D_SEC').open === true, 2000, 'prologue code still works after tutorial');
    th.send({ t: 'tutEv', ev: 'enlarge' }); // ignored after ch0
    await sleep(100);
    eq(th.last.ph.tut, null, 'tutEv after ch0 ignored');

    // ---- information hiding during the whole tutorial run
    const tPcFrames = tp_.frames.filter((f) => f.t !== 'welcome');
    const tPhFrames = th.frames;
    const ch0Pc = tPcFrames.filter((f) => (f.t === 'pc' && f.phase === 'ch0') || (f.t === 'scene' && f.id === 'training'));
    const ch0Ph = tPhFrames.filter((f) => (f.t === 'ph' && f.phase === 'ch0') || (f.t === 'phscene' && f.id === 'training'));
    ok(ch0Pc.length > 50 && ch0Ph.length > 50, `scanned many ch0 frames (pc ${ch0Pc.length}, phone ${ch0Ph.length})`);
    const pcAll = allStrings(tPcFrames);
    const phAll = allStrings(tPhFrames);
    const aTexts = new Set();
    const bTexts = new Set();
    for (const f of tPhFrames) if (f.t === 'ph' && f.tut) aTexts.add(f.tut.help);
    for (const f of tPcFrames) if (f.t === 'pc' && f.tut) bTexts.add(f.tut.help);
    for (let i = 0; i < 6; i++) {
      if (TUT_FB_STORY(i, 'a')) aTexts.add(TUT_FB_STORY(i, 'a'));
      if (TUT_FB_STORY(i, 'b')) bTexts.add(TUT_FB_STORY(i, 'b'));
    }
    ok(aTexts.size >= 6 && bTexts.size >= 6, `collected the instruction texts of all steps (A ${aTexts.size}, B ${bTexts.size})`);
    for (const a of aTexts) ok(!pcAll.some((s2) => s2.includes(a)), `PC never receives phone instruction "${a.slice(0, 14)}…"`);
    for (const b of bTexts) ok(!phAll.some((s2) => s2.includes(b)), `phone never receives PC instruction "${b.slice(0, 14)}…"`);
    for (const bad of ['glyph_digit', 'tg1', 'tg2', 'tg3', '529', 'glyph_', 'tape_', 'plaque', 'shadow', 'tp_text', 'tp_box']) {
      ok(!pcAll.some((s2) => s2.includes(bad)), `ch0: no PC frame string contains "${bad}"`);
    }
    for (const k of ['digit', 'glyphs', 'entities', 'code', 'codes']) ok(!hasKey(tPcFrames, k), `ch0: no PC frame has key "${k}"`);
    ok(!tPcFrames.some((f) => ['ph', 'phscene', 'special', 'vibrate', 'cutscene'].includes(f.t)), 'ch0: PC never receives phone-only frame types');
    ok(guideText && !phAll.some((s2) => s2.includes(guideText)), 'ch0: phone never receives the n_guide text');
    for (const bad of ['keypad', 'n_guide', '529', 'inspect', 'overlay', 'codeResult', 'interactables']) {
      ok(!phAll.some((s2) => s2.includes(bad)), `ch0: no phone frame string contains "${bad}"`);
    }
    ok(!tPhFrames.some((f) => f.t === 'pc' || f.t === 'scene' || f.t === 'codeResult'), 'ch0: phone never receives PC-only frame types');
    ok(!tPhFrames.some((f) => f.t === 'ph' && f.scene === 'training' && f.mode !== 'night' && f.entities.some((e) => /^glyph_/.test(e.kind))), 'ch0: glyph_* only in night mode');
    ok(tPhFrames.some((f) => f.t === 'ph' && f.scene === 'training' && f.mode === 'night' && f.entities.some((e) => e.kind === 'glyph_digit')), 'ch0: night frames carry glyph_digit');
    ok(!tPhFrames.some((f) => f.t === 'ph' && f.mode === 'tape' && f.entities.some((e) => !/^tape_/.test(e.kind))), 'ch0: tape frames only tape entities');
    ok(!tPhFrames.some((f) => f.t === 'ph' && f.phase === 'ch0' && f.mode === 'normal' && f.entities.some((e) => e.kind !== 'player')), 'ch0: normal-mode phone frames contain only the player');
  }

  // ---- step 0 negatives: aim only / distance only
  section('chapter 0: step 0 negatives');
  {
    const R = await newRoom();
    await endIntro(R);
    R.ph.send({ t: 'tutEv', ev: 'enlarge' });
    await sweepAim(R, 0, 0); // aims a lot, stands still
    await sleep(250);
    eq(tStep(R), 0, 'step 0: enlarge + aim but no walking -> not complete');
    await walkFor(R, 1300, 1, 0, -0.5); // walks, aim constant
    await waitStep(R, 1, 'step 0 completes once walking is added');
    const R2 = await newRoom();
    await endIntro(R2);
    R2.ph.send({ t: 'tutEv', ev: 'enlarge' });
    await walkFor(R2, 1300, 1, 0, 0);
    await sleep(250);
    ok(R2.pc.last.pc.player.x - tcfg.start[0] > tcfg.tut.moveDist, 'R2 walked far enough');
    eq(tStep(R2), 0, 'step 0: enlarge + walking but no aim change -> not complete');
    await tTp(R2, 120, 320);
    await sweepAim(R2, 0, 0);
    await waitStep(R2, 1, 'step 0 completes once aiming is added');
    // short walks accumulate (cumulative distance), only real displacement counts
    const R3 = await newRoom();
    await endIntro(R3);
    R3.ph.send({ t: 'tutEv', ev: 'enlarge' });
    await sweepAim(R3, 0, 0);
    await walkFor(R3, 450, 1, 0, 0); // ~76 px
    await sleep(150);
    eq(tStep(R3), 0, 'step 0: 76 px is below moveDist');
    await walkFor(R3, 450, -1, 0, 0); // another ~76 px back (cumulative, not net)
    await sleep(100);
    await walkFor(R3, 300, 1, 0, 0);
    await waitStep(R3, 1, 'cumulative walking distance counts (not net displacement)');
    // walls: pushing against a wall does not accumulate distance
    const R4 = await newRoom();
    await endIntro(R4);
    R4.ph.send({ t: 'tutEv', ev: 'enlarge' });
    await sweepAim(R4, 0, 0);
    await walkFor(R4, 600, -1, 0, 0); // x from 120 to the left wall (~38): free distance ~82
    await walkFor(R4, 1500, -1, 0, 0); // stuck at the wall
    await sleep(200);
    ok(R4.pc.last.pc.player.x < 45, 'R4 is pushed against the wall');
    eq(tStep(R4), 0, 'step 0: bumping into a wall adds no distance');
  }

  // ---- step order is strict: a later step's condition done early does not skip steps
  section('chapter 0: strict order / A-only events');
  {
    const R = await newRoom();
    await endIntro(R);
    // A does things belonging to later steps while step 0 is current
    R.ph.send({ t: 'ctl', id: 'BC' });
    R.ph.send({ t: 'setMode', mode: 'tape' });
    R.ph.send({ t: 'setMode', mode: 'night' });
    R.pc.send({ t: 'dev', cmd: 'teleport', x: 240, y: 150 });
    await sleep(250);
    R.pc.send({ t: 'interact' });
    await sleep(250);
    eq(tStep(R), 0, 'out-of-order actions do not advance step 0');
    // finish step 0, A-events recorded earlier must not count for steps 1 / 4
    R.pc.send({ t: 'closeOverlay' });
    await tTp(R, 60, 200);
    R.ph.send({ t: 'tutEv', ev: 'enlarge' });
    await sweepAim(R, 0, 0);
    await walkFor(R, 1300, 1, 0, 0);
    await waitStep(R, 1);
    await sleep(300);
    eq(tStep(R), 1, 'step 1: broadcast / interact done during step 0 do not count');
    R.pc.send({ t: 'dev', cmd: 'teleport', x: 240, y: 150 });
    await until(() => R.pc.last.pc.nearby && R.pc.last.pc.nearby.id === 'n_guide', 2000, 'nearby n_guide (R)');
    R.pc.send({ t: 'interact' });
    await sleep(250);
    eq(tStep(R), 1, 'step 1: guide read without a BC press in this step -> not complete');
    R.ph.send({ t: 'ctl', id: 'BC' });
    await waitStep(R, 2, 'step 1 completes: guide read + BC (order independent)');
    // reverse order variants for step 3: night first, then keypad
    R.pc.send({ t: 'closeOverlay' });
    R.ph.send({ t: 'ctl', id: 'S_T' });
    await tTp(R, 500, 320);
    await waitStep(R, 3, 'step 2 -> 3');
    R.ph.send({ t: 'setMode', mode: 'normal' });
    R.ph.send({ t: 'setMode', mode: 'night' });
    await until(() => R.ph.last.ph.mode === 'night', 2000, 'night (R)');
    await sleep(250);
    eq(tStep(R), 3, 'step 3: night mode alone (door still locked) -> not complete');
    await tTp(R, 820, 310);
    await until(() => R.pc.last.pc.nearby && R.pc.last.pc.nearby.id === 'keypad_tut', 2000, 'nearby keypad_tut (R)');
    R.pc.send({ t: 'interact' });
    await until(() => R.pc.last.pc.overlay && R.pc.last.pc.overlay.type === 'keypad', 2000, 'tut keypad (R)');
    R.pc.send({ t: 'submitCode', id: 'keypad_tut', code: '529' });
    await waitStep(R, 4, 'step 3 completes: night first, then keypad');
    // tape: A is in night mode; going tape completes step 4; step 5 then needs B in z_t_exit (D_T open)
    R.ph.send({ t: 'setMode', mode: 'tape' });
    await waitStep(R, 5, 'step 4 -> 5');
    await tTp(R, 912, 310);
    await until(() => R.pc.last.pc.cutscene && R.pc.last.pc.cutscene.id === 'tut_end', 3000, 'tut_end via teleport into z_t_exit');
    // phone cannot end the cutscene / skip
    R.ph.send({ t: 'cutsceneDone' });
    R.ph.send({ t: 'skipTutorial' });
    await sleep(150);
    eq(R.pc.last.pc.cutscene && R.pc.last.pc.cutscene.id, 'tut_end', 'phone cannot end the tut_end cutscene');
    // the 2.5 s cutscene auto-timeout also leads on to the prologue
    await until(() => R.pc.last.pc.phase === 'prologue' && R.pc.last.pc.cutscene && R.pc.last.pc.cutscene.id === 'intro', 5000, 'tut_end auto-timeout -> prologue');
  }

  // ---- skipTutorial paths
  section('chapter 0: skipTutorial paths');
  {
    // start flag
    const R = await newRoom({ noStart: true });
    R.pc.send({ t: 'start', skipTutorial: true });
    await until(() => R.pc.last.pc && R.pc.last.pc.phase === 'prologue' && R.pc.last.pc.cutscene && R.pc.last.pc.cutscene.id === 'intro', 3000, 'start with skipTutorial -> prologue/intro');
    eq(R.pc.last.pc.scene, 'lobby', 'start skipTutorial: scene lobby');
    eq(R.pc.count('scene', (m) => m.id === 'training'), 0, 'start skipTutorial: training scene never sent');
    eq(R.pc.last.pc.tut, null, 'start skipTutorial: pc.tut null');
    // non-boolean flag does not skip
    const R0 = await newRoom({ noStart: true });
    R0.pc.send({ t: 'start', skipTutorial: 'yes' });
    await until(() => R0.pc.last.pc && R0.pc.last.pc.phase === 'ch0', 3000, 'truthy-but-not-true flag still starts the tutorial');
    ok(true, 'skipTutorial must be exactly true');

    // PC message during tut_intro (cutscene) jumps to the prologue
    const R1 = await newRoom();
    eq(R1.pc.last.pc.cutscene.id, 'tut_intro', 'R1 in tut_intro');
    R1.ph.send({ t: 'skipTutorial' }); // phone cannot skip
    R1.ph.send({ t: 'dev', cmd: 'noop' });
    await sleep(200);
    eq(R1.pc.last.pc.phase, 'ch0', 'phone skipTutorial message ignored');
    const mkSk = R1.ph.mark();
    R1.pc.send({ t: 'skipTutorial' });
    await until(() => R1.pc.last.pc.phase === 'prologue' && R1.pc.last.pc.scene === 'lobby' && R1.pc.last.pc.cutscene && R1.pc.last.pc.cutscene.id === 'intro', 3000, 'PC skipTutorial -> prologue + intro');
    await until(() => R1.ph.last.ph.phase === 'prologue' && R1.ph.last.ph.scene === 'lobby' && R1.ph.last.ph.tut === null, 2000, 'phone follows skip');
    await R1.ph.waitFrame('phscene', (m) => m.id === 'lobby', 2000, mkSk);
    eq(R1.ph.last.cutscene.active, true, 'phone sees the intro cutscene after skipping');
    eq(R1.pc.last.pc.objective, story.objectives ? story.objectives.lobby_b : 'objectives.lobby_b', 'objective lobby_b after skip');
    R1.pc.send({ t: 'skipTutorial' }); // now outside ch0: ignored
    await sleep(150);
    eq(R1.pc.last.pc.phase, 'prologue', 'skipTutorial ignored in prologue');
    eq(R1.pc.last.pc.cutscene && R1.pc.last.pc.cutscene.id, 'intro', 'intro cutscene still running (skip did not restart it)');
    R1.pc.send({ t: 'dev', cmd: 'skipTutorial' });
    await sleep(150);
    eq(R1.pc.last.pc.phase, 'prologue', 'dev skipTutorial outside ch0 ignored');

    // PC message mid-tutorial (free play) + a prologue that really works afterwards
    const R2 = await newRoom();
    await endIntro(R2);
    await walkFor(R2, 400, 1, 0, 0);
    R2.pc.send({ t: 'skipTutorial' });
    await until(() => R2.pc.last.pc.phase === 'prologue' && R2.pc.last.pc.cutscene && R2.pc.last.pc.cutscene.id === 'intro', 3000, 'mid-tutorial skip');
    eq(R2.pc.last.pc.player.x, 120, 'prologue start position after mid-tutorial skip');
    eq(R2.pc.last.pc.shutters[0].id, 'S1', 'prologue shutters after skip');

    // PC message during tut_end cutscene
    // dev command from the phone
    const R3 = await newRoom();
    R3.ph.send({ t: 'dev', cmd: 'skipTutorial' });
    await until(() => R3.pc.last.pc.phase === 'prologue' && R3.pc.last.pc.cutscene && R3.pc.last.pc.cutscene.id === 'intro', 3000, 'dev skipTutorial from the phone');
    // dev skipToCh1 inside ch0 clears the tutorial state
    const R4 = await newRoom();
    R4.pc.send({ t: 'dev', cmd: 'skipToCh1' });
    await until(() => R4.pc.last.pc.phase === 'ch1' && R4.pc.last.pc.scene === 'carpark' && R4.pc.last.pc.tut === null && R4.ph.last.ph.tut === null, 3000, 'dev skipToCh1 from ch0');
    // dev reset is unchanged: straight to the prologue
    const R5 = await newRoom();
    R5.pc.send({ t: 'dev', cmd: 'reset' });
    await until(() => R5.pc.last.pc.phase === 'prologue' && R5.pc.last.pc.cutscene && R5.pc.last.pc.cutscene.id === 'intro', 3000, 'dev reset -> prologue (unchanged)');
  }

  // ---- reconnect during ch0
  section('chapter 0: reconnect');
  {
    const R = await newRoom();
    await endIntro(R);
    R.ph.send({ t: 'tutEv', ev: 'enlarge' });
    await sweepAim(R, 0, 0);
    await walkFor(R, 1300, 1, 0, 0);
    await waitStep(R, 1);
    R.ph.close();
    await until(() => R.pc.last.lobby.phone === false, 2000, 'phone gone');
    const ph2 = await mk('phone');
    ph2.send({ t: 'hello', role: 'phone', room: R.room });
    await ph2.waitFrame('welcome', null, 2000, 0);
    const rps = await ph2.waitFrame('phscene', null, 2000, 0);
    eq(rps.id, 'training', 'phone reconnect in ch0 gets the training phscene');
    const rph = await ph2.waitFrame('ph', (m) => m.phase === 'ch0', 2000, 0);
    eq(rph.scene, 'training', 'phone reconnect ph scene training');
    ok(rph.tut && rph.tut.step === 1, 'phone reconnect: ph.tut step 1 restored');
    eq(rph.objective, rph.tut.help, 'phone reconnect: objective == help');
    R.pc.close();
    await until(() => ph2.last.lobby.pc === false, 2000, 'pc gone');
    const pc2x = await mk('pc');
    pc2x.send({ t: 'hello', role: 'pc', room: R.room });
    await pc2x.waitFrame('welcome', null, 2000, 0);
    const rsc = await pc2x.waitFrame('scene', null, 2000, 0);
    eq(rsc.id, 'training', 'PC reconnect in ch0 gets the training scene');
    const rpc = await pc2x.waitFrame('pc', (m) => m.phase === 'ch0', 2000, 0);
    ok(rpc.tut && rpc.tut.step === 1 && rpc.tut.total === 6, 'PC reconnect: pc.tut step 1 restored');
    ok(rpc.player.x > 120, 'PC reconnect keeps B position');
    // game continues with the reconnected clients
    ph2.send({ t: 'ctl', id: 'BC' });
    pc2x.send({ t: 'dev', cmd: 'teleport', x: 240, y: 150 });
    await until(() => pc2x.last.pc.nearby && pc2x.last.pc.nearby.id === 'n_guide', 2000, 'nearby n_guide after reconnect');
    pc2x.send({ t: 'interact' });
    await until(() => pc2x.last.pc.tut && pc2x.last.pc.tut.step === 2 && ph2.last.ph.tut && ph2.last.ph.tut.step === 2, 3000, 'step 1 -> 2 after reconnect');
  }

  // ------------------------------------------------------------ non-dev room, cutscene auto-timeout
  section('non-dev room + cutscene auto-timeout');
  delete process.env.DEV;
  const pcN = await mk('pc');
  pcN.send({ t: 'hello', role: 'pc' });
  const wN = await pcN.waitFrame('welcome', null, 2000, 0);
  eq(wN.dev, false, 'non-dev room: welcome dev false');
  ok(!wN.joinUrl.includes('dev=1'), 'non-dev joinUrl has no dev=1');
  ok(wN.room !== ROOM, 'different room code');
  const phN2 = await mk('phone');
  phN2.send({ t: 'hello', role: 'phone', room: wN.room });
  await phN2.waitFrame('welcome', null, 2000, 0);
  await pcN.waitFrame('lobby', (m) => m.canStart, 2000, 0);
  pcN.send({ t: 'start' });
  await until(() => pcN.last.pc && pcN.last.pc.phase === 'ch0' && pcN.last.pc.cutscene && pcN.last.pc.cutscene.id === 'tut_intro', 2000, 'non-dev tut_intro');
  pcN.send({ t: 'dev', cmd: 'skipTutorial' }); // dev command ignored in a non-dev room
  await sleep(200);
  eq(pcN.last.pc.phase, 'ch0', 'dev skipTutorial ignored in non-dev room');
  pcN.send({ t: 'skipTutorial' }); // the PC message is not dev-gated
  await until(() => pcN.last.pc && pcN.last.pc.phase === 'prologue' && pcN.last.pc.cutscene && pcN.last.pc.cutscene.id === 'intro', 2000, 'non-dev intro');
  pcN.send({ t: 'dev', cmd: 'skipToCh1' });
  pcN.send({ t: 'dev', cmd: 'skipToCh2' });
  pcN.send({ t: 'dev', cmd: 'giveKeys' });
  pcN.send({ t: 'dev', cmd: 'teleport', x: 300, y: 300 });
  await sleep(300);
  eq(pcN.last.pc.scene, 'lobby', 'dev skipToCh1/skipToCh2 ignored in non-dev room');
  eq(pcN.last.pc.keys, 0, 'dev giveKeys ignored in non-dev room');
  ok(pcN.last.pc.player.x === 120, 'dev teleport ignored in non-dev room');
  await until(() => pcN.last.pc.cutscene === null, 5000, 'cutscene auto-timeout');
  ok(true, 'cutscene auto-ended by timeout');
  await phN2.waitFrame('cutscene', (m) => m.active === false, 2000, 0);

  // wrong-room rejoin of a pc with an unknown valid code creates the room
  const pcX = await mk('pc');
  pcX.send({ t: 'hello', role: 'pc', room: 'QQQQ' });
  const wX = await pcX.waitFrame('welcome', null, 2000, 0);
  eq(wX.room, 'QQQQ', 'pc with unknown valid code creates that room');

  for (const c of clients) c.close();
  await srv.close();
}

main()
  .then(() => {
    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length) {
      console.log('Failures:\n  ' + failures.join('\n  '));
      process.exit(1);
    }
    process.exit(0);
  })
  .catch((e) => {
    console.log('\nTEST CRASH: ' + (e && e.stack ? e.stack : e));
    console.log(`${passed} passed before crash, ${failures.length} failed`);
    process.exit(1);
  });
