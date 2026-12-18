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
| `data/world.json`, `SPEC.md`, `package.json`, `public/assets.js`, `public/assets/manifest.json` | lead (read-only for you) |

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
All text is 繁體中文 標準書面語 (written Chinese, NOT Cantonese colloquial: use 的/了/沒有/什麼/他/這, never 嘅/咗/喺/唔/冇/啲/佢/哋/嚟/睇). Objective keys used by the server: prologue → B: `lobby_b` (start) / `lobby_b_shutter` (shutter open, door still locked) / `lobby_b_code` (door open, walk in); A: `lobby_a`. Ch1 → B: `ch1_b`, `ch1_b_open` (after code ok); A: `ch1_a`; end: `ch1_done`. In `pc.objective` send B's text, in `ph.objective` send A's text.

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


---

# v2 — CHAPTER 2「公仔圓陣」+ art-slot system (everything above still holds unless overridden here)

Flow now: `lobby` → `prologue` (scene `lobby`) → `ch1` (scene `carpark`) → **`ch2` (scene `mall`)** → `end`.
- `ch1_end` cutscene no longer ends the game: when it finishes → scene `mall`, phase `ch2`, B at `scenes.mall.start`, cutscene `ch2_intro` (`story.ch2_intro`), objectives below. Phone control state is per scene (`mall` has only `BC`).
- Phase `end` + the special message now happen after **`ch2_end`** (not after `ch1_end`).
- Dev: add `skipToCh2` (jump to mall/ch2, no cutscenes, keys 0) and `giveKeys` (set keys = 3). `teleport` unchanged.

## Chapter 2 rules (scene `mall`, all data in `world.scenes.mall`; `world.scenes.mall.dolls` is the config)
Weeping-angel dolls. 12 dolls `d1..d12` (`n` = 1..12, shown as a number tag on both screens) stand in a ring facing the central shutter `S_UP`. Server owns all doll state (`x,y` start at `dolls.list`).

- **Watching (phone):** A taps a doll on the CCTV → `{t:'watch', id}`. Toggle: adds `id` to the watched set; if the set would exceed `dolls.maxWatch` (2) the **oldest** watched doll is dropped. Tapping a watched doll unwatches it. Watched dolls are frozen.
- **Advance ("switch"):** every time the watched set changes (add, drop or toggle off) and at least `dolls.minSwitchMs` have passed since the last advance, every doll **not in the new set** moves `dolls.stepPx` straight toward B (stop at `catchR`; ignore walls; clamp to scene). Changes inside the cooldown still update the set but do not advance.
- **Creep:** additionally, every `dolls.creepMs` ms, all unwatched dolls advance one step the same way.
- Advance and creep only happen while B is **not** inside a `dolls.safeZones` zone (shops) and not during a cutscene/overlay-free-lock; timers keep running state but do nothing while safe (reset the creep timer when B leaves a shop).
- **Caught:** at the end of every tick, if any **unwatched** doll is within `dolls.catchR` of B and B is not safe → B is caught: B returns to `mall.start`, all dolls return to `dolls.list`, watched set cleared, creep timer reset, keys already taken are **kept**. Send PC `{t:'caught'}` + toast `story.toasts.caught`; phone `{t:'caught'}` (client: vibrate `[400,100,400]`, short red flash) + toast `story.toasts.caught_ph`.
- **Dolls are not solid** (B walks through gaps; the ring spacing is ~89 px).
- **Interact doll:** `{t:'interact'}` picks, among interactables, also dynamic doll interactables `{id:'dN', kind:'doll', label: story.templates.doll_label with {n}}` within `dolls.takeR` of B (nearest wins vs static ones within their own `r`; doll wins when within takeR). Rules: if the doll is **not watched** → toast `story.toasts.doll_unwatched`, nothing else. If watched and it is a key doll not yet taken → `keys += 1`, mark taken, overlay `inspect` (title `templates.doll_title` {n}, text `templates.doll_key`) + toast `story.toasts.key_taken`. If watched and no key / already taken → overlay `inspect` (title `templates.doll_title`, text `templates.doll_empty`).
- **Notes:** `n_diary`, `n_notice`, `n_ledger` are `note` kind (texts `story.notes.<id>`): each text MUST contain exactly one key-doll hint in Chinese numerals, and together they name exactly the three key dolls from `dolls.keyDolls` (d3 三號, d7 七號, d11 十一號). The diary = 2006 阿強 diary page 1 (any of the three), the notice = the 30-years-ago notice saying 七樓自修室因停電疏散，暫停開放 (must contain `七樓自修室`), the ledger = shop ledger.
- **Door + jump scare 1:** interactable `door_shop3` (kind `door`, `door:'D_SHOP3'`, `jumpscare:true`): interact opens door `D_SHOP3` the first time and sends PC `{t:'jumpscare', kind:'doll_face', ms:900}` + toast `story.toasts.jumpscare1` ; phone gets `{t:'vibrate', pattern:[200,80,200,80,400]}`. Already open → toast `already_open`.
- **Lock:** interactable `lock_up` (kind `lock`, `shutter:'S_UP'`): if `keys >= dolls.keysNeeded` → open `S_UP` + toast `story.toasts.lock_open`; else toast `story.toasts.lock_need_keys` (text may contain `{have}` `{need}`, server substitutes).
- **Exit:** B enters zone `z_up` (only possible once `S_UP` is open) → cutscene `ch2_end` (`story.ch2_end`) → phase `end` (end card + special message as in v1).
- **Blind rects:** `scenes.mall.blind` — while B is inside any of them the phone does NOT receive the `player` entity (nor `glyph_mark`) in any mode.
- **tell_b prompt (betrayal groundwork):** the first time the phone is in `night` mode during phase `ch2` → `ph.prompt = {id:'tell_b', text: story.prompts.tell_b.text, choices:[{id:'tell',label},{id:'hide',label}]}` until chosen. Phone→server `{t:'choice', id:'tell_b', choice:'tell'|'hide'}` (first valid choice wins, stored in `room.choices.tell_b`). On `tell`: toast to PC `story.toasts.tell_b_told`. The choice is NOT sent to the PC otherwise (reserved for the debrief later). The existing `special_demo` choice still works as before (`room.choice`).

