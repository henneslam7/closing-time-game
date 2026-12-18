'use strict';
// Plain node test: node tests/story.test.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; } else { fail++; console.log('FAIL: ' + name + (extra ? '  -> ' + extra : '')); }
}
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0;
const isLines = (v) => Array.isArray(v) && v.length > 0 && v.every((l) => l && typeof l.who === 'string' && isStr(l.text));

let story;
try { story = JSON.parse(fs.readFileSync(path.join(root, 'data/story.json'), 'utf8')); }
catch (e) { console.log('FAIL: story.json does not parse: ' + e.message); process.exit(1); }

const get = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), story);

// --- required string keys
const strKeys = [
  'title', 'subtitle', 'disclaimer', 'pcLobbyTitle', 'pcLobbyScan', 'pcLobbyWaitPhone', 'pcLobbyReady', 'pcStart',
  'pcKeyHelp', 'phoneJoinTitle', 'phoneConnecting', 'phoneWaitStart', 'phoneControls', 'phoneObjective',
  'phoneWatchMonitor', 'camOffline', 'interactPrompt', 'keypadTitle', 'keypadOk', 'keypadWrong', 'close',
  'cutsceneNext', 'endTitle', 'endBody', 'debriefTitle', 'devPanel',
].map((k) => 'ui.' + k).concat([
  'ui.modes.normal', 'ui.modes.night', 'ui.modes.tape',
  'ui.debrief.accept', 'ui.debrief.refuse', 'ui.debrief.ignore', 'ui.debrief.none',
  'title_card.title', 'title_card.line', 'broadcast1', 'broadcast_test',
  'objectives.lobby_b', 'objectives.lobby_b_shutter', 'objectives.lobby_b_code', 'objectives.lobby_a',
  'objectives.ch1_b', 'objectives.ch1_a', 'objectives.ch1_b_open', 'objectives.ch1_done',
  'toasts.code_ok', 'toasts.code_wrong', 'toasts.shutter_open', 'toasts.shutter_closed', 'toasts.already_open',
  'toasts.light_on', 'toasts.light_off',
  'notes.desk_note.title', 'notes.desk_note.text', 'templates.plate',
  'special.text', 'special.choices.accept', 'special.choices.refuse', 'special.choices.ignore',
]);
strKeys.forEach((k) => check('string: ' + k, isStr(get(k))));
['ui', 'ui.modes', 'ui.debrief', 'title_card', 'objectives', 'toasts', 'notes', 'notes.desk_note', 'templates', 'special', 'special.choices']
  .forEach((k) => check('object: ' + k, isObj(get(k))));
['intro', 'title_lines', 'ch1_intro', 'ch1_end'].forEach((k) => check('lines: ' + k, isLines(get(k))));

// --- specifics
const plate = get('templates.plate') || '';
['{plate}', '{rank}', '{pillar}'].forEach((p) => check('templates.plate has ' + p, plate.includes(p)));
check('ui.interactPrompt has {label}', (get('ui.interactPrompt') || '').includes('{label}'));
check('broadcast1 is the closing announcement', (get('broadcast1') || '').includes('商場即將關門'));
check('special mentions 司閘', (get('special.text') || '').includes('司閘'));
check('special mentions 選擇', (get('special.text') || '').includes('選擇'));

// --- scan every string
const all = [];
(function walk(v, p) {
  if (typeof v === 'string') all.push([p, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '[' + i + ']'));
  else if (v && typeof v === 'object') Object.keys(v).forEach((k) => walk(v[k], p ? p + '.' + k : k));
})(story, '');
check('has strings', all.length > 60, 'count=' + all.length);

// Story text is standard written Traditional Chinese (not Cantonese colloquial).
const banned = ['358', '9742',
  '嘅', '咗', '喺', '唔', '冇', '啲', '嚟', '睇', '佢', '哋', '啱', '乜', '嘢', '咁', '喇', '㗎', '攞', '拎', '畀', '俾', '咩', '晒', '郁', '㩒', '係', '嗰', '點樣', '邊度'];
all.forEach(([p, s]) => {
  banned.forEach((b) => check('no "' + b + '" in ' + p, !s.includes(b), s));
  check('no ascii digits in ' + p, !/[0-9]/.test(s), s);
});
// cutscene lines are concise
['intro', 'title_lines', 'ch1_intro', 'ch1_end'].forEach((k) => (get(k) || []).forEach((l, i) =>
  check('line length <=40 ' + k + '[' + i + ']', [...l.text].length <= 40, l.text)));
// who values
['intro', 'title_lines', 'ch1_intro', 'ch1_end'].forEach((k) => (get(k) || []).forEach((l, i) =>
  check('who valid ' + k + '[' + i + ']', ['', 'A', 'B', '廣播'].includes(l.who), l.who)));

// --- syntax checks
try { execFileSync(process.execPath, ['--check', path.join(root, 'public/audio.js')]); check('node --check audio.js', true); }
catch (e) { check('node --check audio.js', false, String(e.message).slice(0, 200)); }
check('theme.css has contract vars', ['--bg', '--bg2', '--ink', '--ink-dim', '--paper', '--accent', '--warn', '--night', '--tape', '--font-hand']
  .every((v) => fs.readFileSync(path.join(root, 'public/theme.css'), 'utf8').includes(v + ':')));
const css = fs.readFileSync(path.join(root, 'public/theme.css'), 'utf8');
['.panel', '.btn', '.btn.primary', '.btn.on', '.tag', '.hand', '.dim', '.center', '.noise', '.flicker', '.overlay', '.fade-in']
  .forEach((c) => check('theme.css has ' + c, css.includes(c)));

console.log((fail ? 'FAIL' : 'PASS') + ': ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
