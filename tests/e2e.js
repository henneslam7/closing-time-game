// End-to-end acceptance run in real Chromium: PC page + phone page against the real server.
// Usage: node tests/e2e.js   (needs playwright, installed globally; run with NODE_PATH set if required)
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');

let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) { ({ chromium } = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright')); }

const OUT = process.env.E2E_OUT || require('os').tmpdir() + '/closing-time-e2e';
fs.mkdirSync(OUT, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS', name);
  else { failures++; console.log('  FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); }
}
function freePort() {
  return new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
}

(async () => {
  const port = await freePort();
  const root = path.join(__dirname, '..');
  const srv = spawn('node', ['server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), DEV: '1', CT_CREEP_MS: '600000', CT_MIN_SWITCH_MS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d); srv.stderr.on('data', d => srvLog += d);
  const stopServer = () => { try { srv.kill(); } catch (e) {} };
  process.on('exit', stopServer);
  await sleep(1200);

  const browser = await chromium.launch();
  const errors = [];
  try {
    const pcCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pc = await pcCtx.newPage();
    const phCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const ph = await phCtx.newPage();
    for (const [n, p] of [['pc', pc], ['phone', ph]]) {
      p.on('console', m => { if (m.type() === 'error') errors.push(n + ': ' + m.text()); });
      p.on('pageerror', e => errors.push(n + ' pageerror: ' + e.message));
    }
    const pcState = () => pc.evaluate(() => JSON.parse(JSON.stringify(window.__pc && window.__pc.state || {})));
    const phState = () => ph.evaluate(() => JSON.parse(JSON.stringify(window.__ph && window.__ph.state || {})));
    const waitFor = async (fn, ms = 8000, label = '') => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(100); } throw new Error('timeout waiting: ' + label); };
    const pcDev = (m) => pc.evaluate(m => window.__pc.ws.send(JSON.stringify(m)), m);
    const tele = async (x, y) => { await pcDev({ t: 'dev', cmd: 'teleport', x, y }); await sleep(250); };
    const playerPos = async () => { const s = await pcState(); return (s.pc && s.pc.player) || (s.player) || null; };
    const advanceCutscene = async (label, appearMs = 10000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < appearMs && !(await pc.locator('#cutscene').isVisible().catch(() => false))) await sleep(150);
      for (let i = 0; i < 40; i++) {
        const vis = await pc.locator('#cutscene').isVisible().catch(() => false);
        if (!vis) { await sleep(300); const again = await pc.locator('#cutscene').isVisible().catch(() => false); if (!again) return; }
        await pc.keyboard.press('Enter'); await sleep(250);
      }
      throw new Error('cutscene did not finish: ' + label);
    };

    console.log('# 1 lobby');
    await pc.goto(`http://localhost:${port}/?dev=1`);
    await waitFor(async () => (await pc.locator('#roomCode').textContent()).trim().length === 4, 8000, 'room code');
    const room = (await pc.locator('#roomCode').textContent()).trim();
    check('room code is 4 letters', /^[A-Z]{4}$/.test(room), room);
    check('QR rendered', await pc.locator('#qr svg').count() > 0);
    await pc.screenshot({ path: `${OUT}/01-pc-lobby.png` });
    await ph.goto(`http://localhost:${port}/phone.html?room=${room}&dev=1`);
    await waitFor(async () => !(await pc.locator('#startBtn').isDisabled()), 8000, 'start enabled');
    await ph.screenshot({ path: `${OUT}/02-phone-waiting.png` });
    check('start enabled when both connected', true);

    console.log('# 1b chapter 0 tutorial');
    check('skip-tutorial button exists', await pc.locator('#skipTutBtn').count() === 1);
    await pc.locator('#startBtn').click();
    await advanceCutscene('tut intro');
    await waitFor(async () => (await pcState()).pc.phase === 'ch0', 5000, 'phase ch0');
    check('tutorial scene is training', (await pcState()).pc.scene === 'training');
    check('PC tutorial HUD visible', await pc.locator('#tutHud').isVisible());
    check('phone tutorial HUD visible', await ph.locator('#tutHud').isVisible());
    await pc.screenshot({ path: `${OUT}/t0-pc-step0.png` });
    await ph.screenshot({ path: `${OUT}/t0-phone-step0.png` });
    const tutStep = async () => ((await pcState()).pc.tut || {}).step;
    const phTut = async () => ((await phState()).ph.tut || {}).step;
    const waitStep = async (n, label) => { await waitFor(async () => (await tutStep()) === n, 6000, 'tutorial step ' + n + ' (' + label + ')'); await waitFor(async () => (await phTut()) === n, 3000, 'phone tutorial step ' + n).catch(() => {}); check('tutorial step ' + n + ' reached: ' + label, (await phTut()) === n, await phTut()); };
    // step 0: B walks and aims, A enlarges a tile
    await pc.keyboard.down('d'); await sleep(1300); await pc.keyboard.up('d');
    for (const [mx, my] of [[100, 100], [1180, 100], [1180, 620], [100, 620], [100, 100]]) { await pc.mouse.move(mx, my); await sleep(120); }
    check('step 0 needs A too', (await tutStep()) === 0, await tutStep());
    await ph.evaluate(() => window.__ph.ws.send(JSON.stringify({ t: 'tutEv', ev: 'enlarge' })));
    await waitStep(1, 'interact');
    // step 1: B reads the board, A fires broadcast
    await tele(240, 170); await sleep(250);
    await waitFor(async () => (await pcState()).pc.nearby, 3000, 'nearby guide board');
    await pc.keyboard.press('e'); await sleep(300);
    const guideText = await pc.locator('#inspect').innerText().catch(() => '');
    check('guide board shows controls text', guideText.length > 10, guideText);
    await pc.keyboard.press('Escape'); await sleep(200);
    check('step 1 needs A too', (await tutStep()) === 1);
    await ph.locator('[data-id="BC"]').tap();
    await waitStep(2, 'shutter');
    // step 2: shutter blocks B until A opens it
    await tele(400, 320); await pc.keyboard.down('d'); await sleep(900); await pc.keyboard.up('d');
    let tp0 = await playerPos();
    check('tutorial shutter blocks B', tp0 && tp0.x < 440, tp0);
    await ph.locator('[data-id="S_T"]').tap(); await sleep(400);
    await pc.keyboard.down('d'); await sleep(1500); await pc.keyboard.up('d');
    await waitStep(3, 'night');
    // step 3: A reads night digits, B types them
    await ph.locator('#modeNight').tap(); await sleep(500);
    let stT = await phState();
    const tdig = (stT.ph.entities || []).filter(e => e.kind === 'glyph_digit').sort((a, b) => a.x - b.x).map(e => e.digit).join('');
    check('tutorial night digits read 529 left to right', tdig === '529', tdig);
    await ph.screenshot({ path: `${OUT}/t3-phone-night.png` });
    await tele(820, 330); await sleep(250);
    await waitFor(async () => (await pcState()).pc.nearby, 3000, 'nearby tutorial keypad');
    await pc.keyboard.press('e');
    await waitFor(async () => await pc.locator('#keypad').isVisible(), 3000, 'tutorial keypad');
    await pc.keyboard.type('529'); await pc.keyboard.press('Enter');
    await waitStep(4, 'tape');
    await pc.keyboard.press('Escape'); await sleep(200);
    // step 4: tape mode
    await ph.locator('#modeTape').tap(); await sleep(500);
    await ph.screenshot({ path: `${OUT}/t4-phone-tape.png` });
    await waitStep(5, 'exit');
    await ph.locator('#modeNormal').tap();
    // step 5: leave
    await tele(910, 310);
    await waitFor(async () => (((await pcState()).pc.cutscene) || {}).id === 'tut_end', 6000, 'tut_end cutscene');
    for (let i = 0; i < 30 && ((((await pcState()).pc.cutscene) || {}).id === 'tut_end'); i++) { await pc.keyboard.press('Enter'); await sleep(250); }

    console.log('# 2 prologue');
    await waitFor(async () => await pc.locator('#cutscene').isVisible(), 8000, 'intro cutscene');
    await pc.screenshot({ path: `${OUT}/03-pc-intro-cutscene.png` });
    check('phone shows watch-monitor during cutscene', await ph.locator('#watch').isVisible().catch(() => false));
    await advanceCutscene('intro');
    await waitFor(async () => (await phState()).ph && (await phState()).ph.phase === 'prologue', 5000, 'phone phase prologue');
    // blocked by S1
    await tele(560, 320);
    await pc.keyboard.down('d'); await sleep(1400); await pc.keyboard.up('d');
    let pos = await playerPos();
    check('B blocked by closed S1', pos && pos.x < 640, pos);
    // phone opens S1
    await ph.screenshot({ path: `${OUT}/04-phone-prologue.png` });
    await ph.locator('[data-id="S1"]').tap();
    await waitFor(async () => { const s = await pcState(); return (s.pc.shutters || []).find(x => x.id === 'S1' && x.open); }, 4000, 'S1 open on PC');
    await pc.keyboard.down('d'); await sleep(1700); await pc.keyboard.up('d');
    pos = await playerPos();
    check('B passes S1 once A opened it', pos && pos.x > 664, pos);
    // phone reads plaques
    let st = await phState();
    const plaques = (st.ph.entities || []).filter(e => e.kind === 'plaque');
    check('phone sees 4 plaques incl. decoy', plaques.length === 4, plaques.length);
    await ph.screenshot({ path: `${OUT}/05-phone-plaques.png` });
    // keypad
    await tele(800, 310);
    await waitFor(async () => (await pcState()).pc.nearby, 3000, 'nearby keypad');
    await pc.keyboard.press('e');
    await waitFor(async () => await pc.locator('#keypad').isVisible(), 3000, 'keypad visible');
    await pc.screenshot({ path: `${OUT}/06-pc-keypad.png` });
    await pc.keyboard.type('111'); await pc.keyboard.press('Enter'); await sleep(1000);
    check('wrong code keeps door closed', !((await pcState()).pc.doors || []).find(d => d.id === 'D_SEC' && d.open));
    // clear and type right code
    for (let i = 0; i < 4; i++) await pc.keyboard.press('Backspace');
    await pc.keyboard.type('358'); await pc.keyboard.press('Enter');
    await waitFor(async () => ((await pcState()).pc.doors || []).find(d => d.id === 'D_SEC' && d.open), 4000, 'D_SEC open');
    check('358 opens D_SEC', true);
    await pc.keyboard.press('Escape'); await sleep(200);
    await tele(910, 310);
    await waitFor(async () => await pc.locator('#subtitle').isVisible(), 4000, 'broadcast subtitle').catch(() => {});
    await pc.screenshot({ path: `${OUT}/07-pc-broadcast.png` });
    await advanceCutscene('title');
    await waitFor(async () => (await pcState()).pc.scene === 'carpark', 8000, 'carpark scene');
    await advanceCutscene('ch1 intro');
    check('scene is carpark / phase ch1', (await pcState()).pc.phase === 'ch1');
    await pc.screenshot({ path: `${OUT}/08-pc-carpark.png` });

    console.log('# 3 chapter 1');
    await ph.locator('#modeNormal').tap(); await sleep(400);
    st = await phState();
    check('normal mode: no pillar digits', !(st.ph.entities || []).some(e => e.kind === 'glyph_digit'));
    await ph.screenshot({ path: `${OUT}/09-phone-carpark-normal.png` });
    await ph.locator('#modeNight').tap(); await sleep(500);
    st = await phState();
    const digits = (st.ph.entities || []).filter(e => e.kind === 'glyph_digit').map(e => e.digit).sort();
    check('night mode: pillar digits 2,4,7,9', JSON.stringify(digits) === JSON.stringify([2, 4, 7, 9]), digits);
    await ph.screenshot({ path: `${OUT}/10-phone-carpark-night.png` });
    await ph.locator('#modeTape').tap(); await sleep(500);
    st = await phState();
    check('tape mode: only tape entities', (st.ph.entities || []).length > 0 && (st.ph.entities || []).every(e => String(e.kind).startsWith('tape_')), (st.ph.entities || []).map(e => e.kind));
    await ph.screenshot({ path: `${OUT}/11-phone-carpark-tape.png` });
    await ph.locator('#modeNight').tap();
    // shadow trigger
    await tele(560, 280); await sleep(500);
    st = await phState();
    check('shadow visible on phone after z_shadow', (st.ph.entities || []).some(e => e.kind === 'shadow'));
    check('shadow never on PC', !JSON.stringify(await pcState()).includes('shadow'));
    await ph.screenshot({ path: `${OUT}/12-phone-shadow.png` });
    // plates
    await tele(360, 470); await sleep(300);
    await pc.keyboard.press('e');
    await waitFor(async () => await pc.locator('#inspect').isVisible(), 3000, 'inspect visible');
    const inspectText = await pc.locator('#inspect').innerText();
    check('plate inspect shows plate text', /RT 1907/.test(inspectText), inspectText);
    await pc.screenshot({ path: `${OUT}/13-pc-plate.png` });
    await pc.keyboard.press('Escape'); await sleep(200);
    // wrong then right code
    await tele(770, 540); await sleep(300);
    await pc.keyboard.press('e');
    await waitFor(async () => await pc.locator('#keypad').isVisible(), 3000, 'gen keypad');
    await pc.keyboard.type('1234'); await pc.keyboard.press('Enter'); await sleep(1000);
    check('wrong gen code keeps D_GEN closed', !((await pcState()).pc.doors || []).find(d => d.id === 'D_GEN' && d.open));
    for (let i = 0; i < 5; i++) await pc.keyboard.press('Backspace');
    await pc.keyboard.type('9742'); await pc.keyboard.press('Enter');
    await waitFor(async () => ((await pcState()).pc.doors || []).find(d => d.id === 'D_GEN' && d.open), 4000, 'D_GEN open');
    check('9742 opens D_GEN', true);
    await pc.keyboard.press('Escape'); await sleep(200);
    await ph.locator('#modeNormal').tap(); // leave night mode so the ch2 prompt appears later, when we switch to night
    await tele(880, 560);
    await waitFor(async () => await pc.locator('#cutscene').isVisible(), 5000, 'ch1 end cutscene');
    await advanceCutscene('ch1 end');

    console.log('# 4 chapter 2 (dolls)');
    await waitFor(async () => (await pcState()).pc.scene === 'mall', 8000, 'mall scene');
    await advanceCutscene('ch2 intro');
    check('phase is ch2', (await pcState()).pc.phase === 'ch2', (await pcState()).pc.phase);
    await pc.screenshot({ path: `${OUT}/14-pc-mall.png` });
    const wsPh = (m) => ph.evaluate(m => window.__ph.ws.send(JSON.stringify(m)), m);
    const interactAt = async (x, y, label) => {
      await tele(x, y); await sleep(250);
      await waitFor(async () => (await pcState()).pc.nearby, 3000, 'nearby ' + label);
      await pc.keyboard.press('e'); await sleep(250);
    };
    const closeOv = async () => { await pc.keyboard.press('Escape'); await sleep(250); };
    const pcDolls = async () => ((await pcState()).pc.dolls || []);
    let dolls = await pcDolls();
    check('PC sees 12 numbered dolls', dolls.length === 12 && dolls.every(d => typeof d.n === 'number'), dolls.length);
    await ph.locator('#modeNormal').tap(); await sleep(400);
    st = await phState();
    check('phone sees 12 dolls with watched flag', (st.ph.entities || []).filter(e => e.kind === 'doll' && typeof e.watched === 'boolean').length === 12);
    await ph.screenshot({ path: `${OUT}/15-phone-mall.png` });
    // info hiding on PC
    const pcJson = JSON.stringify(await pcState());
    check('PC state never carries watch/prompt data', !/"watched"|"watch"|tell_b|"prompt"/.test(pcJson));
    // watch cap 2, oldest dropped
    await wsPh({ t: 'watch', id: 'd1' }); await sleep(150);
    await wsPh({ t: 'watch', id: 'd2' }); await sleep(150);
    await wsPh({ t: 'watch', id: 'd5' }); await sleep(300);
    st = await phState();
    check('watch cap 2, oldest dropped', st.ph.watch && st.ph.watch.ids.length === 2 && !st.ph.watch.ids.includes('d1') && st.ph.watch.ids.includes('d5'), st.ph.watch);
    await wsPh({ t: 'watch', id: 'd2' }); await wsPh({ t: 'watch', id: 'd5' }); await sleep(300); // toggle both off
    // caught by an unwatched doll
    dolls = await pcDolls();
    const d9 = dolls.find(d => d.id === 'd9');
    await tele(d9.x + 12, d9.y); await sleep(500);
    let pos2 = await playerPos();
    check('caught: B sent back to the entrance', pos2 && Math.abs(pos2.x - 300) < 30 && Math.abs(pos2.y - 570) < 30, pos2);
    dolls = await pcDolls();
    { const w9 = require('../data/world.json').scenes.mall.dolls.list.find(d => d.id === 'd9'); const n9 = dolls.find(d => d.id === 'd9'); check('caught: dolls back in ring', Math.abs(n9.x - w9.x) < 2 && Math.abs(n9.y - w9.y) < 2, [n9, w9]); }
    await pc.screenshot({ path: `${OUT}/16-pc-caught.png` });
    // shops: notes + blind rect + jump scare
    await interactAt(120, 320, 'diary');
    await waitFor(async () => await pc.locator('#inspect').isVisible(), 3000, 'diary inspect');
    const t1 = await pc.locator('#inspect').innerText();
    st = await phState();
    check('phone cannot see B inside a shop', !(st.ph.entities || []).some(e => e.kind === 'player'), (st.ph.entities || []).map(e => e.kind));
    await closeOv();
    await interactAt(840, 320, 'notice');
    await waitFor(async () => await pc.locator('#inspect').isVisible(), 3000, 'notice inspect');
    const t2 = await pc.locator('#inspect').innerText();
    check('notice mentions the 7F study room', /七樓自修室/.test(t2), t2);
    await closeOv();
    await interactAt(480, 197, 'shop3 door');
    await sleep(200);
    await pc.screenshot({ path: `${OUT}/17-pc-jumpscare.png` });
    await waitFor(async () => ((await pcState()).pc.doors || []).find(d => d.id === 'D_SHOP3' && d.open), 3000, 'D_SHOP3 open');
    check('shop3 door opened by interaction', true);
    await sleep(1200);
    await interactAt(480, 90, 'ledger');
    await waitFor(async () => await pc.locator('#inspect').isVisible(), 3000, 'ledger inspect');
    const t3 = await pc.locator('#inspect').innerText();
    const hintsAll = t1 + t2 + t3;
    check('notes name the three key dolls', /三號/.test(hintsAll) && /七號/.test(hintsAll) && /十一號/.test(hintsAll), hintsAll);
    await closeOv();
    // tell_b prompt (night mode, ch2)
    await ph.locator('#modeNight').tap(); await sleep(500);
    st = await phState();
    check('tell_b prompt appears in night mode', st.ph.prompt && st.ph.prompt.id === 'tell_b', st.ph.prompt);
    await ph.screenshot({ path: `${OUT}/18-phone-prompt.png` });
    await wsPh({ t: 'choice', id: 'tell_b', choice: 'tell' }); await sleep(400);
    st = await phState();
    check('tell_b prompt closes after choice', !st.ph.prompt, st.ph.prompt);
    await ph.locator('#modeNormal').tap(); await sleep(300);
    // keys: A watches the doll, B takes the key
    for (const n of [3, 7, 11]) {
      dolls = await pcDolls();
      const d = dolls.find(x => x.id === 'd' + n);
      const dx = d.x - 480, dy = d.y - 380, L = Math.hypot(dx, dy);
      await tele(d.x + dx / L * 36, d.y + dy / L * 36); await sleep(300);
      // unwatched: cannot take
      const before = (await pcState()).pc.keys;
      await waitFor(async () => (await pcState()).pc.nearby, 3000, 'near doll ' + n);
      await pc.keyboard.press('e'); await sleep(300);
      if (n === 3) check('unwatched doll gives no key', (await pcState()).pc.keys === before, (await pcState()).pc.keys);
      await wsPh({ t: 'watch', id: 'd' + n }); await sleep(300);
      await pc.keyboard.press('e'); await sleep(400);
      await waitFor(async () => (await pcState()).pc.keys === before + 1, 3000, 'key ' + n);
      check('key taken from doll ' + n, true);
      await closeOv();
    }
    check('three keys held', (await pcState()).pc.keys === 3);
    await pc.screenshot({ path: `${OUT}/19-pc-keys.png` });
    // central lock
    await interactAt(480, 440, 'lock');
    await waitFor(async () => ((await pcState()).pc.shutters || []).find(x => x.id === 'S_UP' && x.open), 3000, 'S_UP open');
    check('three keys open the central shutter', true);
    await tele(480, 380);
    await waitFor(async () => await pc.locator('#cutscene').isVisible(), 5000, 'ch2 end cutscene');
    await advanceCutscene('ch2 end');
    await waitFor(async () => await pc.locator('#endcard').isVisible(), 5000, 'end card');
    await pc.screenshot({ path: `${OUT}/20-pc-end.png` });

    console.log('# 5 special message');
    await waitFor(async () => await ph.locator('#special').isVisible(), 5000, 'special modal');
    await ph.screenshot({ path: `${OUT}/21-phone-special.png` });
    const btns = ph.locator('#special button');
    check('special has 3 choices', await btns.count() === 3, await btns.count());
    await btns.nth(1).tap();
    await waitFor(async () => { const s = await pcState(); return s.pc.ending && s.pc.ending.choice; }, 5000, 'choice on PC');
    check('PC ending carries choice', (await pcState()).pc.ending.choice === 'refuse', (await pcState()).pc.ending);
    await waitFor(async () => await pc.locator('#debrief').isVisible(), 4000, 'debrief visible');
    await pc.screenshot({ path: `${OUT}/22-pc-debrief.png` });
    await ph.screenshot({ path: `${OUT}/23-phone-after-choice.png` });

    console.log('# 6 console errors');
    check('no browser console errors', errors.length === 0, errors.slice(0, 5));
  } catch (e) {
    failures++;
    console.log('  FAIL exception:', e.message);
  } finally {
    await browser.close();
    stopServer();
  }
  console.log(failures ? `\nE2E FAILED (${failures})` : '\nE2E PASSED');
  if (failures) console.log('--- server log ---\n' + srvLog.slice(-1500));
  process.exit(failures ? 1 : 0);
})();
