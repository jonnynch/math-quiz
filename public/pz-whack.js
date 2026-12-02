// Playzone game 4: Whack-a-Mole, an endless arcade game. One mole at a time pops out of a 3×3 grid of holes; tap it to
// score. A golden mole is rarer and worth 3. There are no lives and no game over: you play until you leave. Playing does
// not earn Screen-time minutes; the shell's usage session (ctx.begin) is started by Start and charged when you leave.
(() => {
  'use strict';

  const root = window;

  // ===== Settings: everything that changes with progress is defined here, and only here =====
  const CONFIG = {
    holes: 9,                       // fixed 3×3 grid
    goldenChance: 0.1,              // share of appearances that are golden
    points: { normal: 1, golden: 3 },
    // Time a mole stays up, by score. The first row whose `from` is reached applies (level = row number).
    tiers: [
      { from: 0, visibleMs: 1500 },
      { from: 10, visibleMs: 1300 },
      { from: 20, visibleMs: 1100 },
      { from: 30, visibleMs: 900 },
      { from: 40, visibleMs: 750 }
    ],
    gapMs: { afterMiss: 600, afterHit: 300 },   // short pause before the next mole so the action is easy to follow
    firstDelayMs: 500
  };

  const cleanScore = (score) => { const n = Math.floor(Number(score)); return Number.isFinite(n) && n > 0 ? n : 0; };

  function difficulty(score) {
    const s = cleanScore(score);
    let index = 0;
    CONFIG.tiers.forEach((t, i) => { if (s >= t.from) index = i; });
    return { level: index + 1, visibleMs: CONFIG.tiers[index].visibleMs };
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

    host.innerHTML = '';
    const game = el('div', 'pz-whack-game');
    const bar = el('div', 'pz-bar');
    const scoreText = el('strong', 'pz-score');
    scoreText.setAttribute('aria-live', 'off');
    const levelText = el('strong', 'pz-level');
    bar.append(scoreText, levelText);
    const board = el('div', 'pz-whack-board');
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
      hole.addEventListener('pointerdown', (event) => { event.preventDefault(); tap(i); });
      hole.addEventListener('click', (event) => { if (event.detail === 0) tap(i); });
      holes.push({ hole, mole });
      board.append(hole);
    }
    const intro = el('div', 'pz-over pz-intro');
    game.append(bar, board, intro);
    host.append(game);

    let score = 0;
    let running = false;
    let alive = true;
    let active = null;                   // { index, golden } while a mole is up; null otherwise (so one mole at a time)
    let lastIndex = -1;
    const timers = new Set();

    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
    const cancel = (id) => { clearTimeout(id); timers.delete(id); };
    const sound = (kind) => { if (root.MQAudio) root.MQAudio.playSound(kind); };

    function hud() {
      scoreText.textContent = `⭐ ${score}`;
      levelText.textContent = `Level ${difficulty(score).level}`;
    }

    function showIntro() {
      running = false;
      intro.innerHTML = '';
      intro.classList.remove('hidden');
      intro.append(el('h3', '', '🔨 Whack-a-Mole'));
      const rules = el('ul', 'pz-rules');
      ['🐹 Tap a mole to score 1 point.', '⭐ Tap a golden mole for 3 points!', '⏱ Moles get quicker as your score grows.', '🚪 There is no timer. Leave whenever you like.']
        .forEach(t => rules.append(el('li', '', t)));
      const go = el('button', 'primary-button compact', 'Start');
      go.type = 'button';
      go.id = 'pzWhackStart';
      go.addEventListener('click', start);
      intro.append(rules, go);
      hud();
    }

    // A new game needs a positive Screen-time balance; the shell starts the usage session and charges it when you leave.
    function start() {
      const problem = ctx && ctx.begin ? ctx.begin() : '';
      if (problem) {
        let note = intro.querySelector('.pz-block-note');
        if (!note) { note = el('p', 'setting-help error pz-block-note'); note.setAttribute('role', 'alert'); intro.append(note); }
        note.textContent = problem;
        return;
      }
      timers.forEach(clearTimeout); timers.clear();
      holes.forEach(h => h.hole.classList.remove('up', 'golden', 'hit'));
      intro.classList.add('hidden');
      score = 0; active = null; lastIndex = -1;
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
      node.timer = later(() => { if (active === node) hide(node, CONFIG.gapMs.afterMiss); }, difficulty(score).visibleMs);
    }

    // Puts the mole away and schedules the next one. Missing a mole costs nothing.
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
      holes[index].hole.classList.add('hit');
      sound('correct');
      score += points;
      hide(node, CONFIG.gapMs.afterHit);
      hud();
      floatPoints(index, points, node.golden);
    }

    function floatPoints(index, points, golden) {
      const tag = el('span', `pz-plus${golden ? ' golden' : ''}`, `+${points}`);
      holes[index].hole.append(tag);
      later(() => tag.remove(), 800);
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
      _state: () => ({ score, running, level: difficulty(score).level, active: active ? { index: active.index, golden: active.golden } : null, up: holes.filter(h => h.hole.classList.contains('up')).length, timers: timers.size }),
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
    config: CONFIG
  });
})();
