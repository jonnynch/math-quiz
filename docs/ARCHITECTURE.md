# Architecture

## Overview
Static single-page app. No framework, no build. Scripts share these globals:

```
questions.js  -> window.MQQuestions   (pure generators; also module.exports for Node tests)
trophies.js   -> window.MQTrophies    (trophy targets + progress rules; pure; also module.exports)
parent.js     -> window.MQParent     (parent verification for the Screen-time Bank; pure; also module.exports)
report.js     -> window.MQReport     (parent progress report + CSV; pure; also module.exports)
store.js      -> window.MQStore       (localStorage; also module.exports)
cloud.js      -> window.MQCloud       (cloud profile sync: automatic upload when sync is on, one-tap ordinary updates, parent-resolved conflicts; needs only MQStore; also module.exports)
audio.js      -> window.MQAudio      (read-aloud via speechSynthesis + Web Audio sound effects; both optional, off by default)
menus.js      -> window.MQMenus       (Settings/Profiles windows + profile <select>s)
playzone.js   -> window.MQPlayzone    (Playzone shell: menu, start screen, usage sessions, stage; games register themselves)
pz-designer.js, pz-reaction.js, pz-balloon.js, pz-whack.js, pz-dotdot-data.js + pz-dotdot.js  -> register the five Playzone games
game.js       -> uses all three; owns game state, rounds, rewards, results
```
Load order in `index.html` matters: questions → store → menus → game. `game.js` runs last, fills the level selects, calls `MQMenus.init()` and sets `MQMenus.onProfileChosen`.

## Screens (all in `index.html`)
- `#setupPanel` – mode (Solo / 1 vs 1), game length (Endless / Timed + duration), per player: profile, level, topic (topic row hidden for age levels).
- `#gamePanel` – `#scoreboard`, round banner (round number, `#countdown`, Stop), `#questionBoards`, `#roundFeedback`.
- `#resultPanel` – final cards, Play Again / Change Settings.
- Top navigation (`nav.js`): **Quiz**, **Playzone** and **Parent Area** are separate top-level destinations. Parent Area (`#parentPanel`) contains Progress, Screen time and Settings.
- `#settingsModal`, `#profilesModal` – overlay windows (`.modal-backdrop > .modal`).
- `#confettiLayer` – fixed, `pointer-events: none` overlay for confetti.
- `body.playing` is set during a game (hides the title bar/Profiles button; used by the landscape layout).

## Game state (`state` in `game.js`)
`mode` ('solo'|'versus'), `players[]`, `questionSets` (cache keyed `"<level>|<topic>"`), `round`, `active`, `locked` (a round has been decided; taps ignored), `advanceTimer` (pause before next round), `roundStart`, `length` ('endless'|'timed'), `durationSeconds`, `startedAt`, `deadline`, `clockTimer`.

Player object (`createPlayer`): `id` (1|2), `name` (profile avatar + name, or "Player n"), `profile` (reference into the store, or null), `difficulty`, `topic`, `setKey`, `questions` (shuffled copy of the bank), `currentQuestion`, `score`, `lockedOut`, `answeredThisRound`, `streak`, `bestStreak`, `stickers` (won this game), `stats {taps, correctTaps, timedQuestions, totalSeconds}`, `color` ('blue'|'orange').

## Round lifecycle
1. `startGame()` loads/builds the 500-question bank per `(level, topic)` (`loadQuestionSet`), creates players, shows the game panel, starts the countdown if timed, calls `showNextRound()`.
2. `showNextRound()` increments the round, resets `locked`/`lockedOut`, takes `nextQuestionFor(player)` for each player and renders one board each via `createQuestionBoard()`.
3. A tap fires `pointerdown` → `handleAnswer(playerId, index, button)`:
   - always counts stats (`taps`, `correctTaps`, response time of the first tap on that question);
   - **wrong** → button disabled, `streak = 0`. Solo: player may retry. 1 vs 1: player is locked out (`lockedOut`, board dimmed, badge). If everyone is locked out: `locked = true`, correct answers revealed (`.reveal`), result animation shown, next round after 1800 ms (2400 ms if an object stage is involved);
   - **correct** → `locked = true`, `score++`, streak/sticker/confetti logic, buttons disabled, `showResult()` animates object stages, next round after 850 ms (1700 ms when the question has a `stage`).
