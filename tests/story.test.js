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
  'pcStartTut', 'pcStartSkip', 'pcTutSkipHint', 'hudTut', 'lobbyVoiceHint',
  'hudKeys', 'phoneWatch', 'phoneWatchHint', 'phonePromptTitle',
].map((k) => 'ui.' + k).concat([
  'ui.modes.normal', 'ui.modes.night', 'ui.modes.tape',
  'ui.debrief.accept', 'ui.debrief.refuse', 'ui.debrief.ignore', 'ui.debrief.none',
  'title_card.title', 'title_card.line', 'broadcast1', 'broadcast_test',
  'objectives.lobby_b', 'objectives.lobby_b_shutter', 'objectives.lobby_b_code', 'objectives.lobby_a',
  'objectives.ch1_b', 'objectives.ch1_a', 'objectives.ch1_b_open', 'objectives.ch1_done',
  'objectives.ch2_b', 'objectives.ch2_b_lock', 'objectives.ch2_b_open', 'objectives.ch2_a', 'objectives.ch2_done',
  'toasts.caught', 'toasts.caught_ph', 'toasts.doll_unwatched', 'toasts.key_taken', 'toasts.lock_open',
  'toasts.lock_need_keys', 'toasts.jumpscare1', 'toasts.tell_b_told',
  'notes.n_diary.title', 'notes.n_diary.text', 'notes.n_notice.title', 'notes.n_notice.text',
  'notes.n_ledger.title', 'notes.n_ledger.text',
  'templates.doll_label', 'templates.doll_title', 'templates.doll_key', 'templates.doll_empty',
  'prompts.tell_b.text', 'prompts.tell_b.choices.tell', 'prompts.tell_b.choices.hide',
  'toasts.code_ok', 'toasts.code_wrong', 'toasts.shutter_open', 'toasts.shutter_closed', 'toasts.already_open',
  'toasts.light_on', 'toasts.light_off', 'toasts.tut_ok', 'notes.n_guide.title', 'notes.n_guide.text',
  'notes.desk_note.title', 'notes.desk_note.text', 'templates.plate',
  'special.text', 'special.choices.accept', 'special.choices.refuse', 'special.choices.ignore',
]);
const LINES = ['intro', 'title_lines', 'ch1_intro', 'ch1_end', 'ch2_intro', 'ch2_end', 'tut_intro', 'tut_end'];
strKeys.forEach((k) => check('string: ' + k, isStr(get(k))));
['ui', 'ui.modes', 'ui.debrief', 'title_card', 'objectives', 'toasts', 'notes', 'notes.desk_note', 'notes.n_diary',
  'notes.n_notice', 'notes.n_ledger', 'notes.n_guide', 'tut', 'templates', 'special', 'special.choices', 'prompts', 'prompts.tell_b', 'prompts.tell_b.choices']
  .forEach((k) => check('object: ' + k, isObj(get(k))));
LINES.forEach((k) => check('lines: ' + k, isLines(get(k))));

