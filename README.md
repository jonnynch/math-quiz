# Math Quiz Game

A touch-friendly mathematics quiz for one shared touch screen (a tablet, phone or touch laptop). Static HTML/CSS/JavaScript hosted on Cloudflare Workers static assets; no database or backend, and no internet connection is needed during play once the app has loaded.

## Hosting and deployment
The `public/` folder is served as static assets by Cloudflare Workers. Cloudflare configuration is in `wrangler.jsonc` (Worker name, asset directory and preview URLs); do not duplicate it elsewhere.

Cloudflare is connected to the GitHub repository and handles deployment:
- **Feature branch** → Cloudflare preview deployment.
- **Pull request** → preview deployment for testing and review.
- **Merge into `main`** → production deployment.

GitHub Actions (`.github/workflows/ci.yml`) only runs the automated tests on every push and pull request; it does not deploy.

## Local development
Requires Node.js 22.

```sh
npm ci
npx wrangler dev
```

Open the local URL that Wrangler prints (on a phone or tablet, use a device on the same network if Wrangler exposes the address).

## Tests
Run `npm test`. Tests cover question validation, UI flow, offline/PWA and layout checks in headless Chromium. `npm test` is guarded by `scripts/guard-full-test.js`: it refuses to run locally unless `ALLOW_FULL_TESTS=1` is set, and GitHub Actions normally runs it.

