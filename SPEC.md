# 關門時間 prototype — SPEC (the contract; everyone builds to this)

Slice: **lobby = prologue** + **carpark = chapter 1**. Two players, one room:
- **B 行者 / PC** on the shared monitor (`/`): walks a 2D hand-drawn-dark placeholder world with a flashlight.
- **A 眼 / phone** (`/phone.html?room=CODE`): CCTV grid, 3 camera modes, control buttons, private special message.

Core rule: **the server is the single source of truth and does the information hiding.** The PC never receives phone-only data (plaque digits, pillar digits, night-only glyphs, tape layer, shadow figure). The phone never receives PC-only data (plate text, notes, keypad codes).

Run: `npm start` (PORT env, default 3000). Node 22, deps: `ws`, `qrcode` (already installed). No build step. Plain ES2020 JS in the browser (no framework), ES modules not required.

## Files and owners (do NOT edit files you don't own)

| Path | Owner |
|---|---|
| `server/index.js`, `server/game.js`, `server/*.js`, `tests/server.test.js` | agent SERVER |
| `public/pc.html`, `public/pc.js` | agent PC |
| `public/phone.html`, `public/phone.js` | agent PHONE |
| `data/story.json`, `public/theme.css`, `public/audio.js` | agent CONTENT |
| `data/world.json`, `SPEC.md`, `package.json` | lead (read-only for you) |

Static serving (server): `/` → `public/pc.html`; everything in `public/` at its path; `/data/story.json` read-only. `/data/world.json` is NOT served (it holds codes and digits); phscene carries shutter/door rects instead. Anything else 404.

Shared client assets (both `pc.html` and `phone.html` MUST include): `<link rel="stylesheet" href="/theme.css">` and `<script src="/audio.js"></script>`. Clients may add their own inline/extra CSS but must not rely on class names other than those in "theme.css contract" below.

## Transport

One WebSocket per client at `ws://HOST/ws`, JSON text frames, field `t` = type. Unknown fields are ignored. Server tick 30 Hz simulation, state broadcast ~15 Hz (every other tick). Clients auto-reconnect (1 s backoff) and re-send `hello` with their room code; server re-sends the scene message + current state on (re)join.

### Handshake / lobby
- C→S `{t:'hello', role:'pc'|'phone', room?:string, dev?:boolean}`
  - pc without `room` → server creates a room (4 uppercase letters, no I/O) and uses `dev` from the hello (also true if env `DEV=1`). With `room` → rejoin that room (create it with that code if absent).
  - phone must give an existing `room`, else S→C `{t:'error', msg:'ROOM_NOT_FOUND'}`.
- S→C `{t:'welcome', role, room, dev, joinUrl, qrSvg}` (`joinUrl`/`qrSvg` only for pc; `joinUrl` = `http://<LAN-IP or Host header host>:PORT/phone.html?room=CODE` (+`&dev=1` if dev); `qrSvg` = SVG string made with `qrcode`).
- S→both `{t:'lobby', pc:bool, phone:bool, canStart:bool}` whenever membership changes (canStart = both connected and phase==='lobby').
- PC→S `{t:'start'}` (ignored unless canStart). Starts phase `prologue`.

## Game flow (server rules)

Phases: `lobby` → `prologue` (scene `lobby`) → `ch1` (scene `carpark`) → `end`.

1. `start` → phase `prologue`, scene `lobby`, player at `scenes.lobby.start`; send scene msgs; send cutscene `intro` (`story.intro`). Controls are locked while a cutscene is active.
2. **Prologue puzzle (A opens, A reads, B types):**
   - Shutter `S1` starts closed and blocks like a wall. Phone control `S1` toggles it open/closed (toast to PC: `story.toasts.shutter_open|shutter_closed`).
   - A reads the digits of plaques `pl1,pl2,pl3` (marks I,II,III) on its cameras (visible in **normal and night** mode in the lobby; `pl4` mark X is a decoy). Code = digits in mark order = `world.lobby.code` ("358").
   - B interacts with `keypad_sec` → overlay keypad (len 3). `submitCode` correct → door `D_SEC` opens, toast `story.toasts.code_ok`, objective advances. Wrong → toast `story.toasts.code_wrong`.
   - B enters zone `z_monitor` while `D_SEC` open → **broadcast #1** (`world.broadcasts[0].ms`, text `story.broadcast1`) → cutscene `title` (titleCard `story.title_card` + `story.title_lines`) → switch to scene `carpark`, phase `ch1`, cutscene `ch1_intro` (`story.ch1_intro`).
