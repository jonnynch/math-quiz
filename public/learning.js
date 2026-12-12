// Learning insights: one small record per Grade 1-6 question and the weak-topic analysis built from them.
// No DOM code here. window.MQLearning (also module.exports). Records live on each profile (profile.learning), so they
// follow the profile through local storage, backup export/import and cloud sync. No question text is stored.
(function (root) {
  'use strict';

  const MAX_RECORDS = 300;       // newest first; older records are dropped (about 10-20 per topic in Mixed All)
  const MAX_MS = 120000;         // a first-answer time above 2 minutes is stored as 2 minutes
  const MIN_SAMPLE = 10;         // questions a topic needs before it is rated at all
  const WEAK_BELOW = 70;         // first-try accuracy (%) under this can be "weak" ...
  const MIN_MISSES = 4;          // ... but only with at least this many wrong first answers (not a blip) ...
  const RECENT_WINDOW = 10;      // ... that are still happening: the latest 10 questions of the topic ...
  const RECENT_MISSES = 3;       // ... include at least this many wrong first answers
  const STRONG_FROM = 90;        // first-try accuracy (%) from which a topic with enough questions is "strong"
  const REVISE_MAX = 3;
  const REVISE_DEVELOPING_BELOW = 80;   // when fewer than 3 topics are weak, "developing" topics under this can fill the list
  const TREND_MIN = 20;          // fewer questions than this is too little to call a trend
  const TREND_POINTS = 5;        // first-try accuracy must move by at least this many points to count as up or down

  const whole = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const percent = (correct, total) => (total > 0 ? Math.round((correct * 100) / total) : null);

  // One question. t = time, g = grade (1-6), c = category (the topic the question really came from),
  // d = question tier (optional), f = FIRST answer correct (1/0), ok = eventually answered correctly (1/0, always 1
  // when f is 1), ms = time to the first answer (optional). The key order is fixed so saved copies compare equal.
  function build(t, g, c, d, f, ok, ms) {
    const rec = { t, g, c };
    if (d) rec.d = d;
    rec.f = f;
    rec.ok = ok;
    if (ms !== null) rec.ms = ms;
    return rec;
  }

  // Anything missing or invalid makes the record unusable (null) rather than guessed.
  function cleanRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const g = raw.g;
    const c = raw.c;
    if (!Number.isInteger(g) || g < 1 || g > 6 || typeof c !== 'string' || !/^[a-z]{2,12}$/.test(c)) return null;
    const f = raw.f === 1 ? 1 : 0;
    const d = Number.isInteger(raw.d) && raw.d >= 1 && raw.d <= 3 ? raw.d : 0;
    const ms = Number.isFinite(raw.ms) && raw.ms >= 0 ? Math.min(Math.round(raw.ms), MAX_MS) : null;
    return build(whole(raw.t), g, c, d, f, f === 1 || raw.ok === 1 ? 1 : 0, ms);
  }

  // The saved block for a profile: { answers: [...] }. Old profiles (no block) and damaged data become an empty list.
  function clean(raw) {
    const out = [];
    (raw && typeof raw === 'object' && Array.isArray(raw.answers) ? raw.answers : []).forEach(r => {
      if (out.length >= MAX_RECORDS) return;
      const rec = cleanRecord(r);
      if (rec) out.push(rec);
    });
    return { answers: out };
  }

  // The record for the player's FIRST answer to a question, or null when it is not tracked (age levels, guests'
  // questions without a category, bad data). The caller marks `ok = 1` later if the question is eventually solved.
  function make(question, difficulty, firstCorrect, ms, now) {
    const match = /^grade([1-6])$/.exec(String(difficulty));
    if (!match || !question || typeof question !== 'object') return null;
    return cleanRecord({
      t: now === undefined ? Date.now() : now, g: Number(match[1]), c: question.category, d: question.tier,
      f: firstCorrect ? 1 : 0, ok: firstCorrect ? 1 : 0, ms
    });
  }

  // Newest first, capped. Returns the record so it can be marked solved later.
  function add(learning, record) {
    if (!learning || !Array.isArray(learning.answers) || !record) return null;
    learning.answers.unshift(record);
    if (learning.answers.length > MAX_RECORDS) learning.answers.length = MAX_RECORDS;
    return record;
  }

  // Accuracy here is FIRST-TRY accuracy: a question counts as right only when the first answer was right.
  // A topic is rated only with MIN_SAMPLE questions:
  //   insufficient - too few questions to say anything
  //   weak         - low first-try accuracy, several wrong first answers, and still making them in the latest questions
  //   strong       - first-try accuracy at STRONG_FROM or above
  //   developing   - everything else (including a topic that was weak earlier but has recently gone well)
  // `profileOrLearning` may be a profile, a learning block, or anything (missing/invalid data gives an empty analysis).
  // labelOf(topic) optionally supplies a display name.
  function analyse(profileOrLearning, labelOf) {
    const src = profileOrLearning && typeof profileOrLearning === 'object' ? profileOrLearning : {};
    const records = clean(src.learning && typeof src.learning === 'object' ? src.learning : src).answers;   // newest first
    const groups = new Map();
    records.forEach(r => { if (!groups.has(r.c)) groups.set(r.c, []); groups.get(r.c).push(r); });

    const topics = [...groups].map(([topic, list]) => {
      const answers = list.length;
      const firstCorrect = list.filter(r => r.f === 1).length;
      const misses = answers - firstCorrect;
      const timed = list.filter(r => r.ms !== undefined);
      const recent = list.slice(0, RECENT_WINDOW);
      const accuracy = percent(firstCorrect, answers);
      const recentMisses = recent.filter(r => r.f !== 1).length;
      const status = answers < MIN_SAMPLE ? 'insufficient'
        : accuracy < WEAK_BELOW && misses >= MIN_MISSES && recentMisses >= RECENT_MISSES ? 'weak'
          : accuracy >= STRONG_FROM ? 'strong' : 'developing';
      return {
        topic, label: typeof labelOf === 'function' ? labelOf(topic) : topic, status,
        answers, firstCorrect, misses, accuracy,
        recovered: list.filter(r => r.f !== 1 && r.ok === 1).length,   // wrong first answer, solved on a retry
        recentAnswers: recent.length, recentMisses,
        avgSeconds: timed.length ? Math.round(timed.reduce((sum, r) => sum + r.ms, 0) / timed.length / 100) / 10 : null,
        needed: Math.max(0, MIN_SAMPLE - answers)
      };
    });

    const byLabel = (a, b) => String(a.label).localeCompare(String(b.label));
    const strong = topics.filter(t => t.status === 'strong').sort((a, b) => b.accuracy - a.accuracy || b.answers - a.answers || byLabel(a, b));
    const needsWork = topics.filter(t => t.status === 'weak').sort((a, b) => a.accuracy - b.accuracy || b.misses - a.misses || byLabel(a, b));
    const developing = topics.filter(t => t.status === 'developing').sort((a, b) => a.accuracy - b.accuracy || byLabel(a, b));
    const insufficient = topics.filter(t => t.status === 'insufficient').sort((a, b) => b.answers - a.answers || byLabel(a, b));
    const revise = [
      ...needsWork.map(t => ({ ...t, reason: 'weak' })),
      ...developing.filter(t => t.accuracy < REVISE_DEVELOPING_BELOW).map(t => ({ ...t, reason: 'developing' }))
    ].slice(0, REVISE_MAX);

    const firstCorrect = records.filter(r => r.f === 1).length;
    let trend = null;
    if (records.length >= TREND_MIN) {
      const half = Math.floor(records.length / 2);
      const newer = records.slice(0, half);
      const older = records.slice(half);
      const recentAccuracy = percent(newer.filter(r => r.f === 1).length, newer.length);
      const earlierAccuracy = percent(older.filter(r => r.f === 1).length, older.length);
      const diff = recentAccuracy - earlierAccuracy;
      trend = {
        direction: diff >= TREND_POINTS ? 'up' : diff <= -TREND_POINTS ? 'down' : 'steady',
        recent: recentAccuracy, earlier: earlierAccuracy, recentAnswers: newer.length, earlierAnswers: older.length
      };
    }

    return {
      hasData: records.length > 0,
      answers: records.length, firstCorrect, misses: records.length - firstCorrect, accuracy: percent(firstCorrect, records.length),
      topics, strong, needsWork, developing, insufficient, revise, trend,
      minSample: MIN_SAMPLE
    };
  }

  // Targeted Revision: the topics to practise, taken from the SAME analysis as Learning Insights (analysis.needsWork, then
  // developing topics under REVISE_DEVELOPING_BELOW; no separate weak-topic rule), limited to `offered` (topics the chosen
  // grade can generate) and REVISE_MAX. Each gets a weight that falls as first-try accuracy and recent misses improve:
  // weak 3 / developing 1, plus 1 per 20 points under 100% accuracy, plus 0.5 per wrong first answer in the latest 10.
  // A topic that recovers leaves the list (it is no longer weak or developing under 80%). No data -> empty list.
  function revisionTargets(analysis, offered) {
    const ok = (t) => !Array.isArray(offered) || offered.includes(t.topic);
    const list = [
      ...((analysis && analysis.needsWork) || []).map(t => ({ ...t, reason: 'weak' })),
      ...((analysis && analysis.developing) || []).filter(t => t.accuracy < REVISE_DEVELOPING_BELOW).map(t => ({ ...t, reason: 'developing' }))
    ].filter(ok).slice(0, REVISE_MAX);
    return list.map(t => ({
      topic: t.topic, label: t.label, reason: t.reason, accuracy: t.accuracy,
      weight: (t.reason === 'weak' ? 3 : 1) + (100 - t.accuracy) / 20 + t.recentMisses / 2
    }));
  }

  const api = {
    revisionTargets,
    MAX_RECORDS, MIN_SAMPLE, WEAK_BELOW, MIN_MISSES, RECENT_WINDOW, RECENT_MISSES, STRONG_FROM, REVISE_MAX, TREND_MIN,
    cleanRecord, clean, make, add, analyse
  };
  root.MQLearning = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
