// Break Bricks and Math and Dash: game logic, lifecycle and saved bests.
const fs = require('fs');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const dir = __dirname + '/../public/';
const dom = new JSDOM(fs.readFileSync(dir + 'index.html', 'utf8').replace(/<script[^>]*><\/script>/g, ''), { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
['questions.js', 'trophies.js', 'parent.js', 'report.js', 'store.js', 'audio.js', 'menus.js', 'playzone.js', 'pz-bricks.js', 'pz-dash.js'].forEach(f => w.eval(fs.readFileSync(dir + f, 'utf8')));
const host = w.document.createElement('div');
w.document.body.append(host);
const press = (text) => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text)).click();

// Break Bricks
const B = w.MQPlayzone.game('bricks');
assert(B.speedFor(2) > B.speedFor(1) && B.layout(5).some(b => b.hp === 3));
const b = B.mount(host, {});
press('Start');
b._launch();
b._set({ bricks: [{ x: 100, y: 100, w: 45, h: 18, hp: 2 }, { x: 300, y: 40, w: 45, h: 18, hp: 1 }], ball: { x: 120, y: 130, vx: 0, vy: -300 } });
b._step(0.05);
assert(b._state().bricks[0].hp === 1 && b._state().ball.vy > 0 && b._state().score === 10, 'brick hit');
b._set({ bricks: [{ x: 100, y: 100, w: 45, h: 18, hp: 1 }], ball: { x: 120, y: 130, vx: 0, vy: -300 } });
b._step(0.05);
assert(b._state().level === 2 && b._state().ball.stuck, 'next level');
b._pause();
assert(b._state().state === 'paused');
press('Resume');
for (let i = 0; i < 3; i++) { b._launch(); b._set({ ball: { x: 20, y: 505, vx: 0, vy: 300 } }); b._step(0.05); }
assert(b._state().state === 'over' && b._state().lives === 0, 'game over');
press('Play again');
assert(b._state().lives === 3 && b._state().score === 0);
b.destroy();

// Break Bricks power-ups
assert(!B.layout(1).some(x => x.power) && B.layout(2).some(x => x.power));
const q = B.mount(host, {});
press('Start');
q._launch();
const far = () => ({ x: 4, y: 40, w: 45, h: 18, hp: 3 });
const aim = () => q._set({ ball: { x: 120, y: 130, vx: 0, vy: -300, stuck: false } });
q._set({ bricks: [{ x: 100, y: 100, w: 45, h: 18, hp: 1, power: 'wide' }, far()] });
aim(); q._step(0.05);
assert(q._state().drops[0].type === 'wide', 'special brick drops');
const grab = (type) => { q._set({ ball: { x: 200, y: 250, vx: 0, vy: -10, stuck: false }, drops: [{ type, x: q._state().paddle + 40, y: 460 }] }); q._step(0.02); };
grab('wide');
assert(q._state().width > 80 && !q._state().drops.length, 'caught');
q._pause(); q._step(20); press('Resume');
assert(q._state().effects.wide > 11, 'pause freezes the timer');
for (let i = 0; i < 13; i++) { q._set({ ball: { y: 250, vy: -10 } }); q._step(1); }
assert(q._state().width === 80 && !q._state().effects.wide, 'expires');
grab('slow');
assert(Math.abs(Math.hypot(q._state().ball.vx, q._state().ball.vy) - B.speedFor(1) * 0.7) < 1, 'slow');
grab('life'); grab('multi'); grab('multi');
assert(q._state().lives === 4 && q._state().balls.length === 3, 'extra life, three balls at most');
q._set({ ball: { x: 20, y: 505, vy: 300 } }); q._step(0.01);
assert(q._state().lives === 4 && q._state().balls.length === 2, 'losing one of several balls is free');
grab('sticky');
q._set({ ball: { x: q._state().paddle + 30, y: 455, vx: 0, vy: 200 } }); q._step(0.02);
assert(q._state().ball.stuck, 'caught by sticky paddle');
q._launch();
assert(!q._state().ball.stuck && q._state().ball.vy < 0);
q.destroy();

// Math and Dash
const D = w.MQPlayzone.game('dash');
const r = (type, n, s) => D.apply({ type, n }, s);
assert.deepStrictEqual([r('+', 20, 50), r('-', 50, 30), r('×', 3, 20), r('÷', 2, 25), r('%', 25, 80), r('%', -50, 40), r('×', 3, 900)], [70, 0, 60, 13, 100, 20, 999]);
assert(['toddler', 'age5', 'grade1', 'grade3', 'grade5', 'adult'].every(l => D.gateSeconds(l, 0) <= 5 && D.gateSeconds(l, 600) >= 2));
assert(D.drainRate('grade3', 90) > D.drainRate('grade3', 10) && D.gateSeconds('grade3', 90) < D.gateSeconds('grade3', 0));
assert.strictEqual(D.levelFor({ schoolGrade: 4, lastSetup: { difficulty: 'age4' } }), 'grade4');
assert.strictEqual(D.levelFor({ schoolGrade: null, lastSetup: { difficulty: 'toddler' } }), 'toddler');
const types = (level) => { const p = D.pool(level, 120); return new Set([...p.good, ...p.bad].map(o => o.type)); };
assert(!types('toddler').has('×') && !types('grade3').has('%') && types('grade3').has('÷') && types('grade5').has('%'));
let wasBad = false;
for (let i = 0; i < 500; i++) {
  const bad = D.gates('grade5', 90, Math.random, wasBad).every(D.isBad);
  assert(!(bad && wasBad), 'no two losing pairs in a row');
  wasBad = bad;
}
const d = D.mount(host, {});
press('Start');
const lanes = host.querySelectorAll('.pz-lane');
assert(lanes.length === 2 && !host.querySelector('.pz-choice, .pz-meter') && host.querySelector('.pz-robot .pz-stamina').textContent === '100');
const tap = (i) => lanes[i].dispatchEvent(new w.Event('pointerdown', { bubbles: true, cancelable: true }));
tap(1); tap(0);
assert(d._state().side === 1 && d._state().chosen, 'first pick is locked in');
const op = d._state().pair[1];
let held = d._state().stamina;
while (!d._state().count) { held = d._state().stamina; d._step(0.05); }
assert.strictEqual(d._state().stamina, D.apply(op, held - D.drainRate('grade1', d._state().t) * 0.05), 'picked gate applied');
assert(!d._state().chosen && d._state().t < 2, 'sprints, then accepts a new pick');
assert.strictEqual(host.querySelector('.pz-stamina').textContent, String(Math.ceil(d._state().stamina)));
lanes[0].click();
assert(d._state().side === 0, 'keyboard or mouse click');
d._pause();
const before = d._state().stamina;
d._step(5);
assert(d._state().stamina === before, 'paused');
press('Resume');
for (let i = 0; i < 100000 && d._state().state === 'playing'; i++) d._step(0.1);
assert(d._state().state === 'over' && d._state().stamina === 0, 'ends at zero');
d.destroy();

// Saved bests survive cleaning
const p = { playzone: { bricksBest: 0, dashBest: 0 } };
assert(w.MQStore.recordPlayzone(p, 'dash', 42).isNew && p.playzone.dashBest === 42);
assert(!w.MQStore.recordPlayzone(p, 'dash', 10).isNew);
console.log('arcade checks passed');
dom.window.close();
