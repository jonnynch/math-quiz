// Trophies: long-term achievements per profile and level. Pure logic (no DOM) so it can be tested in Node.
// Trophies are rewards only. They never change scores, stars, streaks or stickers.
(function (root) {
  'use strict';

  // ---------- central configuration: change the targets here ----------
  // bronze = questions completed, silver = questions answered correctly,
  // gold   = correct answers in a row (a wrong answer starts the count again).
  // The keys are the level ids from questions.js (DIFFICULTIES) and their order is the order shown on the page.
  const TARGETS = {
    toddler: { bronze: 30, silver: 20, gold: 5 },
    age4: { bronze: 40, silver: 30, gold: 7 },
    age5: { bronze: 50, silver: 40, gold: 8 },
    age6: { bronze: 60, silver: 50, gold: 10 },
    grade1: { bronze: 75, silver: 60, gold: 12 },
    grade2: { bronze: 100, silver: 80, gold: 15 },
    grade3: { bronze: 125, silver: 100, gold: 18 },
    grade4: { bronze: 150, silver: 120, gold: 20 },
    grade5: { bronze: 175, silver: 140, gold: 25 },
    grade6: { bronze: 200, silver: 160, gold: 30 }
  };

  // `field` is the progress counter each trophy is measured by (see emptyProgress).
  const TIERS = [
    { id: 'bronze', icon: '🥉', name: 'Bronze Practice', field: 'completed', describe: (n) => `Complete ${n} questions.` },
    { id: 'silver', icon: '🥈', name: 'Silver Accuracy', field: 'correct', describe: (n) => `Answer ${n} questions correctly.` },
    { id: 'gold', icon: '🥇', name: 'Gold Mastery', field: 'best', describe: (n) => `Get ${n} correct answers in a row.` }
  ];
  const LEVELS = Object.keys(TARGETS);

  // ---------- Balloon Pop trophies (same profile.trophies object, key `balloon`) ----------
  // Each one is measured by a best-ever value kept on the profile: `level` = highest level reached, `combo` = longest
  // combo in one game, `pops` = most balloons popped in one game. Saved profiles only; guests never collect them.
  const BALLOON_KEY = 'balloon';
  const BALLOON_TROPHIES = [
    { id: 'level10', icon: '🥉', name: 'Sky Climber', field: 'level', target: 10, describe: (n) => `Reach Level ${n} in Balloon Pop.` },
    { id: 'level20', icon: '🥈', name: 'Cloud Hopper', field: 'level', target: 20, describe: (n) => `Reach Level ${n} in Balloon Pop.` },
    { id: 'level30', icon: '🥇', name: 'Storm Chaser', field: 'level', target: 30, describe: (n) => `Reach Level ${n} in Balloon Pop.` },
    { id: 'level50', icon: '🏅', name: 'Night Flyer', field: 'level', target: 50, describe: (n) => `Reach Level ${n} in Balloon Pop.` },
    { id: 'level100', icon: '🏆', name: 'Balloon Legend', field: 'level', target: 100, describe: (n) => `Reach Level ${n} in Balloon Pop.` },
    { id: 'combo5', icon: '🔥', name: 'Combo Starter', field: 'combo', target: 5, describe: (n) => `Pop ${n} balloons in a row.` },
    { id: 'combo10', icon: '🔥', name: 'Combo Master', field: 'combo', target: 10, describe: (n) => `Pop ${n} balloons in a row.` },
    { id: 'combo20', icon: '🔥', name: 'Combo Champion', field: 'combo', target: 20, describe: (n) => `Pop ${n} balloons in a row.` },
    { id: 'pops50', icon: '🎈', name: 'Balloon Popper', field: 'pops', target: 50, describe: (n) => `Pop ${n} balloons in one game.` },
    { id: 'pops100', icon: '🎈', name: 'Balloon Expert', field: 'pops', target: 100, describe: (n) => `Pop ${n} balloons in one game.` }
  ];
  const BALLOON_FIELDS = ['level', 'combo', 'pops'];

  function cleanBalloon(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { level: count(r.level), combo: count(r.combo), pops: count(r.pops), unlocked: [] };
    const ids = Array.isArray(r.unlocked) ? r.unlocked : [];
    out.unlocked = BALLOON_TROPHIES.map(t => t.id).filter(id => ids.includes(id));
    return out;
  }

  // Keeps the best values and returns the trophies newly unlocked by them. A trophy is only ever awarded once.
  function recordBalloon(profile, stats) {
    if (!profile || !stats) return [];
    if (!profile.trophies || typeof profile.trophies !== 'object') profile.trophies = {};
    const p = profile.trophies[BALLOON_KEY] = cleanBalloon(profile.trophies[BALLOON_KEY]);
    BALLOON_FIELDS.forEach(f => { p[f] = Math.max(p[f], count(stats[f])); });
    const won = [];
    BALLOON_TROPHIES.forEach(t => {
      if (!p.unlocked.includes(t.id) && p[t.field] >= t.target) { p.unlocked.push(t.id); won.push(t); }
    });
    return won;
  }

  function balloonProgress(profile) {
    const p = cleanBalloon(profile && profile.trophies && profile.trophies[BALLOON_KEY]);
    return BALLOON_TROPHIES.map(t => {
      const unlocked = p.unlocked.includes(t.id);
      return { tier: t, target: t.target, value: unlocked ? t.target : Math.min(p[t.field], t.target), unlocked, description: t.describe(t.target) };
    });
  }

  // ---------- Whack-a-Mole trophies (same profile.trophies object, key `whack`) ----------
  // Same rules as Balloon Pop: best-ever values on the profile (`level` = highest level reached, `score` = best score in
  // one game), each trophy awarded once, saved profiles only. Levels come every 10 points (level 5 = 40 points). Easier thresholds: levels 5-25 in steps of 5, scores 50-200 in steps of 50.
  const WHACK_KEY = 'whack';
  const WHACK_TROPHIES = [
    { id: 'level5', icon: '🥉', name: 'Mole Spotter', field: 'level', target: 5, describe: (n) => `Reach Level ${n} in Whack-a-Mole.` },
    { id: 'level10', icon: '🥈', name: 'Mole Catcher', field: 'level', target: 10, describe: (n) => `Reach Level ${n} in Whack-a-Mole.` },
    { id: 'level15', icon: '🥇', name: 'Mole Master', field: 'level', target: 15, describe: (n) => `Reach Level ${n} in Whack-a-Mole.` },
    { id: 'level20', icon: '🏅', name: 'Mole Champion', field: 'level', target: 20, describe: (n) => `Reach Level ${n} in Whack-a-Mole.` },
    { id: 'score50', icon: '🔨', name: 'Mole Whacker', field: 'score', target: 50, describe: (n) => `Score ${n} points in one game.` },
    { id: 'score100', icon: '🔨', name: 'Mole Basher', field: 'score', target: 100, describe: (n) => `Score ${n} points in one game.` },
    { id: 'score150', icon: '🔨', name: 'Mole Smasher', field: 'score', target: 150, describe: (n) => `Score ${n} points in one game.` },
    { id: 'score200', icon: '🌟', name: 'Golden Hammer', field: 'score', target: 200, describe: (n) => `Score ${n} points in one game.` }
  ];
  // Trophies from earlier versions that no longer exist keep their owner's progress: the retired id counts as the
  // closest new one, and any trophy below an unlocked one in the same field is unlocked too (so nothing is lost).
  const WHACK_RETIRED = { level25: 'level20', level40: 'level20', score250: 'score200' };
  const WHACK_FIELDS = ['level', 'score'];

  function cleanWhack(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { level: count(r.level), score: count(r.score), unlocked: [] };
    const ids = (Array.isArray(r.unlocked) ? r.unlocked : []).map(id => WHACK_RETIRED[id] || id);
    const owned = WHACK_TROPHIES.filter(t => ids.includes(t.id));
    out.unlocked = WHACK_TROPHIES.filter(t => owned.some(o => o.field === t.field && o.target >= t.target)).map(t => t.id);
    return out;
  }

  // Keeps the best values and returns the trophies newly unlocked by them. A trophy is only ever awarded once.
  function recordWhack(profile, stats) {
    if (!profile || !stats) return [];
    if (!profile.trophies || typeof profile.trophies !== 'object') profile.trophies = {};
    const p = profile.trophies[WHACK_KEY] = cleanWhack(profile.trophies[WHACK_KEY]);
    WHACK_FIELDS.forEach(f => { p[f] = Math.max(p[f], count(stats[f])); });
    const won = [];
    WHACK_TROPHIES.forEach(t => {
      if (!p.unlocked.includes(t.id) && p[t.field] >= t.target) { p.unlocked.push(t.id); won.push(t); }
    });
    return won;
  }

  function whackProgress(profile) {
    const p = cleanWhack(profile && profile.trophies && profile.trophies[WHACK_KEY]);
    return WHACK_TROPHIES.map(t => {
      const unlocked = p.unlocked.includes(t.id);
      return { tier: t, target: t.target, value: unlocked ? t.target : Math.min(p[t.field], t.target), unlocked, description: t.describe(t.target) };
    });
  }

  // ---------- Sticker Collection trophies (same profile.trophies object, key `stickers`) ----------
  const STICKER_KEY = 'stickers';
  const STICKER_TROPHIES = [
    { id: 'stickers100', icon: '🥉', name: 'Sticker Collector', target: 100, describe: (n) => `Collect ${n} unique stickers.` },
    { id: 'stickers200', icon: '🥈', name: 'Sticker Enthusiast', target: 200, describe: (n) => `Collect ${n} unique stickers.` },
    { id: 'stickers300', icon: '🥇', name: 'Sticker Master', target: 300, describe: (n) => `Collect ${n} unique stickers.` }
  ];
  const uniqueStickerCount = (profile) => (profile && Array.isArray(profile.stickers) ? new Set(profile.stickers).size : 0);

  function cleanStickers(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const ids = Array.isArray(r.unlocked) ? r.unlocked : [];
    return { unlocked: STICKER_TROPHIES.map(t => t.id).filter(id => ids.includes(id)) };
  }

  // Awards sticker collection milestones based on unique unlocked stickers. Each milestone is awarded once.
  function recordStickers(profile) {
    if (!profile) return [];
    const total = uniqueStickerCount(profile);
    const existing = profile.trophies && profile.trophies[STICKER_KEY];
    const p = cleanStickers(existing);
    const won = [];
    STICKER_TROPHIES.forEach(t => {
      if (!p.unlocked.includes(t.id) && total >= t.target) {
        p.unlocked.push(t.id);
        won.push(t);
      }
    });
    if (won.length || existing) {
      if (!profile.trophies || typeof profile.trophies !== 'object') profile.trophies = {};
      profile.trophies[STICKER_KEY] = p;
    }
    return won;
  }

  function stickerProgress(profile) {
    const p = cleanStickers(profile && profile.trophies && profile.trophies[STICKER_KEY]);
    const total = uniqueStickerCount(profile);
    return STICKER_TROPHIES.map(t => {
      const unlocked = p.unlocked.includes(t.id);
      return { tier: t, target: t.target, value: unlocked ? t.target : Math.min(total, t.target), unlocked, description: t.describe(t.target) };
    });
  }
  // ---------- Break Bricks (highest level completed) and Math and Dash (longest survival, seconds) ----------
  const trophy = (field, icon, describe) => ([target, name]) => ({ id: `${field}${target}`, icon, name, field, target, describe: () => describe(target) });
  const ARCADE = {
    bricks: { title: '🧱 Break Bricks', field: 'level', list: [[1, 'First Break'], [3, 'Brick Beginner'], [5, 'Brick Buster'], [10, 'Brick Expert'], [15, 'Brick Master'], [20, 'Brick Champion'], [30, 'Brick Legend']]
      .map(trophy('level', '🧱', n => `Complete level ${n} in Break Bricks.`)) },
    dash: { title: '🤖 Math and Dash', field: 'time', list: [[30, 'First Run'], [60, 'Robot Runner'], [120, 'Energy Saver'], [180, 'Dash Expert'], [300, 'Robot Champion'], [600, 'Ultimate Survivor']]
      .map(trophy('time', '🤖', n => `Survive ${n < 60 ? `${n} seconds` : n === 60 ? '1 minute' : `${n / 60} minutes`} in Math and Dash.`)) }
  };
  function cleanArcade(key, raw) {
    const g = ARCADE[key], r = raw && typeof raw === 'object' ? raw : {};
    const ids = Array.isArray(r.unlocked) ? r.unlocked : [];
    return { [g.field]: count(r[g.field]), unlocked: g.list.map(t => t.id).filter(id => ids.includes(id)) };
  }
  // Keeps the best value and returns the trophies newly unlocked by it (each only once).
  function recordArcade(profile, key, value) {
    if (!profile || !ARCADE[key]) return [];
    if (!profile.trophies || typeof profile.trophies !== 'object') profile.trophies = {};
    const g = ARCADE[key], p = profile.trophies[key] = cleanArcade(key, profile.trophies[key]);
    p[g.field] = Math.max(p[g.field], count(value));
    const won = g.list.filter(t => !p.unlocked.includes(t.id) && p[g.field] >= t.target);
    won.forEach(t => p.unlocked.push(t.id));
    return won;
  }
  function arcadeProgress(profile, key) {
    const g = ARCADE[key], p = cleanArcade(key, profile && profile.trophies && profile.trophies[key]);
    return g.list.map(t => {
      const unlocked = p.unlocked.includes(t.id);
      return { tier: t, target: t.target, value: unlocked ? t.target : Math.min(p[g.field], t.target), unlocked, description: t.describe() };
    });
  }

  const MAX_COUNT = 1000000;

  const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), MAX_COUNT) : 0);

  // completed = questions finished (right or wrong), correct = finished with a correct first answer,
  // streak = current correct-first-answer run, best = longest run so far, unlocked = trophy ids won.
  function emptyProgress() {
    return { completed: 0, correct: 0, streak: 0, best: 0, unlocked: [] };
  }

  // Validates saved or imported progress for one level.
  function cleanProgress(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = emptyProgress();
    out.completed = count(r.completed);
    out.correct = Math.min(count(r.correct), out.completed);
    out.streak = Math.min(count(r.streak), out.correct);
    out.best = Math.min(Math.max(count(r.best), out.streak), out.correct);
    const ids = Array.isArray(r.unlocked) ? r.unlocked : [];
    out.unlocked = TIERS.map(t => t.id).filter(id => ids.includes(id));
    return out;
  }

  // Validates the whole `trophies` object of a profile. Unknown levels are dropped.
  function cleanAll(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    LEVELS.forEach(level => { if (raw[level] && typeof raw[level] === 'object') out[level] = cleanProgress(raw[level]); });
    if (raw[BALLOON_KEY] && typeof raw[BALLOON_KEY] === 'object') out[BALLOON_KEY] = cleanBalloon(raw[BALLOON_KEY]);
    if (raw[WHACK_KEY] && typeof raw[WHACK_KEY] === 'object') out[WHACK_KEY] = cleanWhack(raw[WHACK_KEY]);
    if (raw[STICKER_KEY] && typeof raw[STICKER_KEY] === 'object') out[STICKER_KEY] = cleanStickers(raw[STICKER_KEY]);
    Object.keys(ARCADE).forEach(k => { if (raw[k] && typeof raw[k] === 'object') out[k] = cleanArcade(k, raw[k]); });
    return out;
  }

  // Records one finished question for a profile and level. Returns the trophies unlocked by it (usually none).
  function record(profile, level, correct) {
    if (!profile || !TARGETS[level]) return [];
    if (!profile.trophies || typeof profile.trophies !== 'object') profile.trophies = {};
    const p = profile.trophies[level] || (profile.trophies[level] = emptyProgress());
    p.completed += 1;
    if (correct) {
      p.correct += 1;
      p.streak += 1;
      if (p.streak > p.best) p.best = p.streak;
    } else {
      p.streak = 0;
    }
    const won = [];
    TIERS.forEach(tier => {
      if (!p.unlocked.includes(tier.id) && p[tier.field] >= TARGETS[level][tier.id]) {
        p.unlocked.push(tier.id);
        won.push(tier);
      }
    });
    return won;
  }

  // A wrong answer ends the current run straight away. Returns true if something changed.
  function resetStreak(profile, level) {
    const p = profile && profile.trophies && profile.trophies[level];
    if (!p || !p.streak) return false;
    p.streak = 0;
    return true;
  }

  // The three trophies of a level with their progress, for the Achievements page.
  function progressFor(profile, level) {
    const p = (profile && profile.trophies && profile.trophies[level]) || emptyProgress();
    return TIERS.map(tier => {
      const target = TARGETS[level][tier.id];
      const unlocked = p.unlocked.includes(tier.id);
      const value = unlocked ? target : Math.min(p[tier.field], target);
      return { tier, target, value, unlocked, description: tier.describe(target) };
    });
  }

  function unlockedCount(profile) {
    return LEVELS.reduce((sum, level) => sum + progressFor(profile, level).filter(t => t.unlocked).length, 0)
      + balloonProgress(profile).filter(t => t.unlocked).length
      + whackProgress(profile).filter(t => t.unlocked).length
      + stickerProgress(profile).filter(t => t.unlocked).length
      + Object.keys(ARCADE).reduce((sum, k) => sum + arcadeProgress(profile, k).filter(t => t.unlocked).length, 0);
  }

  const api = { ARCADE, recordArcade, arcadeProgress, BALLOON_TROPHIES, recordBalloon, balloonProgress, WHACK_TROPHIES, recordWhack, whackProgress, STICKER_TROPHIES, recordStickers, stickerProgress, TARGETS, TIERS, LEVELS, emptyProgress, cleanProgress, cleanAll, record, resetStreak, progressFor, unlockedCount };
  root.MQTrophies = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