4. `endGame(timedOut)` (Stop button, or the countdown reaching 0): records profile results, builds result cards (stars, stats, stickers), confetti if anyone scored.

Timers: `advanceTimer` is cleared by `clearTimers()`; the countdown interval (`clockTimer`) is separate and **must not** be cleared by `showNextRound()`.

## Board DOM (one per player)
```
article.question-board.{blue|orange}[.solo][.toddler]
  div.board-body
    div.board-info
      div.question-topline  (.player-label, .difficulty-label, [.lock-badge])
      [div.object-stage]        age 6: 10 .slot spans
      [svg.figure]              clock / polygon
      h3.question-text
      [div.counting-visual]     age 2–4 objects (rows of 5)
    div.answer-grid > button.answer-button ×N
```
`.board-body` and `.board-info` are `display: contents` normally (no effect) and become a two-column grid in the phone-landscape layout. `.toddler` means "simple" questions (large centred number buttons, no letter prefix).

## Trophies (`trophies.js`, `game.js`, Achievements window in `menus.js`)
- `TARGETS` (level id → bronze/silver/gold target) is the single place to tune them; `LEVELS` follow its key order and must match `DIFFICULTIES`.
- Progress lives in `profile.trophies[level] = { completed, correct, streak, best, unlocked[] }` (schema 2, `cleanAll()` validates it; schema 1 data migrates to `{}`). Bronze = completed, Silver = correct, Gold = `best` run of correct first answers.
- `game.js` `settleRound()` calls `Trophies.record()` once when a round is decided (a correct answer, or everyone out). Each player who answered is credited with one completed question, correct only if their FIRST tap was right (no inflation by retrying). Players who never answered are not credited. A wrong tap calls `Trophies.resetStreak()` at once. Guests never earn trophies. Trophies never touch scores, stars, streaks or stickers.
- `#achievementsModal` lists every level with its 3 trophies for the chosen profile; locked ones are silhouettes with a 🔒 label.

