// Playzone game 4: Whack-a-Mole, an endless arcade game. One mole at a time pops out of a 3×3 grid of holes; tap it to
// score. A golden mole is rarer and worth 3. Like Balloon Pop you have 5 lives: a mole that hides before you tap it costs
// one life, and the game ends when they are gone. Levels have no maximum. Playing does not earn Screen-time minutes; the
// shell's usage session (ctx.begin) is started by Start / Play again and charged when the game ends or you leave.
(() => {
  'use strict';

  const root = window;

  // ===== Settings: everything that changes with progress is defined here, and only here =====
  const CONFIG = {
    holes: 9,                       // fixed 3×3 grid
    lives: 5,
    goldenChance: 0.1,              // share of appearances that are golden
    points: { normal: 1, golden: 3 },
    levelEvery: 10,                 // points per level; level = floor(score / levelEvery) + 1, with NO maximum
    // Time a mole stays up. Levels 1–5 are listed; from level 6 it shrinks by `factor` per level down to `minMs`.
    tiers: [1500, 1300, 1100, 900, 750],
    after: { factor: 0.96, minMs: 400 },       // 750 × 0.96^(level − 5), never below 400 ms (reached at level 21)
    // Pause before the next mole: scales with the visible time (visibleMs / 1500) but never below its minimum.
    gapMs: { afterMiss: 600, afterHit: 300, minMiss: 300, minHit: 150 },
    firstDelayMs: 500
  };

  const cleanScore = (score) => { const n = Math.floor(Number(score)); return Number.isFinite(n) && n > 0 ? n : 0; };
  const levelFor = (score) => Math.floor(cleanScore(score) / CONFIG.levelEvery) + 1;     // displayed level, no maximum

  // Everything that changes with progress comes from here. Always valid, for any input.
  function difficulty(score) {
    const level = levelFor(score);
    const t = CONFIG.tiers;
    const visibleMs = level <= t.length ? t[level - 1]
      : Math.max(CONFIG.after.minMs, Math.round(t[t.length - 1] * Math.pow(CONFIG.after.factor, Math.min(level - t.length, 400))));
    const scale = visibleMs / t[0];
    const g = CONFIG.gapMs;
    return { level, visibleMs, afterMiss: Math.max(g.minMiss, Math.round(g.afterMiss * scale)), afterHit: Math.max(g.minHit, Math.round(g.afterHit * scale)) };
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function mount(host, options) {
    const opts = options || {};
    const rng = opts.rng || Math.random;
    const ctx = opts.ctx || null;
    let player = ctx ? (ctx.profiles().find(p => p.id === ctx.defaults[0]) || null) : null;   // saved profile or guest

    host.innerHTML = '';
    const game = el('div', 'pz-whack-game');
    const bar = el('div', 'pz-bar');
    const livesText = el('strong', 'pz-lives');
    livesText.setAttribute('aria-live', 'polite');
    const scoreText = el('strong', 'pz-score');
    scoreText.setAttribute('aria-live', 'off');
    const levelText = el('strong', 'pz-level');
    bar.append(livesText, scoreText, levelText);
    const board = el('div', 'pz-whack-board');
    const flashText = el('div', 'pz-flash hidden');
    const holes = [];
    for (let i = 0; i < CONFIG.holes; i++) {
      const hole = el('button', 'pz-hole');
      hole.type = 'button';
      hole.dataset.hole = String(i);
      hole.setAttribute('aria-label', `Hole ${i + 1}`);
      const mole = el('span', 'pz-mole');
      mole.setAttribute('aria-hidden', 'true');
      mole.append(el('span', 'pz-mole-eye l'), el('span', 'pz-mole-eye r'), el('span', 'pz-mole-nose'));
      const dirt = el('span', 'pz-hole-front');
      hole.append(mole, dirt);
      // pointerdown handles touch and mouse (and simultaneous taps); click only counts for the keyboard (detail === 0).
      // These handlers are added once, here; Start / Play again never adds more.
      hole.addEventListener('pointerdown', (event) => { event.preventDefault(); tap(i); });
      hole.addEventListener('click', (event) => { if (event.detail === 0) tap(i); });
      holes.push({ hole, mole });
      board.append(hole);
    }
    const intro = el('div', 'pz-over pz-intro');
    const over = el('div', 'pz-over pz-end hidden');
    game.append(bar, board, flashText, intro, over);
    host.append(game);

    let score = 0;
    let lives = CONFIG.lives;
    let wonIcons = [];
    const notices = [];
    let noticeBusy = false;
    let running = false;
    let alive = true;
    let active = null;                   // { index, golden } while a mole is up; null otherwise (so one mole at a time)
    let lastIndex = -1;
    const timers = new Set();

    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
    const cancel = (id) => { clearTimeout(id); timers.delete(id); };
    const sound = (kind) => { if (root.MQAudio) root.MQAudio.playSound(kind); };

    function hud() {
      livesText.textContent = Array.from({ length: CONFIG.lives }, (_, i) => (i < lives ? '❤️' : '🖤')).join('');
      livesText.setAttribute('aria-label', `${lives} lives left`);
      scoreText.textContent = `⭐ ${score}`;
      levelText.textContent = `Level ${levelFor(score)}`;
    }

    function flash(text, kind) {
      flashText.textContent = text;
      flashText.className = `pz-flash ${kind || ''}`;
      later(() => flashText.classList.add('hidden'), 1100);
    }

    // Good news (level up, trophy) is shown one at a time so messages never pile up (same as Balloon Pop).
    function announce(text, kind) {
      notices.push([text, kind]);
      if (!noticeBusy) nextNotice();
    }
    function nextNotice() {
      const n = notices.shift();
      if (!n) { noticeBusy = false; return; }
      noticeBusy = true;
      flash(n[0], n[1]);
      later(nextNotice, 1200);
    }

    // Trophy rules live in trophies.js; saved profiles only (guests never collect them).
    function checkTrophies() {
      if (!ctx || !ctx.trophies || !player) return;
      ctx.trophies(player, { level: levelFor(score), score }, 'whack').forEach(t => { wonIcons.push(t.icon); announce(`🏆 ${t.name}!`, 'up'); });
    }

    function reset() {
      score = 0; lives = CONFIG.lives; active = null; lastIndex = -1; wonIcons = []; notices.length = 0; noticeBusy = false;
      holes.forEach(h => h.hole.classList.remove('up', 'golden', 'hit'));
      flashText.classList.add('hidden');
    }

    function showIntro() {
      running = false;
      timers.forEach(clearTimeout); timers.clear();
      reset();
      over.classList.add('hidden');
      intro.innerHTML = '';
      intro.classList.remove('hidden');
      intro.append(el('h3', '', '🔨 Whack-a-Mole'));
      const rules = el('ul', 'pz-rules');
      ['🐹 Tap a mole to score 1 point.', '⭐ Tap a golden mole for 3 points!', '💔 If a mole hides before you tap it, you lose a life.',
        `${'❤️'.repeat(Math.min(CONFIG.lives, 5))} You have ${CONFIG.lives} lives. There is no timer, but moles get quicker!`]
        .forEach(t => rules.append(el('li', '', t)));
      intro.append(rules);
      if (ctx) {
        const select = document.createElement('select');
        select.id = 'pzWhackPlayer';
        select.setAttribute('aria-label', 'Who is playing?');
        const guest = el('option', '', 'Guest (no record)');
        guest.value = '';
        select.append(guest);
        ctx.profiles().forEach(p => { const o = el('option', '', `${(root.MQStore && root.MQStore.profileIcon ? root.MQStore.profileIcon(p) : p.avatar) || ''} ${p.name}`.trim()); o.value = p.id; select.append(o); });
        select.value = player ? player.id : '';
        select.addEventListener('change', () => { player = ctx.profiles().find(p => p.id === select.value) || null; });
        intro.append(select);
      }
      const go = el('button', 'primary-button compact', 'Start');
      go.type = 'button';
      go.id = 'pzWhackStart';
      go.addEventListener('click', start);
      intro.append(go);
      hud();
    }

    // A new game needs a positive Screen-time balance; the shell starts the usage session and charges it when the game
    // ends (game over) or you leave. Start and Play again both come through here and always begin from a clean state.
    function start() {
      const problem = ctx && ctx.begin ? ctx.begin() : '';
      if (problem) {
        const target = over.classList.contains('hidden') ? intro : over;
        let note = target.querySelector('.pz-block-note');
        if (!note) { note = el('p', 'setting-help error pz-block-note'); note.setAttribute('role', 'alert'); target.append(note); }
        note.textContent = problem;
        return;
      }
      timers.forEach(clearTimeout); timers.clear();
      reset();
      intro.classList.add('hidden');
      over.classList.add('hidden');
      running = true;
      hud();
      later(nextMole, CONFIG.firstDelayMs);
    }

    function nextMole() {
      if (!alive || !running || active) return;
      let index = Math.floor(rng() * CONFIG.holes) % CONFIG.holes;
      if (index === lastIndex) index = (index + 1 + Math.floor(rng() * (CONFIG.holes - 1))) % CONFIG.holes;   // never the same hole twice
      lastIndex = index;
      const golden = rng() < CONFIG.goldenChance;
      const node = { index, golden, timer: 0 };
      active = node;
      const h = holes[index];
      h.hole.classList.toggle('golden', golden);
      h.hole.classList.add('up');
      h.hole.setAttribute('aria-label', golden ? `Hole ${index + 1}: golden mole` : `Hole ${index + 1}: mole`);
      node.timer = later(() => { if (active === node) { hide(node, difficulty(score).afterMiss); loseLife(); } }, difficulty(score).visibleMs);
    }

    // Puts the mole away and schedules the next one.
    function hide(node, gap) {
      cancel(node.timer);
      active = null;
      const h = holes[node.index];
      h.hole.classList.remove('up');
      h.hole.setAttribute('aria-label', `Hole ${node.index + 1}`);
      later(() => h.hole.classList.remove('golden', 'hit'), 250);
      later(nextMole, gap);
    }

    function tap(index) {
      if (!alive || !running || !active || active.index !== index) return;   // empty hole, old mole or after leaving: no points
      const node = active;                                                   // a mole can only be scored once
      const points = node.golden ? CONFIG.points.golden : CONFIG.points.normal;
      const before = levelFor(score);
      holes[index].hole.classList.add('hit');
      sound('correct');
      score += points;
      hide(node, difficulty(score).afterHit);
      hud();
      floatPoints(index, points, node.golden);
      if (levelFor(score) > before) announce(`Level ${levelFor(score)}!`, 'up');
      checkTrophies();
    }

    function floatPoints(index, points, golden) {
      const tag = el('span', `pz-plus${golden ? ' golden' : ''}`, `+${points}`);
      holes[index].hole.append(tag);
      later(() => tag.remove(), 800);
    }

    // A mole that hid without being hit costs exactly one life. Level and difficulty are never reset.
    function loseLife() {
      lives = Math.max(0, lives - 1);
      flash('Missed! −1 ❤️', 'hurt');
      board.classList.add('hurt');
      later(() => board.classList.remove('hurt'), 250);
      hud();
      if (lives <= 0) gameOver();
    }

    function gameOver() {
      running = false;
      active = null;
      timers.forEach(clearTimeout); timers.clear();                 // nothing can fire after the game ends
      noticeBusy = false; notices.length = 0;
      holes.forEach(h => h.hole.classList.remove('up', 'golden', 'hit'));
      flashText.classList.add('hidden');
      if (ctx && ctx.end) ctx.end('over');                          // the session ends with the game: actual time is charged now
      hud();
      over.innerHTML = '';
      over.classList.remove('hidden');
      over.append(el('h3', '', 'Game over'));
      over.append(el('p', 'pz-over-text', `Score ${score} · Highest level ${levelFor(score)}`));
      if (wonIcons.length) over.append(el('p', 'pz-over-text', `New trophies: ${wonIcons.join(' ')}`));
      const row = el('div', 'pz-actions');
      const again = el('button', 'primary-button compact', 'Play again');
      again.type = 'button';
      again.id = 'pzWhackAgain';
      again.addEventListener('click', start);
      const change = el('button', 'secondary-button', 'Change player');
      change.type = 'button';
      change.addEventListener('click', showIntro);
      row.append(again, change);
      over.append(row);
    }

    showIntro();

    return {
      destroy() {
        alive = false;
        running = false;
        active = null;
        timers.forEach(clearTimeout);
        timers.clear();
        holes.forEach(h => h.hole.classList.remove('up', 'golden', 'hit'));
      },
      // Helpers for the automated tests (not used by the game itself).
      _state: () => ({ score, lives, running, level: levelFor(score), active: active ? { index: active.index, golden: active.golden } : null, up: holes.filter(h => h.hole.classList.contains('up')).length, timers: timers.size }),
      _setScore: (n) => { score = n; hud(); },
      _holes: () => holes.map(h => h.hole)
    };
  }

  root.MQPlayzone.register({
    id: 'whack',
    title: 'Whack-a-Mole',
    icon: '🔨',
    desc: 'Tap the moles as they pop up. Golden moles are worth 3!',
    players: 1,
    mount,
    difficulty,
    levelFor,
    config: CONFIG
  });
})();