## Gameplay
- Select Solo or 1 vs 1.
- Each player selects a difficulty independently.
- Tap Start Game. In 1 vs 1, each player has their own answer panel.
- A correct answer awards one point and immediately advances to the next round after a brief result display.
- Solo: a wrong answer is marked and the player can try again.
- 1 vs 1: a wrong answer locks that player out for the current question. If both players answer wrongly, nobody scores and the game moves to the next question.
- Answers respond to the first touch immediately (pointer events), so both players can tap at almost the same moment.
- Levels: Age 2–3 (count up to 5 objects, or tap the group that has more), Age 4 (five picture question types within 10: count objects in varied arrangements, tap the group with more, picture addition, picture subtraction with crossed-out objects, and missing-number addition), Age 5 (one growing pool: counting to 20, more/fewer, addition and subtraction within 20, place value with 10-rectangles and 1-circles, counting sequences, shape patterns, equal grouping and sharing, 2D shapes), Age 6 (addition with sums up to 10 and subtraction starting from up to 10), then Grade 1 through Grade 6.
- Age 6 shows the first addend as objects, then reveals a different type of object after the shared teaching-aid delay. Subtraction shows all starting objects first and crosses out the removed objects after the same delay. The object area always keeps the same height, so the answers never move; the numeric result appears only after answering.
- Phones held sideways: the header (scores, round, Stop Game, countdown) becomes one slim row, and each player's board shows the question or objects on the left and every answer on the right, so nothing needs scrolling in Solo or 1 vs 1.
- Game length: Endless (default, play until Stop Game) or Timed (choose 30 s, 60 s (default), 90 s, 2, 3 or 5 minutes). A timed game ends automatically when the countdown reaches zero and shows the summary.
- Use Stop Game to end the game and see the final score, the percentage of tapped answers that were correct, and the average time to answer (from the question appearing to the player's first answer). Start a new game to reset scores.

## Topics (Grade 1 to Grade 6 only)
Under each Grade level a Topic can be chosen. The age levels (2–3 to 6) do not have topics. Only topics that suit the grade are offered:

| Topic | Grades | What it asks |
|---|---|---|
| Mixed arithmetic, Addition only, Subtraction only | 1–6 | + and − within 20 (Grade 1: every operation includes an operand from 10 to 19, with missing-number equations, doubles and near doubles; no stories, grouping or sharing), plus × and ÷ from Grade 2 |
| Numbers & place value | 1–6 | Grade 1: numbers to 120, sequence gaps, missing numbers, 10 more/less equations, counting in 2s, 5s, 10s, tens and ones; later grades add larger place value, comparison, rounding, factors and multiples, and (Grade 6) negative numbers |
| Mixed All Questions (first option and the default for new players) | 1–6 | a random mix of the categories the grade offers (arithmetic counts as one category; × ÷ start at Grade 2). Grade 1: arithmetic, numbers & place value, fractions, money, clock, shapes. Grades 2–3: arithmetic, numbers, times tables, patterns, data, fractions, money, clock, shapes. Grade 4: arithmetic, numbers, times tables, patterns, decimals, fractions, money, clock, shapes. Grade 5: arithmetic, numbers, decimals, percentages, ratio, probability, fractions, shapes. Grade 6: the Grade 5 list plus algebra and statistics. Grades 5–6 fractions include decimal-versus-fraction comparisons |
| Multiplication only, Division only | 2–6 | |
| Patterns | 2–4 | repeating shape/colour patterns (Grade 2), then sequences with a missing term |
| Data | 2–3 | bar charts: read a category, find the most, compare, find a total |
| Decimals | 4–6 | place value, comparison, addition/subtraction and fraction equivalences; Grades 5–6 add ordering, multiplication/division and conversions |
| Percentages | 5–6 | common percentages, conversions, percentages of quantities and comparisons |
| Ratio | 5–6 | simplifying and equivalent ratios, missing values, sharing in a ratio |
| Probability | 5–6 | bag, coin and die outcomes, likelihood comparisons |
| Algebra | 6 | substitution, like terms, sequence rules, linear equations |
| Statistics | 6 | mean, median, mode and range |
| Times tables | 2–4 | × and ÷ facts, e.g. 7 × ? = 56 (Grade 2: tables of 2, 5, 10; Grade 4: up to 12 × 12) |
| Fractions | 1–6 | Grade 1: halves only; then 1/4 of 20, equivalent, add/subtract, multiply/divide (answers in simplest form); Grades 5–6: compare one decimal with one fraction (`0.75 ? 2/3`) |
| Money | 1–4 | Australian coins (5c, 10c, 20c, 50c, $1, $2), change and totals, answered in cents |
| Clock reading | 1–4 | an analogue clock (o'clock/half past, quarter hours, 5 minutes, any minute) |
| Shapes & measures | 1–6 | sides and corners, faces/edges/vertices, angles, perimeter, area; Grade 1 also position, practical measurement and simple data |

Answers are listed smallest to largest (fractions and times by value). Choices such as < = > keep a fixed order.

## Rewards
- Streaks: a 🔥 badge appears from 2 correct answers in a row. At 3, 5, 10 and every 5 after that there is confetti and a new sticker. In 1 vs 1, winning a round also ends the other player's streak. Streaks never change the score, so 1 vs 1 stays fair.
- Stars: the result screen gives ⭐ for accuracy (3 stars for 90% or more, 2 for 70% or more, otherwise 1).
- Trophies: Bronze (questions completed), Silver (questions answered correctly) and Gold (correct answers in a row) for every level, with targets that grow from Age 2–3 to Grade 6. Only a question's first answer counts, so retrying cannot inflate progress; in 1 vs 1 each player is credited separately. Progress is kept per saved profile and level (and included in backups). Open 🏆 Achievements to see them. Targets are set in `public/trophies.js`.
- Stickers: 477 collectable stickers in 12 categories, shared by the sticker book, profile icon, Dot to Dot and the Designer (pizza, cake, T-shirt, dress). A saved profile keeps them in its sticker book; guests see what they won for that game only.
- Profile icon: in Profiles → Details, tap **Choose profile icon** on the existing sticker book: collected stickers in any category tab become tappable (the current icon is outlined), locked ones stay inert, and **Default icon** restores the original avatar. Picking never uses up or changes the collection. The icon is saved per profile, travels with Backup and restore, and shows in profile selection, the game and scoreboard, the Progress report and Rankings. If the sticker is not in the profile's collection (for example an older backup), the default icon is shown.
- Confetti is skipped when the device asks for reduced motion.

## Profiles
- Open 👤 Profiles to add up to 8 profiles (name and picture). Each player picks "Who is playing?" before starting, or plays as a Guest.
- A profile remembers its last level and topic, totals, best streak, stickers, best timed scores (per level, topic and duration) and its 30 most recent games. A "New personal best" badge appears on timed games.
- Profiles are stored in the browser's local storage on that device, browser and web address only (not on the server), so use the same tablet/browser each time. Clearing browser data removes them, and iPhone/iPad Safari can clear storage for sites not visited for a while.
- **Backup and restore** (in the Profiles window): export to a file or copy the backup text, import by choosing a file or pasting text (check first, then add or replace), and undo the last import. Use this to move profiles to another device, browser or web address. Two players cannot choose the same profile.

## Install and offline play
Over **https://** (or `localhost`) the game installs like an app and keeps working offline after the first load: on Android/desktop Chrome use Settings → Install (or the browser's install option); on iPhone/iPad use Share → Add to Home Screen. New versions are picked up automatically when online, and a "new version is ready" notice offers a reload. The deployed Cloudflare site is served over HTTPS, so it can be installed. On a plain `http://` address (other than `localhost`) the game works normally but cannot be installed or cached for offline use. An installed iPhone/iPad app has its own storage, separate from Safari, so move profiles with Backup and restore. Developers: when files are added, renamed or removed, update `FILES` and bump `VERSION` in `public/sw.js`.

## Settings
Open ⚙️ Settings for:
- Colours: Standard or Colour-blind friendly (blue/orange players, blue-green and vermillion for right/wrong, plus ✓ and ✗ marks).
- Text size: Normal, Large or Extra large. On very short landscape phone screens the biggest sizes are capped slightly so every answer still fits.

## Screen-time bank
Saved profiles playing **Grade 1–6** on **Mixed All Questions** earn screen-time minutes (Age 2–3 to Age 6 levels, individual topics and guests do not). **Screen-time rewards are earned ONLY through Mixed All Questions in Grade 1–6, subject to the existing accuracy and batch requirements. Individual topics never earn screen time.** Open ⏱ Screen time to see each profile's available minutes, progress to the next reward, and recent history; a parent redeems minutes by hand (two taps). The 📊 Progress report shows each profile's total earned and redeemed minutes. Minutes are only tracked: the game cannot restrict screen time on a device.
- Only the **first** answer to a question counts, so retrying cannot raise the score used for rewards.
- Rewards are paid per batch of at least 20 completed Mixed All questions in one grade (smaller sessions carry forward; grades are never mixed; individual-topic games never add to a batch). A batch needs at least 80% right on the first try. Minutes = correct answers × 0.1 × accuracy bonus (80%: ×1.0, 90%: ×1.2, 95%: ×1.4, 100%: ×1.5) × grade bonus (Grade 1 ×1.0 up to Grade 6 ×1.5), rounded down once per batch.
- Parent settings (in the same window) change all of these numbers. Balances, history and settings are saved with the profiles and included in Backup and restore.

## Questions
All questions are generated automatically in the browser. There are no question JSON files, database, API calls or internet dependency. A fresh bank of 500 questions is generated for each selected level and topic when the game starts. Number ranges and complexity increase from Grade 1 through Grade 6. From Grade 4 upward, arithmetic questions always include a wrong option that shares its last digit with the correct answer, so answers can't be guessed from the last digit alone. Division questions are constructed to have exact answers at school levels.

## Files
`public/questions.js` (question generators), `public/store.js` (saved profiles and settings), `public/menus.js` (Settings and Profiles windows), `public/game.js` (game flow, rewards), `public/style.css`, `public/index.html`.

## For developers and AI assistants
Start with `AGENTS.md` (project overview, rules that must not be broken, file map). Details are in `docs/` (architecture, question rules, UI/layout, testing, owner requirements). Tests: `npm ci` then `npm test` (GitHub Actions runs the same on every push and pull request). Deployment is handled by Cloudflare (see `wrangler.jsonc`).
