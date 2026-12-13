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

  const MAX_STROKES = 150, MAX_POINTS = 6000;
  // Decoration stickers: { e: emoji, x, y: centre in board units, s: size } in stacking order, always kept fully inside the board.
  const MAX_STICKERS = 40, MIN_SIZE = 24, MAX_SIZE = 160, START_SIZE = 56;
  const STICKER_LIST = (root.MQStore && root.MQStore.STICKERS) || [];
  const clampSize = (n) => Math.round(Math.max(MIN_SIZE, Math.min(MAX_SIZE, n)));
  const cleanSticker = (k) => {
    if (!k || !STICKER_LIST.includes(k.e) || !Number.isFinite(k.x) || !Number.isFinite(k.y) || !Number.isFinite(k.s)) return null;
    const s = clampSize(k.s), lim = (n) => Math.round(Math.max(s / 2, Math.min(400 - s / 2, n)) * 10) / 10;
    return { e: k.e, x: lim(k.x), y: lim(k.y), s };
  };
  const pointCount = (list) => list.reduce((n, st) => n + st.p.length, 0);
  const r1 = (n) => Math.round(Math.max(0, Math.min(400, n)) * 10) / 10;
  function cleanStroke(st) {
    if (!st || !COLOUR.test(st.c) || !Number.isFinite(st.w) || st.w < 1 || st.w > 30 || !Array.isArray(st.p) || !st.p.length || st.p.length > 400) return null;
    if (!st.p.every(q => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]))) return null;
    return { c: st.c, w: Math.round(st.w * 10) / 10, p: st.p.map(q => [r1(q[0]), r1(q[1])]) };
  }
  function strokeDistance(st, x, y) {
    let best = Infinity;
    for (let i = 0; i < st.p.length; i++) {
      const a = st.p[i], b = st.p[i + 1] || a;
      const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)));
    }
    return best;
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
    let strokes = [];
    let stickers = [];
    if (saved) {
      if (Number.isInteger(saved.done)) done = Math.max(0, Math.min(total, saved.done));
      if (done === total && saved.fills) {
        Object.keys(saved.fills).forEach(id => { if (regionIds.includes(id) && COLOUR.test(saved.fills[id])) fills[id] = saved.fills[id]; });
      }
      if (done === total && Array.isArray(saved.stickers)) saved.stickers.forEach(k => { const c = cleanSticker(k); if (c && stickers.length < MAX_STICKERS) stickers.push(c); });
      if (done === total && Array.isArray(saved.strokes)) saved.strokes.forEach(st => { const c = cleanStroke(st); if (c && strokes.length < MAX_STROKES && pointCount(strokes) + c.p.length <= MAX_POINTS) strokes.push(c); });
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
      reset() { done = 0; fills = {}; strokes = []; stickers = []; },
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
      // ----- free pen: strokes { c: colour, w: width, p: [[x, y], ...] } in drawing order -----
      strokes: () => strokes.map(st => ({ c: st.c, w: st.w, p: st.p.map(q => q.slice()) })),
      addStroke(st) {
        if (done < total) return { ok: false, reason: 'locked' };
        const c = cleanStroke(st);
        if (!c) return { ok: false, reason: 'stroke' };
        if (strokes.length >= MAX_STROKES || pointCount(strokes) + c.p.length > MAX_POINTS) return { ok: false, reason: 'full' };
        strokes.push(c);
        return { ok: true, count: strokes.length };
      },
      undoStroke() { return strokes.pop() !== undefined; },
      eraseStrokeAt(x, y, radius) {                                   // removes the top-most stroke touched by (x, y)
        for (let i = strokes.length - 1; i >= 0; i--) {
          if (strokeDistance(strokes[i], x, y) <= radius + strokes[i].w / 2) { strokes.splice(i, 1); return true; }
        }
        return false;
      },
      clearStrokes() { strokes = []; },
      // ----- decoration stickers: separate from colours and pen, individually editable; each call returns { ok, index } -----
      stickers: () => stickers.map(k => ({ ...k })),
      addSticker(e, x, y, size) {
        if (done < total) return { ok: false, reason: 'locked' };
        const c = cleanSticker({ e, x, y, s: size == null ? START_SIZE : size });
        if (!c) return { ok: false, reason: 'sticker' };
        if (stickers.length >= MAX_STICKERS) return { ok: false, reason: 'full' };
        stickers.push(c);
        return { ok: true, index: stickers.length - 1 };
      },
      moveSticker(i, x, y) {
        if (!stickers[i]) return { ok: false, reason: 'index' };
        const c = cleanSticker({ e: stickers[i].e, x, y, s: stickers[i].s });
        if (!c) return { ok: false, reason: 'sticker' };
        stickers[i] = c;
        return { ok: true, index: i };
      },
      resizeSticker(i, size) {
        if (!stickers[i]) return { ok: false, reason: 'index' };
        const c = cleanSticker({ e: stickers[i].e, x: stickers[i].x, y: stickers[i].y, s: size });
        if (!c) return { ok: false, reason: 'sticker' };
        stickers[i] = c;
        return { ok: true, index: i, size: c.s };
      },
      removeSticker(i) { if (!stickers[i]) return false; stickers.splice(i, 1); return true; },
      clearStickers() { stickers = []; },
      snapshot: () => ({ done, fills: { ...fills }, strokes: api.strokes(), stickers: api.stickers() })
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
  const strokeMarkup = (strokes) => (strokes || []).map(st =>
    `<path class="dd-stroke" d="M${st.p.map(q => `${q[0]} ${q[1]}`).join('L')}${st.p.length === 1 ? 'l0 0' : ''}" fill="none" stroke="${st.c}" stroke-width="${st.w}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  const stickerMarkup = (list) => (list || []).map(k =>
    `<text class="dd-sticker-art" x="${k.x}" y="${k.y}" font-size="${k.s}" text-anchor="middle" dominant-baseline="central" stroke="#fff" stroke-width="${Math.max(3, Math.round(k.s / 9))}" stroke-linejoin="round" paint-order="stroke">${k.e}</text>`).join('');
  // The finished picture only (outline, colours, pen strokes, stickers): no dots, no buttons. Used for the saved image.
  const artworkSvg = (pic, snap, size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 400 400">`
    + `<rect width="400" height="400" fill="#fffaf0"/>${regionMarkup(pic, id => (snap.fills && snap.fills[id]) || BLANK)}${strokeMarkup(snap.strokes)}${stickerMarkup(snap.stickers)}</svg>`;
  const thumbSvg = (pic, saved) => {
    const complete = saved && saved.done >= pic.dots.length;
    const body = complete
      ? regionMarkup(pic, id => (saved.fills && saved.fills[id]) || BLANK, 6) + strokeMarkup(saved.strokes) + stickerMarkup(saved.stickers)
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
    let mode = 'dots';                      // 'dots' | 'colour' | 'decorate' (stickers; colours and pen are untouched)
    let sel = -1;                           // selected sticker index (decorate mode), -1 = none
    let stick = null;                       // sticker drag { i, dx, dy }
    let colour = PALETTE[0][1];
    let tool = 'paint';                     // 'paint' | 'erase' (erases a fill in Pour, a stroke in Pen)
    let sub = 'pour';                       // colouring style: 'pour' (fill regions) | 'pen' (free drawing)
    let penW = 8;                           // pen width in board units
    let pen = null;                         // stroke being drawn { pts, node } or an erase drag { erase: true }
    let saveUrl = null;
    let fresh = -1;                         // index of the segment just drawn (animated once)
    let celebrateTimer = null, wiggleTimer = null;
    let svg = null, parts = {};
    let alive = true;

    const freeSaveUrl = () => { if (saveUrl) { try { URL.revokeObjectURL(saveUrl); } catch (error) { /* ignore */ } saveUrl = null; } };
    const clearTimers = () => { clearTimeout(celebrateTimer); clearTimeout(wiggleTimer); celebrateTimer = wiggleTimer = null; };
    const stopDragListeners = () => {
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onUp);
      root.removeEventListener('pointermove', penMove);
      root.removeEventListener('pointerup', penUp);
      root.removeEventListener('pointercancel', penUp);
      root.removeEventListener('pointermove', stickMove);
      root.removeEventListener('pointerup', stickUp);
      root.removeEventListener('pointercancel', stickUp);
      stick = null;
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
      const mine = ctx && ctx.pictures ? ctx.pictures().filter(e => Data.PICTURES.some(x => x.id === e.id)) : [];
      Data.CATEGORIES.concat([{ id: 'saved', name: 'My pictures', icon: '🖼' }]).forEach(c => {
        const b = el('button', 'seg-button dd-tab');
        b.type = 'button';
        b.dataset.cat = c.id;
        b.setAttribute('aria-pressed', String(c.id === cat));
        b.append(el('span', 'dd-tab-icon', c.icon), el('span', '', c.name));
        b.addEventListener('click', () => { cat = c.id; showPick(); });
        tabs.append(b);
      });
      const grid = el('div', 'dd-grid');
      if (cat === 'saved') {
        mine.forEach(entry => {
          const p = Data.PICTURES.find(x => x.id === entry.id);
          const card = el('button', 'dd-card done');
          card.type = 'button';
          card.dataset.saved = entry.id;
          const thumb = el('span', 'dd-thumb');
          thumb.innerHTML = thumbSvg(p, { done: p.dots.length, fills: entry.fills, strokes: entry.strokes, stickers: entry.stickers });
          card.append(thumb, el('strong', 'dd-name', p.name));
          card.addEventListener('click', () => { progress[p.id] = { done: p.dots.length, fills: entry.fills, strokes: entry.strokes, stickers: entry.stickers }; startPicture(p.id); });
          grid.append(card);
        });
        if (!mine.length) grid.append(el('p', 'setting-help dd-empty', 'Colour a picture and tap 💾 Save to keep it here.'));
      }
      (cat === 'saved' ? [] : Data.PICTURES.filter(p => p.cat === cat)).forEach(p => {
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
      sel = -1;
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
      svg.innerHTML = `<g class="dd-regions">${regionMarkup(pic, () => BLANK)}</g><g class="dd-lines"></g><g class="dd-strokes"></g><g class="dd-stickers"></g>`
        + '<line class="dd-rubber hidden" x1="0" y1="0" x2="0" y2="0"/><g class="dd-dots"></g><g class="dd-confetti"></g>';
      parts = { regions: svg.querySelector('.dd-regions'), lines: svg.querySelector('.dd-lines'), strokes: svg.querySelector('.dd-strokes'), stickers: svg.querySelector('.dd-stickers'), rubber: svg.querySelector('.dd-rubber'), dots: svg.querySelector('.dd-dots'), confetti: svg.querySelector('.dd-confetti') };
      parts.dots.innerHTML = pic.dots.map((d, i) =>
        `<g class="dd-dot" data-i="${i}" transform="translate(${d[0]} ${d[1]})"><circle class="dd-halo" r="22"/><circle class="dd-disc" r="12"/><text class="dd-num" y="5" text-anchor="middle">${i + 1}</text></g>`).join('');
      svg.addEventListener('pointerdown', onDown);
      svg.addEventListener('keydown', onSvgKey);
      parts.regions.addEventListener('keydown', onRegionKey);
      parts.stickers.addEventListener('keydown', onStickerKey);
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
      const styles = el('div', 'dd-tools-row dd-styles');
      styles.append(btn('ddPour', '🪣 Pour', 'secondary-button', () => setSub('pour')), btn('ddPen', '🖊 Pen', 'secondary-button', () => setSub('pen')));
      const sizes = el('div', 'dd-tools-row dd-pen-only dd-sizes');
      [['Thin', 4], ['Medium', 8], ['Thick', 14]].forEach(([name, w]) => {
        const b = el('button', 'secondary-button dd-size');
        b.type = 'button';
        b.dataset.size = String(w);
        b.setAttribute('aria-label', `${name} pen`);
        b.innerHTML = `<svg viewBox="0 0 40 20" aria-hidden="true"><line x1="6" y1="10" x2="34" y2="10" stroke="currentColor" stroke-width="${w / 2 + 1}" stroke-linecap="round"/></svg>`;
        b.addEventListener('click', () => { penW = w; tool = 'paint'; renderTools(); });
        sizes.append(b);
      });
      const row = el('div', 'dd-tools-row');
      row.append(btn('ddErase', '🧽 Eraser', 'secondary-button', () => { tool = 'erase'; renderTools(); }),
        btn('ddUndoStroke', '↶ Undo stroke', 'secondary-button dd-pen-only', undoStroke),
        btn('ddClearPen', '⟲ Clear pen', 'secondary-button dd-pen-only', clearPen),
        btn('ddClearColours', '⟲ Clear colours', 'secondary-button dd-pour-only', clearColours));
      const row2 = el('div', 'dd-tools-row');
      row2.append(btn('ddSave', '💾 Save', 'primary-button compact', saveImage), btn('ddDecorate', '✨ Decorate', 'secondary-button', () => setMode('decorate')), btn('ddDots', '✏️ Dots', 'secondary-button', () => setMode('dots')));
      colourTools.append(styles, palette, sizes, row, row2);
      const decor = el('div', 'dd-tools dd-decor-tools');
      const pickHost = el('div', 'dd-picker');
      const picker = ctx && ctx.stickerPicker ? ctx.stickerPicker(addSticker) : null;
      if (picker) pickHost.append(picker); else pickHost.append(el('p', 'setting-help', 'Choose a profile to decorate with its stickers.'));
      const edit = el('div', 'dd-tools-row dd-sticker-edit');
      edit.append(btn('ddSmaller', '➖ Smaller', 'secondary-button', () => resizeSel(1 / 1.25)), btn('ddBigger', '➕ Bigger', 'secondary-button', () => resizeSel(1.25)),
        btn('ddRemoveSticker', '🗑 Remove', 'secondary-button', removeSel));
      const edit2 = el('div', 'dd-tools-row');
      edit2.append(btn('ddDecorDone', '✅ Done', 'primary-button compact', () => setMode('colour')), btn('ddDecorSave', '💾 Save', 'secondary-button', saveImage));
      decor.append(el('p', 'setting-help dd-decor-help', 'Tap a sticker to add it. Drag it to move it.'), pickHost, edit, edit2);
      panel.append(top, prog, dotTools, colourTools, decor);
      wrap.append(board, panel);
      host.append(wrap);
    }

    // ----- drawing -----
    function render() {
      if (view !== 'play' || !svg) return;
      const complete = eng.isComplete();
      const colouring = mode === 'colour' && complete;
      const decorating = mode === 'decorate' && complete;
      if (!decorating) sel = -1;
      const wrap = host.querySelector('.dd-play');
      wrap.dataset.mode = colouring ? 'colour' : decorating ? 'decorate' : 'dots';
      svg.classList.toggle('dd-decorating', decorating);
      renderStickers(decorating);
      wrap.dataset.sub = sub;
      svg.classList.toggle('dd-pen', colouring && sub === 'pen');
      parts.strokes.innerHTML = strokeMarkup(eng.strokes());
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

    // Stickers sit above the colouring and pen. Only editable (hit areas, selection, keyboard) while decorating.
    function renderStickers(editable) {
      parts.stickers.innerHTML = eng.stickers().map((k, i) => {
        const h = k.s / 2 + 4;
        const ring = editable && i === sel ? `<rect class="dd-sel" x="${-h}" y="${-h}" width="${h * 2}" height="${h * 2}" rx="12"/>` : '';
        const hit = editable ? `<circle class="dd-sticker-hit" r="${Math.max(24, k.s / 2)}"/>` : '';
        const a11y = editable ? ` tabindex="0" role="button" aria-label="Sticker ${i + 1} of ${eng.stickers().length}. Arrow keys move, plus and minus resize, Delete removes"` : '';
        return `<g class="dd-sticker${editable && i === sel ? ' sel' : ''}" data-i="${i}" transform="translate(${k.x} ${k.y})"${a11y}>${ring}${hit}${stickerMarkup([{ e: k.e, x: 0, y: 0, s: k.s }])}</g>`;
      }).join('');
      const has = sel >= 0;
      ['ddSmaller', 'ddBigger', 'ddRemoveSticker'].forEach(id => { const b = host.querySelector(`#${id}`); if (b) b.disabled = !has; });
      const help = host.querySelector('.dd-decor-help');
      if (help) help.textContent = has ? 'Drag to move. Use Smaller, Bigger or Remove.' : 'Tap a sticker to add it. Drag it to move it.';
    }

    function addSticker(emoji) {
      if (view !== 'play' || !eng.isComplete() || mode !== 'decorate') return false;
      const n = eng.stickers().length;
      const r = eng.addSticker(emoji, 200 + ((n % 5) - 2) * 24, 200 + ((Math.floor(n / 5) % 5) - 2) * 24);
      if (!r.ok) { flash(r.reason === 'full' ? 'The picture is full of stickers' : 'That sticker cannot be used'); return false; }
      sel = r.index;
      save();
      render();
      return true;
    }
    function resizeSel(factor) {
      const k = eng.stickers()[sel];
      if (view !== 'play' || !k || !eng.resizeSticker(sel, k.s * factor).ok) return;
      save();
      render();
    }
    function removeSel() {
      if (view !== 'play' || sel < 0 || !eng.removeSticker(sel)) return;
      sel = -1;
      save();
      render();
    }
    function flash(text) {
      const cheer = host.querySelector('.dd-cheer');
      cheer.textContent = text;
      cheer.classList.remove('hidden');
      setTimeout(() => { cheer.classList.add('hidden'); cheer.textContent = '⭐ Well done! ⭐'; }, 2500);
    }

    function renderTools() {
      if (view !== 'play' || !svg) return;
      host.querySelectorAll('.dd-swatch').forEach(b => {
        const on = tool === 'paint' && b.dataset.colour === colour;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        b.textContent = on ? '✓' : '';
      });
      [['ddPour', 'pour'], ['ddPen', 'pen']].forEach(([id, v]) => { const b = host.querySelector(`#${id}`); b.classList.toggle('on', sub === v); b.setAttribute('aria-pressed', String(sub === v)); });
      host.querySelectorAll('.dd-size').forEach(b => { const on = tool === 'paint' && +b.dataset.size === penW; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      host.querySelector('#ddUndoStroke').disabled = eng.strokes().length === 0;
      host.querySelector('#ddClearPen').disabled = eng.strokes().length === 0;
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
      mode = eng.isComplete() && (next === 'colour' || next === 'decorate') ? next : 'dots';
      sel = -1;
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

    function setSub(next) { if (view !== 'play') return; sub = next === 'pen' ? 'pen' : 'pour'; render(); }
    function undoStroke() { if (view !== 'play' || !eng.undoStroke()) return; save(); render(); }
    function clearPen() { if (view !== 'play') return; eng.clearStrokes(); save(); render(); }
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
      if (mode === 'decorate' && eng.isComplete()) { stickDown(event); return; }
      if (mode === 'colour' && eng.isComplete() && sub === 'pen') { penDown(event); return; }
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

    // ----- stickers: touching one selects it and dragging moves it (kept inside the board); touching elsewhere deselects -----
    function stickDown(event) {
      if (event.cancelable) event.preventDefault();
      const node = event.target && event.target.closest ? event.target.closest('.dd-sticker') : null;
      const i = node ? +node.dataset.i : -1;
      const k = eng.stickers()[i];
      if (!k) { if (sel >= 0) { sel = -1; render(); } return; }
      const p = toUnits(event);
      stick = { i, dx: k.x - p.x, dy: k.y - p.y };
      if (sel !== i) { sel = i; render(); }
      root.addEventListener('pointermove', stickMove);
      root.addEventListener('pointerup', stickUp);
      root.addEventListener('pointercancel', stickUp);
    }
    function stickMove(event) {
      if (!stick || view !== 'play') return;
      const p = toUnits(event);
      if (!eng.moveSticker(stick.i, p.x + stick.dx, p.y + stick.dy).ok) return;
      const k = eng.stickers()[stick.i], node = parts.stickers.querySelector(`.dd-sticker[data-i="${stick.i}"]`);
      if (node) node.setAttribute('transform', `translate(${k.x} ${k.y})`);
    }
    function stickUp() {
      const moved = !!stick;
      stopDragListeners();
      if (moved && view === 'play') save();
    }
    function onStickerKey(event) {
      if (mode !== 'decorate') return;
      const node = event.target && event.target.closest ? event.target.closest('.dd-sticker') : null;
      const i = node ? +node.dataset.i : -1, k = eng.stickers()[i];
      if (!k) return;
      const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[event.key];
      if (step) eng.moveSticker(i, k.x + step[0], k.y + step[1]);
      else if (event.key === '+' || event.key === '=') eng.resizeSticker(i, k.s * 1.25);
      else if (event.key === '-') eng.resizeSticker(i, k.s / 1.25);
      else if (event.key === 'Delete' || event.key === 'Backspace') { eng.removeSticker(i); sel = -1; }
      else return;
      event.preventDefault();
      if (sel !== -1) sel = i;
      save();
      render();
      const again = parts.stickers.querySelector(`.dd-sticker[data-i="${i}"]`);
      if (again) again.focus();
    }

    // ----- free pen: a stroke follows the finger; with the eraser, touching a stroke removes it -----
    function penDown(event) {
      if (event.cancelable) event.preventDefault();
      const p = toUnits(event);
      if (tool === 'erase') { pen = { erase: true }; penErase(p); } else {
        const node = document.createElementNS(SVGNS, 'path');
        node.setAttribute('class', 'dd-live');
        node.setAttribute('fill', 'none');
        node.setAttribute('stroke', colour);
        node.setAttribute('stroke-width', String(penW));
        node.setAttribute('stroke-linecap', 'round');
        node.setAttribute('stroke-linejoin', 'round');
        pen = { pts: [[p.x, p.y]], node };
        parts.strokes.append(node);
        penPath();
      }
      root.addEventListener('pointermove', penMove);
      root.addEventListener('pointerup', penUp);
      root.addEventListener('pointercancel', penUp);
    }
    function penPath() { pen.node.setAttribute('d', `M${pen.pts.map(q => `${r1(q[0])} ${r1(q[1])}`).join('L')}${pen.pts.length === 1 ? 'l0 0' : ''}`); }
    function penErase(p) { if (eng.eraseStrokeAt(p.x, p.y, 10)) { save(); render(); } }
    function penMove(event) {
      if (!pen || view !== 'play') return;
      const p = toUnits(event);
      if (pen.erase) { penErase(p); return; }
      const last = pen.pts[pen.pts.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) < 2 || pen.pts.length >= 400) return;   // thin the points out
      pen.pts.push([p.x, p.y]);
      penPath();
    }
    function penUp() {
      const cur = pen;
      pen = null;
      root.removeEventListener('pointermove', penMove);
      root.removeEventListener('pointerup', penUp);
      root.removeEventListener('pointercancel', penUp);
      if (!cur || cur.erase || view !== 'play') return;
      const r = eng.addStroke({ c: colour, w: penW, p: cur.pts });
      if (r.ok) save(); else { const cheer = host.querySelector('.dd-cheer'); cheer.textContent = 'The pen is full - undo a stroke'; cheer.classList.remove('hidden'); setTimeout(() => { cheer.classList.add('hidden'); cheer.textContent = '⭐ Well done! ⭐'; }, 2500); }
      render();
    }

    // ----- save and share: keeps the picture on the profile and makes a 2048 px PNG (no controls) -----
    function closeSave() { freeSaveUrl(); const box = host.querySelector('.pz-save'); if (box) box.remove(); }
    async function saveImage() {
      if (view !== 'play' || !eng.isComplete() || host.querySelector('.pz-save')) return;
      const snap = eng.snapshot();
      const stored = ctx && ctx.savePicture ? ctx.savePicture({ id: pic.id, fills: snap.fills, strokes: snap.strokes, stickers: snap.stickers }) : null;
      const file = `dot-to-dot-${pic.id}.png`;
      const note = el('div', 'pz-save');
      note.append(el('p', 'pz-save-text', 'Making your picture…'));
      host.append(note);
      try {
        const blob = await root.MQPzImage.svgToPng(artworkSvg(pic, snap, 2048), 2048);
        if (!alive) return;
        freeSaveUrl();
        saveUrl = URL.createObjectURL(blob);
        note.innerHTML = '';
        const img = el('img', 'pz-save-img');
        img.alt = `Your ${pic.name.toLowerCase()}`;
        img.src = saveUrl;
        note.append(el('p', 'pz-save-text', stored === false ? 'Your picture is ready, but it could not be kept in My pictures.' : 'Saved! Tap Save picture, or press and hold the picture.'), img);
        const row = el('div', 'pz-actions');
        const link = el('a', 'primary-button compact pz-save-link', '⬇ Save picture');
        link.href = saveUrl;
        link.download = file;
        row.append(link);
        const f = root.File ? new root.File([blob], file, { type: 'image/png' }) : null;
        if (f && root.navigator.canShare && root.navigator.share && root.navigator.canShare({ files: [f] })) {
          const share = el('button', 'secondary-button', 'Share / Save to Photos');
          share.type = 'button';
          share.addEventListener('click', () => { root.navigator.share({ files: [f], title: file }).catch(() => {}); });
          row.append(share);
        }
        const close = el('button', 'secondary-button', 'Close');
        close.type = 'button';
        close.addEventListener('click', closeSave);
        row.append(close);
        note.append(row);
      } catch (error) {
        note.innerHTML = '';
        note.append(el('p', 'pz-save-text', 'Sorry, the picture could not be made.'));
        const close = el('button', 'secondary-button', 'Close');
        close.type = 'button';
        close.addEventListener('click', closeSave);
        note.append(close);
      }
    }

    function onRegionKey(event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target && event.target.closest ? event.target.closest('[data-region]') : null;
      if (target && mode === 'colour') { event.preventDefault(); paint(target.dataset.region); }
    }

    showPick();

    return {
      destroy() { alive = false; save(); clearTimers(); stopDragListeners(); freeSaveUrl(); },
      // Read-only helpers for the automated tests.
      _view: () => view, _mode: () => mode, _sel: () => sel, _sub: () => sub, _picture: () => (pic ? pic.id : null), _engine: () => eng,
      _progress: () => JSON.parse(JSON.stringify(progress)), _colour: () => ({ colour, tool, sub, penW })
    };
  }

  root.MQDotDot = { artworkSvg, createEngine, createDrag, pictures: Data.PICTURES, categories: Data.CATEGORIES, palette: PALETTE, HIT };

  root.MQPlayzone.register({
    id: 'dotdot',
    title: 'Dot to Dot',
    icon: '🔵✏️',
    desc: 'Join the dots to make a picture, then colour it in!',
    players: 1,
    mount
  });
})();