// --- specifics
const plate = get('templates.plate') || '';
['{plate}', '{rank}', '{pillar}'].forEach((p) => check('templates.plate has ' + p, plate.includes(p)));
check('ui.interactPrompt has {label}', (get('ui.interactPrompt') || '').includes('{label}'));
check('broadcast1 is the closing announcement', (get('broadcast1') || '').includes('商場即將關門'));
check('names A and B are set and different', isStr(get('names.A')) && isStr(get('names.B')) && get('names.A') !== get('names.B'));
check('special mentions 司閘', (get('special.text') || '').includes('司閘'));
check('ch2_intro has 8-10 lines', (get('ch2_intro') || []).length >= 8 && (get('ch2_intro') || []).length <= 10);
check('ch2_end has 6-8 lines', (get('ch2_end') || []).length >= 6 && (get('ch2_end') || []).length <= 8);
check('ui.hudKeys has {have} {need}', ['{have}', '{need}'].every((p) => (get('ui.hudKeys') || '').includes(p)));
check('ui.phoneWatch has {n} {max}', ['{n}', '{max}'].every((p) => (get('ui.phoneWatch') || '').includes(p)));
check('toasts.lock_need_keys has {have} {need}', ['{have}', '{need}'].every((p) => (get('toasts.lock_need_keys') || '').includes(p)));
check('templates.doll_label has {n}', (get('templates.doll_label') || '').includes('{n}'));
check('templates.doll_title has {n}', (get('templates.doll_title') || '').includes('{n}'));
check('endTitle is to-be-continued', (get('ui.endTitle') || '').includes('未完待續'));
check('endBody mentions stairs', (get('ui.endBody') || '').includes('樓梯'));
// ch2 notes: each names exactly one key doll; together exactly 三號/七號/十一號
const noteIds = ['n_diary', 'n_notice', 'n_ledger'];
const noteTexts = noteIds.map((id) => get('notes.' + id + '.text') || '');
check('n_notice mentions 七樓自修室', noteTexts[1].includes('七樓自修室'));
check('n_notice mentions power cut', noteTexts[1].includes('停電'));
check('n_notice mentions evacuation', noteTexts[1].includes('疏散'));
check('n_diary mentions 二零零六', noteTexts[0].includes('二零零六'));
['三號', '七號', '十一號'].forEach((n) => {
  check('exactly one note names ' + n, noteTexts.filter((x) => x.includes(n)).length === 1);
});
noteTexts.forEach((x, i) => {
  const found = (x.match(/(?:十一|十二|十|[一二三四五六七八九])號/g) || []);
  check('note ' + noteIds[i] + ' names exactly one doll numeral', found.length === 1, found.join(','));
  check('note ' + noteIds[i] + ' <= 6 lines', x.split('\n').length <= 6);
});
check('three notes name three distinct numerals', new Set(noteTexts.map((x) => (x.match(/(?:十一|十二|十|[一二三四五六七八九])號/) || [''])[0])).size === 3);
check('tell_b text speaks of B', (get('prompts.tell_b.text') || '').includes('B'));
check('special mentions 選擇', (get('special.text') || '').includes('選擇'));

// --- tutorial (chapter 0)
check('hudTut has {n} {total}', ['{n}', '{total}'].every((p) => (get('ui.hudTut') || '').includes(p)));
check('tut_intro has 8-10 lines', (get('tut_intro') || []).length >= 8 && (get('tut_intro') || []).length <= 10);
check('tut_end has 4-6 lines', (get('tut_end') || []).length >= 4 && (get('tut_end') || []).length <= 6);
const tutSteps = get('tut.steps');
check('tut.steps is an array of exactly 6', Array.isArray(tutSteps) && tutSteps.length === 6);
(tutSteps || []).forEach((s, i) => {
  ['title', 'a', 'b'].forEach((k) => check('tut.steps[' + i + '].' + k + ' non-empty', isStr(s && s[k])));
  ['a', 'b'].forEach((k) => check('tut.steps[' + i + '].' + k + ' <=80 chars', [...((s && s[k]) || '')].length <= 80, s && s[k]));
  check('tut.steps[' + i + '].title <=12 chars', [...((s && s.title) || '')].length <= 12);
});
check('n_guide <= 7 lines', (get('notes.n_guide.text') || '').split('\n').length <= 7);
check('n_guide mentions WASD and Tab', /WASD/.test(get('notes.n_guide.text') || '') && /Tab/.test(get('notes.n_guide.text') || ''));
check('lobbyVoiceHint mentions voice', (get('ui.lobbyVoiceHint') || '').includes('通話'));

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
LINES.forEach((k) => (get(k) || []).forEach((l, i) =>
  check('line length <=40 ' + k + '[' + i + ']', [...l.text].length <= 40, l.text)));
// who values
LINES.forEach((k) => (get(k) || []).forEach((l, i) =>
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
