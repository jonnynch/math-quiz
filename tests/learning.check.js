'use strict';
// Learning insights: first-attempt records, topic accuracy, minimum sample size, weak-topic rules, independent profiles,
// legacy migration, export/import (and the cloud-sync merge path) and missing/invalid data. No browser needed.
const path = require('path');
const dir = path.join(__dirname, '..', 'public') + '/';
const L = require(dir + 'learning.js');
const Q = require(dir + 'questions.js');
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };

function freshStore(existing) {
  const mem = existing || {};
  globalThis.localStorage = {
    getItem: k => (k in mem ? mem[k] : null),
    setItem(k, v) { mem[k] = String(v); },
    removeItem: k => { delete mem[k]; }
  };
  delete require.cache[require.resolve(dir + 'store.js')];
  return { S: require(dir + 'store.js'), mem };
}

// A question as the generator hands it over, and the player's first answer to it.
const q = (category, extra) => ({ question: '2 + 2 = ?', answers: ['4'], correct: 0, category, ...extra });
// n questions of one topic, newest first. `pattern` is a string of 'R' (first answer right) and 'W' (wrong first answer).
const run = (topic, pattern, grade = 3) => [...pattern].map((c, i) => L.make(q(topic), 'grade' + grade, c === 'R', 1500, 1000 + i)).reverse();
const learning = (...lists) => ({ answers: lists.flat() });

// ---------- 1. one record per question: first answer, eventual answer, time ----------
{
  const right = L.make(q('fractions', { tier: 2 }), 'grade3', true, 1234, 5000);
  ok(right.g === 3 && right.c === 'fractions' && right.d === 2 && right.f === 1 && right.ok === 1 && right.ms === 1234 && right.t === 5000, 'a correct first answer is recorded with grade, topic, tier, time taken and when');
  const wrong = L.make(q('fractions'), 'grade3', false, 900);
  ok(wrong.f === 0 && wrong.ok === 0 && !('d' in wrong), 'an incorrect first answer is recorded as not right (and not solved yet); no tier when the question has none');
  wrong.ok = 1;   // what game.js does when the same question is later answered correctly
  ok(wrong.f === 0 && wrong.ok === 1 && L.cleanRecord(wrong).ok === 1, 'a wrong first answer that is solved later stays a wrong first attempt but counts as eventually solved');
  ok(L.cleanRecord({ ...right, f: 1, ok: 0 }).ok === 1, 'a right first answer is always also "eventually solved"');
  ok(L.make(q('add'), 'grade3', true, 999999).ms === 120000, 'a very long first-answer time is capped at 2 minutes');
  ok(!('ms' in L.make(q('add'), 'grade3', true, undefined)) && !('ms' in L.make(q('add'), 'grade3', true, -5)), 'a missing or invalid time is left out, not guessed');
  const text = JSON.stringify(right);
  ok(!/question|answers|name/.test(text), 'no question text or personal information is stored in a record');
  ok(L.make(q('add'), 'age5', true, 1) === null && L.make(q('add'), 'toddler', true, 1) === null, 'age levels are not tracked (topics are Grade 1-6 only)');
  ok(L.make({ question: 'x' }, 'grade3', true, 1) === null && L.make(null, 'grade3', true, 1) === null && L.make(q('Bad Topic!'), 'grade3', true, 1) === null, 'a question without a usable category is not tracked');
}

