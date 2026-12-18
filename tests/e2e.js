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
  const srv = spawn('node', ['server/index.js'], { cwd: root, env: { ...process.env, PORT: String(port), DEV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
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

    console.log('# 2 prologue');
    await pc.locator('#startBtn').click();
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
    await tele(880, 560);
    await waitFor(async () => await pc.locator('#cutscene').isVisible(), 5000, 'ch1 end cutscene');
    await advanceCutscene('ch1 end');
    await waitFor(async () => await pc.locator('#endcard').isVisible(), 5000, 'end card');
    await pc.screenshot({ path: `${OUT}/14-pc-end.png` });

    console.log('# 4 special message');
    await waitFor(async () => await ph.locator('#special').isVisible(), 5000, 'special modal');
    await ph.screenshot({ path: `${OUT}/15-phone-special.png` });
    const btns = ph.locator('#special button');
    check('special has 3 choices', await btns.count() === 3, await btns.count());
    await btns.nth(1).tap();
    await waitFor(async () => { const s = await pcState(); return s.pc.ending && s.pc.ending.choice; }, 5000, 'choice on PC');
    check('PC ending carries choice', (await pcState()).pc.ending.choice === 'refuse', (await pcState()).pc.ending);
    await waitFor(async () => await pc.locator('#debrief').isVisible(), 4000, 'debrief visible');
    await pc.screenshot({ path: `${OUT}/16-pc-debrief.png` });
    await ph.screenshot({ path: `${OUT}/17-phone-after-choice.png` });

    console.log('# 5 console errors');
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