3. **Chapter 1 puzzle (A reads night glyphs, B reads plates):**
   - Pillars `P1..P4` carry hidden digits visible **only to the phone in night mode** (as entities `glyph_digit`). Cars carry plates; B interacts with a car → inspect overlay, text from `story.templates.plate` with `{plate}`, `{rank}`, `{pillar}` substituted from `world.cars`. Code = digit of the pillar of rank 1, then rank 2, 3, 4 = `world.carpark.code` ("9742").
   - B interacts with `keypad_gen` → overlay keypad (len 4). Correct → `D_GEN` opens, toast `code_ok`. Wrong → `code_wrong`.
   - Zone `z_shadow` entered the first time → phone-only `shadow` entity for `world.carpark.shadow.ms` at player pos + offset (normal & night modes, not tape) + phone `vibrate [80,60,200]`. PC gets nothing.
   - Phone control `L1` toggles `lights` (default true). PC darkens when false (client concern). `BC` control (both scenes): sends `{t:'broadcast', n:0, text:story.broadcast_test, ms:3000}` to both (cooldown 5 s).
   - B enters zone `z_gen` while `D_GEN` open → cutscene `ch1_end` (`story.ch1_end`) → phase `end`.
4. **End:** phase `end`: PC shows end card (`story.ui.endTitle/endBody`). Phone receives special message `special_demo` (text `story.special.text`, choices `accept|refuse|ignore` with labels `story.special.choices`). Phone `{t:'choice', id:'special_demo', choice}` stores `room.choice` (first valid choice wins). PC state then carries `ending.choice` and the PC shows the 揭曉畫面 using `story.ui.debrief[choice|'none']`.
5. Dev (`room.dev` only): `{t:'dev', cmd}` from either client: `skipToCh1` (jump straight to carpark/ch1, skipping cutscenes), `special` (send the special message now, phase unchanged), `reset` (back to start of prologue), `teleport` with `x`,`y` (moves B; used by tests; zone/interact logic runs normally afterwards). Ignored if not dev.

Movement: PC sends `{t:'input', mx, my, aim}` (mx,my ∈ [-1,1]; aim radians, 0 = +x, flashlight direction) at ≤30 Hz; server keeps last input; speed `world.player.speed` px/s, circle radius `world.player.radius`; collide vs `walls`, closed shutters, closed doors (axis-separated sliding). Clamp to scene bounds.

Interact: PC `{t:'interact'}` → nearest interactable of the scene within its `r` of the player (distance to `x,y`) → `kind:'note'|'plate'` → set overlay `{type:'inspect', title, text}`; `kind:'keypad'` → overlay `{type:'keypad', id, len, title}`; locked/open door keypad interactions after solved → toast `story.toasts.already_open`. `{t:'closeOverlay'}` clears overlay. `{t:'cutsceneDone'}` ends the current cutscene (server then runs the next step of the flow). Server also auto-ends a cutscene after 60 s.

Info-hiding checklist (tests must assert these):
- PC messages never contain: `glyph_digit`, `plaque`, `shadow`, `tape_*`, the numbers of the digit codes, or `special`.
- Phone messages never contain: plate strings, note texts, `keypad` overlays, the codes.
- Phone `normal` mode in carpark contains no pillar digits; `night` mode does. Phone `tape` mode contains only tape entities.

## Messages: server → PC

