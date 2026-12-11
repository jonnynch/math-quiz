// Playzone game 5: Dot to Dot (creative, no score, no timer, no lives). Connect numbered dots in order by dragging a
// finger or mouse, watch the picture appear, then colour its regions. Pictures live in pz-dotdot-data.js (original SVG,
// no images). Three layers: createEngine (DOM-free rules: order, progress, undo, reset, colours), createDrag (pointer
// logic on board units) and mount (the Playzone screen). Progress and colours are kept while the game is open, so a
// picture can be left and resumed; nothing is stored on disk. One usage session runs from the first picture chosen
// until the game is left (the shell charges the actual time; switching pictures never starts a new session).
(() => {
  'use strict';

  const root = window;
  const Data = root.MQDotDotData;
  if (!Data || !root.MQPlayzone) return;

  const SVGNS = 'http://www.w3.org/2000/svg';
  const HIT = 34;                      // touch radius around a dot, in board units (about 60 px on an iPad)
  const WRONG = 26;                    // radius used to wiggle a wrong dot
  const BLANK = '#ffffff';
  const COLOUR = /^#[0-9a-fA-F]{6}$/;
  const PALETTE = [['Red', '#ef4444'], ['Orange', '#f97316'], ['Yellow', '#facc15'], ['Green', '#22c55e'], ['Blue', '#3b82f6'],
    ['Purple', '#8b5cf6'], ['Pink', '#ec4899'], ['Brown', '#a16207'], ['Peach', '#fdba8c'], ['Grey', '#94a3b8']];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  // ---------- engine: rules only, no DOM ----------
  // Segment i joins dot i to dot i + 1 (the last one closes the outline). Segments must be drawn in order, in either
  // direction; any other pair of dots is refused. Colouring only works once the outline is complete.
  function createEngine(picture, saved) {
    const dots = picture.dots;
    const n = dots.length;
    const total = picture.closed === false ? n - 1 : n;
    const regionIds = picture.regions.map(r => r.id);
    let done = 0;
    let fills = {};
    if (saved) {
      if (Number.isInteger(saved.done)) done = Math.max(0, Math.min(total, saved.done));
      if (done === total && saved.fills) {
        Object.keys(saved.fills).forEach(id => { if (regionIds.includes(id) && COLOUR.test(saved.fills[id])) fills[id] = saved.fills[id]; });
      }
    }
    const api = {
      picture, dots, total,
      done: () => done,
      isComplete: () => done >= total,
      progress: () => (total ? done / total : 0),
      current: () => done % n,                                  // the dot the line has reached
      next: () => (done < total ? (done + 1) % n : -1),         // the dot to reach next (-1 when finished)
      segments: () => Array.from({ length: done }, (_, i) => [i, (i + 1) % n]),
      canConnect(a, b) {
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a >= n || b >= n) return 'range';
        if (done >= total) return 'complete';
        if (a === b) return 'same';
        const c = api.current(), x = api.next();
        return (a === c && b === x) || (a === x && b === c) ? '' : 'order';
      },
      connect(a, b) {
        const reason = api.canConnect(a, b);
        if (reason) return { ok: false, reason, done };
        done += 1;
        return { ok: true, done, complete: done >= total };
      },
      undo() { if (done <= 0) return false; done -= 1; return true; },       // colours are kept while the picture is incomplete
      reset() { done = 0; fills = {}; },
      nearestDot(x, y, radius) {
        let best = -1, bestD = radius;
        dots.forEach((d, i) => { const k = Math.hypot(d[0] - x, d[1] - y); if (k <= bestD) { bestD = k; best = i; } });
        return best;
      },
      // ----- colouring -----
      fill(regionId, colour) {
        if (done < total) return { ok: false, reason: 'locked' };
        if (!regionIds.includes(regionId)) return { ok: false, reason: 'region' };
        if (!COLOUR.test(colour)) return { ok: false, reason: 'colour' };
        fills[regionId] = colour;
        return { ok: true };
      },
      erase(regionId) {
        if (done < total) return { ok: false, reason: 'locked' };
        if (!regionIds.includes(regionId)) return { ok: false, reason: 'region' };
        delete fills[regionId];
        return { ok: true };
      },
      clearColours() { fills = {}; },
      fills: () => ({ ...fills }),
      colourOf: (regionId) => fills[regionId] || BLANK,
      snapshot: () => ({ done, fills: { ...fills } })
    };
    return api;
  }

  // ---------- drag controller: pointer logic in board units (0-400), no DOM ----------
  // A drag may start on the dot the line has reached or on the next dot. Reaching the other one connects at once, so
  // a child never has to lift the finger exactly on a dot, and a forward drag carries on to the following dot.
  function createDrag(engine, radius) {
    const R = radius || HIT;
    let from = -1;
    const at = (i, x, y) => (i >= 0 ? Math.hypot(engine.dots[i][0] - x, engine.dots[i][1] - y) : Infinity);
    const reach = () => {                                   // arrival radius, smaller when two dots are very close
      const c = engine.current(), x = engine.next();
      return x < 0 ? R : Math.min(R, Math.max(12, dist(engine.dots[c], engine.dots[x]) * 0.7));
    };
    return {
      active: () => from >= 0,
      from: () => from,
      down(x, y) {
        from = -1;
        if (engine.isComplete()) return { started: false };
        const c = engine.current(), nx = engine.next();
        const dc = at(c, x, y), dn = at(nx, x, y);
        if (dc <= R && (dn > R || dc <= dn)) from = c;
        else if (dn <= R) from = nx;
        if (from >= 0) return { started: true, from };
        return { started: false, wrong: engine.nearestDot(x, y, WRONG) };
      },
      move(x, y) {
        if (from < 0) return null;
        const c = engine.current();
        const target = from === c ? engine.next() : c;
        if (target >= 0 && at(target, x, y) <= reach()) {
          const forward = from === c;
          const a = from;
          const r = engine.connect(a, target);
          if (r.ok) {
            from = forward && !r.complete ? target : -1;   // go on from the new dot; a backward drag ends here
            return { connected: true, a, b: target, complete: r.complete, from };
          }
        }
        return { connected: false, x, y, from };
      },
      up() { const was = from >= 0; from = -1; return was; }
    };
  }

  // ---------- artwork ----------
  const regionMarkup = (pic, fillOf, extra) => pic.regions.map(r =>
    `<path class="dd-region" data-region="${r.id}" d="${r.d}" fill="${fillOf(r.id)}" stroke="#334155" stroke-width="${extra || 4}" stroke-linejoin="round"/>`).join('');
  const outlinePath = (pic) => `M${pic.dots.map(d => `${d[0]} ${d[1]}`).join('L')}Z`;
  const thumbSvg = (pic, saved) => {
    const complete = saved && saved.done >= pic.dots.length;
    const body = complete
      ? regionMarkup(pic, id => (saved.fills && saved.fills[id]) || BLANK, 6)
      : `<path d="${outlinePath(pic)}" fill="#f1f5f9" stroke="#94a3b8" stroke-width="7" stroke-dasharray="4 14" stroke-linecap="round" stroke-linejoin="round"/>`;
    return `<svg viewBox="0 0 400 400" aria-hidden="true">${body}</svg>`;
  };
  const CONFETTI = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899'];

  // ---------- game ----------
  function mount(host, options) {
    const ctx = (options && options.ctx) || null;
    const progress = {};                    // picture id -> engine snapshot { done, fills }, kept while the game is open
    let cat = Data.CATEGORIES[0].id;
    let view = 'pick';                      // 'pick' | 'play'
    let pic = null, eng = null, drag = null;
    let mode = 'dots';                      // 'dots' | 'colour'
    let colour = PALETTE[0][1];
    let tool = 'paint';                     // 'paint' | 'erase'
    let fresh = -1;                         // index of the segment just drawn (animated once)
    let celebrateTimer = null, wiggleTimer = null;
    let svg = null, parts = {};
    let alive = true;

    const clearTimers = () => { clearTimeout(celebrateTimer); clearTimeout(wiggleTimer); celebrateTimer = wiggleTimer = null; };
    const stopDragListeners = () => {
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onUp);
    };
    const save = () => { if (pic && eng) progress[pic.id] = eng.snapshot(); };

    // ----- picture chooser -----
    function showPick(note) {
      save();
      clearTimers();
      stopDragListeners();
      view = 'pick';
      pic = eng = drag = svg = null;
      host.innerHTML = '';
      const box = el('div', 'dd-pick');
      const tabs = el('div', 'dd-tabs');
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', 'Choose a kind of picture');
      Data.CATEGORIES.forEach(c => {
        const b = el('button', 'seg-button dd-tab');
        b.type = 'button';
        b.dataset.cat = c.id;
        b.setAttribute('aria-pressed', String(c.id === cat));
        b.append(el('span', 'dd-tab-icon', c.icon), el('span', '', c.name));
        b.addEventListener('click', () => { cat = c.id; showPick(); });
        tabs.append(b);
      });
      const grid = el('div', 'dd-grid');
      Data.PICTURES.filter(p => p.cat === cat).forEach(p => {
        const saved = progress[p.id];
        const finished = !!saved && saved.done >= p.dots.length;
        const card = el('button', `dd-card${finished ? ' done' : ''}`);
        card.type = 'button';
        card.dataset.pic = p.id;
        const thumb = el('span', 'dd-thumb');
        thumb.innerHTML = thumbSvg(p, saved);
        card.append(thumb, el('strong', 'dd-name', p.name));
        if (finished) card.append(el('span', 'dd-star', '⭐'));
        card.addEventListener('click', () => startPicture(p.id));
        grid.append(card);
      });
      box.append(tabs, grid);
      const msg = el('p', `setting-help dd-note${note ? ' error' : ' hidden'}`, note || '');
      box.append(msg);
      host.append(box);
    }

    function startPicture(id) {
      const p = Data.PICTURES.find(x => x.id === id);
      if (!p) return;
      if (ctx && ctx.begin) {                                  // one session for the whole visit; fails only when the bank is empty
        const problem = ctx.begin();
        if (problem) { const note = host.querySelector('.dd-note'); if (note) { note.textContent = problem; note.classList.remove('hidden'); note.classList.add('error'); } return; }
      }
      pic = p;
      eng = createEngine(p, progress[p.id]);
      drag = createDrag(eng);
      fresh = -1;
      mode = eng.isComplete() ? 'colour' : 'dots';
      view = 'play';
      buildPlay();
      render();
    }

    // ----- play screen -----
    function btn(id, text, cls, fn) {
      const b = el('button', cls, text);
      b.type = 'button';
      b.id = id;
      b.addEventListener('click', fn);
      return b;
    }

    function buildPlay() {
      stopDragListeners();
      clearTimers();
      host.innerHTML = '';
      const wrap = el('div', 'dd-play');
      const board = el('div', 'dd-board');
      svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('viewBox', '0 0 400 400');
      svg.setAttribute('class', 'dd-svg');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `Dot to dot: ${pic.name}`);
      svg.innerHTML = `<g class="dd-regions">${regionMarkup(pic, () => BLANK)}</g><g class="dd-lines"></g>`
        + '<line class="dd-rubber hidden" x1="0" y1="0" x2="0" y2="0"/><g class="dd-dots"></g><g class="dd-confetti"></g>';
      parts = { regions: svg.querySelector('.dd-regions'), lines: svg.querySelector('.dd-lines'), rubber: svg.querySelector('.dd-rubber'), dots: svg.querySelector('.dd-dots'), confetti: svg.querySelector('.dd-confetti') };
      parts.dots.innerHTML = pic.dots.map((d, i) =>
        `<g class="dd-dot" data-i="${i}" transform="translate(${d[0]} ${d[1]})"><circle class="dd-halo" r="22"/><circle class="dd-disc" r="12"/><text class="dd-num" y="5" text-anchor="middle">${i + 1}</text></g>`).join('');
      svg.addEventListener('pointerdown', onDown);
      svg.addEventListener('keydown', onSvgKey);
      parts.regions.addEventListener('keydown', onRegionKey);
      const cheer = el('div', 'dd-cheer hidden', '⭐ Well done! ⭐');
      cheer.setAttribute('role', 'status');
      board.append(svg, cheer);

      const panel = el('div', 'dd-panel');
      const top = el('div', 'dd-top');
      top.append(btn('ddBack', '← Pictures', 'secondary-button small', () => showPick()), el('strong', 'dd-title', pic.name));
      const prog = el('div', 'dd-progress-row');
      const bar = el('div', 'dd-progress');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Dots connected');
      bar.append(el('span', 'dd-bar'));
      prog.append(bar, el('span', 'dd-count'));
      const dotTools = el('div', 'dd-tools dd-dot-tools');
      dotTools.append(btn('ddUndo', '↶ Undo', 'secondary-button', undo), btn('ddReset', '⟲ Reset', 'secondary-button', resetPicture),
        btn('ddColour', '🎨 Colouring', 'primary-button compact', () => { if (eng.isComplete()) setMode('colour'); }));
      const colourTools = el('div', 'dd-tools dd-colour-tools');
      const palette = el('div', 'dd-palette');
      PALETTE.forEach(([name, value]) => {
        const b = el('button', 'dd-swatch');
        b.type = 'button';
        b.dataset.colour = value;
        b.style.background = value;
        b.setAttribute('aria-label', name);
        b.title = name;
        b.addEventListener('click', () => { colour = value; tool = 'paint'; renderTools(); });
        palette.append(b);
      });
      const row = el('div', 'dd-tools-row');
      row.append(btn('ddErase', '🧽 Eraser', 'secondary-button', () => { tool = 'erase'; renderTools(); }),
        btn('ddClearColours', '⟲ Clear colours', 'secondary-button', clearColours), btn('ddDots', '✏️ Dots', 'secondary-button', () => setMode('dots')));
      colourTools.append(palette, row);
      panel.append(top, prog, dotTools, colourTools);
      wrap.append(board, panel);
      host.append(wrap);
    }

    // ----- drawing -----
    function render() {
      if (view !== 'play' || !svg) return;
      const complete = eng.isComplete();
      const colouring = mode === 'colour' && complete;
      const wrap = host.querySelector('.dd-play');
      wrap.dataset.mode = colouring ? 'colour' : 'dots';
      svg.classList.toggle('dd-complete', complete);
      svg.classList.toggle('dd-colouring', colouring);
      if (!complete) svg.setAttribute('tabindex', '0'); else svg.removeAttribute('tabindex');
      parts.regions.querySelectorAll('.dd-region').forEach(p => {
        p.setAttribute('fill', eng.colourOf(p.dataset.region));
        if (colouring) { p.setAttribute('tabindex', '0'); p.setAttribute('role', 'button'); p.setAttribute('aria-label', `Colour ${p.dataset.region.replace(/-/g, ' ')}`); }
        else { p.removeAttribute('tabindex'); p.removeAttribute('role'); p.removeAttribute('aria-label'); }
      });
      const segs = eng.segments();
      parts.lines.innerHTML = segs.map(([a, b], i) => {
        const p = pic.dots[a], q = pic.dots[b];
        return `<line class="dd-line${i === fresh ? ' new' : ''}" pathLength="1" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;
      }).join('');
      fresh = -1;
      const cur = eng.current(), nxt = eng.next();
      parts.dots.querySelectorAll('.dd-dot').forEach(g => {
        const i = +g.dataset.i;
        g.classList.toggle('reached', eng.done() > 0 && i <= eng.done());
        g.classList.toggle('cur', !complete && i === cur);
        g.classList.toggle('next', !complete && i === nxt);
      });
      const pct = Math.round(eng.progress() * 100);
      host.querySelector('.dd-bar').style.width = `${pct}%`;
      const bar = host.querySelector('.dd-progress');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', String(eng.total));
      bar.setAttribute('aria-valuenow', String(eng.done()));
      host.querySelector('.dd-count').textContent = `${eng.done()} / ${eng.total}`;
      host.querySelector('#ddUndo').disabled = eng.done() === 0;
      host.querySelector('#ddReset').disabled = eng.done() === 0;
      host.querySelector('#ddColour').disabled = !complete;
      host.querySelector('#ddColour').classList.toggle('pulse', complete && !colouring);
      renderTools();
    }

    function renderTools() {
      if (view !== 'play' || !svg) return;
      host.querySelectorAll('.dd-swatch').forEach(b => {
        const on = tool === 'paint' && b.dataset.colour === colour;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        b.textContent = on ? '✓' : '';
      });
      const erase = host.querySelector('#ddErase');
      erase.classList.toggle('on', tool === 'erase');
      erase.setAttribute('aria-pressed', String(tool === 'erase'));
    }

    function setMode(next) {
      if (view !== 'play') return;
      clearTimeout(celebrateTimer);
      celebrateTimer = null;
      host.querySelector('.dd-cheer').classList.add('hidden');
      parts.confetti.innerHTML = '';
      mode = next === 'colour' && eng.isComplete() ? 'colour' : 'dots';
      render();
    }

    function undo() {
      if (view !== 'play' || !eng.undo()) return;
      clearTimeout(celebrateTimer);
      host.querySelector('.dd-cheer').classList.add('hidden');
      parts.confetti.innerHTML = '';
      mode = 'dots';
      save();
      render();
    }

    function resetPicture() {
      if (view !== 'play') return;
      eng.reset();
      clearTimeout(celebrateTimer);
      host.querySelector('.dd-cheer').classList.add('hidden');
      parts.confetti.innerHTML = '';
      mode = 'dots';
      save();
      render();
    }

    function clearColours() { if (view !== 'play') return; eng.clearColours(); save(); render(); }

    function celebrate() {
      parts.confetti.innerHTML = Array.from({ length: 18 }, (_, k) => {
        const ang = (k / 18) * Math.PI * 2, r = 150 + (k % 3) * 25;
        return `<circle class="dd-bit" r="${6 + (k % 3) * 2}" cx="200" cy="200" fill="${CONFETTI[k % CONFETTI.length]}" style="--dx:${Math.round(Math.cos(ang) * r)}px;--dy:${Math.round(Math.sin(ang) * r)}px;animation-delay:${(k % 6) * 40}ms"/>`;
      }).join('');
      host.querySelector('.dd-cheer').classList.remove('hidden');
      clearTimeout(celebrateTimer);
      celebrateTimer = setTimeout(() => { celebrateTimer = null; if (alive && view === 'play' && eng.isComplete() && mode === 'dots') setMode('colour'); }, 2200);
    }

    // ----- input (mouse, touch and pen all arrive as pointer events) -----
    function toUnits(event) {
      const r = svg.getBoundingClientRect();
      if (!r || !r.width || !r.height) return { x: event.clientX, y: event.clientY };   // no layout (tests): client = board units
      return { x: (event.clientX - r.left) * 400 / r.width, y: (event.clientY - r.top) * 400 / r.height };
    }

    function wiggle(i) {
      const g = parts.dots.querySelector(`.dd-dot[data-i="${i}"]`);
      if (!g) return;
      g.classList.remove('wiggle');
      void g.getBoundingClientRect();
      g.classList.add('wiggle');
      clearTimeout(wiggleTimer);
      wiggleTimer = setTimeout(() => g.classList.remove('wiggle'), 450);
    }

    function paint(regionId) {
      const r = tool === 'erase' ? eng.erase(regionId) : eng.fill(regionId, colour);
      if (!r.ok) return false;
      save();
      const node = parts.regions.querySelector(`[data-region="${regionId}"]`);
      if (node) {
        node.setAttribute('fill', eng.colourOf(regionId));
        node.classList.remove('pop');
        void node.getBoundingClientRect();
        node.classList.add('pop');
      }
      return true;
    }

    function onDown(event) {
      if (view !== 'play') return;
      if (event.button != null && event.button > 0) return;
      if (mode === 'colour' && eng.isComplete()) {
        const target = event.target && event.target.closest ? event.target.closest('[data-region]') : null;
        if (target) { if (event.cancelable) event.preventDefault(); paint(target.dataset.region); }
        return;
      }
      if (event.cancelable) event.preventDefault();                     // no scrolling or text selection while drawing
      const p = toUnits(event);
      const r = drag.down(p.x, p.y);
      if (!r.started) { if (r.wrong >= 0) wiggle(r.wrong); return; }
      moveRubber(r.from, p);
      root.addEventListener('pointermove', onMove);
      root.addEventListener('pointerup', onUp);
      root.addEventListener('pointercancel', onUp);
    }

    function moveRubber(from, p) {
      const d = pic.dots[from];
      parts.rubber.setAttribute('x1', d[0]);
      parts.rubber.setAttribute('y1', d[1]);
      parts.rubber.setAttribute('x2', p.x);
      parts.rubber.setAttribute('y2', p.y);
      parts.rubber.classList.remove('hidden');
    }

    // An accepted connection: remember it, redraw (the new line draws itself) and celebrate when the outline is done.
    function afterConnect(r) {
      fresh = eng.done() - 1;
      save();
      render();
      if (r.complete) celebrate();
    }

    function onSvgKey(event) {                                          // keyboard fallback: Enter / Space joins the next dot
      if ((event.key !== 'Enter' && event.key !== ' ') || view !== 'play' || mode !== 'dots' || eng.isComplete()) return;
      event.preventDefault();
      const r = eng.connect(eng.current(), eng.next());
      if (r.ok) afterConnect(r);
    }

    function onMove(event) {
      if (!drag || !drag.active() || view !== 'play') return;
      const p = toUnits(event);
      const r = drag.move(p.x, p.y);
      if (!r) return;
      if (r.connected) {
        afterConnect(r);
        if (r.from >= 0) moveRubber(r.from, p); else { parts.rubber.classList.add('hidden'); stopDragListeners(); }
        return;
      }
      moveRubber(r.from, p);
    }

    function onUp() {
      if (drag) drag.up();
      if (parts.rubber) parts.rubber.classList.add('hidden');
      stopDragListeners();
    }

    function onRegionKey(event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target && event.target.closest ? event.target.closest('[data-region]') : null;
      if (target && mode === 'colour') { event.preventDefault(); paint(target.dataset.region); }
    }

    showPick();

    return {
      destroy() { alive = false; save(); clearTimers(); stopDragListeners(); },
      // Read-only helpers for the automated tests.
      _view: () => view, _mode: () => mode, _picture: () => (pic ? pic.id : null), _engine: () => eng,
      _progress: () => JSON.parse(JSON.stringify(progress)), _colour: () => ({ colour, tool })
    };
  }

  root.MQDotDot = { createEngine, createDrag, pictures: Data.PICTURES, categories: Data.CATEGORIES, palette: PALETTE, HIT };

  root.MQPlayzone.register({
    id: 'dotdot',
    title: 'Dot to Dot',
    icon: '🔵✏️',
    desc: 'Join the dots to make a picture, then colour it in!',
    players: 1,
    mount
  });
})();
