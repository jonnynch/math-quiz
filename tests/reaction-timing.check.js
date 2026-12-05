const {JSDOM}=require('jsdom');const fs=require('fs');
// Reaction Battle timing in jsdom: GO is timed from the animation frame, taps use event.timeStamp only when it shares
// performance.now()'s origin, and cancelled / destroyed / older-round frames never start GO. Clock and frames are faked.
const dir=require('path').join(__dirname,'..','public')+'/';
const dom=new JSDOM('<!doctype html><body></body>',{url:'http://localhost/',runScripts:'outside-only'});
const w=dom.window,d=w.document;
const games={}; w.MQPlayzone={register:g=>{games[g.id]=g;return true;}};
w.eval(fs.readFileSync(dir+'pz-reaction.js','utf8'));
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

let T=5000; w.performance.now=()=>T;
let frames=[], all=[], nextId=1;   // frames = pending; all = every callback ever scheduled (to replay stale ones)
w.requestAnimationFrame=cb=>{const f={id:nextId++,cb}; frames.push(f); all.push(f); return f.id;};
w.cancelAnimationFrame=id=>{frames=frames.filter(f=>f.id!==id);};
const flush=ts=>{const run=frames; frames=[]; run.forEach(f=>f.cb(ts));};
const pd=(el,ts)=>{const e=new w.Event('pointerdown',{bubbles:true,cancelable:true}); if(ts!==undefined) Object.defineProperty(e,'timeStamp',{value:ts}); el.dispatchEvent(e);};

async function setup(extra){
  frames=[]; all=[];
  const host=d.createElement('div'); d.body.append(host);
  const g=games.reaction.mount(host,Object.assign({delay:[5,5],pause:40},extra));
  const S=[...host.querySelectorAll('.pz-side')];
  const phase=()=>host.querySelector('.pz-reaction').dataset.phase;
  const banner=()=>host.querySelector('.pz-banner').textContent;
  const time=i=>S[i].querySelector('.pz-side-time').textContent;
  host.querySelector('[data-bestof="5"]').click();      // best of 5: one round never ends the match
  pd(S[0]); pd(S[1]);                                   // both ready -> waiting
  return {host,g,S,phase,banner,time};
}
const toGo=async(t,ts)=>{await sleep(25); flush(ts);};  // wait timer fires, then the animation frame runs

