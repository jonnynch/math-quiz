// Playzone game 7: Math and Dash. A robot runs; the player only picks the LEFT or RIGHT maths gate.
(() => {
  'use strict';
  const root = window;
  const MAX = 999;

  // start stamina, drain per second, seconds to read a gate (first value at the start, `fast` is the quickest), numbers.
  const TIERS = {
    toddler: { start: 20, drain: 0.35, gate: 5,   fast: 3.8, add: [1, 2, 3, 5], sub: [1, 2, 3] },
    young:   { start: 50, drain: 1.3, gate: 4.5, fast: 3.2, add: [5, 10, 20],  sub: [2, 5, 10] },
    early:   { start: 100, drain: 3.5, gate: 4,   fast: 2.6, add: [10, 20, 30, 50], sub: [10, 20, 30] },
    middle:  { start: 100, drain: 4.2, gate: 3.8, fast: 2.6, add: [20, 50, 100], sub: [10, 30, 50] },
    upper:   { start: 100, drain: 4.2, gate: 4,   fast: 2.8, add: [20, 50, 100], sub: [10, 30, 50] },
    adult:   { start: 100, drain: 5,   gate: 3.5, fast: 2.3, add: [35, 75, 125], sub: [27, 45, 68] }
  };
  // Extra, harder numbers that join after two minutes.
  const HARD = { toddler: [[4], [4]], young: [[15], [15]], early: [[25, 35], [40, 50]], middle: [[75, 125], [70, 90]], upper: [[125, 150], [75, 90]], adult: [[148, 176], [86, 97]] };
  const BOOST = 2.5;                       // once a lane is picked the robot sprints to the gate
  const ARRIVE = 0.2;                      // seconds the robot needs to reach the picked lane
  const LEVELS = [['toddler', 'Age 2–3'], ['age4', 'Age 4'], ['age5', 'Age 5'], ['age6', 'Age 6'], ['grade1', 'Grade 1'], ['grade2', 'Grade 2'],
    ['grade3', 'Grade 3'], ['grade4', 'Grade 4'], ['grade5', 'Grade 5'], ['grade6', 'Grade 6'], ['adult', 'Adult']];
  const tierOf = (level) => level === 'toddler' ? 'toddler' : /^age/.test(level) ? 'young' : /^grade[12]$/.test(level) ? 'early'
    : /^grade[34]$/.test(level) ? 'middle' : /^grade[56]$/.test(level) ? 'upper' : level === 'adult' ? 'adult' : 'early';
  // The school grade wins; otherwise the level last played (this is where the age levels live).
  const levelFor = (p) => p && p.schoolGrade ? `grade${p.schoolGrade}` : (p && p.lastSetup && p.lastSetup.difficulty) || 'grade1';

  const drainRate = (level, t) => TIERS[tierOf(level)].drain * (1 + t / 60 + (t / 160) ** 2);
  const gateSeconds = (level, t) => Math.max(0.8, TIERS[tierOf(level)].gate / (1 + t / 120));
  // A limit on stored energy, so the ever-rising drain always wins in the end.
  const capFor = (level) => TIERS[tierOf(level)].start * 2;
  const runSpeed = (t) => Math.min(2400, 230 * (1 + t / 60));          // lane stripes, px per second

  // Whole numbers only: halves and percentages are rounded, and the gate shows the result before it is taken.
  function apply(op, stamina, cap) {
    const s = Math.ceil(stamina), n = op.n;
    const out = op.type === '+' ? s + n : op.type === '-' ? s - n : op.type === '×' ? s * n : op.type === '÷' ? Math.ceil(s / n)
      : Math.round(s * (100 + n) / 100);
    return Math.max(0, Math.min(cap || MAX, out));
  }
  const label = (op) => op.type === '%' ? `${op.n > 0 ? '+' : '−'}${Math.abs(op.n)}%` : `${op.type === '-' ? '−' : op.type}${op.n}`;
  const isBad = (op) => op.type === '-' || op.type === '÷' || (op.type === '%' && op.n < 0);

  // Harder operations appear after 30 s (stage 1) and 60 s (stage 2), never beyond the tier's limit.
  function pool(level, t) {
    const tier = tierOf(level), T = TIERS[tier], stage = Math.min(2, Math.floor(t / 30));
    const ops = (type, list) => list.map(n => ({ type, n }));
    const good = ops('+', stage ? T.add : T.add.slice(0, -1)), bad = ops('-', T.sub);
    if (t >= 120) { good.push(...ops('+', HARD[tier][0])); bad.push(...ops('-', HARD[tier][1])); }
    const advanced = tier === 'middle' || tier === 'upper' || tier === 'adult';
    if (stage && (advanced || level === 'age6' || level === 'grade2')) good.push(...ops('×', advanced ? [2, 3] : [2]));
    if (advanced && stage) bad.push(...ops('÷', [2]));
    if ((tier === 'upper' || tier === 'adult') && stage) {
      const pc = tier === 'adult' && stage > 1 ? [15, 40] : [10, 25, 50];
      good.push(...ops('%', pc)); bad.push(...ops('%', pc.map(n => -n)));
    }
    return { good, bad };
  }

  // At most an occasional pair of losses, never twice running, and never for the youngest.
  function gates(level, t, rng, wasBad) {
    const { good, bad } = pool(level, t);
    const pick = (list) => list[Math.floor(rng() * list.length) % list.length];
    const bothBad = !wasBad && level !== 'toddler' && t >= 20 && rng() < Math.min(0.4, 0.05 + t / 600);
    const a = pick(bothBad ? bad : good);
    let b = pick(bothBad || rng() < Math.min(0.95, 0.75 + t / 600) ? bad : good);
    if (label(a) === label(b)) b = pick(bad.filter(o => label(o) !== label(a)));
    return rng() < 0.5 ? [a, b] : [b, a];
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };

  function mount(host, options) {
    const opts = options || {}, ctx = opts.ctx || null, rng = opts.rng || Math.random;
    // The Playzone menu's profile pays for the session, so it is the only one that can receive records and trophies.
    const profile = ctx ? ctx.player() : null;
    let player = profile;                     // null = guest turn: nothing is saved
    let level = levelFor(player);

    const game = el('div', 'pz-arcade pz-dash'), bar = el('div', 'pz-bar'), timeText = el('strong');
    const road = el('div', 'pz-road'), robot = el('div', 'pz-robot'), face = el('span', 'pz-face', '🤖'), staminaText = el('strong', 'pz-stamina');
    const pop = el('div', 'pz-pop'), over = el('div', 'pz-over'), stage = el('div', 'pz-dash-stage');
    pop.setAttribute('role', 'status');
    const gateEls = [0, 1].map(i => el('div', `pz-gate pz-gate-${i}`));
    const lanes = [0, 1].map(i => {                                  // each whole lane is one touch target
      const b = el('button', `pz-lane pz-lane-${i}`);
      b.type = 'button';
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); choose(i); });
      b.addEventListener('click', (e) => { if (!e.detail) choose(i); });   // keyboard
      b.append(gateEls[i]);
      return b;
    });
    const pauseBtn = button('⏸ Pause', 'secondary-button', () => pause());
    const restartBtn = button('↻ Restart', 'secondary-button', () => start());
    const flashText = el('div', 'pz-flash hidden');
    bar.append(timeText, pauseBtn, restartBtn);
    robot.append(face, staminaText);
    road.append(...lanes, robot, pop);
    stage.append(road, flashText, over);
    game.append(bar, stage);
    host.innerHTML = '';
    host.append(game);

    let state = 'intro', stamina = TIERS[tierOf(level)].start, t = 0, progress = 0, side = 0, count = 0, wasBad = false;
    let flashTime = 0, offset = 0;
    let pair = [], chosen = false, since = 0, raf = 0, last = 0;

    function paint() {
      const shown = Math.ceil(stamina), full = TIERS[tierOf(level)].start;
      staminaText.textContent = String(shown);
      robot.setAttribute('aria-label', `Robot energy ${shown}`);
      timeText.textContent = `⏱ ${Math.floor(t)} s`;
      const low = shown <= full * 0.3;
      game.classList.toggle('low', low);
      face.textContent = low ? '🥵' : '🤖';
      pair.forEach((op, i) => {
        gateEls[i].textContent = label(op);
        gateEls[i].style.top = `calc(8px + (100% - 230px) * ${Math.min(1, progress).toFixed(3)})`;
        lanes[i].setAttribute('aria-label', `${i ? 'Right' : 'Left'} lane: ${label(op)}`);
        lanes[i].setAttribute('aria-pressed', String(side === i));
        lanes[i].classList.toggle('locked', chosen);
      });
      robot.style.left = side ? '75%' : '25%';
    }
    function nextGates() {
      pair = gates(level, t, rng, wasBad);
      wasBad = pair.every(isBad);
      progress = 0;
      chosen = false;
    }
    function choose(i) {
      if (state !== 'playing' || chosen) return;                  // one pick per gate
      side = i; chosen = true; since = 0;
      paint();
    }
    function step(dt) {
      if (state !== 'playing') return;
      const before = t;
      t += dt;
      if (flashTime > 0 && (flashTime -= dt) <= 0) flashText.className = 'pz-flash hidden';
      // Achievements are awarded the moment the survival time passes a milestone.
      if (ctx && player && root.MQTrophies.ARCADE.dash.list.some(m => before < m.target && t >= m.target)) {
        const won = ctx.trophies(player, Math.floor(t), 'dash');
        if (won.length) { flashText.textContent = won.map(m => `🏆 ${m.name}!`).join(' '); flashText.className = 'pz-flash up'; flashTime = 2.5; }
      }
      offset = (offset + runSpeed(t) * dt) % 120;
      lanes.forEach(l => { l.style.backgroundPositionY = `${offset.toFixed(1)}px`; });
      // Sprinting costs extra in proportion, so picking early cannot squeeze in more gains per unit of energy.
      stamina = Math.max(0, stamina - drainRate(level, t) * dt * (chosen && progress < 1 ? BOOST : 1));
      if (stamina > 0) {
        since += dt;
        // The first gate comes sooner; percentages, × and ÷ get a little longer to work out.
        const think = pair.some(o => !'+-'.includes(o.type)) ? 1.2 : 1;
        progress += dt * (chosen ? BOOST : 1) / (gateSeconds(level, t) * think * (count ? 1 : 0.75));
        if (progress >= 1 && (!chosen || since >= ARRIVE)) {
          const op = pair[side];
          stamina = apply(op, stamina, capFor(level));
          count += 1;
          pop.textContent = label(op);
          pop.className = `pz-pop show ${isBad(op) ? 'bad' : 'good'}`;
          if (root.MQAudio) root.MQAudio.playSound(isBad(op) ? 'wrong' : 'correct');
          nextGates();
        } else if (progress > 0.3) pop.className = 'pz-pop';
      }
      paint();
      if (stamina <= 0) gameOver();
    }
    function frame(ts) {
      if (state !== 'playing') return;
      for (let left = last ? Math.min(1, (ts - last) / 1000) : 0; left > 0; left -= 0.05) step(Math.min(0.05, left));
      last = ts;
      if (state === 'playing') raf = root.requestAnimationFrame(frame);
    }
    function panel(title, text, action, fn) {
      over.innerHTML = '';
      over.classList.remove('hidden');
      over.append(el('h3', '', title), el('p', 'pz-over-text', text), button(action, 'primary-button compact', fn));
    }
    function run() {
      state = 'playing';
      game.classList.add('running');
      over.classList.add('hidden');
      pauseBtn.disabled = false;
      last = 0;
      root.cancelAnimationFrame(raf);                                  // never two loops
      raf = root.requestAnimationFrame(frame);
    }
    function halt(next) {
      state = next;
      game.classList.remove('running');
      pauseBtn.disabled = true;
      root.cancelAnimationFrame(raf);
    }
    function start() {
      const problem = ctx ? ctx.begin() : '';
      if (problem) { intro(); over.append(el('p', 'setting-help error', problem)); return; }
      stamina = TIERS[tierOf(level)].start;
      t = 0; count = 0; side = 0; wasBad = false;
      flashText.className = 'pz-flash hidden'; flashTime = 0;
      pop.className = 'pz-pop';
      nextGates(); run(); paint();
    }
    function pause() {
      if (state !== 'playing') return;
      halt('paused');
      panel('Paused', 'Your robot is resting.', 'Resume', run);
    }
    function gameOver() {
      halt('over');
      const seconds = Math.floor(t), score = seconds * 10 + count * 25;
      const record = ctx && player ? ctx.record(player, 'dash', seconds) : null;
      if (ctx) ctx.end('over');
      panel('Game over', `You survived ${seconds} s. Score ${score}.${record && record.isNew ? ' New best time!' : record ? ` Best ${record.best} s.` : ''}`, 'Play again', start);
      over.append(button('Change level', 'secondary-button', intro));
    }
    function select(name, list, value, onChange) {
      const s = el('select');
      s.setAttribute('aria-label', name);
      list.forEach(([v, text]) => { const o = el('option', '', text); o.value = v; s.append(o); });
      s.value = value;
      s.addEventListener('change', () => onChange(s.value));
      return s;
    }
    function intro() {
      halt('intro');
      panel('Math and Dash', 'Tap a lane before your robot reaches the gates. The number on your robot is its energy: keep it above zero!', 'Start', start);
      const go = over.lastChild;
      if (profile) {
        const who = el('label', 'pz-guest'), box = el('input');
        box.type = 'checkbox';
        box.checked = !player;
        box.addEventListener('change', () => { player = box.checked ? null : profile; intro(); });
        who.append(box, el('span', '', 'Guest turn (no record)'));
        over.insertBefore(el('p', 'pz-playing', player ? `Playing as ${profile.name}` : 'Playing as Guest'), go);
        over.insertBefore(who, go);
      }
      over.insertBefore(select('Maths level', LEVELS, level, (v) => { level = v; }), go);
    }

    const hidden = () => { if (document.visibilityState === 'hidden') pause(); };
    document.addEventListener('visibilitychange', hidden);
    intro();

    return {
      destroy() { halt('gone'); document.removeEventListener('visibilitychange', hidden); },
      _step: step, _pause: pause, _choose: choose,
      _state: () => ({ state, stamina, t, side, chosen, count, progress, level, pair })
    };
  }

  root.MQPlayzone.register({
    id: 'dash', title: 'Math and Dash', icon: '🤖', desc: 'Pick the best maths gate and keep your robot running.', players: 1,
    mount, apply, capFor, runSpeed, gates, pool, levelFor, tierOf, drainRate, gateSeconds, isBad
  });
})();