### Objectives (story keys)
B: `ch2_b` (keys < 3), `ch2_b_lock` (keys == 3, shutter closed), `ch2_b_open` (shutter open). A: `ch2_a`. After `ch2_end`: `ch2_done` for both (replaces `ch1_done` as the end-phase objective).

### Messages added
Server → PC `pc` state, when scene is `mall`: `dolls:[{id,n,x,y}]` (no watched flag!), `keys:int`, `keysNeeded:int`. Always present (0 / 3 outside ch2 is fine: send `keys:0,keysNeeded:3`).
Server → PC events: `{t:'jumpscare', kind, ms}`, `{t:'caught'}`.
Server → phone `ph.entities` in `mall`: `{kind:'doll', id, n, x, y, watched:bool}` — **normal and night** modes (not tape). `ph.watch = {max:2, ids:[...watched ids], cooldownMs}` always present. `ph.prompt` as above (else null). Phone events: `{t:'caught'}`, `{t:'vibrate', pattern}`.
Phone → server: `{t:'watch', id}` (ignored unless scene `mall`, phase `ch2`, id is a doll id), `{t:'choice', id:'tell_b', choice}`.
`pc.interactables` (scene msg) for mall contain the static ones; dolls are dynamic: PC state `nearby` may be `{id:'dN', label, kind:'doll'}`.

Info-hiding additions (tests must assert): PC messages never contain `watched`, `watch`, `tell_b`, `prompt`, `hasKey`, `keyDolls`; phone messages never contain the note texts of the three mall notes, `keys`/`keysNeeded`, `keyDolls`, `hasKey`, `door_shop3`/`lock_up` ids, or any doll-to-key mapping. Phone never receives `player` while B is in a blind rect.

