// Checks for public/question-i18n.js across all difficulty levels.
'use strict';

const assert = require('assert');
const Q = require('../public/questions.js');
const I18n = require('../public/question-i18n.js');

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  console.log('PASS ' + msg);
  passed++;
}

ok(I18n.DEFAULT_LANGUAGE === 'en', 'default language is English');
ok(I18n.normaliseLanguage('zh-Hant') === 'zh-Hant', 'zh-Hant is accepted');
ok(I18n.normaliseLanguage('unknown') === 'en', 'unknown language falls back to English');
ok(I18n.speechLang('zh-Hant') === 'zh-HK', 'Traditional Chinese speech language is zh-HK');
ok(I18n.speechLang('en') === 'en-US', 'English speech language is en-US');

const sample = { question: 'How many apples?', answers: ['1', '2', '3'] };
ok(I18n.translateQuestion(sample, 'en') === sample, 'English questions are returned unchanged');
const zh = I18n.translateQuestion(sample, 'zh-Hant');
ok(/[\u4e00-\u9fff]/.test(zh.question), 'Traditional Chinese translates prompt text');
ok(sample.question === 'How many apples?', 'translateQuestion does not mutate the cached question');

// Verify real multi-line and tricky phrasings from questions.js
const tricky = [
  'P(A) = 60%\nWhat is P(not A)?',
  'P(A) = 60%. What is P(not A)?',
  'Data: 2, 4, 6, 8. Find the mean.',
  'The ratio of cats to dogs is 2:3. There are 20 pets. How many are cats?',
  'A fair six-sided die is rolled. What is the probability of rolling an even number?',
  'Angles on a straight line total 180°. One is 65°. The other = ?',
  'Map scale: 1 cm represents 5 km. A route is 4 cm. Real distance = ? km',
  'Which shape has 3 sides?',
  'What shape is this?',
  'How much money is there altogether?'
];
for (const text of tricky) {
  const out = I18n.translateText(text, 'zh-Hant');
  ok(/[\u4e00-\u9fff]/.test(out), `translates phrasing: ${text.replace(/\n/g, ' / ')}`);
}

// Verify comparison answer choices translate cleanly
const cmp = I18n.translateQuestion({ question: 'Compare: 3/4 ? 2/3', answers: ['< (less than)', '= (equal to)', '> (greater than)'] }, 'zh-Hant');
ok(cmp.answers.every(a => /[\u4e00-\u9fff]/.test(a)), 'comparison answer choices translate to Traditional Chinese');

// Smoke test every difficulty level with generated banks
for (const diff of Q.DIFFICULTIES) {
  const bank = Q.buildQuestionBank(diff.id, Q.DEFAULT_TOPIC, 40);
  ok(bank.length > 0, `generated bank for ${diff.id} is non-empty`);
  for (const q of bank) {
    const out = I18n.translateQuestion(q, 'zh-Hant');
    assert.strictEqual(typeof out.question, 'string', `${diff.id}: translated question is string`);
    assert.strictEqual(out.answers.length, q.answers.length, `${diff.id}: answer count preserved`);
  }
}

console.log(`\nAll ${passed} i18n checks passed`);