(async()=>{
  // ---- GO timing reference
  let t=await setup();
  await sleep(25);
  ok(t.phase()==='waiting'&&frames.length===1&&t.banner().includes('Wait'),'GO is not shown by the timer itself: it waits for an animation frame');
  flush(4990);
  ok(t.phase()==='go'&&t.banner()==='GO!','the animation frame shows GO');
  T=5240; pd(t.S[0]);   // jsdom's own event.timeStamp is epoch-based, so this exercises the fallback
  ok(t.time(0).startsWith('250 ms'),'GO reference is the frame timestamp (4990), not the time the timer fired (5000): 250 ms, not 240');
  t.g.destroy(); t.host.remove();

  // ---- the GO frame does the minimum DOM work
  T=5000; t=await setup(); await sleep(25);
  const seen=new Set(); const obs=new w.MutationObserver(()=>{}); obs.observe(t.host,{subtree:true,childList:true,characterData:true,attributes:true});
  flush(4990);
  obs.takeRecords().forEach(r=>seen.add(r.target.nodeType===3?r.target.parentNode:r.target));
  obs.disconnect();
  const allowed=new Set([t.host.querySelector('.pz-reaction'),t.host.querySelector('.pz-banner'),...t.host.querySelectorAll('.pz-side-label')]);
  ok(t.phase()==='go'&&t.banner()==='GO!'&&[...t.S].every(s=>s.querySelector('.pz-side-label').textContent==='TAP!'),'GO frame: phase, banner and both TAP! labels are set');
  ok(seen.size>0&&[...seen].every(n=>allowed.has(n)),'GO frame: only the phase, banner and side labels are touched (no repaint of names, dots, bests or times)');
  t.g.destroy(); t.host.remove();

  // ---- CSS guards: GO appears instantly and touch handling stays direct
  const css=fs.readFileSync(dir+'style.css','utf8');
  const rule=sel=>{const m=css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*\\{([^}]*)\\}'));return m?m[1]:'';};
  ok(/transition:\s*none/.test(rule('.pz-reaction[data-phase="go"] .pz-side')),'CSS: the side background does not fade in when GO starts');
  ok(/touch-action:\s*none/.test(rule('.pz-side')),'CSS: .pz-side keeps touch-action: none');

  // ---- incompatible frame timestamps fall back to now()
  for(const [label,ts] of [['epoch-style',1.7e12],['NaN',NaN],['undefined',undefined],['negative',-5],['in the future',T+500],['stale',T-5000]]){
    T=5000; t=await setup(); await toGo(t,ts);
    T=5100; pd(t.S[0]);
    ok(t.time(0).startsWith('100 ms'),`frame timestamp ${label}: GO falls back to performance.now() (100 ms)`);
    t.g.destroy(); t.host.remove();
  }

  // ---- event timestamps
  T=5000; t=await setup(); await toGo(t,4990);   // goAt = 4990
  T=5300; pd(t.S[0],5200);
  ok(t.time(0).startsWith('210 ms'),'a compatible event.timeStamp is used (5200-4990 = 210 ms), not handling time (310 ms)');
  t.g.destroy(); t.host.remove();

  const bad=[['epoch-based',Date.now()],['NaN',NaN],['zero',0],['negative',-1],['in the future',6000],['too old',3000],['before GO',4900]];
  for(const [label,ts] of bad){
    T=5000; t=await setup(); await toGo(t,4990); T=5300; pd(t.S[0],ts);
    ok(t.time(0).startsWith('310 ms'),`event.timeStamp ${label}: falls back to performance.now() (310 ms)`);
    t.g.destroy(); t.host.remove();
  }
  T=5000; t=await setup(); await toGo(t,4990); T=5300; pd(t.S[0]);   // jsdom default timeStamp (epoch): incompatible
  ok(t.time(0).startsWith('310 ms'),'default jsdom (epoch) event timestamp falls back');
  t.g.destroy(); t.host.remove();

  // ---- two players tapping close together
  T=5000; t=await setup(); await toGo(t,4990); T=5300;
  pd(t.S[1],5205); pd(t.S[0],5207);
  ok(t.banner().includes('Player 2 was first')||t.banner().includes('Player 2 wins'),'two close taps: only the first one handled wins');
  ok(t.time(1).startsWith('215 ms')&&t.time(0).startsWith('217 ms'),'two close taps: both players keep their own event-based times (215 / 217 ms)');
  ok(t.host.querySelectorAll('.pz-side.winner').length===1,'two close taps: exactly one winner');
  t.g.destroy(); t.host.remove();

  // ---- the 700 ms window for the second player is unchanged
  T=5000; t=await setup({pause:5000}); await toGo(t,4990); T=5300; pd(t.S[0],5200);
  ok(t.phase()==='decided','first tap: round is decided, waiting for the other player');
  await sleep(750);
  ok(t.phase()==='roundover'&&t.time(1)==='','after 700 ms the round ends and a late tap is not recorded');
  t.g.destroy(); t.host.remove();

  // ---- false starts
  t=await setup(); pd(t.S[1]);
  ok(t.phase()==='roundover'&&t.time(1).includes('False start')&&t.banner().includes('Player 1 wins'),'tap while waiting is a false start (round goes to the other player)');
  t.g.destroy(); t.host.remove();
  t=await setup(); await sleep(25);   // timer fired, frame pending: GO is not visible yet
  pd(t.S[0]);
  ok(t.phase()==='roundover'&&t.time(0).includes('False start')&&frames.length===0,'tap after the timer but before the GO frame is a false start and cancels the frame');
  flush(4990); ok(t.phase()==='roundover'&&t.banner().includes('false start'),'that cancelled frame never shows GO');
  t.g.destroy(); t.host.remove();

  // ---- destroy before GO
  t=await setup(); await sleep(25); t.g.destroy();
  ok(frames.length===0,'destroy cancels the pending GO frame');
  all.forEach(f=>f.cb(4990)); ok(t.phase()==='waiting'&&t.banner().includes('Wait'),'a stale frame callback after destroy does nothing');
  t.host.remove();
  t=await setup(); t.g.destroy(); await sleep(25);
  ok(frames.length===0,'destroy during the random wait: the wait timer never schedules a frame');
  t.host.remove();

  // ---- no stale callbacks into a later round
  t=await setup(); await sleep(25);
  const stale=all.slice();                // round 1's pending frame
  pd(t.S[0]);                             // false start ends round 1
  await sleep(60);                        // pause over -> next round
  ok(t.phase()==='ready','round 2 is at READY');
  stale.forEach(f=>f.cb(4990)); ok(t.phase()==='ready','stale frame from round 1 does not start GO in the ready phase');
  pd(t.S[0]); pd(t.S[1]);                 // round 2: both ready -> waiting
  ok(t.phase()==='waiting','round 2 is waiting');
  stale.forEach(f=>f.cb(4990)); ok(t.phase()==='waiting','stale frame from round 1 does not start GO while round 2 is waiting');
  await sleep(25); ok(frames.length===1,'round 2 schedules its own frame'); flush(5000);
  ok(t.phase()==='go','round 2 GO shows from its own frame');
  t.g.destroy(); t.host.remove();

  // ---- personal best rules
  const prof=[{id:'a',name:'A',avatar:'',playzone:{reactionBest:null}},{id:'b',name:'B',avatar:'',playzone:{reactionBest:null}}];
  const ctx={profiles:()=>prof,defaults:['a','b'],record:(p,k,v)=>{const first=p.playzone.reactionBest===null; if(first||v<p.playzone.reactionBest){p.playzone.reactionBest=v;return {isNew:true,first};} return {isNew:false,first:false};}};
  T=5000; t=await setup({ctx,minValid:80}); await toGo(t,4990); T=5300; pd(t.S[0],5050); pd(t.S[1],5140);
  ok(t.time(0).startsWith('60 ms')&&prof[0].playzone.reactionBest===null,'a time under the 80 ms minimum is shown but not recorded as a personal best');
  ok(prof[1].playzone.reactionBest===150,'a valid event-based time (150 ms) is recorded as a personal best');
  t.g.destroy(); t.host.remove();

  console.log(process.exitCode?'FAILED':'ALL PASSED');
})();
