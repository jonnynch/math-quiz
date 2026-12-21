// Playzone game 7: Math and Dash. A robot runs; the player only picks the LEFT or RIGHT maths gate.
(() => {
  'use strict';
  const root = window;
  const MAX = 999;

  // start stamina, drain per second, seconds per gate at the beginning, and the numbers each tier uses.
  const TIERS = {
    toddler: { start: 20, drain: 0.35, gate: 8, add: [1, 2, 3, 5], sub: [1, 2, 3] },
    young:   { start: 50, drain: 1,    gate: 7, add: [5, 10, 20],  sub: [2, 5, 10] },
    early:   { start: 100, drain: 2,   gate: 6, add: [10, 20, 30, 50], sub: [10, 20, 30] },
    middle:  { start: 100, drain: 2.2, gate: 6, add: [20, 50, 100], sub: [10, 30, 50] },
    upper:   { start: 100, drain: 2.4, gate: 6, add: [20, 50, 100], sub: [10, 30, 50] },
    adult:   { start: 100, drain: 2.8, gate: 5, add: [35, 75, 125], sub: [27, 45, 68] }
  };
  const LEVELS = [['toddler', 'Age 2–3'], ['age4', 'Age 4'], ['age5', 'Age 5'], ['age6', 'Age 6'], ['grade1', 'Grade 1'], ['grade2', 'Grade 2'],
    ['grade3', 'Grade 3'], ['grade4', 'Grade 4'], ['grade5', 'Grade 5'], ['grade6', 'Grade 6'], ['adult', 'Adult']];
  const tierOf = (level) => level === 'toddler' ? 'toddler' : /^age/.test(level) ? 'young' : /^grade[12]$/.test(level) ? 'early'
    : /^grade[34]$/.test(level) ? 'middle' : /^grade[56]$/.test(level) ? 'upper' : level === 'adult' ? 'adult' : 'early';
  // The school grade wins; otherwise the level last played (this is where the age levels live).
  const levelFor = (p) => p && p.schoolGrade ? `grade${p.schoolGrade}` : (p && p.lastSetup && p.lastSetup.difficulty) || 'grade1';

  const drainRate = (level, t) => TIERS[tierOf(level)].drain * (1 + t / 45);
  const gateSeconds = (level, t) => Math.max(TIERS[tierOf(level)].gate / 2, TIERS[tierOf(level)].gate - t / 40);

  // Whole numbers only: halves and percentages are rounded, and the gate shows the result before it is taken.
  function apply(op, stamina) {
    const s = Math.ceil(stamina), n = op.n;
    const out = op.type === '+' ? s + n : op.type === '-' ? s - n : op.type === '×' ? s * n : op.type === '÷' ? Math.ceil(s / n)
      : Math.round(s * (100 + n) / 100);
    return Math.max(0, Math.min(MAX, out));
  }
  const label = (op) => op.type === '%' ? `${op.n > 0 ? '+' : '−'}${Math.abs(op.n)}%` : `${op.type === '-' ? '−' : op.type}${op.n}`;
  const isBad = (op) => op.type === '-' || op.type === '÷' || (op.type === '%' && op.n < 0);

  // Harder operations appear after 30 s (stage 1) and 60 s (stage 2), never beyond the tier's limit.
  function pool(level, t) {
    const tier = tierOf(level), T = TIERS[tier], stage = Math.min(2, Math.floor(t / 30));
    const ops = (type, list) => list.map(n => ({ type, n }));
    const good = ops('+', stage ? T.add : T.add.slice(0, -1)), bad = ops('-', T.sub);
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
    const bothBad = !wasBad && level !== 'toddler' && t >= 20 && rng() < 0.1;
    const a = pick(bothBad ? bad : good);
    let b = pick(bothBad || rng() < 0.75 ? bad : good);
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
    let player = ctx ? ctx.profiles().find(p => p.id === ctx.defaults[0]) || null : null;
    let level = levelFor(player);

    const game = el('div', 'pz-arcade pz-dash'), bar = el('div', 'pz-bar'), staminaText = el('strong', 'pz-stamina'), timeText = el('strong');
    const meter = el('div', 'pz-meter'), fill = el('div'), road = el('div', 'pz-road'), robot = el('div', 'pz-robot', '🤖');
    const pop = el('div', 'pz-pop'), over = el('div', 'pz-over'), choices = el('div', 'pz-choices'), stage = el('div', 'pz-dash-stage');
    pop.setAttribute('role', 'status');
    const gateEls = [0, 1].map(i => el('div', `pz-gate pz-gate-${i}`));
    const picks = [0, 1].map(i => {
      const b = el('button', 'pz-choice');
      b.type = 'button';
      b.addEventListener('click', () => choose(i));
      choices.append(b);
      return b;
    });
    const pauseBtn = button('⏸ Pause', 'secondary-button', () => pause());
    const restartBtn = button('↻ Restart', 'secondary-button', () => start());
    bar.append(staminaText, timeText, pauseBtn, restartBtn);
    meter.append(fill);
    road.append(...gateEls, robot, pop);
    stage.append(road, choices, over);
    game.append(bar, meter, stage);
    host.innerHTML = '';
    host.append(game);

    let state = 'intro', stamina = TIERS[tierOf(level)].start, t = 0, progress = 0, side = 0, count = 0, wasBad = false;
    let pair = [], raf = 0, last = 0;

    function paint() {
      const shown = Math.ceil(stamina), full = TIERS[tierOf(level)].start;
      staminaText.textContent = `⚡ ${shown}`;
      timeText.textContent = `⏱ ${Math.floor(t)} s`;
      fill.style.width = `${Math.min(100, shown / full * 100)}%`;
      game.classList.toggle('low', shown <= full * 0.3);
      pair.forEach((op, i) => {
        const result = `${label(op)} → ${apply(op, stamina)}`;
        gateEls[i].textContent = label(op);
        gateEls[i].style.top = `${8 + progress * 52}%`;
        picks[i].textContent = `${i ? 'RIGHT' : 'LEFT'}  ${result}`;
        picks[i].setAttribute('aria-pressed', String(side === i));
      });
      robot.style.left = side ? '75%' : '25%';
    }
    function nextGates() {
      pair = gates(level, t, rng, wasBad);
      wasBad = pair.every(isBad);
      progress = 0;
    }
    function choose(i) {
      if (state !== 'playing') return;
      side = i;
      paint();
    }
    function step(dt) {
      if (state !== 'playing') return;
      t += dt;
      stamina = Math.max(0, stamina - drainRate(level, t) * dt);
      if (stamina > 0) {
        progress += dt / gateSeconds(level, t);
        if (progress >= 1) {
          const op = pair[side];
          stamina = apply(op, stamina);
          count += 1;
          pop.textContent = `${label(op)}  ⚡ ${stamina}`;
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
      step(last ? Math.min(0.05, (ts - last) / 1000) : 0);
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
      over.append(button('Change player or level', 'secondary-button', intro));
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
      panel('Math and Dash', 'Pick LEFT or RIGHT before your robot reaches the gates. Keep its energy above zero!', 'Start', start);
      const go = over.lastChild;
      if (ctx) over.insertBefore(select('Who is playing?', [['', 'Guest (no record)'], ...ctx.profiles().map(p => [p.id, p.name])], player ? player.id : '',
        (id) => { player = ctx.profiles().find(p => p.id === id) || null; level = levelFor(player); intro(); }), go);
      over.insertBefore(select('Maths level', LEVELS, level, (v) => { level = v; }), go);
    }

    const hidden = () => { if (document.visibilityState === 'hidden') pause(); };
    document.addEventListener('visibilitychange', hidden);
    intro();

    return {
      destroy() { halt('gone'); document.removeEventListener('visibilitychange', hidden); },
      _step: step, _pause: pause, _choose: choose,
      _state: () => ({ state, stamina, t, side, count, level, pair })
    };
  }

  root.MQPlayzone.register({
    id: 'dash', title: 'Math and Dash', icon: '🤖', desc: 'Pick the best maths gate and keep your robot running.', players: 1,
    mount, apply, gates, pool, levelFor, tierOf, drainRate, gateSeconds, isBad
  });
})();
