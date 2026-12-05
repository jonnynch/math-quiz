// Playzone rankings: one leaderboard per game, built from the personal bests already kept on each saved profile
// (profile.playzone.balloonBest, profile.playzone.reactionBest, and the best Whack-a-Mole score in profile.trophies.whack).
// Nothing is stored here: the profiles are the single source of truth, so records persist, are shared by everyone on this
// installation, and can never be attributed to another player. To add a game, add one entry to BOARDS.
// The ranking logic is DOM-free so it can be tested in Node; the screen is drawn only when a document exists.
(() => {
  'use strict';

  const root = typeof window !== 'undefined' ? window : globalThis;

  // order: 'desc' = higher is better, 'asc' = lower is better. value(profile) returns a positive number, or null for "no record".
  const positive = (v) => (Number.isFinite(v) && v > 0 ? v : null);
  const BOARDS = [
    { id: 'balloon', title: 'Balloon Pop', icon: '🎈', metric: 'Best score', order: 'desc', format: (v) => `${v}`, value: (p) => positive(p.playzone && p.playzone.balloonBest) },
    { id: 'whack', title: 'Whack-a-Mole', icon: '🔨', metric: 'Best score', order: 'desc', format: (v) => `${v}`, value: (p) => positive(p.trophies && p.trophies.whack && p.trophies.whack.score) },
    { id: 'reaction', title: 'Reaction Battle', icon: '⚡', metric: 'Fastest time', order: 'asc', format: (v) => `${v} ms`, value: (p) => positive(p.playzone && p.playzone.reactionBest) }
  ];
  // Chosen sticker icon while it is still in the profile's collection, else the default avatar (same rule as Store.profileIcon).
  const iconOf = (p) => (p.icon && Array.isArray(p.stickers) && p.stickers.includes(p.icon) ? p.icon : (p.avatar || ''));
  const board = (id) => BOARDS.find(b => b.id === id) || null;

  // Rows for one board: best first. Players with the same result share a rank (1, 1, 3) and are listed by name, then id,
  // so the order never changes between draws. Profiles without a record are left out.
  function standings(profiles, id) {
    const b = board(id);
    if (!b) return [];
    const rows = (profiles || []).filter(p => p && p.id).map(p => ({ id: p.id, name: p.name, avatar: iconOf(p), value: b.value(p) })).filter(r => r.value !== null);
    const better = (x, y) => (b.order === 'asc' ? x - y : y - x);
    rows.sort((a, c) => better(a.value, c.value) || String(a.name).localeCompare(String(c.name)) || (a.id < c.id ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i > 0 && rows[i - 1].value === r.value ? rows[i - 1].rank : i + 1; });
    return rows;
  }

  root.MQRankings = { BOARDS, board, standings };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.MQRankings;   // for Node tests

  // ---------- screen ----------
  if (typeof document === 'undefined' || !document.getElementById('pzRankView')) return;
  const Store = root.MQStore;
  const $ = (id) => document.getElementById(id);
  let boardId = BOARDS[0].id;

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;   // names are user-typed: textContent only
    return node;
  }

  function render() {
    const tabs = $('pzRankTabs');
    tabs.innerHTML = '';
    BOARDS.forEach(b => {
      const t = el('button', `seg-button${b.id === boardId ? ' selected' : ''}`, `${b.icon} ${b.title}`);
      t.type = 'button';
      t.dataset.board = b.id;
      t.setAttribute('aria-pressed', String(b.id === boardId));
      t.addEventListener('click', () => { boardId = b.id; render(); });
      tabs.append(t);
    });
    const b = board(boardId);
    const rows = standings(Store.getProfiles(), boardId);
    const me = root.MQPlayzone && root.MQPlayzone.profileId ? root.MQPlayzone.profileId() : null;
    $('pzRankMetric').textContent = `${b.icon} ${b.title} · ${b.metric}`;
    const list = $('pzRankList');
    list.innerHTML = '';
    $('pzRankEmpty').classList.toggle('hidden', rows.length > 0);
    rows.forEach(r => {
      const li = el('li', `pz-rank-row${r.rank <= 3 ? ` top top-${r.rank}` : ''}${r.id === me ? ' me' : ''}`);
      li.dataset.profile = r.id;
      li.dataset.rank = String(r.rank);
      li.append(el('span', 'pz-rank-no', r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : String(r.rank)),
        el('span', 'pz-rank-name', `${r.avatar} ${r.name}`.trim() + (r.id === me ? ' (you)' : '')),
        el('strong', 'pz-rank-value', b.format(r.value)));
      list.append(li);
    });
  }

  function show() {
    $('pzMenuView').classList.add('hidden');
    $('pzRankView').classList.remove('hidden');
    render();
  }
  function hide() {
    $('pzRankView').classList.add('hidden');
    $('pzMenuView').classList.remove('hidden');
    if (root.MQPlayzone) root.MQPlayzone.menu();      // back to the plain game list
  }

  $('pzRankButton').addEventListener('click', show);
  $('pzRankBack').addEventListener('click', hide);
  root.MQRankings.show = show;
  root.MQRankings.hide = hide;
  root.MQRankings.select = (id) => { if (board(id)) { boardId = id; if (!$('pzRankView').classList.contains('hidden')) render(); } };
})();
