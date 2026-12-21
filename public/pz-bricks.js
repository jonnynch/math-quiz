// Playzone game 6: Break Bricks. Drag to move the paddle. The board is BOARD units wide and tall; CSS scales it.
(() => {
  'use strict';
  const root = window;
  const W = 400, H = 500, R = 7, PW = 80, PH = 12, PY = 465, LIVES = 3;
  const COLOURS = ['', '#22c55e', '#f59e0b', '#ef4444'];
  const speedFor = (level) => Math.min(520, 260 + 30 * (level - 1));

  // Power-ups join one level at a time, starting at level 2. Timed ones last `secs`; catching it again restarts the time.
  const POWERS = {
    wide:   { from: 2, mark: '↔', label: 'Long paddle', secs: 12, colour: '#a855f7' },
    slow:   { from: 2, mark: '🐢', label: 'Slow ball', secs: 10, colour: '#14b8a6' },
    sticky: { from: 3, mark: '🧲', label: 'Sticky paddle', secs: 12, colour: '#ec4899' },
    multi:  { from: 4, mark: '⚪', label: 'Multi-ball', secs: 0, colour: '#3b82f6' },
    life:   { from: 5, mark: '❤️', label: 'Extra life', secs: 0, colour: '#f43f5e' }
  };
  const MAX_BALLS = 3, MAX_LIVES = 5, DROP_SPEED = 130, HOLD = 3;

  // Up to four special bricks, spread through the layout; newest power-up types come first.
  function addPowers(bricks, level) {
    const types = Object.keys(POWERS).filter(k => POWERS[k].from <= level).reverse();
    const n = Math.min(level - 1, 4);
    for (let i = 0; i < n; i++) bricks[Math.floor((i + 0.5) * bricks.length / n)].power = types[i % types.length];
    return bricks;
  }

  // Four patterns take turns; more rows and tougher bricks as the level rises.
  function layout(level) {
    const bricks = [], rows = Math.min(8, 2 + level), kind = (level - 1) % 4;
    for (let r = 0; r < rows; r++) for (let c = 0; c < 8; c++) {
      if (kind === 1 && (r + c) % 2) continue;                       // checkerboard
      if (kind === 2 && Math.abs(c - 3.5) > r + 0.5) continue;       // pyramid
      if (kind === 3 && c % 3 === 2) continue;                       // columns
      const hp = level >= 5 && r === 0 ? 3 : level >= 2 && r < 2 ? 2 : 1;
      bricks.push({ x: 4 + c * 49.5, y: 40 + r * 22, w: 45.5, h: 18, hp });
    }
    return addPowers(bricks, level);
  }

  // Ball against a rectangle: reverses the ball on the side it entered by. True on a hit.
  function bounce(b, q) {
    const dx = b.x - Math.max(q.x, Math.min(q.x + q.w, b.x));
    const dy = b.y - Math.max(q.y, Math.min(q.y + q.h, b.y));
    if (dx * dx + dy * dy > R * R) return false;
    const ox = R + q.w / 2 - Math.abs(b.x - (q.x + q.w / 2));
    const oy = R + q.h / 2 - Math.abs(b.y - (q.y + q.h / 2));
    if (ox < oy) b.vx = (b.x < q.x + q.w / 2 ? -1 : 1) * Math.abs(b.vx);
    else b.vy = (b.y < q.y + q.h / 2 ? -1 : 1) * Math.abs(b.vy);
    return true;
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const button = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };

  function mount(host, options) {
    const ctx = (options && options.ctx) || null;
    const player = ctx ? ctx.profiles().find(p => p.id === ctx.defaults[0]) || null : null;
    const game = el('div', 'pz-arcade pz-bricks'), bar = el('div', 'pz-bar'), stats = el('strong'), stage = el('div', 'pz-bricks-stage');
    const canvas = el('canvas', 'pz-bricks-canvas'), over = el('div', 'pz-over');
    canvas.width = W * 2; canvas.height = H * 2;
    canvas.setAttribute('aria-label', 'Break Bricks board. Drag to move the paddle.');
    // Fixed-height strip for effect timers, and a finger pad under the board so a hand never hides the paddle.
    const status = el('div', 'pz-effects'), pad = el('div', 'pz-pad', '👆 Slide here to move ↔');
    const g = canvas.getContext('2d');
    if (g) g.scale(2, 2);
    const pauseBtn = button('⏸ Pause', 'secondary-button', () => pause());
    const restartBtn = button('↻ Restart', 'secondary-button', () => start(level));
    const levelsBtn = button('☰ Levels', 'secondary-button', () => menu());
    bar.append(stats, pauseBtn, restartBtn, levelsBtn);
    const flashText = el('div', 'pz-flash hidden');
    let flashTimer = 0;
    // Highest level completed: saved with the profile's trophies; a guest keeps it only while the game is open.
    let done = (player && player.trophies && player.trophies.bricks && player.trophies.bricks.level) || 0;
    stage.append(canvas, pad, flashText, over);
    game.append(bar, status, stage);
    host.innerHTML = '';
    host.append(game);

    let state = 'intro', score = 0, lives = LIVES, level = 1, bricks = layout(1), paddle = (W - PW) / 2;
    let balls, drops = [], effects = {}, raf = 0, last = 0;

    const width = () => (effects.wide ? PW * 1.6 : PW);
    const speed = () => speedFor(level) * (effects.slow ? 0.7 : 1);
    // A new serve clears every effect and falling power-up.
    const serve = () => { effects = {}; drops = []; balls = [{ x: paddle + PW / 2, y: PY - R - 1, vx: 0, vy: 0, stuck: true, dx: PW / 2 }]; };
    function release(b) {
      const a = Math.max(-1, Math.min(1, b.dx / width() * 2 - 1)) * 1.05 || 0.47;
      Object.assign(b, { stuck: false, hold: 0, vx: speed() * Math.sin(a), vy: -speed() * Math.cos(a) });
    }
    const launch = () => { if (state === 'playing') balls.filter(b => b.stuck).forEach(release); };
    const hud = () => {
      const active = Object.keys(effects).map(k => `${POWERS[k].mark} ${Math.ceil(effects[k])}s`).join('  ');
      stats.textContent = `⭐ ${score}  ❤️ ${lives}  Level ${level}`;
      status.textContent = active || 'No power-up active';
    };
    // Keeps the paddle on the board and carries any caught ball with it.
    function settle(x) {
      paddle = Math.max(0, Math.min(W - width(), x));
      balls.forEach(b => { if (b.stuck) b.x = paddle + Math.min(b.dx, width()); });
    }
    // Ball speed follows the slow effect, both when it starts and when it ends.
    const retune = () => balls.forEach(b => {
      const now = Math.hypot(b.vx, b.vy);
      if (now) { b.vx *= speed() / now; b.vy *= speed() / now; }
    });

    function collect(type) {
      const p = POWERS[type];
      if (type === 'life') lives = Math.min(MAX_LIVES, lives + 1);
      else if (type === 'multi') {
        const from = balls.find(b => !b.stuck) || balls[0];
        for (const a of [-0.7, 0.7]) {
          if (balls.length >= MAX_BALLS) break;
          balls.push({ x: from.x, y: from.y, vx: speed() * Math.sin(a), vy: -speed() * Math.cos(a), stuck: false, dx: PW / 2 });
        }
      } else {
        const centre = paddle + width() / 2;
        effects[type] = p.secs;
        settle(centre - width() / 2);
        retune();
      }
      hud();
    }

    function tick(dt) {
      Object.keys(effects).forEach(k => {
        effects[k] -= dt;
        if (effects[k] > 0) return;
        const centre = paddle + width() / 2;
        delete effects[k];
        if (k === 'sticky') balls.filter(b => b.stuck).forEach(release);
        settle(centre - width() / 2);
        retune();
      });
      balls.filter(b => b.stuck && b.hold > 0).forEach(b => { b.hold -= dt; if (b.hold <= 0) release(b); });
      drops.slice().forEach(d => {
        d.y += DROP_SPEED * dt;
        const caught = d.y + 11 >= PY && d.y - 11 <= PY + PH && d.x + 11 >= paddle && d.x - 11 <= paddle + width();
        if (caught || d.y > H + 11) drops = drops.filter(x => x !== d);
        if (caught) collect(d.type);
      });
      hud();
    }

    function panel(title, text, label, fn) {
      over.innerHTML = '';
      over.classList.remove('hidden');
      over.append(el('h3', '', title), el('p', 'pz-over-text', text), button(label, 'primary-button compact', fn));
    }

    function draw() {
      if (!g) return;
      g.clearRect(0, 0, W, H);
      g.textAlign = 'center';
      bricks.forEach(b => {
        g.fillStyle = COLOURS[b.hp]; g.fillRect(b.x, b.y, b.w, b.h);
        g.fillStyle = '#fff'; g.font = 'bold 13px sans-serif';
        if (b.power) {                                  // gold frame and the power-up's mark
          g.strokeStyle = '#fde047'; g.lineWidth = 3; g.strokeRect(b.x, b.y, b.w, b.h);
          g.fillText(POWERS[b.power].mark + (b.hp > 1 ? ` ${b.hp}` : ''), b.x + b.w / 2, b.y + 14);
        } else if (b.hp > 1) g.fillText(b.hp, b.x + b.w / 2, b.y + 14);
      });
      drops.forEach(d => {
        g.fillStyle = POWERS[d.type].colour; g.beginPath(); g.arc(d.x, d.y, 11, 0, 7); g.fill();
        g.fillStyle = '#fff'; g.font = 'bold 13px sans-serif'; g.fillText(POWERS[d.type].mark, d.x, d.y + 5);
      });
      g.fillStyle = effects.sticky ? '#ec4899' : effects.wide ? '#a855f7' : '#38bdf8'; g.fillRect(paddle, PY, width(), PH);
      g.fillStyle = effects.slow ? '#5eead4' : '#fff';
      balls.forEach(b => { g.beginPath(); g.arc(b.x, b.y, R, 0, 7); g.fill(); });
      g.fillStyle = '#fff'; g.font = 'bold 18px sans-serif';
      const active = Object.keys(effects).map(k => POWERS[k].label).join(' + ');
      if (active) g.fillText(active, W / 2, 24);
      if (state === 'playing' && balls.some(b => b.stuck)) g.fillText('Tap to launch', W / 2, 340);
    }

    function move(x) {
      if (state !== 'playing') return;
      settle(x - width() / 2);
      draw();
    }

    // Moves in steps smaller than the ball, so it can never pass through a brick or the paddle.
    function step(dt) {
      if (state !== 'playing') return;
      tick(dt);
      for (const ball of balls.slice()) {
        if (!ball.stuck && moveBall(ball, dt)) return;          // level cleared: a fresh serve replaces the balls
      }
      if (!balls.length) {
        lives -= 1; serve(); hud();
        if (lives <= 0) gameOver();
      }
    }
    function moveBall(ball, dt) {
      const n = Math.max(1, Math.ceil(Math.hypot(ball.vx, ball.vy) * dt / (R / 2)));
      for (let i = 0; i < n && !ball.stuck; i++) {
        ball.x += ball.vx * dt / n; ball.y += ball.vy * dt / n;
        if (ball.x < R) { ball.x = R; ball.vx = Math.abs(ball.vx); }
        if (ball.x > W - R) { ball.x = W - R; ball.vx = -Math.abs(ball.vx); }
        if (ball.y < R) { ball.y = R; ball.vy = Math.abs(ball.vy); }
        const pw = width();
        if (ball.vy > 0 && bounce(ball, { x: paddle, y: PY, w: pw, h: PH }) && ball.vy < 0) {
          const a = Math.max(-1, Math.min(1, (ball.x - paddle - pw / 2) / (pw / 2))) * 1.05;
          ball.vx = speed() * Math.sin(a); ball.vy = -speed() * Math.cos(a);       // where it lands sets the angle
          if (effects.sticky) Object.assign(ball, { stuck: true, hold: HOLD, dx: ball.x - paddle, y: PY - R - 1, vx: 0, vy: 0 });
        }
        const hit = bricks.find(b => bounce(ball, b));
        if (hit) {
          hit.hp -= 1; score += 10;
          if (!hit.hp) {
            bricks = bricks.filter(b => b !== hit);
            if (hit.power) drops.push({ type: hit.power, x: hit.x + hit.w / 2, y: hit.y + hit.h });
          }
          hud();
          if (!bricks.length) { complete(level); level += 1; bricks = layout(level); serve(); hud(); return true; }
        }
        if (ball.y > H + R) { balls = balls.filter(b => b !== ball); return false; }
      }
      return false;
    }

    function frame(ts) {
      if (state !== 'playing') return;
      step(last ? Math.min(0.05, (ts - last) / 1000) : 0);
      last = ts;
      draw();
      if (state === 'playing') raf = root.requestAnimationFrame(frame);
    }
    function run() {
      state = 'playing';
      over.classList.add('hidden');
      pauseBtn.disabled = false;
      last = 0;
      root.cancelAnimationFrame(raf);                                  // never two loops
      raf = root.requestAnimationFrame(frame);
    }
    // Level picker: completed ✓, unlocked (the next one) and locked 🔒.
    function menu() {
      if (state === 'playing') state = 'paused';
      root.cancelAnimationFrame(raf);
      const resume = state === 'paused';
      panel('Break Bricks', 'Drag to move the paddle. Tap to launch. Pick a level.', `Start level ${done + 1}`, () => start(done + 1));
      if (resume) over.append(button('Resume', 'secondary-button', run));
      const grid = el('div', 'pz-levels');
      for (let n = 1; n <= Math.max(30, Math.ceil((done + 2) / 10) * 10); n++) {
        const kind = n <= done ? 'done' : n === done + 1 ? 'open' : 'locked';
        const b = button(kind === 'done' ? `${n} ✓` : kind === 'locked' ? `${n} 🔒` : String(n), `pz-level-${kind}`, () => start(n));
        b.disabled = kind === 'locked';
        b.setAttribute('aria-label', `Level ${n}, ${kind === 'done' ? 'completed' : kind === 'open' ? 'unlocked' : 'locked'}`);
        grid.append(b);
      }
      over.append(grid);
    }
    function complete(n) {
      done = Math.max(done, n);
      const won = ctx && player ? ctx.trophies(player, n, 'bricks') : [];
      if (!won.length) return;
      flashText.textContent = won.map(t => `🏆 ${t.name}!`).join(' ');
      flashText.className = 'pz-flash up';
      root.clearTimeout(flashTimer);
      flashTimer = root.setTimeout(() => flashText.classList.add('hidden'), 2000);
    }
    function start(n) {
      if (!(n >= 1 && n <= done + 1)) return;
      const problem = ctx ? ctx.begin() : '';
      if (problem) { panel('Break Bricks', problem, 'Try again', () => start(n)); return; }
      pointer = null;
      score = 0; lives = LIVES; level = n; bricks = layout(n); serve(); hud(); run(); draw();
    }
    function pause() {
      if (state !== 'playing') return;
      state = 'paused'; pauseBtn.disabled = true; pointer = null;
      root.cancelAnimationFrame(raf);
      panel('Paused', 'Your game is waiting.', 'Resume', run);
    }
    function gameOver() {
      state = 'over'; pauseBtn.disabled = true; pointer = null;
      root.cancelAnimationFrame(raf);
      const record = ctx && player ? ctx.record(player, 'bricks', score) : null;
      if (ctx) ctx.end('over');
      panel('Game over', `Score ${score}, level ${level}.${record && record.isNew ? ' New personal best!' : record ? ` Best ${record.best}.` : ''}`, 'Play again', () => start(level));
    }

    // The whole stage (board, finger pad and side margins) steers the paddle; only the horizontal position counts.
    let pointer = null;
    const at = (e) => { const r = canvas.getBoundingClientRect(); return (e.clientX - r.left) * W / (r.width || W); };
    const onPanel = (e) => over.contains(e.target);                      // buttons and the level list work as usual
    stage.addEventListener('pointerdown', (e) => {
      if (onPanel(e) || pointer !== null || state !== 'playing') return;   // a second finger is ignored
      e.preventDefault();
      pointer = e.pointerId;
      if (stage.setPointerCapture) stage.setPointerCapture(e.pointerId);
      move(at(e)); launch(); draw();
    });
    stage.addEventListener('pointermove', (e) => {
      if (pointer === null ? e.pointerType === 'mouse' : e.pointerId === pointer) move(at(e));
    });
    const lift = (e) => { if (e.pointerId === pointer) pointer = null; };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => stage.addEventListener(type, lift));
    stage.addEventListener('touchmove', (e) => { if (!onPanel(e)) e.preventDefault(); }, { passive: false });
    const hidden = () => { if (document.visibilityState === 'hidden') pause(); };
    document.addEventListener('visibilitychange', hidden);

    serve(); hud(); pauseBtn.disabled = true;
    menu();

    return {
      destroy() { state = 'gone'; root.clearTimeout(flashTimer); root.cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', hidden); },
      _step: step, _pause: pause, _launch: launch, _start: start, _done: () => done,
      _state: () => ({ state, score, lives, level, bricks, ball: balls[0], balls, drops, effects, paddle, width: width() }),
      _set: (s) => { if (s.bricks) bricks = s.bricks; if (s.ball) Object.assign(balls[0], s.ball); if (s.drops) drops = s.drops; }
    };
  }

  root.MQPlayzone.register({
    id: 'bricks', title: 'Break Bricks', icon: '🧱', desc: 'Bounce the ball and clear every brick.', players: 1,
    mount, layout, speedFor, bounce, powers: POWERS
  });
})();