## Client duties v2
- **PC (B):** draw the `mall` theme (ring of dolls with number tags readable in the flashlight; each shop room; rolldowns/signboards from decor; chalk circle; central shutter). Dolls are NOT lit unless inside the flashlight cone or within ~60 px of B. HUD: `story.ui.hudKeys` with `{have}`/`{need}` (top-right) while scene is `mall`. `caught` → red flash + `Sfx.caught()`; `jumpscare` → full-screen doll face flash for `ms` (procedural) + shake + `Sfx.stinger()`. `pc.nearby.kind==='doll'` → prompt as usual. End card text from story. Decor kinds new: `rolldown {rect}`, `signboard {x,y,text}`; kinds `room` and `chalk_circle` already exist. Interactable kinds new: `door`, `lock`, `doll` (draw nothing special, prompt only).
- **Phone (A):** draw the `mall` (walls + decor same as PC, dolls as small figures with number tag; watched dolls get a bright ring/eye + "frozen" look, unwatched are plain). Hit-test taps in CCTV tiles against doll entities (world coords, radius ~28 px; enlarged tile too) → send `watch`. Show a power indicator `story.ui.phoneWatch` with `{n}`/`{max}` (a row of 2 dots). Show hint line `story.ui.phoneWatchHint` when scene is `mall`. `ph.prompt` → modal like the special message (own title `story.ui.phonePromptTitle`, not creepy sender) → send choice → hide. `caught` → vibrate + red flash.
- **Both:** include `<script src="/assets.js"></script>` (before pc.js / phone.js) and call `Assets.load()` at startup (never block on it; draw procedurally until/unless `Assets.has(id)`).

## Art slots (consumed by `Assets`, see `public/assets/manifest.json`)
If `Assets.has(id)` use the image, else keep the procedural drawing. Ids (clients implement the ones that apply to them; no id is required):
- `bg_lobby`, `bg_carpark`, `bg_mall`: opaque full-scene backgrounds, 960x640 world px (any bitmap size with the same aspect). **When present: PC and phone draw it instead of floor+walls+decor** (collision is still `walls` from the server; the phone applies its mode tint/filter over it). PC darkness/flashlight still applies on top. Tape mode on the phone: draw it sepia-tinted.
- `doll`: 56x72 transparent sprite (anchor [0.5, 0.85]), used for dolls on PC and phone.
- `player_b`: 48x48 transparent, top-down B (anchor [0.5,0.5]); drawn rotated by `aim`.
- `car` : 100x52 transparent (anchor [0.5,0.5]) drawn at the car rect centers in carpark (PC and phone).
- `doll_face`: 960x640 or any aspect transparent/opaque face for the jumpscare (PC draws it full-screen, cover).
- `ui_title`: optional title-card image (PC).
Nothing else is loaded. Missing files and 404s must be silent.


---

# v3 — CHAPTER 0「培訓」(tutorial) — everything above still holds unless overridden here

