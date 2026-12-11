// Profile deletion needs parent verification (same MQParent question as the Screen-time Bank) and a final confirmation.
// jsdom, no browser. Covers: successful verification + deletion, failed verification, cancelling either step.
const { JSDOM } = require('jsdom'); const fs = require('fs');
const dir = require('path').join(__dirname, '..', 'public') + '/';
const html = fs.readFileSync(dir + 'index.html', 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
['questions.js', 'trophies.js', 'parent.js', 'report.js', 'store.js', 'audio.js', 'menus.js', 'game.js'].forEach(f => w.eval(fs.readFileSync(dir + f, 'utf8')));
const d = w.document; const $ = id => d.getElementById(id);
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };
const { solveParent } = require('./parent-solver');
const raw = () => w.localStorage.getItem('mathQuizBattle.v1');
const names = () => JSON.parse(raw()).profiles.map(p => p.name);
const delBtn = (i) => [...d.querySelectorAll('.profile-card .secondary-button.danger')][i];
const unlockBtn = () => d.querySelector('#deleteParent .primary-button');
const answer = (text) => { $('deleteParentAnswer').value = text; unlockBtn().click(); };
const hidden = () => $('deleteParent').classList.contains('hidden');

w.MQStore.addProfile('Mia', '🐸'); w.MQStore.addProfile('Leo', '🐼');
$('profilesButton').click();
const before = raw();

// failed verification: nothing is deleted, no confirmation is offered, a new question appears
delBtn(0).click();
ok(!hidden() && $('deleteParentAnswer').type === 'text' && !d.querySelector('#deleteParent select, #deleteParent input[type=radio]'), 'Delete shows a typed (free-text) parent question');
const q1 = $('deleteParentChallenge').textContent;
answer('100, 200');
ok(!$('deleteConfirmButton') && raw() === before && names().length === 2 && /Not correct/.test($('deleteParentMessage').textContent), 'wrong answer: no confirmation shown, nothing deleted');
ok(w.MQParent.isUnlocked() === false, 'wrong answer leaves the parent lock closed');

// cancel at the verification step
$('deleteCancelButton').click();
ok(hidden() && raw() === before, 'cancelling verification leaves all data unchanged');

// cancel at the final confirmation: it lists what is removed
delBtn(0).click();
answer(solveParent($('deleteParentChallenge').textContent));
const text = $('deleteParent').textContent;
ok(!!$('deleteConfirmButton') && raw() === before, 'correct answer shows the final confirmation, still nothing deleted');
ok(/permanent/i.test(text) && ['Profile data', 'Quiz progress', 'Stickers and achievements', 'Trophies', 'Screen-time rewards and balances'].every(t => text.includes(t)), 'confirmation explains permanent deletion and lists what is removed');
$('deleteCancelButton').click();
ok(hidden() && raw() === before && w.MQParent.isUnlocked() === false, 'cancelling the confirmation leaves all data unchanged and locks again');

// closing the Profiles window mid-flow also cancels
delBtn(0).click(); $('profilesClose').click();
ok(hidden() && raw() === before, 'closing the Profiles window cancels the deletion');
$('profilesButton').click();

// an earlier Screen-time unlock does not skip the question
w.MQParent.submit(solveParent(w.MQParent.current().text));
delBtn(0).click(); unlockBtn().click();
ok(!$('deleteConfirmButton') && raw() === before, 'an already-unlocked Parent session still needs the question to be answered');
$('deleteCancelButton').click();

// success: delete only the chosen profile, then lock again
delBtn(1).click(); answer(solveParent($('deleteParentChallenge').textContent)); $('deleteConfirmButton').click();
ok(names().join() === 'Mia' && hidden() && w.MQParent.isUnlocked() === false, 'after verification and confirmation only the chosen profile is deleted, and the parent lock closes');
ok(!$('profileList').textContent.includes('Leo') && $('profile1').options.length === 2, 'Profiles list and selectors are updated');
delBtn(0).click();
ok(!$('deleteConfirmButton') && names().length === 1, 'the next deletion needs a new verification');

// --- every protected parent action: the one hard quadratic question, wrong/blank answers never run the action
{
  const { solveHard } = require('./parent-solver');
  const P = w.MQParent, S = w.MQStore, R = w.MQReport;
  const prof = () => S.getProfiles()[0];
  const actions = {
    'school grade': () => S.setSchoolGrade(prof(), 3),
    'profile deletion': () => S.deleteProfile('does-not-exist'),
    'reward settings': () => S.setRewardConfig({ base: 6 }),
    'reward reset': () => S.resetRewardConfig(),
    'redeem minutes': () => S.redeem(prof(), 1),
    'backup import': () => S.applyBackup({ profiles: [] }, 'replace'),
    'backup undo': () => S.restoreBackup(),
    'progress report': () => R.build(prof()),
    'report CSV': () => R.toCsv ? R.toCsv(prof()) : { denied: true }
  };
  const wrongs = ['100, 200', '', 'abc', '4', '1/0'];
  const q = () => P.current().text;
  P.lock();
  ok(P.submit('100, 200').reason === 'wrong' && !P.isUnlocked(), 'a wrong pair of roots is rejected');
  ok(/^(Solve|Find the roots of) .*x² .*= 0\. Type both answers/.test(q()) && !/probability|positive value|bag/.test(q()), 'the shared question is the hard quadratic (typed answers, no easy format)');
  for (const [name, run] of Object.entries(actions)) {
    P.lock();
    ok(run().denied === true, `${name}: denied while locked`);
    for (const bad of wrongs.slice(1)) P.submit(bad);   // blank / malformed answers (not counted as tries)
    ok(!P.isUnlocked() && run().denied === true, `${name}: wrong/blank answers do not unlock it`);
  }
  P.hard.lock();
  ok(S.adjustBalance(prof(), 5).denied === true, 'bank adjustment: denied while locked');
  P.hard.submit('100, 200');
  ok(S.adjustBalance(prof(), 5).denied === true, 'bank adjustment: wrong answer does not unlock it');
  P.hard.submit(solveHard(P.hard.current().text));
  ok(P.hard.isUnlocked() && !P.isUnlocked() && S.adjustBalance(prof(), 5).denied !== true, 'bank adjustment: correct answer unlocks only the adjustment session');
  P.hard.lock();
  P.lock();
  P.submit(solveHard(q()));
  ok(P.isUnlocked() && !P.hard.isUnlocked() && S.setSchoolGrade(prof(), 3).denied !== true, 'correct answer unlocks the shared check and runs the action (not the adjustment)');
  P.lock();
  // static guard: every UI verification box uses the shared mechanism; nobody supplies an easier question
  const src = ['menus.js', 'bank-adjust.js', 'cloud.js'].map(f => fs.readFileSync(dir + f, 'utf8')).join('\n');
  ok(!/generate\s*:|generateChallenge|opts\.generate/.test(src) && (src.match(/renderParentChallenge\(/g) || []).length >= 7, 'no UI code supplies its own question generator (all verification boxes use MQParent)');
}
