// Playzone game 6: Break Bricks. Drag to move the paddle. The board is BOARD units wide and tall; CSS scales it.
(() => {
  'use strict';
  const root = window;
  const W = 400, H = 500, R = 7, PW = 80, PH = 12, PY = 465, LIVES = 3;
  const COLOURS = ['', '#22c55e', '#f59e0b', '#ef4444'];
  const speedFor = (level) => Math.min(520, 260 + 30 * (level - 1));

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
    return bricks;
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
    const game = el('div', 'pz-arcade'), bar = el('div', 'pz-bar'), stats = el('strong'), stage = el('div', 'pz-bricks-stage');
    const canvas = el('canvas', 'pz-bricks-canvas'), over = el('div', 'pz-over');
    canvas.width = W * 2; canvas.height = H * 2;
    canvas.setAttribute('aria-label', 'Break Bricks board. Drag to move the paddle.');
    const g = canvas.getContext('2d');
    if (g) g.scale(2, 2);
    const pauseBtn = button('⏸ Pause', 'secondary-button', () => pause());
    const restartBtn = button('↻ Restart', 'secondary-button', () => start());
    bar.append(stats, pauseBtn, restartBtn);
    stage.append(canvas, over);
    game.append(bar, stage);
    host.innerHTML = '';
    host.append(game);

    let state = 'intro', score = 0, lives = LIVES, level = 1, bricks = layout(1), paddle = (W - PW) / 2;
    let ball, raf = 0, last = 0;

    const serve = () => { ball = { x: paddle + PW / 2, y: PY - R - 1, vx: 0, vy: 0, stuck: true }; };
    const launch = () => {
      if (state !== 'playing' || !ball.stuck) return;
      const s = speedFor(level);
      Object.assign(ball, { stuck: false, vx: s * 0.45, vy: -s * 0.893 });
    };
    const hud = () => { stats.textContent = `⭐ ${score}  ❤️ ${lives}  Level ${level}`; };

    function panel(title, text, label, fn) {
      over.innerHTML = '';
      over.classList.remove('hidden');
      over.append(el('h3', '', title), el('p', 'pz-over-text', text), button(label, 'primary-button compact', fn));
    }

    function draw() {
      if (!g) return;
      g.clearRect(0, 0, W, H);
      bricks.forEach(b => {
        g.fillStyle = COLOURS[b.hp]; g.fillRect(b.x, b.y, b.w, b.h);
        if (b.hp > 1) { g.fillStyle = '#fff'; g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.fillText(b.hp, b.x + b.w / 2, b.y + 14); }
      });
      g.fillStyle = '#38bdf8'; g.fillRect(paddle, PY, PW, PH);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(ball.x, ball.y, R, 0, 7); g.fill();
      if (ball.stuck && state === 'playing') { g.font = 'bold 18px sans-serif'; g.textAlign = 'center'; g.fillText('Tap to launch', W / 2, 340); }
    }

    function move(x) {
      if (state !== 'playing') return;
      paddle = Math.max(0, Math.min(W - PW, x - PW / 2));
      if (ball.stuck) ball.x = paddle + PW / 2;
      draw();
    }

    // Moves in steps smaller than the ball, so it can never pass through a brick or the paddle.
    function step(dt) {
      if (state !== 'playing' || ball.stuck) return;
      const n = Math.max(1, Math.ceil(Math.hypot(ball.vx, ball.vy) * dt / (R / 2)));
      for (let i = 0; i < n; i++) {
        ball.x += ball.vx * dt / n; ball.y += ball.vy * dt / n;
        if (ball.x < R) { ball.x = R; ball.vx = Math.abs(ball.vx); }
        if (ball.x > W - R) { ball.x = W - R; ball.vx = -Math.abs(ball.vx); }
        if (ball.y < R) { ball.y = R; ball.vy = Math.abs(ball.vy); }
        if (ball.vy > 0 && bounce(ball, { x: paddle, y: PY, w: PW, h: PH }) && ball.vy < 0) {
          const s = speedFor(level), a = Math.max(-1, Math.min(1, (ball.x - paddle - PW / 2) / (PW / 2))) * 1.05;
          ball.vx = s * Math.sin(a); ball.vy = -s * Math.cos(a);       // where it lands sets the angle
        }
        const hit = bricks.find(b => bounce(ball, b));
        if (hit) {
          hit.hp -= 1; score += 10;
          if (!hit.hp) bricks = bricks.filter(b => b !== hit);
          hud();
          if (!bricks.length) { level += 1; bricks = layout(level); serve(); hud(); return; }
        }
        if (ball.y > H + R) {
          lives -= 1; hud();
          if (lives <= 0) gameOver(); else serve();
          return;
        }
      }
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
    function start() {
      const problem = ctx ? ctx.begin() : '';
      if (problem) { panel('Break Bricks', problem, 'Try again', start); return; }
      score = 0; lives = LIVES; level = 1; bricks = layout(1); serve(); hud(); run(); draw();
    }
    function pause() {
      if (state !== 'playing') return;
      state = 'paused'; pauseBtn.disabled = true;
      root.cancelAnimationFrame(raf);
      panel('Paused', 'Your game is waiting.', 'Resume', run);
    }
    function gameOver() {
      state = 'over'; pauseBtn.disabled = true;
      root.cancelAnimationFrame(raf);
      const record = ctx && player ? ctx.record(player, 'bricks', score) : null;
      if (ctx) ctx.end('over');
      panel('Game over', `Score ${score}, level ${level}.${record && record.isNew ? ' New personal best!' : record ? ` Best ${record.best}.` : ''}`, 'Play again', start);
    }

    const at = (e) => { const r = canvas.getBoundingClientRect(); return (e.clientX - r.left) * W / (r.width || W); };
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      move(at(e)); launch(); draw();
    });
    canvas.addEventListener('pointermove', (e) => move(at(e)));          // mouse hover and finger drag
    canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    const hidden = () => { if (document.visibilityState === 'hidden') pause(); };
    document.addEventListener('visibilitychange', hidden);

    serve(); hud(); pauseBtn.disabled = true;
    panel('Break Bricks', 'Drag to move the paddle. Tap to launch the ball.', 'Start', start);

    return {
      destroy() { state = 'gone'; root.cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', hidden); },
      _step: step, _pause: pause, _launch: launch,
      _state: () => ({ state, score, lives, level, bricks, ball, paddle }),
      _set: (s) => { if (s.bricks) bricks = s.bricks; if (s.ball) Object.assign(ball, s.ball); }
    };
  }

  root.MQPlayzone.register({
    id: 'bricks', title: 'Break Bricks', icon: '🧱', desc: 'Bounce the ball and clear every brick.', players: 1,
    mount, layout, speedFor, bounce
  });
})();
