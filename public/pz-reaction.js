// Playzone game 2: Reaction Battle (two players, side by side). Both tap Ready, wait for a random delay, then the
// first tap after GO wins the round. A tap before GO is a false start and loses the round. Best of 3 or 5.
// Input uses pointerdown (like the maths quiz) so two fingers on a touch screen both register.
(() => {
  'use strict';

  const root = window;
  const now = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());

  // A timestamp is only trusted when it shares performance.now()'s time origin: finite, not in the future (beyond a
  // little clock slack) and not older than maxAge. Epoch-based event.timeStamp (older browsers) or any odd value fails
  // this, and the caller falls back to now(). Incompatible origins are never mixed.
  const SLACK = 20;
  function sameOrigin(ts, maxAge) {
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) return false;
    const age = now() - ts;
    return age >= -SLACK && age <= maxAge;
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function mount(host, options) {
    const delayRange = (options && options.delay) || [1500, 4500];   // ms, random wait before GO
    const pause = (options && options.pause) || 2200;                // ms between rounds
    const minValid = options && options.minValid !== undefined ? options.minValid : 80;   // faster than this is not a believable record
    const ctx = (options && options.ctx) || null;                    // saved profiles + personal-best recording (absent in tests)
    const chosen = [null, null];                                     // saved profile of each side, or null for a guest
    if (ctx) chosen.forEach((_, i) => { chosen[i] = ctx.profiles().find(p => p.id === ctx.defaults[i]) || null; });
    host.innerHTML = '';
    const game = el('div', 'pz-reaction');
    const banner = el('p', 'pz-banner');
    banner.setAttribute('role', 'status');
    const formatRow = el('div', 'pz-format');
    const sides = el('div', 'pz-sides');
    const after = el('div', 'pz-after hidden');
    const who = el('div', 'pz-who');
    game.append(banner, formatRow, who, sides, after);
    host.append(game);

    const view = [1, 2].map(n => {
      const side = el('button', `pz-side ${n === 1 ? 'blue' : 'orange'}`);
      side.type = 'button';
      side.dataset.player = String(n);
      const name = el('span', 'pz-side-name', `Player ${n}`);
      const best = el('span', 'pz-best');
      const dots = el('span', 'pz-dots');
      const label = el('span', 'pz-side-label');
      const time = el('span', 'pz-side-time');
      side.append(name, best, dots, label, time);
      sides.append(side);
      return { side, name, best, dots, label, time };
    });

    // phase: format -> ready -> waiting -> go -> decided -> (roundover) -> ready ... -> matchover
    let phase = 'format';
    let target = 2;                      // wins needed: 2 for best of 3, 3 for best of 5
    let bestOf = 3;
    let wins = [0, 0];
    let ready = [false, false];
    let times = [null, null];            // reaction times in ms; null = no valid tap
    let falseStart = [false, false];
    let newBest = [null, null];          // 'new' / 'first' when this round set a personal best
    let winner = -1;
    let goAt = 0;
    let waitTimer = null;
    let stepTimer = null;
    let frame = null;                    // pending requestAnimationFrame handle that will show GO
    let round = 0;                       // bumped whenever a wait starts or is cancelled; stale frame callbacks check it
    let alive = true;

    const raf = (fn) => (root.requestAnimationFrame ? root.requestAnimationFrame(fn) : setTimeout(() => fn(now()), 0));
    const caf = (h) => { if (root.requestAnimationFrame && root.cancelAnimationFrame) root.cancelAnimationFrame(h); else clearTimeout(h); };
    const clearTimers = () => {
      clearTimeout(waitTimer); clearTimeout(stepTimer);
      round += 1;
      if (frame !== null) { caf(frame); frame = null; }
    };
    const sound = (kind) => { if (root.MQAudio) root.MQAudio.playSound(kind); };

    function paint(bannerText, labels) {
      banner.textContent = bannerText;
      game.dataset.phase = phase;
      view.forEach((v, i) => {
        v.label.textContent = labels[i];
        v.dots.textContent = Array.from({ length: target }, (_, k) => (k < wins[i] ? '●' : '○')).join(' ');
        v.time.textContent = falseStart[i] ? '✗ False start' : (times[i] != null ? `${Math.round(times[i])} ms${newBest[i] ? ' 🎉 New personal best!' : ''}` : '');
        v.side.classList.toggle('pb', !!newBest[i] && times[i] != null);
        v.name.textContent = chosen[i] ? `Player ${i + 1} · ${(root.MQStore && root.MQStore.profileIcon ? root.MQStore.profileIcon(chosen[i]) : chosen[i].avatar) || ''} ${chosen[i].name}`.replace('  ', ' ') : `Player ${i + 1}${ctx ? ' · Guest' : ''}`;
        v.best.textContent = chosen[i] ? `Best: ${chosen[i].playzone.reactionBest === null ? '—' : `${chosen[i].playzone.reactionBest} ms`}` : '';
        v.side.classList.toggle('winner', winner === i && (phase === 'decided' || phase === 'roundover' || phase === 'matchover'));
        v.side.classList.toggle('ready', ready[i] && phase === 'ready');
      });
    }

    // The GO frame touches only what changes between WAIT and GO (phase, banner, side labels); names, dots, bests and
    // times were already painted for WAIT, so a full repaint here would only delay the frame that shows GO.
    function showGo() {
      game.dataset.phase = 'go';
      banner.textContent = 'GO!';
      view.forEach(v => { v.label.textContent = 'TAP!'; });
    }

    function paintBlocked(problem) {
      let note = game.querySelector('.pz-block-note');
      if (!note) { note = el('p', 'setting-help error pz-block-note'); note.setAttribute('role', 'alert'); game.append(note); }
      note.textContent = problem;
    }

    function showFormat() {
      phase = 'format';
      clearTimers();
      wins = [0, 0]; ready = [false, false]; times = [null, null]; falseStart = [false, false]; newBest = [null, null]; winner = -1;
      formatRow.innerHTML = '';
      formatRow.classList.remove('hidden');
      drawWho();
      after.classList.add('hidden');
      [3, 5].forEach(n => {
        const b = el('button', 'primary-button compact', `Best of ${n}`);
        b.type = 'button';
        b.dataset.bestof = String(n);
        b.addEventListener('click', () => { bestOf = n; target = Math.ceil(n / 2); startMatch(); });
        formatRow.append(b);
      });
      paint('Choose how many rounds', ['', '']);
    }

    // A match is one usage session: it starts here (needs a positive balance) and is charged when the match ends.
    function startMatch() {
      const problem = ctx && ctx.begin ? ctx.begin() : '';
      if (problem) { paintBlocked(problem); return; }
      who.classList.add('hidden');
      wins = [0, 0];
      formatRow.classList.add('hidden');
      after.classList.add('hidden');
      newRound();
    }

    function newRound() {
      clearTimers();
      phase = 'ready';
      ready = [false, false]; times = [null, null]; falseStart = [false, false]; newBest = [null, null]; winner = -1;
      paint('Both players: tap READY', ['Tap when ready', 'Tap when ready']);
    }

    function startWait() {
      phase = 'waiting';
      paint('Wait for GO…', ['WAIT…', 'WAIT…']);
      const delay = delayRange[0] + Math.random() * (delayRange[1] - delayRange[0]);
      const mine = round;
      waitTimer = setTimeout(() => {
        if (!alive || phase !== 'waiting' || mine !== round) return;
        // GO is drawn inside the animation frame, so it is rendered in that frame, and that frame's timestamp is the
        // reference. Until then the phase stays 'waiting' (a tap earlier than this is still a false start: GO is not visible yet).
        frame = raf((ts) => {
          frame = null;
          if (!alive || phase !== 'waiting' || mine !== round) return;   // cancelled, destroyed or from an older round
          phase = 'go';
          goAt = sameOrigin(ts, 1000) ? ts : now();
          showGo();
        });
      }, delay);
    }

    function endRound() {
      clearTimers();
      if (phase === 'roundover' || phase === 'matchover') return;
      wins[winner] += 1;
      const name = `Player ${winner + 1}`;
      const reason = falseStart[1 - winner] ? `Player ${2 - winner} false start! ` : '';
      if (wins[winner] >= target) {
        phase = 'matchover';
        paint(`${reason}🏆 ${name} wins the match!`, ['', '']);
        if (ctx && ctx.end) ctx.end('match');     // the match is over: charge the actual time now
        showAfter();
      } else {
        phase = 'roundover';
        paint(`${reason}${name} wins the round!`, ['', '']);
        stepTimer = setTimeout(() => { if (alive) newRound(); }, pause);
      }
    }

    // Who is playing each side: a saved profile (its record is kept) or a guest (no record).
    function drawWho() {
      who.innerHTML = '';
      who.classList.toggle('hidden', !ctx);
      if (!ctx) return;
      [0, 1].forEach(i => {
        const select = document.createElement('select');
        select.dataset.side = String(i + 1);
        select.setAttribute('aria-label', `Player ${i + 1} profile`);
        const guest = el('option', '', 'Guest (no record)');
        guest.value = '';
        select.append(guest);
        ctx.profiles().forEach(p => { const o = el('option', '', `${(root.MQStore && root.MQStore.profileIcon ? root.MQStore.profileIcon(p) : p.avatar) || ''} ${p.name}`.trim()); o.value = p.id; select.append(o); });
        select.value = chosen[i] ? chosen[i].id : '';
        select.addEventListener('change', () => {
          chosen[i] = ctx.profiles().find(p => p.id === select.value) || null;
          if (chosen[0] && chosen[0] === chosen[1]) { chosen[1 - i] = null; drawWho(); }   // one profile cannot be both sides
          paint(banner.textContent, ['', '']);
        });
        who.append(select);
      });
    }

    // A valid reaction (a tap after GO) may set a personal best. False starts never reach this.
    function recordTime(i, ms) {
      if (!ctx || !chosen[i] || ms < minValid) return;
      const r = ctx.record(chosen[i], 'reaction', ms);
      if (r.isNew) newBest[i] = r.first ? 'first' : 'new';
    }

    function showAfter() {
      after.innerHTML = '';
      after.classList.remove('hidden');
      const rematch = el('button', 'primary-button compact', `Rematch (best of ${bestOf})`);
      rematch.type = 'button';
      rematch.id = 'pzRematch';
      rematch.addEventListener('click', startMatch);
      const change = el('button', 'secondary-button', 'Change format');
      change.type = 'button';
      change.addEventListener('click', showFormat);
      after.append(rematch, change);
    }

    // One handler decides everything, so two near-simultaneous taps are processed one after the other and only
    // the first can win: later taps hit a phase that no longer accepts them.
    // Reaction time in ms: the pointer event's own timestamp when it shares goAt's time origin (it is taken when the
    // finger lands, before event queueing and handler delays), otherwise performance.now() at handling time.
    function reactionTime(event) {
      const t = event && event.timeStamp;
      const at = sameOrigin(t, 1000) && t >= goAt ? t : now();
      return Math.max(0, at - goAt);
    }

    function tap(i, event) {
      if (phase === 'ready') {
        ready[i] = true;
        if (ready[0] && ready[1]) startWait();
        else paint('Waiting for the other player…', ready.map(r => (r ? '✓ Ready' : 'Tap when ready')));
      } else if (phase === 'waiting') {
        clearTimers();   // also cancels a pending GO frame
        falseStart[i] = true;
        winner = 1 - i;
        sound('wrong');
        endRound();
      } else if (phase === 'go') {
        times[i] = reactionTime(event);
        recordTime(i, times[i]);
        winner = i;
        phase = 'decided';
        sound('correct');
        paint(`Player ${i + 1} was first!`, ['', '']);
        stepTimer = setTimeout(endRound, 700);   // short window so the other player's time is recorded too
      } else if (phase === 'decided' && i !== winner && times[i] == null) {
        times[i] = reactionTime(event);
        recordTime(i, times[i]);
        paint(banner.textContent, ['', '']);
        endRound();
      }
    }

    view.forEach((v, i) => {
      v.side.addEventListener('pointerdown', (event) => { event.preventDefault(); tap(i, event); });
      v.side.addEventListener('click', (event) => { if (event.detail === 0) tap(i); });   // keyboard only
    });

    showFormat();

    return {
      destroy() {
        alive = false;
        clearTimers();
      }
    };
  }

  root.MQPlayzone.register({
    id: 'reaction',
    title: 'Reaction Battle',
    icon: '⚡',
    desc: 'Who taps first when GO appears? Do not tap too early!',
    players: 2,
    mount
  });
})();