- `{t:'scene', id, w, h, theme, start, walls:[[x,y,w,h]...], decor:[...world decor...], interactables:[{id,kind,x,y,r,label}], shutters:[{id,rect}], doors:[{id,rect}]}` — on scene start and on (re)join. (`interactables` have no codes/text; `label` from world.)
- `{t:'pc', phase, scene, player:{x,y,aim}, shutters:[{id,open}], doors:[{id,open}], lights:bool, nearby:null|{id,label,kind}, objective:string, overlay:null|{type:'inspect',title,text}|{type:'keypad',id,len,title}, cutscene:null|{id,idx,lines:[{who,text}],titleCard:null|{title,line}}, ending:null|{title,body,choice:null|'accept'|'refuse'|'ignore',debrief:null|string}}` ~15 Hz.
- `{t:'broadcast', n, text, ms}` — PC shows big subtitle for `ms` and plays `Sfx.broadcast(text)`.
- `{t:'toast', text}` — PC shows a 2.5 s bottom subtitle.
- `{t:'codeResult', id, ok}`.
- `{t:'lobby', ...}`, `{t:'welcome', ...}`, `{t:'error', msg}`.

## Messages: server → phone

- `{t:'phscene', id, w, h, theme, walls, decor, cameras:[{id,label,rect}], controls:[{id,kind,label}]}` — static layout (geometry for CCTV drawing). `decor` same as PC's (the phone draws environment in all modes).
- `{t:'ph', phase, scene, mode:'normal'|'night'|'tape', entities:[...], controls:[{id,kind,label,on}], objective, special:null|{id,text,choices:[{id,label}]}, chosen:null|string, shutters:[{id,open}], doors:[{id,open}], lights:bool}` ~15 Hz.
  - `controls[].on`: shutter open / light on; `broadcast` has no `on`.
  - `entities` (all world coords; client crops per camera rect), **filtered by mode on the server**:
    - `{kind:'player', x, y}` — B (all modes except tape).
    - `{kind:'plaque', id, mark, digit, x, y}` — lobby only, normal + night.
    - `{kind:'glyph_digit', id, digit, x, y}` — carpark pillars, **night only**.
    - `{kind:'glyph_eye', x, y, r}` — carpark chalk circle (decor) and, in lobby, the chalk line; **night only** (glowing).
    - `{kind:'glyph_mark', x, y}` — glowing eye mark on B's back (follows B), **night only**, from phase `ch1` on (foreshadows the 背脊眼符號).
    - `{kind:'shadow', x, y}` — see above, normal + night.
    - Tape mode: `{kind:'tape_box', id, rect, label}` / `{kind:'tape_text', id, x, y, text}` from `world.scenes[scene].tape`; nothing live.
- `{t:'special', id, text, choices}` — event when the special message arrives (also reflected in `ph.special` until chosen).
- `{t:'vibrate', pattern:[ms,...]}` — phone calls `navigator.vibrate(pattern)` if available.
- `{t:'broadcast', n, text, ms}` (also to phone: shows a subtitle strip + vibrate `[300,100,300]`), `{t:'toast', text}` (phone shows when it concerns A; server only sends toasts to phone for: `shutter_*` echo), `{t:'cutscene', active:true|false}` (phone shows "請睇 monitor" overlay while a cutscene is active).

## Messages: phone → server
`{t:'setMode', mode}` · `{t:'ctl', id}` (toggle shutter/light, fire broadcast) · `{t:'choice', id, choice}` · `{t:'dev', cmd}` · `{t:'ping'}` (answer `{t:'pong'}`).

## story.json contract (owner CONTENT writes ALL keys; everyone else reads via a helper `S(path, fallback=path)` that returns the path string if missing)

