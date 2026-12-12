'use strict';
// Targeted Revision: availability, weak-topic weighting, practice-mode reward multiplier (1.1x on top of the existing
// formula), displayed multipliers, persistence/recovery, versus independence and compatibility. Node + jsdom, no browser.
const path = require('path');
const fs = require('fs');
const dir = path.join(__dirname, '..', 'public') + '/';
const L = require(dir + 'learning.js');
const Q = require(dir + 'questions.js');
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; };
const near = (a, b) => Math.abs(a - b) < 1e-9;

function freshStore(existing) {
  const mem = existing || {};
  globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem(k, v) { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  delete require.cache[require.resolve(dir + 'store.js')];
  return { S: require(dir + 'store.js'), mem };
}
const rec = (topic, pattern, grade = 3) => [...pattern].map((c, i) => L.make({ question: 'x', answers: ['1'], correct: 0, category: topic }, 'grade' + grade, c === 'R', 1500, 1000 + i)).reverse();
const withLearning = (profile, ...lists) => { profile.learning = { answers: lists.flat() }; };
const targetsFor = (profile, grade = 3) => L.revisionTargets(L.analyse(profile, Q.topicLabel), Q.topicsFor('grade' + grade).map(t => t.value).filter(t => t !== 'all'));

// ---------- eligibility and weighting (reuses the Learning Insights analysis) ----------
{
  const none = { learning: { answers: [] } };
  ok(targetsFor(none).length === 0 && L.revisionTargets(null, null).length === 0, 'no Learning Insights data -> no revision targets');
  const few = { learning: { answers: rec('fractions', 'WWWW') } };
  ok(targetsFor(few).length === 0, 'too few questions (insufficient) -> no revision targets');
  const weak = { learning: { answers: [...rec('fractions', 'RRRRWWWWWW'), ...rec('money', 'RRRRRRRRRR')] } };
  const a = L.analyse(weak);
  const t = targetsFor(weak);
  ok(a.needsWork.length === 1 && t.length === 1 && t[0].topic === 'fractions' && t[0].reason === 'weak', 'a weak topic (per Learning Insights) is the revision target; strong topics are not');
  ok(JSON.stringify(t.map(x => x.topic)) === JSON.stringify(a.revise.map(x => x.topic)), 'targets match the Learning Insights "revise" list (no separate weak-topic definition)');
  ok(targetsFor(weak, 1).length === 1 && targetsFor({ learning: { answers: rec('algebra', 'WWWWWWRRRR', 6) } }, 3).length === 0, 'topics the selected grade does not offer are not targets (option hidden)');
  // weights: worse accuracy / more recent misses weigh more; weak outweighs developing; improvement lowers the weight
  const worse = { learning: { answers: rec('fractions', 'WWWWWWWWRR') } }, better = { learning: { answers: rec('fractions', 'RRRRRRWWWW') } };
  ok(targetsFor(worse)[0].weight > targetsFor(better)[0].weight, 'a worse topic gets a higher weight');
  const improving = { learning: { answers: [...rec('fractions', 'RRRRRRRRRR'), ...rec('fractions', 'RRRRWWWWWW')] } };   // 10 newest right, older weak
  ok(L.analyse(improving).needsWork.length === 0, 'recent success takes a topic out of "needs improvement"');
  const weakNow = { learning: { answers: rec('fractions', 'RRRRWWWWWW') } };
  const developing = { learning: { answers: rec('fractions', 'RRRRRRRWWW') } };   // 70% = developing
  ok(targetsFor(weakNow)[0].weight > targetsFor(developing)[0].weight && targetsFor(developing)[0].reason === 'developing', 'weight drops from weak to developing as performance improves');
  ok(targetsFor({ learning: { answers: rec('fractions', 'RRRRRRRRRW') } }).length === 0, 'a topic at 90% (strong) is no longer targeted');
  const four = { learning: { answers: ['fractions', 'money', 'clock', 'shapes'].flatMap(x => rec(x, 'RRRRWWWWWW')) } };
  ok(targetsFor(four).length === L.REVISE_MAX, 'at most the Learning Insights limit of topics is targeted');
}

// ---------- question bank ----------
{
  const bank = Q.buildRevisionBank('grade3', [{ topic: 'tables', weight: 5 }, { topic: 'fractions', weight: 1 }], 200);
  const cats = {};
  bank.forEach(q => { cats[q.category] = (cats[q.category] || 0) + 1; });
  ok(bank.length >= 60 && (cats.tables || 0) > (cats.fractions || 0) && cats.tables > bank.length * 0.4, 'bank is dominated by the heavier weak topic: ' + JSON.stringify(cats));
  ok(new Set(bank.map(Q.questionKey)).size === bank.length, 'no identical questions in the bank');
  ok(bank.every(q => Array.isArray(q.answers) && q.answers.length >= 2 && Number.isInteger(q.correct)), 'questions come from the normal generators (same format and calibration)');
  const empty = Q.buildRevisionBank('grade3', [], 50), bad = Q.buildRevisionBank('grade3', [{ topic: 'algebra', weight: 3 }], 50);
  ok(empty.length > 100 && bad.length > 100, 'no usable target falls back to ordinary Mixed All generation');
  const mixed = Q.buildQuestionBank('grade3', 'all', 100);
  ok(mixed.length === 100 && Q.topicLabel('revise') === 'Targeted Revision' && Q.topicLabel('all') === 'Mixed All Questions', 'Mixed All Questions generation and labels are unchanged');
}

// ---------- rewards ----------
const RAW = 0.1;
const play = (S, p, id, grade, topic, n, right) => { for (let i = 0; i < n; i++) S.rewardAnswer(p, id, grade, i < right, topic); return S.settleRewards(p, id); };
{
  const { S } = freshStore();
  const D = S.REWARD_DEFAULTS;
  ok(JSON.stringify(D.grades) === '[1,1.1,1.2,1.3,1.4,1.5]' && JSON.stringify(D.accuracy) === '[1,1.2,1.4,1.5]' && D.base === 0.1 && D.minBatch === 20 && D.minAccuracy === 80, 'existing reward defaults are unchanged');
  ok(S.PRACTICE_MULT.all === 1 && S.PRACTICE_MULT.revise === 1.1, 'practice-mode multipliers: Mixed All 1.0, Targeted Revision 1.1');
  ok(S.schoolMult(1, 2) === 0.5 && S.schoolMult(2, 2) === 1 && S.schoolMult(3, 2) === 1 && S.schoolMult(1, null) === 1, 'school-grade multiplier is unchanged (0.5 below school grade, none when not set)');
  // calcReward: exact formula, base x accuracy x grade x school x practice, rounded down once
  const c = (g, n, r, school, t) => S.calcReward(g, n, r, null, school, t);
  ok(c(3, 20, 20, 2).minutes === 3 && c(3, 20, 20, 2).practiceMult === 1, 'Mixed All: 20/20 at Grade 3 = 3.6 -> 3 minutes (unchanged)');
  ok(c(3, 100, 100, 2, 100).minutes === Math.floor(100 * 0.1 * 1.5 * 1.2 * 1.1) && c(3, 100, 100, 2, 100).practiceMult === 1.1, 'Targeted: exactly 1.1x on top (100 right -> floor(19.8) = 19; Mixed gives 18)');
  ok(c(3, 100, 100, 2).minutes === 18, 'the same batch as Mixed All still gives 18');
  const t = c(1, 100, 100, 2, 100);
  ok(t.schoolMult === 0.5 && near(t.accuracyMult * t.difficulty * t.schoolMult * t.practiceMult, 0.825) && t.minutes === Math.floor(100 * 0.1 * 0.825), 'Grade 1 for a Grade 2 child, 100%, Targeted: combined 0.825');
  const combos = [[1, 0.75, 0.825], [2, 1.65, 1.815], [3, 1.8, 1.98]];
  ok(combos.every(([g, m, tm]) => { const a = c(g, 100, 100, 2), b = c(g, 100, 100, 2, 100); return near(a.accuracyMult * a.difficulty * a.schoolMult * a.practiceMult, m) && near(b.accuracyMult * b.difficulty * b.schoolMult * b.practiceMult, tm); }), 'table of combined multipliers (accuracy 1.5x included) matches the specification');
  ok([[80, 1], [90, 1.2], [95, 1.4], [100, 1.5]].every(([pct, m]) => near(c(3, 100, pct, 1, pct).accuracyMult, S.REWARD_DEFAULTS.accuracy[[80, 90, 95, 100].indexOf(pct)]) && S.REWARD_DEFAULTS.accuracy[[80, 90, 95, 100].indexOf(pct)] === m), 'accuracy tiers are unchanged');
  ok(c(3, 100, 79, 1, 79).minutes === 0, 'below the minimum accuracy a Targeted batch earns nothing');
  const half = c(3, 20, 20, 1, 10);   // half of the correct answers were Targeted: blended
  ok(near(half.practiceMult, 1.05), 'a batch of both modes is blended per answer (10 of 20 correct -> 1.05)');
  // displayed multipliers
  const p = { schoolGrade: 2 };
  const shown = (g, m) => S.formatMultiplier(S.optionMultiplier(g, p, m));
  ok(['0.5×', '1.1×', '1.2×', '1.3×', '1.4×', '1.5×'].every((x, i) => shown(i + 1, 'all') === x), 'displayed Mixed All multipliers for a Grade 2 child');
  ok(['0.55×', '1.21×', '1.32×', '1.43×', '1.54×', '1.65×'].every((x, i) => shown(i + 1, 'revise') === x), 'displayed Targeted Revision multipliers for a Grade 2 child');
  ok(S.formatMultiplier(S.optionMultiplier(1, { schoolGrade: null }, 'revise')) === '1.1×' && S.optionMultiplier(7, p, 'all') === null && S.optionMultiplier(3, p, 'math') === null, 'no school grade = no reduction; invalid grade or mode has no multiplier');
}

// parent-adjusted multipliers (set directly, as the parent window does after verification)
{
  const { S } = freshStore();
  S.getSettings().rewards.grades = [1, 1.25, 1.2, 1.3, 1.4, 1.5];
  const p = { schoolGrade: 2 };
  ok(S.formatMultiplier(S.optionMultiplier(2, p, 'all')) === '1.25×' && S.formatMultiplier(S.optionMultiplier(2, p, 'revise')) === '1.375×', 'displayed multipliers use the parent-adjusted game-grade multipliers');
  const c = S.calcReward(2, 100, 100, null, 2, 100);
  ok(near(c.difficulty * c.schoolMult * c.practiceMult, 1.375) && c.minutes === Math.floor(100 * 0.1 * 1.5 * 1.375), 'the actual calculation uses the same adjusted multipliers');
}

// ---------- sessions, eligibility, persistence ----------
{
  let { S, mem } = freshStore();
  const kid = S.addProfile('Kid', '🐼').profile;
  kid.schoolGrade = 2; S.save();
  // Targeted Revision qualifies and is recorded as such
  ok(S.isRewardEligible(3, 'revise') && S.isRewardEligible(3, 'all') && [0, 7, undefined].every(g => !S.isRewardEligible(g, 'revise')), 'Targeted Revision is eligible for Grade 1-6 only');
  ok(['mixed', 'add', 'tables', 'fractions', 'compare', 'Revise', '', null, undefined].every(t => !S.isRewardEligible(3, t)), 'individual topics (or look-alike values) never earn');
  S.rewardAnswer(kid, 's1', 3, true, 'revise');
  ok(kid.rewards.session.topic === 'revise', 'the session records the actual practice mode (not Mixed All)');
  // page closed before payout: on the next load the unfinished session joins the pending progress with its Targeted share
  ({ S } = freshStore(mem));
  const k = S.getProfiles()[0];
  ok(k.rewards.session === null && k.rewards.pending[3].completed === 1 && k.rewards.pending[3].tCompleted === 1 && k.rewards.pending[3].tCorrect === 1, 'an unfinished Targeted session recovered after a reload keeps its practice mode');
  for (let i = 0; i < 19; i++) S.rewardAnswer(k, 's2', 3, true, 'revise');
  const done = S.settleRewards(k, 's2');
  ok(done.batch && done.batch.practiceMult === 1.1 && done.batch.minutes === Math.floor(20 * 0.1 * 1.5 * 1.2 * 1.1 + 1e-9) && k.rewards.earned === done.batch.minutes, 'the recovered batch is paid with the Targeted multiplier');
}
{
  const { S, mem } = freshStore();
  const kid = S.addProfile('Kid', '🐼').profile;
  kid.schoolGrade = 2; S.save();
  S.rewardAnswer(kid, 'a', 3, true, 'revise'); S.rewardAnswer(kid, 'a', 3, true, 'revise');
  S.settleRewards(kid, 'a');   // 2 answers: below minBatch, stays pending as Targeted
  ok(kid.rewards.pending[3].completed === 2 && kid.rewards.pending[3].tCompleted === 2 && kid.rewards.pending[3].tCorrect === 2, 'pending progress keeps the Targeted share');
  const again = freshStore(mem).S.getProfiles()[0];
  ok(again.rewards.pending[3].tCompleted === 2 && again.rewards.pending[3].tCorrect === 2, 'the Targeted share persists across a reload');
  const S2 = freshStore(mem).S, k2 = S2.getProfiles()[0];
  for (let i = 0; i < 18; i++) S2.rewardAnswer(k2, 'b', 3, true, 'revise');
  const res = S2.settleRewards(k2, 'b');
  ok(res.batch && res.batch.completed === 20 && res.batch.practiceMult === 1.1 && res.batch.minutes === Math.floor(20 * 0.1 * 1.5 * 1.2 * 1.1 + 1e-9), 'a batch finished after a reload is paid with exactly 1.1x: ' + JSON.stringify(res.batch));
  // mixing: 10 Targeted + 10 Mixed answers all right
  const { S: S3 } = freshStore();
  const m = S3.addProfile('Mix', '🐱').profile; m.schoolGrade = 2;
  for (let i = 0; i < 10; i++) S3.rewardAnswer(m, 'x', 6, true, 'revise');
  S3.settleRewards(m, 'x');
  for (let i = 0; i < 10; i++) S3.rewardAnswer(m, 'y', 6, true, 'all');
  const r3 = S3.settleRewards(m, 'y');
  ok(r3.batch && near(r3.batch.practiceMult, 1.05) && r3.batch.minutes === Math.floor(20 * 0.1 * 1.5 * 1.5 * 1.05 + 1e-9), 'Targeted and Mixed sessions in one batch are blended by answers');
  // tampered / invalid saved data
  const bad = freshStore({ 'mathQuizBattle.v1': JSON.stringify({ schema: 2, profiles: [{ id: 'b', name: 'B', rewards: { rule: 2, earned: 3, pending: { 3: { completed: 5, correct: 5, tCompleted: 99, tCorrect: 99 }, 4: { completed: 4, correct: 4, tCompleted: 'x' } }, session: { id: 's', grade: 3, topic: 'fractions', completed: 3, correct: 3 } } }] }) }).S.getProfiles()[0];
  ok(bad.rewards.pending[3].tCompleted === 5 && bad.rewards.pending[3].tCorrect === 5 && !('tCompleted' in bad.rewards.pending[4]) && bad.rewards.session === null, 'damaged Targeted counts are clamped; an individual-topic session is dropped, never turned into Mixed All');
}
// legacy / backup compatibility
{
  const old = { schema: 2, profiles: [{ id: 'o1', name: 'Old', rewards: { rule: 2, earned: 12, redeemed: 2, pending: { 2: { completed: 5, correct: 5 } }, session: { id: 'z', grade: 2, topic: 'all', completed: 2, correct: 2 } } }] };
  const { S } = freshStore({ 'mathQuizBattle.v1': JSON.stringify(old) });
  const o = S.getProfiles()[0];
  ok(o.rewards.earned === 12 && o.rewards.pending[2].completed === 7 && !('tCompleted' in o.rewards.pending[2]) && o.rewards.session === null, 'existing profiles load unchanged (older progress counts as Mixed All)');
  const { S: A } = freshStore();
  const p = A.addProfile('Kid', '🐼').profile;
  for (let i = 0; i < 4; i++) A.rewardAnswer(p, 'q', 2, true, 'revise');
  A.settleRewards(p, 'q');
  A.getProfiles()[0].learning = { answers: rec('fractions', 'RRRRWWWWWW') };
  const text = A.exportText();
  const { S: B } = freshStore();
  const parsed = B.parseBackup(text);
  const back = parsed.profiles ? parsed.profiles[0] : null;
  ok(back && back.rewards.pending[2].tCompleted === 4 && back.rewards.pending[2].tCorrect === 4 && back.learning.answers.length === 10, 'export/import (and cloud-sync copies) keep the Targeted share and Learning data');
}

// ---------- UI: options, availability, multipliers, versus (jsdom) ----------
(async () => {
  const { JSDOM } = require('jsdom');
  const html = fs.readFileSync(dir + 'index.html', 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  ['questions.js', 'trophies.js', 'learning.js', 'parent.js', 'report.js', 'store.js', 'audio.js', 'menus.js', 'game.js'].forEach(f => w.eval(fs.readFileSync(dir + f, 'utf8')));
  const change = (sel, val) => { sel.value = val; sel.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const opts = id => [...$(id).options].map(o => o.value).join();
  const text = id => [...$(id).options].map(o => o.textContent).join('|');
  const S = w.MQStore;
  const weakKid = S.addProfile('Weak', '🐼').profile, newKid = S.addProfile('New', '🐱').profile;
  weakKid.schoolGrade = 2; newKid.schoolGrade = 2;
  withLearning(weakKid, rec('fractions', 'RRRRWWWWWW'));
  S.save();
  w.MQMenus.refreshProfileSelects();

  change($('difficulty1'), 'grade3');
  ok(opts('topic1') === 'all' && text('topic1') === 'Mixed All Questions', 'guest: only Mixed All Questions, no multiplier shown');
  change($('profile1'), newKid.id); change($('difficulty1'), 'grade3');
  ok(opts('topic1') === 'all' && text('topic1') === 'Mixed All Questions · 1.2×', 'a profile without Learning data: Targeted Revision is hidden completely, Mixed All shows 1.2×');
  change($('profile1'), weakKid.id); change($('difficulty1'), 'grade3');
  ok(opts('topic1') === 'all,revise' && text('topic1') === 'Mixed All Questions · 1.2×|Targeted Revision · 1.32×', 'a profile with weak topics: both options with actual multipliers: ' + text('topic1'));
  change($('difficulty1'), 'grade1');
  ok(text('topic1') === 'Mixed All Questions · 0.5×|Targeted Revision · 0.55×', 'multipliers refresh when the grade changes (Grade 1 for a Grade 2 child)');
  change($('difficulty1'), 'grade3'); change($('topic1'), 'revise');
  ok($('topic1').value === 'revise', 'Targeted Revision can be selected');
  change($('profile1'), newKid.id);
  ok($('topic1').value === 'all' && opts('topic1') === 'all', 'switching to a profile without eligibility safely returns to Mixed All Questions');
  change($('profile1'), weakKid.id);
  weakKid.schoolGrade = 3; S.save(); change($('difficulty1'), 'grade3');
  ok(text('topic1').startsWith('Mixed All Questions · 1.2×'), 'school grade changes are reflected (Grade 3 for a Grade 3 child: no reduction)');
  S.getSettings().rewards.grades[2] = 1.5; change($('difficulty1'), 'grade3');
  ok(text('topic1') === 'Mixed All Questions · 1.5×|Targeted Revision · 1.65×', 'parent-adjusted game-grade multipliers are shown');
  S.getSettings().rewards.grades[2] = 1.2;
  // eligibility appears automatically after more history
  change($('profile1'), newKid.id); change($('difficulty1'), 'grade3');
  withLearning(newKid, rec('money', 'WWWWWWWWRR')); S.save();
  d.querySelector('[data-mode=versus]').click(); d.querySelector('[data-mode=solo]').click();
  ok(opts('topic1') === 'all,revise', 'a profile that collects enough history gets Targeted Revision automatically');
  change($('difficulty1'), 'grade6');
  ok(opts('topic1') === 'all', 'Targeted Revision disappears when the grade offers none of the weak topics (Money is Grade 1-4)');
  change($('difficulty1'), 'grade3');
  // versus: each player independent
  d.querySelector('[data-mode=versus]').click();
  change($('profile1'), weakKid.id); change($('profile2'), newKid.id);
  change($('difficulty1'), 'grade1'); change($('difficulty2'), 'grade3');
  ok(text('topic1') === 'Mixed All Questions · 0.5×|Targeted Revision · 0.55×' && text('topic2').startsWith('Mixed All Questions · 1.2×'), 'versus: each player has own grade, profile and multipliers');
  change($('profile2'), ''); 
  ok(opts('topic2') === 'all' && text('topic2') === 'Mixed All Questions', 'versus: a guest never gets Targeted Revision or a multiplier');
  for (const lv of ['toddler', 'age4', 'age5', 'age6']) { change($('difficulty1'), lv); if (!$('topicRow1').classList.contains('hidden')) ok(false, 'no practice row for ' + lv); }
  ok($('topicRow1').classList.contains('hidden'), 'age levels have no practice options (unchanged)');

  // a real Targeted game: questions come from the weak topic and the reward session is recorded as Targeted
  d.querySelector('[data-mode=solo]').click();
  change($('profile1'), weakKid.id); change($('difficulty1'), 'grade3'); change($('topic1'), 'revise');
  $('startButton').click(); await sleep(150);
  ok(!$('gamePanel').classList.contains('hidden') && /Targeted Revision/.test(d.querySelector('.score-detail').textContent), 'Targeted Revision game starts on the normal quiz screen');
  const board = d.querySelector('.question-board');
  board.querySelectorAll('.answer-button')[0].dispatchEvent(new w.Event('pointerdown', { bubbles: true, cancelable: true }));
  ok(weakKid.rewards.session && weakKid.rewards.session.topic === 'revise' && weakKid.learning.answers[0].c === 'fractions', 'the answer earns in Targeted mode and the question came from the weak topic (fractions)');
  $('stopButton').click();
  ok(weakKid.history[0].topic === 'revise' && weakKid.lastSetup.topic === 'revise', 'history and last set-up record Targeted Revision');
  $('changeSetupButton').click();
  change($('profile1'), ''); change($('profile1'), weakKid.id);
  ok($('topic1').value === 'revise', 'choosing the profile again restores Targeted Revision while it is still available');
  // Mixed All still starts normally
  change($('topic1'), 'all'); $('startButton').click(); await sleep(150);
  ok(!$('gamePanel').classList.contains('hidden') && /Mixed All Questions/.test(d.querySelector('.score-detail').textContent), 'Mixed All Questions still starts as before');
  $('stopButton').click();

  console.log(failures ? `\n${failures} revision check(s) failed` : '\nAll revision checks passed');
  process.exit(failures ? 1 : 0);
})();