// ---------- 2. topic accuracy ----------
{
  const a = L.analyse({ learning: learning(run('fractions', 'RRRRRRRRWW'), run('ratio', 'RWRWRWRWRW', 5)) });
  const f = a.topics.find(t => t.topic === 'fractions'), r = a.topics.find(t => t.topic === 'ratio');
  ok(f.answers === 10 && f.firstCorrect === 8 && f.misses === 2 && f.accuracy === 80, 'topic accuracy = first-try correct / questions (8 of 10 = 80%)');
  ok(r.answers === 10 && r.firstCorrect === 5 && r.accuracy === 50, 'another topic is counted separately (5 of 10 = 50%)');
  ok(a.answers === 20 && a.firstCorrect === 13 && a.accuracy === 65, 'overall first-try accuracy is across all topics (13 of 20 = 65%)');
  const rec = run('add', 'WWRR');
  rec.filter(r => r.f === 0).forEach(r => { r.ok = 1; });   // the two wrong ones were solved on a retry
  const b = L.analyse(learning(rec)).topics[0];
  ok(b.misses === 2 && b.recovered === 2 && b.firstCorrect === 2, 'incorrect first attempts are counted apart from questions eventually solved after a mistake');
  ok(L.analyse(learning(run('add', 'RR'))).topics[0].avgSeconds === 1.5 && L.analyse(learning([{ g: 3, c: 'add', f: 1, ok: 1, t: 1 }])).topics[0].avgSeconds === null, 'average first-answer time is reported, or null when it was not recorded');
}

// ---------- 3. minimum sample size ----------
{
  const few = L.analyse(learning(run('ratio', 'WWWWWWWWW', 5)));   // 9 questions, every first answer wrong
  ok(few.topics[0].status === 'insufficient' && few.needsWork.length === 0 && few.revise.length === 0, '9 questions, all wrong: insufficient data, never "weak"');
  ok(few.insufficient.length === 1 && few.insufficient[0].needed === 1, 'the topic reports how many more questions it needs');
  const enough = L.analyse(learning(run('ratio', 'WWWWWWWWWW', 5)));
  ok(enough.topics[0].status === 'weak' && enough.needsWork.length === 1 && enough.insufficient.length === 0, 'the same mistakes over 10 questions are genuinely weak');
  ok(L.analyse(learning(run('ratio', 'RRRRRRRRR', 5))).strong.length === 0 && L.analyse(learning(run('ratio', 'RRRRRRRRRR', 5))).strong.length === 1, 'a topic is only strong once it has 10 questions');
  const empty = L.analyse({ learning: { answers: [] } });
  ok(!empty.hasData && empty.topics.length === 0 && empty.accuracy === null && empty.trend === null, 'no records: no data, no rating, no trend');
}

// ---------- 4. weak-topic identification ----------
{
  const weak = L.analyse(learning(run('ratio', 'RRWWRWWRWW', 5), run('add', 'RRRRRRRRRW'), run('shapes', 'RRRRRRRRRR'), run('money', 'RRWRRWRRRW', 2)));
  const status = Object.fromEntries(weak.topics.map(t => [t.topic, t.status]));
  ok(status.ratio === 'weak' && status.add === 'strong' && status.shapes === 'strong' && status.money === 'developing', 'topics are weak / strong / developing by first-try accuracy (ratio 40%, add 90%, shapes 100%, money 70%)');
  ok(weak.needsWork.map(t => t.topic).join() === 'ratio' && weak.strong.map(t => t.topic).join() === 'shapes,add', 'lists: needs improvement and strong (best first)');
  ok(weak.revise.map(t => t.topic + ':' + t.reason).join() === 'ratio:weak,money:developing', 'revision suggestions: weak topics first, then developing topics under 80%');
  // Low accuracy alone is not enough: the mistakes have to be recurring.
  const older = 'WWWWWW' + 'RRRRRRRRRR';   // 16 questions; the 6 oldest were wrong, the latest 10 all right (62.5% overall)
  const recovered = L.analyse(learning(run('ratio', older, 5)));
  ok(recovered.topics[0].accuracy === 63 && recovered.topics[0].recentMisses === 0 && recovered.topics[0].status === 'developing' && recovered.needsWork.length === 0, 'old mistakes that stopped (latest 10 all right) are not called weak even with low overall accuracy');
  const blip = L.analyse(learning(run('add', 'RRRRRRRWWW')));   // 70% exactly: not under 70, so not weak
  ok(blip.topics[0].status === 'developing', 'accuracy at the 70% line is not weak');
  const threeMisses = L.analyse(learning(run('add', 'RRRWWWRRRRRR')));   // 3 misses in 12 = 75%
  ok(threeMisses.topics[0].status === 'developing', 'a few mistakes (under 4) never make a topic weak');
  const fourOf20 = L.analyse(learning(run('add', 'RRRRRRRRRRRRRRRRWWWW')));   // 80%
  ok(fourOf20.topics[0].status === 'developing' && fourOf20.revise.length === 0, 'four misses in 20 (80%) is developing and needs no revision');
  const many = L.analyse(learning(run('add', 'WWWWWWWWWW'), run('ratio', 'WWWWWWWWWW', 5), run('money', 'WWWWWWWWWW'), run('shapes', 'WWWWWWWWWW'), run('clock', 'WWWWWWWWWW')));
  ok(many.needsWork.length === 5 && many.revise.length === L.REVISE_MAX, 'at most three revision suggestions are shown');
  // A topic is rated across grades; two different topics never mix.
  const mixed = L.analyse(learning(run('fractions', 'RRRRR', 2), run('fractions', 'RRRRR', 4), run('ratio', 'WWWWWWWWWW', 5)));
  ok(mixed.topics.find(t => t.topic === 'fractions').answers === 10 && mixed.topics.find(t => t.topic === 'fractions').status === 'strong', 'a topic combines its questions from every grade');
}

