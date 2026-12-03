// Main navigation: Quiz, Playzone and Parent Area are separate top-level destinations. The current destination is read
// from which panel is showing (setupPanel/gamePanel/resultPanel = Quiz), so the existing open/close code of each area
// stays the single source of truth. Progress, Screen time and Settings keep their own windows (and ids); the Parent Area
// page only hosts their buttons. While a quiz round is running the other destinations are switched off: Stop Game first.
(() => {
  'use strict';

  const root = window;
  const $ = (id) => document.getElementById(id);
  const BUTTONS = { quiz: 'quizNavButton', playzone: 'playzoneButton', parent: 'parentNavButton' };
  const hidden = (id) => $(id).classList.contains('hidden');

  function current() {
    if (!hidden('playzonePanel')) return 'playzone';
    if (!hidden('parentPanel')) return 'parent';
    return 'quiz';
  }

  function sync() {
    const here = current();
    const playing = !hidden('gamePanel');
    Object.entries(BUTTONS).forEach(([dest, id]) => {
      const b = $(id);
      const active = dest === here;
      b.classList.toggle('active', active);
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      b.disabled = playing && !active;
    });
    if (here === 'parent') $('gameStatus').textContent = 'Parent Area';
    else if (here === 'quiz' && $('gameStatus').textContent === 'Parent Area') $('gameStatus').textContent = 'Ready to play';
  }

  function leave(from) {
    if (from === 'playzone') root.MQPlayzone.close();          // ends a running game and shows the quiz set-up again
    if (from === 'parent') { $('parentPanel').classList.add('hidden'); $('setupPanel').classList.remove('hidden'); }
  }

  function go(dest) {
    if (!BUTTONS[dest] || !hidden('gamePanel')) return false;  // a quiz round is running
    const from = current();
    if (from === dest) { if (dest === 'playzone') root.MQPlayzone.open(); sync(); return true; }   // tapping Playzone again returns to the game list
    leave(from);
    $('resultPanel').classList.add('hidden');
    if (dest === 'playzone') root.MQPlayzone.open();
    else if (dest === 'parent') { $('setupPanel').classList.add('hidden'); $('parentPanel').classList.remove('hidden'); }
    sync();
    return true;
  }

  Object.entries(BUTTONS).forEach(([dest, id]) => $(id).addEventListener('click', () => go(dest)));
  const watch = new MutationObserver(sync);
  ['gamePanel', 'playzonePanel', 'parentPanel'].forEach(id => watch.observe($(id), { attributes: true, attributeFilter: ['class'] }));
  root.MQNav = { go, current, sync };
  sync();
})();