Goal: a short, safe, guided practice (no scares) that teaches both players how to play before the story. All data in `world.scenes.training` (new scene, theme `training`; clients that don't know the theme draw the lobby look). Flow becomes:

`lobby` → **`ch0` (scene `training`)** → `prologue` (scene `lobby`, starts with the existing `intro` cutscene) → `ch1` → `ch2` → `end`.

- PC `{t:'start', skipTutorial?:true}`: without the flag → phase `ch0`, scene `training`, cutscene `tut_intro` (`story.tut_intro`) then free play with the steps below. With `skipTutorial:true` → old behaviour (straight to prologue with the `intro` cutscene). PC `{t:'skipTutorial'}` during `ch0` (PC only, ignored in other phases) → jumps to the end of the tutorial (cutscene `intro`, phase `prologue`). After the last step the cutscene `tut_end` (`story.tut_end`) plays and then phase `prologue` + `intro` cutscene as before.
- Voice: the game has no voice chat; players must talk on a call. `tut_intro` says so, and the lobby shows `story.ui.lobbyVoiceHint` on both PC and phone.
- Dev: add `skipTutorial` (same as the PC message) and make `reset` unchanged.

## Tutorial steps (server-checked, `world.scenes.training.tut` has the thresholds; 6 steps, indexes 0..5; a step completes when BOTH of its conditions are met)
0. **basics** — B: cumulative walked distance ≥ `tut.moveDist` px AND cumulative absolute aim change ≥ `tut.aimRad` rad. A: tapped a CCTV tile to enlarge/shrink it (phone→server `{t:'tutEv', ev:'enlarge'}`, accepted only in phase `ch0`).
1. **interact** — B: interact with `n_guide` (note; opens an inspect overlay with `story.notes.n_guide` = a short controls cheat-sheet). A: press the `BC` broadcast control once (the normal broadcast; PC hears it).
2. **shutter** — A: toggle control `S_T` open (shutter `S_T` blocks like a wall while closed, as S1 does). B: walk into zone `z_t2`.
3. **night** — B: solve `keypad_tut` (code `training.code` "529", len 3 → door `D_T` opens). A: must have switched to `night` mode at least once during this step (the digits are phone-only glyph_digit entities `tg1..tg3`, **night mode only**, exactly like ch1 pillars). Completion = door open AND A used night mode at least once during the step.
4. **tape** — A: switch to `tape` mode at least once during this step (tape layer shows `tp_text`). B: nothing to do (objective tells B to wait for A's report). Completes when A has used tape mode.
5. **exit** — B: enter zone `z_t_exit` (needs `D_T` open). A: nothing (objective: watch B leave). Completes → cutscene `tut_end` → prologue.
Steps are strictly sequential (conditions only count while that step is current, except "A has used mode X during this step" which resets when the step starts). Completing a step sends toast to both (`story.toasts.tut_ok`) and a short `Sfx.ok()` on the client side when `tut.step` increases.

## Messages added
- PC state `pc.tut` and phone state `ph.tut`: `null` outside `ch0`, else `{step:int, total:6, title:string, help:string}` where `title` = `story.tut.steps[step].title` and `help` = the PC/phone side's own short instruction (`story.tut.steps[step].b` for the PC, `.a` for the phone). **Each side only ever receives its own instruction.** `pc.objective`/`ph.objective` carry the same text as `help` during `ch0` (so existing UIs work unchanged).
- Phone→server: `{t:'tutEv', ev:'enlarge'}`. PC→server: `{t:'skipTutorial'}`.
- Server→PC `lobby` message unchanged. PC state in phase `ch0`: `scene:'training'`, everything else as in prologue (shutters/doors/nearby/overlay).
- Phone `phscene` for training: cameras/controls from world; entities per mode: normal = `player` (B) only; night = `player` + `glyph_digit` tg1..tg3 + (no eyes); tape = `tape_text`/`tape_box` from the scene `tape`.

Info-hiding additions (tests must assert): PC messages never contain the training code "529" digits as glyphs, `tg1..tg3`, `glyph_digit`, or the phone's step instruction texts (`story.tut.steps[*].a`); phone messages never contain the `n_guide` note text, `keypad`, or `story.tut.steps[*].b` texts. Phone in `normal` mode in `training` has no `glyph_digit`.

## Client duties v3
- **PC (B):** lobby shows two buttons: `#startBtn` = `story.ui.pcStartTut` (starts with the tutorial, the default; Enter also triggers it) and `#skipTutBtn` = `story.ui.pcStartSkip` (sends `start` with `skipTutorial:true`). Also show `story.ui.lobbyVoiceHint`. In `ch0`: a top-center tutorial HUD `#tutHud` (`story.ui.hudTut` with `{n}`/`{total}`, the step title and `pc.tut.help` below) with `data-step="<step>"`; bottom hint `story.ui.pcTutSkipHint` (Tab sends `skipTutorial`); `Sfx.ok()` when `pc.tut.step` increases. Training theme: clean pale training room, labelled areas from decor `room` kinds, S_T/D_T drawn as shutter/door as usual.
- **Phone (A):** lobby/wait text shows `story.ui.lobbyVoiceHint` (join screen or waiting overlay, one line). In `ch0`: a tutorial banner `#tutHud` (`story.ui.hudTut` with `{n}`/`{total}` + `ph.tut.title`) with `data-step`; `ph.tut.help` already arrives as `ph.objective` (keep the existing objective strip). Send `{t:'tutEv', ev:'enlarge'}` whenever a CCTV tile is enlarged or shrunk by tap (only needs to be sent while `ph.phase==='ch0'`). Controls: shutter `S_T` and `BC` come from `ph.controls` as usual. `Sfx.ok()` when `ph.tut.step` increases.