// ---------- 5. recent trend ----------
{
  const improving = L.analyse(learning(run('add', 'RRRRRRRRRR'), run('add', 'WWWWWWWWRR')));   // newest block first
  ok(improving.trend.direction === 'up' && improving.trend.recent === 100 && improving.trend.earlier === 20, 'trend: newer half against older half (up)');
  const worse = L.analyse(learning(run('add', 'WWWWWRRRRR'), run('add', 'RRRRRRRRRR')));
  ok(worse.trend.direction === 'down', 'trend: lower recently');
  ok(L.analyse(learning(run('add', 'RRRRRRRRRR'), run('add', 'RRRRRRRRRR'))).trend.direction === 'steady', 'trend: steady');
  ok(L.analyse(learning(run('add', 'RRRRRRRRRRRRRRRRRRR'))).trend === null, 'fewer than 20 questions is too little to call a trend');
}

// ---------- 6. missing or invalid data ----------
{
  const junk = [null, undefined, 5, 'x', [], {}, { g: 0, c: 'add' }, { g: 7, c: 'add' }, { g: 3.5, c: 'add' }, { g: 3, c: '' }, { g: 3, c: 'Add!' }, { g: 3, c: 42 }, { g: '3', c: 'add' }];
  ok(L.clean({ answers: junk }).answers.length === 0, 'records missing a grade or category are dropped');
  const c = L.cleanRecord({ t: -4, g: 3, c: 'add', f: 'yes', ok: 'no', d: 9, ms: 'fast' });
  ok(c.t === 0 && c.f === 0 && c.ok === 0 && !('d' in c) && !('ms' in c), 'bad numbers and flags become safe values');
  ok(L.clean(null).answers.length === 0 && L.clean('x').answers.length === 0 && L.clean({ answers: 'x' }).answers.length === 0, 'a missing or wrong-shaped learning block becomes an empty list');
  ok(L.analyse(null).hasData === false && L.analyse(undefined).topics.length === 0 && L.analyse({ learning: 'bad' }).answers === 0 && L.analyse({ learning: { answers: junk } }).hasData === false, 'analysing missing or invalid data never throws');
  const big = { answers: Array.from({ length: 450 }, (_, i) => ({ t: i, g: 3, c: 'add', f: 1, ok: 1 })) };
  ok(L.clean(big).answers.length === L.MAX_RECORDS && L.MAX_RECORDS === 300, 'stored records are capped at 300 (newest kept)');
  const profile = { learning: { answers: [] } };
  for (let i = 0; i < 305; i++) L.add(profile.learning, L.make(q('add'), 'grade3', true, 1, i));
  ok(profile.learning.answers.length === 300 && profile.learning.answers[0].t === 304, 'adding past the limit drops the oldest and keeps the newest first');
}