```
ui: {
  title, subtitle, disclaimer,
  pcLobbyTitle, pcLobbyScan, pcLobbyWaitPhone, pcLobbyReady, pcStart, pcKeyHelp,
  phoneJoinTitle, phoneConnecting, phoneWaitStart, phoneControls, phoneObjective, phoneWatchMonitor,
  modes: {normal, night, tape},
  camOffline, interactPrompt (with {label}), keypadTitle, keypadOk, keypadWrong, close,
  cutsceneNext, endTitle, endBody,
  debriefTitle, debrief: {accept, refuse, ignore, none},
  devPanel
}
intro: [{who,text}...]            title_card: {title, line}      title_lines: [{who,text}...]
broadcast1: "…"                   broadcast_test: "…"
objectives: {lobby_b, lobby_b_shutter, lobby_b_code, lobby_a, ch1_b, ch1_a, ch1_b_open, ch1_done}
toasts: {code_ok, code_wrong, shutter_open, shutter_closed, already_open, light_on, light_off}
notes: {desk_note:{title,text}}
templates: {plate}                ch1_intro: [{who,text}...]     ch1_end: [{who,text}...]
special: {text, choices:{accept,refuse,ignore}}
```
All text 繁體中文 廣東話 (口語). Objective keys used by the server: prologue → B: `lobby_b` (start) / `lobby_b_shutter` (shutter open, door still locked) / `lobby_b_code` (door open, walk in); A: `lobby_a`. Ch1 → B: `ch1_b`, `ch1_b_open` (after code ok); A: `ch1_a`; end: `ch1_done`. In `pc.objective` send B's text, in `ph.objective` send A's text.

## theme.css contract (CONTENT owner)
CSS variables on `:root`: `--bg --bg2 --ink --ink-dim --paper --accent --warn --night --tape --font-hand`. Classes: `.panel` (dark paper card with rough border), `.btn`, `.btn.primary`, `.btn.on`, `.tag`, `.hand` (hand-drawn-ish font stack: "Kaiti TC","BiauKai","DFKai-SB","Noto Serif TC","Songti TC",serif), `.dim`, `.center`, `.noise` (animated grain overlay via SVG feTurbulence data-URI, pointer-events:none). Mobile-first, `html,body{margin:0;height:100%;background:var(--bg);color:var(--ink)}`.

## audio.js contract (CONTENT owner)
Defines `window.Sfx` (WebAudio, zero asset files, all synthesized): `Sfx.init()` (call from a user gesture; safe to call repeatedly), `Sfx.click()`, `Sfx.chime()`, `Sfx.ok()`, `Sfx.bad()`, `Sfx.broadcast(text)` (distorted announcement-style drone + optional `speechSynthesis` read-out with lang `zh-HK` if available, never throws), `Sfx.stinger()` (short jump-scare hit), `Sfx.ambience(on)` (quiet low drone + occasional creaks), `Sfx.stop()`. Everything wrapped in try/catch; silent no-op if AudioContext unavailable.

## Art direction (placeholders now, 手繪暗色 later)
Dark ink-wash palette, charcoal/paper grain, rough outlines drawn with slightly jittered strokes (seeded, not per-frame random), flashlight cone as the main light on PC, vignette; CCTV look on phone (scanlines, noise, timestamp `REC ●`, per-mode tint: normal grey-blue, night green, tape sepia). Floor themes: lobby = cold grey-blue, carpark = grey with faded yellow lines. Keep everything procedural (canvas), no image assets.

## Acceptance (what the lead will check in a real browser)
1. `npm start`; PC `/` shows title + QR + room code, status chips for PC/phone; phone page joins via the URL; PC button/Enter starts.
2. Prologue: intro cutscene → B cannot pass S1 until phone opens it → phone reads plaques → B types 358 → walks into monitor room → broadcast #1 → title card → carpark.
3. Ch1: phone night mode shows pillar digits (7,2,9,4); B reads plates → code 9742 → generator door opens → B enters → ch1_end cutscene → end card; phone gets special message → choose → PC debrief shows choice.
4. Info hiding assertions above pass.
5. Phone UI usable at 390x844 and landscape 844x390; PC at 1280x720.