## Rewards (in `game.js`)
- Streak = consecutive correct questions; wrong tap resets it; in 1 vs 1 a round won by the other player also resets it. Milestones at 3, 5, 10, then every 5 → `awardSticker()` + `launchConfetti()`.
- **Profile icon**: `profile.icon` is `''` (default avatar) or one of the profile's own `stickers`; `profile.avatar` is never overwritten. `cleanProfile` drops an icon that is not in the cleaned collection (older backups, edited storage); `Store.setProfileIcon(profile, icon)` refuses anything not owned and rolls back if saving fails; `Store.profileIcon(profile)` is the single display rule (chosen icon only while owned, else avatar) used by menus, game/scoreboard names and Playzone. `report.js` and `rankings.js` are DOM-free, so they apply the same one-line rule inline. Additive field: no schema bump, no change to sticker earning. UI: no separate picker. `stickerSection` in `menus.js` has an icon mode (`iconMode`, per profile, memory only): the same category tabs and grid render collected stickers as buttons (`.sticker.selectable`, current icon `.is-icon`, 56 px targets) and locked ones as inert spans; outside icon mode the book is unchanged.
- `awardSticker` prefers stickers not owned (profile stickers + this game's); saves to the profile immediately.
- `starsFor()` – 3 stars ≥ 90% correct taps, 2 ≥ 70%, else 1; 0 if nothing correct.
- Confetti is skipped under `prefers-reduced-motion`.

## Profiles & storage (`store.js`)
One JSON object under `localStorage['mathQuizBattle.v1']` (the key name is fixed; the format version is the `schema` field inside):
```json
{
  "schema": 2,
  "settings": { "palette": "standard|cb", "text": "normal|large|xlarge", "readAloud": "off|on", "sound": "off|on" },
  "profiles": [{
    "id": "p…", "name": "≤14 chars", "avatar": "🦊", "created": 0,
    "stickers": ["🦄"],
    "trophies": { "grade3": { "completed": 40, "correct": 31, "streak": 2, "best": 9, "unlocked": ["bronze"] } },
    "totals": { "games": 0, "correct": 0, "taps": 0, "correctTaps": 0, "bestStreak": 0 },
    "bests": { "grade3|fractions|60": 14 },
    "history": [{ "t": 0, "level": "grade3", "topic": "fractions", "mode": "solo|versus",
                  "seconds": 60, "score": 10, "taps": 14, "correctTaps": 10, "avgTime": 3.1, "streak": 4, "played": 75 }],
    "lastSetup": { "difficulty": "grade3", "topic": "fractions" }
  }]
}
```
`schema` is the data-format version (`SCHEMA` in `store.js`). When the format changes: bump `SCHEMA`, add an upgrade step in `migrate()`, and keep reading older data (data with no `schema` counts as 1). Never rename the key to drop old profiles.

Limits: 8 profiles, 30 history entries, names unique (case-insensitive). Loading runs everything through `clean()` (validates and trims). `bests` keys are `level|topic|seconds` and only timed games set them. Games with zero taps are not recorded. Guests are never saved. Two players cannot pick the same profile (options disabled in the other select; `startGame` also guards).

## Progress report (`report.js`, `#reportModal` in `menus.js`)
- **📊 Progress** button → window that opens locked and asks the parent question (`renderParentChallenge`, prefix `report`). Report and CSV appear only after verification; closing the window locks again. `Report.build()` and `Report.toCsv()` also refuse (`{ denied: true }`) unless `MQParent.isUnlocked()`, so the check is not only in the UI.
- Only saved profiles are listed; guests are never stored, so they cannot appear. Nothing is sent anywhere.
- Data: headline numbers come from `profile.totals` (all games). Level, topic, per-day, trend and recent-games sections come from `profile.history` (last 30 games) and say so. "Answers" are taps (including Solo second tries); accuracy = correctTaps ÷ taps.
- **Missing vs zero**: `state` is `none` (no games: real zero), `summary` (totals but no saved game list) or `detailed`. Unknown values are `null`/blank, never 0.
- **Play time**: `history[].played` (whole seconds from game start to end, same clock as the result screen) was added later as an optional field: older games and backups simply lack it, and the report counts only games that have it. No schema bump (additive, like `rewards`); `cleanProfile` keeps it only when valid.
- **CSV** (`math-quiz-progress-<name>-<local date>.csv`, CRLF, UTF-8 with BOM added by the download): summary, by level, by topic, by day, then every saved game. Values with commas, quotes or line breaks are quoted; text starting with `= + - @` gets a leading `'` so spreadsheets cannot run it. Blank cell = not recorded.

## Backup and restore (`store.js` + `menus.js`)
Profiles cannot move between browsers, devices or web addresses by themselves (each origin has its own `localStorage`; a home-screen app on iOS has separate storage from Safari). So the Profiles window offers:
- **Export to file** (`math-quiz-profiles-<date>.json`) and **Copy backup text** (falls back to a text box when the clipboard API is unavailable, e.g. on plain `http://`).
- **Import…**: choose a file or paste text → **Check backup** (validates, changes nothing, shows a preview) → **Add to my profiles** (merge) or **Replace all profiles** (two taps).
- Backup format: `{ "app": "mathQuizBattle", "schema": 2, "exportedAt", "settings", "profiles": [...] }`. `Store.parseBackup()` rejects empty/invalid JSON, other apps' files, newer schemas and files over 1 MB; every profile goes through `cleanProfile()` (names ≤14 chars, ids reduced to `[A-Za-z0-9_-]`, stickers must be known, numbers ≥ 0).
- Merge rules: same `id` → the backup's profile replaces it; same name with a different id → renamed `Name (2)`; stops at 8 profiles and reports how many were skipped. Replace also restores settings; merge does not touch settings.
- Before any import the current data is copied to `localStorage['mathQuizBattle.backup']`; **Undo last import** restores it.
- Save failures are surfaced everywhere data is written: `addProfile`, `deleteProfile`, `setSetting`, `applyBackup` and `restoreBackup` report `saved: false` (`applyBackup` is transactional: it aborts if the Undo copy cannot be written, and if the import cannot be saved it restores the data in use and the previous Undo copy, returning `imported: false` and an `error`; `settleRewards` likewise restores the reward state and returns `settled: false, saved: false`) (and `Store.save()` returns `false`). The UI shows a warning in the Profiles window (add / delete / import), in the Settings window (`#settingsMessage`) and on the result screen. The change still applies for the current session; the warning says it will be lost when the page closes. `Store.requestPersistence()` asks the browser not to evict the data (best effort).

## Cloud sync (`cloud.js`)
- **Upload (automatic):** each changed profile is copied (`PUT /api/v1/profiles/:id`, full profile + `baseVersion`) to the Worker in `api/`. Only when sync is on. Upload starts 3 s after the last meaningful change, at most 30 s after the first unsent change during continuous changes; saves that only move the running Playzone session clock (heartbeat, every 5 s) do not restart the wait. Unchanged profiles (same hash) are never re-sent, and a change made during an upload is sent afterwards. Gameplay never waits for it.
- **Update detection (nothing changes by itself):** devices sharing a key detect each other's updates with `GET /api/v1/version` (at start-up, every 5 min, when the app becomes visible and when it comes back online; profile data is downloaded only when a parent restores). Per profile, bookkeeping `{ version, hash }` in `mathQuizBattle.cloud` classifies a cloud profile as `new` (not on this device), `update` (cloud newer, nothing changed here since the last sync), `conflict` (both changed, or the same id exists on both and was never synced) or current. A deleted-here profile is not offered again.
- **Restore (`restore`, `listRemote`, `keepLocal`):** parent-only and `{ confirmed: true }`. `restore(ids, { confirmed, replaceIds })` downloads and validates every chosen profile first (schema not newer, shape via `Store.parseBackup`), refuses during an active game (`MQGame.isActive()`), then applies them in one `Store.applyBackup(…, 'merge')` (same id replaced only if listed in `replaceIds`; same name renamed `Name (2)`; Undo copy kept). Version/hash bookkeeping is written only after the save succeeded and records the hash of the stored profile, so nothing is uploaded back and no false conflict appears. `keepLocal(id)` uploads this device's copy over the cloud on purpose. Both-sides edits are never merged.
- **Update now (`applyUpdates`):** an ordinary update (`new` / `update`) is shown as a simple banner ("An updated profile is available from another device. Would you like to update it now?" Update now / Later). Update now needs no parent step and no second confirmation: it downloads the profiles, re-checks that each is unchanged on this device (sync-time hash and a synchronous re-check just before applying), refuses during a game, then applies them with `Store.applyBackup(…, 'merge', { cloudSync: true })` (Undo copy kept) and shows a short success or failure message. Conflicts are never applied this way and keep the parent review (Settings > Cloud). Later declines that version only.
- **Not now (`declineUpdates`):** stores the declined cloud version per profile; the banner is not shown again for that version, a newer version prompts again, and the update stays listed in Settings (Parent Area → Settings → Cloud) with a Review button. `menus.js` renders the banner (hidden during games), the chooser (Not now / Download / Keep this device's data per profile) and the extra replace confirmation. App-level settings (palette, text size, reward config) have no API endpoint yet and are not backed up.
- Only active on the origins in `APP_ORIGINS` (production and `math-beta-math`, matching the Worker's `APP_ORIGIN` list); previews and localhost stay off without any request. `API_BASE` is the single place for the Worker URL.
- The device is registered lazily (first run with at least one profile) via `POST /api/v1/devices`; the Worker generates the key. Key, per-profile versions and content hashes live in `localStorage['mathQuizBattle.cloud']`, never in `mathQuizBattle.v1` or exports.
- `Store.onChange(fn)` fires after each successful save; uploads are debounced (15 s, max wait 2 min), only changed profiles are sent, failures retry with back-off (30 s doubling to 15 min), offline waits for the `online` event.
- A 409 never overwrites: if the cloud already holds exactly the data being sent (lost reply) the version is adopted, otherwise that profile is marked as a conflict and backup for it stops (shown in Settings). 401/403 pause backup until reload; no silent re-registration.
- Settings shows the Cloud sync block (on/off, registration, sync status, last synced, last error). Sync status is one of Waiting to sync, Syncing (a request is in progress), Synced or Sync failed. A switch turns sync on/off per device (`localStorage['mathQuizBattle.cloudPref']`, **default OFF**; a saved ON or OFF is kept): while off nothing is registered, uploaded or checked, and no update is offered; local data, the key and cloud data are kept, and turning it on resumes with the same key. Connecting a key never turns sync on.
- Key controls are parent-only (typed parent question; `cloud.js` re-checks via `isParentUnlocked`): view/copy the key, or enter another key. A key is checked read-only with `GET /api/v1/version` (401 = rejected; any other unexpected answer = unsupported, nothing changes). Switching needs explicit confirmation, keeps all local data, forgets the old per-profile versions and leaves backup OFF, so nothing is uploaded to the new space until a parent turns it on. No merging or multi-device sync yet.

## Offline and install (`sw.js`, `pwa.js`, `manifest.webmanifest`)
- Works only in a secure context: `https://` (e.g. Cloudflare) or `http://localhost`. On a plain `http://192.168…` address the service worker cannot register; the game still works online and Settings says why it cannot be installed.
- `sw.js` precaches the files in `FILES` on install (cache name `mathquiz-<VERSION>`), then serves **network-first** (`fetch(request, { cache: 'no-cache' })`, 4 s timeout) and falls back to the cache offline. The fresh copy is written to the cache (`await cache.put`) **before** the response is returned, and a failed write never breaks the page; the timeout is cleared as soon as headers arrive so it cannot cut off a body being cached; navigation requests fall back to `index.html`. `skipWaiting()` + `clients.claim()`; old `mathquiz-*` caches are deleted on activate. Because it always revalidates, the browser's HTTP cache cannot hold back a new release.
- Registered with `updateViaCache: 'none'`. `pwa.js` re-checks for a new version when the app returns to the foreground. If a new worker activates while an older page is open, `#updateBanner` ("A new version is ready" + Reload) appears (hidden during play).
- Settings has an **Install** section: an Install button on browsers that fire `beforeinstallprompt`, and Add-to-Home-Screen instructions on iPhone/iPad. An installed iOS app has **separate storage from Safari**, so profiles must be moved with Backup and restore.
- Icons are generated PNGs (`icons/`: 192, 512, maskable 512, apple-touch 180) plus `favicon.svg`; the design is four tiles with + − × ÷.
- Release rule: if the file list changes, edit `FILES` and bump `VERSION` in `sw.js`.

## Screen-time bank (`store.js`, `menus.js`, `game.js`)
**Screen-time rewards are earned ONLY through Mixed All Questions in Grade 1–6, subject to the existing accuracy and batch requirements. Individual topics never earn screen time.** Age levels, individual topics and guests never earn. Everything is stored per profile as `profile.rewards`, with the parent-adjustable numbers in `settings.rewards` (both travel with Backup and restore). The schema number is unchanged because the fields are additive: missing or damaged reward data is replaced by an empty bank (`cleanRewards`) and defaults (`cleanRewardConfig`).
- **Defaults** (`REWARD_DEFAULTS`, `REWARD_TIER_MINS` in `store.js`): 0.1 min per correct first attempt; accuracy multiplier 1.0 / 1.2 / 1.4 / 1.5 from 80 / 90 / 95 / 100 %; Grade 1–6 multiplier 1.0 … 1.5; minimum 80 % and 20 completed questions per batch.
- **Eligibility** is enforced in `store.js`, not only in the UI: `isRewardEligible(grade, topic)` (Grade 1–6 and topic `REWARD_TOPIC` = `'all'`). `rewardAnswer(profile, sessionId, grade, correct, topic)` rejects anything else, the session stores `topic: 'all'`, and `foldSession` / `settleRewards` drop any session without it. `game.js` only sets `player.rewardGrade` for saved profiles on Mixed All, and each player is decided independently (1 vs 1).
- **Migration**: banks now carry `rewards.rule = 2`. A bank without it (saved before the rule) has per-grade `pending` that never recorded the topic, so `cleanRewards` clears that `pending` and any unfinished `session` on load, import and Undo; `earned`, `redeemed`, `earnTx`, `redeemTx`, `adjustTx` and `settled` are kept. The schema number is unchanged.
- **Earning**: `minutes = floor(correct × base × accuracy multiplier × grade multiplier)`, rounded once per batch (`calcReward`). A question counts once, from the player's first tap (`player.answeredThisRound` block in `handleAnswer`), so retries cannot raise the correct count. In 1 vs 1 only questions a player actually answered count for that player; each profile is tracked separately.
- **Progress is saved on every first answer** as `rewards.session`. `settleRewards(profile, sessionId)` (called from `endGame`) folds the session into `rewards.pending[grade]` and pays out when `pending.completed >= minBatch`; a batch under the minimum accuracy pays 0 and is used up. Smaller batches carry forward per grade (grades are never combined). A session left by a closed page is folded (and paid if complete) the next time the store loads. `rewards.settled` holds recent session ids so a session is never counted twice.
- **Bank**: `balance = earned − redeemed` (never negative; `redeem` and `cleanRewards` enforce it); `earnTx` / `redeemTx` keep the last 30 entries.
- **Parent verification** (`parent.js`): the bank opens locked. Balance, progress and history stay visible (earned/redeemed totals are in the Progress report); redeeming and Parent settings need a typed answer (both roots) to one random quadratic equation, the same hard question for every protected parent action (new question after every attempt, never shown with options or hints). Three wrong answers start a 30-second cooldown; the counter and cooldown end time are kept in `sessionStorage` so a refresh cannot skip them. The unlocked state is memory only and is cleared whenever the bank window closes or opens. `Store.setRewardConfig`, `resetRewardConfig`, `redeem`, `applyBackup` (Merge/Replace import) and `restoreBackup` (Undo import) check `MQParent.isUnlocked()` themselves and return `{ denied: true }` otherwise (`restoreBackup` returns `{ restored: false, denied: true }`). Export and backup preview need no verification. In the Profiles window the question appears inline under the import panel; one verification covers one import or undo, then it locks again. `resetRewardConfig` keeps the previous settings and returns `saved: false` when localStorage cannot save. Not strong security: anyone who can edit the code or storage can bypass it.
- **UI**: `#bankModal` ("⏱ Screen time" button), parent redeem (two taps) and Parent settings; the result card shows completed / correct / accuracy / minutes (`rewardSummary`). The game only tracks minutes; it cannot enforce screen time.

## Playzone (`playzone.js`, `pz-*.js`, `#playzonePanel`)
Opened from the top-level **Playzone** navigation item (alongside Quiz and Parent Area, `nav.js`); **← Back** returns to the setup panel. Mini-games use Screen-time minutes (charged by actual time played) and never earn any.
- **Registry**: `MQPlayzone.register({ id, title, icon, desc, players, mount(host, options) -> { destroy() } })`. The menu is built from the registry, so a new game is one new `pz-*.js` file (plus an `index.html` script tag and `FILES` in `sw.js`). Games have no fixed cost; `options.ctx` gives them `begin()` / `end()` for their usage session.
- **Starting**: choose a saved profile (guests have no bank) → tap a game → the start screen shows the balance → **Play**. Play is enabled only while the balance is above 0 (zero or negative shows a clear message); nothing is deducted. There is no parent question. The game calls `ctx.begin()` when it really starts (designer: choosing Pizza/Cake or Resume/Start again; Reaction Battle: choosing Best of 3/5 or Rematch; Balloon Pop: Start / Play again), which calls `Store.startPlay`. `Store.redeem` (Screen-time window) is unchanged and still parent-only.
- **Parent adjustment** (`bank-adjust.js`, 🔒 *Parent: adjust minutes* in the Screen-time window; not in Playzone): needs `MQParent.hard`, a separate in-memory verification that asks a quadratic (two roots, e.g. `Solve 2x² - 7x + 3 = 0`, answer `3, 1/2`; generated by `generateHardChallenge`). Then `Store.adjustBalance(profile, ±minutes)` changes the same bank of the profile chosen in that window (`+` raises `earned`, `−` raises `redeemed`; 1–600 per change; a deduction may make the balance negative); it shows balance before/after and asks for a confirm tap that works once. Unlocking the normal parent check does not unlock it; opening/closing the window or switching profile locks it; a refresh clears it.
- **Usage-based charging**: nothing is deducted when a game starts. `Store.startPlay` (balance must be > 0) stores `profile.playzone.session` `{ id, game, startedAt, lastSeen, usedMs, status }`; the shell's heartbeat (`tickPlay`, every 5 s, plus on page hide) adds monotonic time (gaps over 15 s are not counted, the device clock is never used for charging). `endPlay` charges `max(1, ceil(seconds / 60))` minutes to `rewards.redeemed`, logs the session in `playzone.log` and clears it in the same save, so it is charged once. `reconcilePlay()` runs when the store loads and ends any leftover session at its last heartbeat. Sessions: Pizza & Cake Designer (max 2 minutes, auto-saved to `playzone.design`, Resume / Start again begin new sessions), Reaction Battle (one match), Balloon Pop (until game over or leaving). The balance may be negative; it only blocks starting a new game.
- **Personal bests**: `profile.playzone = { reactionBest (ms, lower is better, or null), balloonBest }`, saved with the profile by `Store.recordPlayzone`. Games get `options.ctx` (`profiles()`, `defaults`, `record()`) from the shell and never touch the bank. Reaction Battle lets each side pick a saved profile or Guest (no record); a valid tap after GO (at least 80 ms) can set a best, false starts never do. Balloon Pop records the final score of the chosen profile or Guest.
- **Session**: a session ends at game over / match over / the designer's end (`ctx.end()`), or when the player leaves (`← Playzone`, Back, opening Playzone again), which also calls `destroy()` (timers cleared, host emptied, designer saves its design). Each session is charged on its own.
- **Games**: Designer = SVG canvas (pointer tap/drag, 1024px PNG export through a canvas from a `data:` SVG, filenames `my-pizza.png` / `my-cake.png`, a save window with Download and, where supported, Share). Reaction Battle = state machine (`format → ready → waiting → go → decided → roundover/matchover`) on `pointerdown`; GO is drawn inside a `requestAnimationFrame` callback and that frame's timestamp is the reaction reference, and each tap uses `event.timeStamp` when it shares `performance.now()`'s time origin (otherwise `performance.now()`); a pending GO frame is cancelled on false start, round end and destroy, and a round token stops stale frames; a false start loses the round; the slower player's time is still recorded in a short window. Balloon Pop = endless survival: 5 lives, no timer, lost by tapping a grey ✖ object or letting a balloon float off the top; all difficulty (speed, size, spawn rate, movement patterns straight/diagonal/curve/zig-zag/bounce, ✖ objects) is the `CONFIG` block at the top of `pz-balloon.js`, driven by level = score / 4; movement is a `requestAnimationFrame` loop. Sounds reuse `MQAudio.playSound`, so they follow the Sound setting.
- Playzone has no storage of its own: the only data it changes is `profile.rewards`, through `Store.redeem`.

## Menus (`menus.js`)
- Settings: `.seg-button[data-setting][data-value]` → `MQStore.setSetting` → `html[data-palette]`, `html[data-text]`, `html[data-read-aloud]`. `readAloud` and `sound` are additive settings (no schema bump; missing/invalid values become `off`). A 🔊 Listen button is built on every board when `speechSynthesis` exists and shown only while read-aloud is on; with read-aloud on, Solo Age 2–6 also reads each new question once. Speech never describes the pictures (it would give away the answer) and never delays the next question.
- Profiles window: list, expandable details (sticker book, best timed scores, last 5 games), parent-verified delete (typed parent question, then a final permanent-deletion confirmation; `Store.deleteProfile` is parent-only), add form with avatar picker. Rebuilds with `textContent` only.
- Escape or a backdrop tap closes a window; `body.modal-open` stops background scrolling.

### Whack-a-Mole (`pz-whack.js`)
- Endless 3×3 game with 5 lives (same hearts UI and `ctx.begin()` / `ctx.end('over')` session handling as Balloon Pop). One mole at a time (never the same hole twice in a row); normal = 1 point, golden (10%) = 3. A mole that hides unhit costs exactly one life; game over at 0 lives shows score and highest level with Play again. Level = floor(score / 10) + 1, no maximum, never reset by losing a life. Visible time: 1500 / 1300 / 1100 / 900 / 750 ms for levels 1–5, then × 0.96 per level, minimum 400 ms (from level 21); the pause between moles scales with it (min 300 ms after a miss, 150 ms after a hit). Input is `pointerdown` (`click` only when `detail === 0`).
- Trophies (`trophies.js`, key `whack`, saved profiles only, best-ever `level` and `score`): levels 5 / 10 / 15 / 20 / 25 and single-game scores 50 / 100 / 150 / 200; shown on the Achievements page. Tests: `npm run test:whack`.

### Dot to Dot (`pz-dotdot-data.js`, `pz-dotdot.js`)
- Creative, no score/timer/lives. 21 original pictures in 5 categories (Shapes, Nature, Animals, Vehicles, Advanced): each is a list of dots (the closed outline, in connection order) plus colourable SVG regions in a 400×400 space (`'body'` = the polygon through the dots; regions may extend past it). Add a picture by adding a row to `RAW`; `test:dotdot` validates spacing, simple outlines and regions.
- `createEngine` (DOM-free): segment i joins dot i and i+1 (last closes the outline), in either direction; other pairs are refused. Undo, reset (also clears colours), completion, `fill/erase/clearColours` (only when complete). `createDrag`: touch radius 34 board units, reaching the next dot connects at once and the drag continues; very close dots use a smaller arrival radius. Input is pointer events (mouse, touch, pen); Enter/Space is a keyboard fallback.
- Decorate mode (`✨ Decorate`, after colouring): stickers `{ e, x, y, s }` (emoji from `Store.STICKERS`, centre and size in board units, max 40) sit above colours and pen, tap to add / drag to move / Bigger-Smaller / Remove, always clamped inside the board. The picker is the Profiles sticker book reused via `Menus.stickerPicker(profile, onPick)` (same categories and tabs; only the active profile's collected stickers). Stickers are stored with the picture (`Store.savePicture`, `stickers` array, filtered to stickers the profile owns; older pictures have none), drawn in the exported PNG, and stay editable after reopening from My pictures.
- Progress and colours live in memory while the game is open (nothing stored). One usage session runs from the first picture chosen until the player leaves (`ctx.begin()` on each pick, charged by the shell on leave); switching pictures never starts a new session. Tests: `npm run test:dotdot`.

### Balloon Pop progression (`pz-balloon.js`, `trophies.js`)
- **Levels** are endless: `level = floor(pops / CONFIG.levelEvery)` (4 pops), shown as level + 1, with no maximum. Only balloon *pops* raise the level; combo bonus points raise the *score* only, so they never skip levels. Personal best uses the total score.
- **Difficulty** is all in `CONFIG` (`difficulty(level)` returns clean values for any input): crossing time 7.5 s ×0.95 per level down to 2.5 s (limit near level 22); balloon scale −0.03 per level down to 0.6 with a 54 px floor; spawn gap 1100 ms ×0.95 down to 380 ms; hazard chance 10% from level 4, +2% per level up to 33% (night adds 3%, still capped); at most 8 objects at once. After the individual limits, *endless pressure* ramps in over levels 21–80: objects sometimes arrive in pairs (up to 30%), speed variation widens (to ×1.5) and sway grows (to ×1.4).
- **Environments** (displayed level): Clear sky 1, Windy 8 (sideways gusts, 6% of the width per second), Cloudy 15 (clouds, sway ×1.35), Stormy 25 (11% gusts, soft lightning every 8–14 s, skipped with reduced motion), Night 40 (dark sky, light outlines on balloons and hazards, +3% hazards). Effects never block taps; objects are always kept on screen.
- **Combo**: consecutive pops; a miss or ✖ tap, game over or a new game resets it. Bonus points: ×5 +2, ×10 +5, ×15 +8, ×20 +12, then +15 every 10 more.
- **Trophies**: stored in the existing `profile.trophies` under the key `balloon` as `{ level, combo, pops, unlocked[] }` (best values; saved profiles only). Defined in `trophies.js` (`BALLOON_TROPHIES`, `recordBalloon`, `balloonProgress`): Levels 10/20/30/50/100, combos ×5/×10/×20, 50 and 100 pops in one game. Awarded the moment they are reached, once per profile; shown in the Achievements window.