// ---------- 7. profiles: independent, saved, legacy, backup, cloud merge ----------
{
  let { S, mem } = freshStore();
  const mia = S.addProfile('Mia', '🦊').profile;
  const leo = S.addProfile('Leo', '🐯').profile;
  ok(Array.isArray(mia.learning.answers) && mia.learning.answers.length === 0, 'a new profile starts with an empty learning record');
  const totalsBefore = JSON.stringify(mia.totals) + JSON.stringify(mia.rewards) + JSON.stringify(mia.trophies);
  const r1 = S.recordLearning(mia, q('fractions'), 'grade3', false, 2000);
  const r2 = S.recordLearning(mia, q('fractions'), 'grade3', true, 1000);
  S.recordLearning(leo, q('ratio'), 'grade5', true, 3000);
  r1.ok = 1;
  ok(mia.learning.answers.length === 2 && leo.learning.answers.length === 1 && leo.learning.answers[0].c === 'ratio' && mia.learning.answers.every(a => a.c === 'fractions'), 'two profiles keep independent learning records');
  ok(mia.learning.answers[0] === r2 && mia.learning.answers[1] === r1 && r1.f === 0 && r1.ok === 1, 'recordLearning returns the stored record (newest first) so a later correct answer can mark it solved');
  ok(JSON.stringify(mia.totals) + JSON.stringify(mia.rewards) + JSON.stringify(mia.trophies) === totalsBefore, 'recording learning does not change totals, rewards or trophies');
  ok(S.recordLearning(mia, q('fractions'), 'age5', true, 1) === null && mia.learning.answers.length === 2, 'age-level questions are not recorded on the profile');
  ok(S.save() === true, 'learning data saves');
  ({ S } = freshStore(mem));
  const reMia = S.getProfiles().find(p => p.name === 'Mia'), reLeo = S.getProfiles().find(p => p.name === 'Leo');
  ok(reMia.learning.answers.length === 2 && reMia.learning.answers[1].f === 0 && reMia.learning.answers[1].ok === 1 && reLeo.learning.answers.length === 1, 'records (including the eventually-solved flag) survive a reload, per profile');
  ok(S.getProfiles().length === 2 && L.analyse(reMia).answers === 2 && L.analyse(reLeo).answers === 1, 'each profile is analysed on its own records');

  // legacy data
  const oldData = (schema) => ({ ...(schema ? { schema } : {}), settings: { palette: 'cb' }, profiles: [{ id: 'old1', name: 'Old', avatar: '🐼', totals: { games: 4, correct: 20, taps: 30, correctTaps: 22, bestStreak: 5 }, history: [{ t: 1, level: 'grade2', topic: 'add', taps: 5, correctTaps: 4 }], rewards: { earned: 9, redeemed: 2 } }] });
  for (const schema of [0, 1, 2]) {
    const legacy = freshStore({ 'mathQuizBattle.v1': JSON.stringify(oldData(schema)) });
    const p = legacy.S.getProfiles()[0];
    ok(p.name === 'Old' && p.totals.games === 4 && p.history.length === 1 && p.rewards.earned === 9 && p.learning.answers.length === 0 && L.analyse(p).hasData === false, `a profile saved before learning records (schema ${schema || 'none'}) loads, keeps its data and starts with an empty record`);
  }
  const legacy = freshStore({ 'mathQuizBattle.v1': JSON.stringify(oldData(2)) });
  const old = legacy.S.getProfiles()[0];
  legacy.S.recordLearning(old, q('add'), 'grade2', true, 800);
  ok(legacy.S.save() && JSON.parse(legacy.mem['mathQuizBattle.v1']).profiles[0].learning.answers.length === 1 && JSON.parse(legacy.mem['mathQuizBattle.v1']).schema === legacy.S.SCHEMA, 'an older profile can start recording and saves it');

  // invalid saved data
  const bad = freshStore({ 'mathQuizBattle.v1': JSON.stringify({ schema: 2, profiles: [
    { id: 'b1', name: 'Bad1', avatar: '🐼', learning: 'oops' },
    { id: 'b2', name: 'Bad2', avatar: '🐼', learning: { answers: [null, 5, { g: 99, c: 'add' }, { t: 5, g: 2, c: 'add', f: 1, ok: 1, ms: 700 }] } },
    { id: 'b3', name: 'Bad3', avatar: '🐼', learning: { answers: Array.from({ length: 900 }, () => ({ t: 1, g: 2, c: 'add', f: 0, ok: 0 })) } }
  ] }) });
  const bp = bad.S.getProfiles();
  ok(bp.length === 3 && bp[0].learning.answers.length === 0 && bp[1].learning.answers.length === 1 && bp[1].learning.answers[0].ms === 700 && bp[2].learning.answers.length === 300, 'invalid saved learning data is cleaned: wrong shape -> empty, junk dropped, oversize capped');

  // backup export / import
  ({ S, mem } = freshStore(mem));
  const text = S.exportText();
  const exported = JSON.parse(text);
  ok(exported.profiles.find(p => p.name === 'Mia').learning.answers.length === 2 && exported.profiles.find(p => p.name === 'Leo').learning.answers[0].c === 'ratio', 'the profile backup file contains each profile\'s learning records');
  const parsed = S.parseBackup(text);
  ok(!parsed.error && parsed.profiles.find(p => p.name === 'Mia').learning.answers.length === 2, 'importing a backup keeps the learning records');
  const other = freshStore();   // another device
  const parsedOther = other.S.parseBackup(text);
  const merged = other.S.applyBackup(parsedOther, 'merge', { cloudSync: true });   // the path cloud sync uses for updates from another device
  const gotMia = other.S.getProfiles().find(p => p.name === 'Mia'), gotLeo = other.S.getProfiles().find(p => p.name === 'Leo');
  ok(merged.imported && gotMia.learning.answers.length === 2 && gotLeo.learning.answers.length === 1 && JSON.stringify(gotMia.learning) === JSON.stringify(reMia.learning), 'a merged/synced profile arrives with identical learning records, still separate per child');
  const oldBackup = { app: 'mathQuizBattle', schema: 2, profiles: [{ id: 'x1', name: 'Zed', avatar: '🐸', totals: { games: 1 } }] };
  const parsedOld = other.S.parseBackup(JSON.stringify(oldBackup));
  ok(!parsedOld.error && parsedOld.profiles[0].learning.answers.length === 0, 'a backup made before learning records imports with an empty record');
}

// ---------- 8. question metadata ----------
{
  const offered = (lv) => Q.topicsFor(lv).map(t => t.value);
  let tagged = true, inTopics = true;
  for (let g = 1; g <= 6; g++) {
    for (let i = 0; i < 60; i++) {
      const x = Q.generateQuestion('grade' + g, 'all');
      if (!/^[a-z]{2,12}$/.test(x.category)) tagged = false;
      if (!offered('grade' + g).some(t => t === x.category && t !== 'all')) inTopics = false;
    }
  }
  ok(tagged && inTopics, 'every Grade 1-6 question (Mixed All) carries the topic it was really drawn from, never "all"');
  ok(Q.generateQuestion('grade4', 'fractions').category === 'fractions' && Q.generateQuestion('grade5', 'ratio').category === 'ratio' && Q.generateQuestion('grade3', 'mul').category === 'mul', 'a single chosen topic is the category');
  ok(Q.generateQuestion('age5', 'all').category === undefined && Q.generateQuestion('toddler', 'all').category === undefined, 'age-level questions carry no category');
}

if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
