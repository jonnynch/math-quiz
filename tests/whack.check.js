const {JSDOM}=require('jsdom');const fs=require('fs');
// Whack-a-Mole in jsdom: scoring (normal 1, golden 3, empty hole 0, no double scoring), one mole at a time, difficulty
// timing, leaving stops everything, and the unchanged Screen-time session handling. Time is faked (no real waiting).
const dir=require('path').join(__dirname,'..','public')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script src="[^"]+"><\/script>/g,'');
const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;
['questions.js','trophies.js','parent.js','report.js','store.js','audio.js','menus.js','playzone.js','bank-adjust.js','pz-designer.js','pz-reaction.js','pz-balloon.js','pz-whack.js','game.js'].forEach(f=>w.eval(fs.readFileSync(dir+f,'utf8')));
const d=w.document, $=id=>d.getElementById(id);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const click=b=>b.click();
const ptr=(t,type)=>{const e=new w.Event(type,{bubbles:true,cancelable:true});e.pointerId=1;t.dispatchEvent(e);return e;};
const WG=w.MQPlayzone.game('whack'), CFG=WG.config;

// ---- fake timers (the game uses setTimeout only) and a scripted random source
let now=0, queue=[], seq=0;
w.setTimeout=(fn,ms)=>{const id=++seq;queue.push({id,at:now+(ms||0),fn});return id;};
w.clearTimeout=(id)=>{queue=queue.filter(t=>t.id!==id);};
const advance=(ms)=>{ const end=now+ms; for(;;){ queue.sort((a,b)=>a.at-b.at||a.id-b.id); const t=queue[0]; if(!t||t.at>end) break; queue.shift(); now=t.at; t.fn(); } now=end; };
const script=(...values)=>{ let i=0; return ()=>values[i++%values.length]; };
let lcg=12345; const seeded=()=>{ lcg=(lcg*1664525+1013904223)%4294967296; return lcg/4294967296; };

const host=d.createElement('div'); d.body.append(host);
const begin=(rng,score)=>{ const g=WG.mount(host,{rng,ctx:null}); host.querySelector('#pzWhackStart').click(); if(score) g._setScore(score); advance(CFG.firstDelayMs); return g; };
const up=()=>[...host.querySelectorAll('.pz-hole.up')];

(async()=>{
  // ---- layout and settings
  let g=WG.mount(host,{rng:script(0.5,0.5),ctx:null});
  ok(host.querySelectorAll('.pz-hole').length===9&&host.querySelector('.pz-whack-board'),'a 3×3 grid of nine holes is drawn');
  ok(up().length===0&&g._state().active===null&&!g._state().running,'before starting, all holes are empty and nothing is running');
  ok(CFG.goldenChance===0.1&&CFG.points.normal===1&&CFG.points.golden===3&&CFG.holes===9,'settings: 10% golden, 1 and 3 points, nine holes');
  ptr(g._holes()[4],'pointerdown'); ok(g._state().score===0||g._state().active===null,'tapping before Start does nothing');
  g.destroy(); host.innerHTML='';

  // ---- normal mole: exactly one point, then the next mole follows
  g=begin(script(0.5,0.5));                       // hole 4, normal
  ok(g._state().active&&g._state().active.index===4&&!g._state().active.golden&&up().length===1&&!up()[0].classList.contains('golden'),'a normal mole appears in one hole');
  ptr(g._holes()[4],'pointerdown');
  ok(host.querySelector('.pz-score').textContent==='⭐ 1','a normal mole awards exactly 1 point');
  ok(/\+1/.test(host.querySelector('.pz-plus').textContent)&&g._holes()[4].classList.contains('hit'),'a floating +1 and a hit animation give immediate feedback');
  ok(g._state().active===null&&up().length===0,'the hit mole goes away at once');
  advance(CFG.gapMs.afterHit); ok(g._state().active!==null,'after a hit the next mole comes after a short pause');
  g.destroy(); host.innerHTML='';

  // ---- golden mole: exactly three points
  g=begin(script(0.25,0.05));                     // hole 2, golden
  ok(g._state().active.golden&&up()[0].classList.contains('golden'),'a golden mole looks different (golden class, star)');
  ptr(g._holes()[2],'pointerdown');
  ok(host.querySelector('.pz-score').textContent==='⭐ 3'&&/\+3/.test(host.querySelector('.pz-plus').textContent),'a golden mole awards exactly 3 points, with a +3 indicator');
  g.destroy(); host.innerHTML='';

  // ---- empty holes and double scoring
  g=begin(script(0.5,0.5));                       // hole 4
  [0,1,2,3,5,6,7,8].forEach(i=>ptr(g._holes()[i],'pointerdown'));
  ok(g._state().score===0&&g._state().active!==null,'tapping empty holes awards no points and does not remove the mole');
  ptr(g._holes()[4],'pointerdown'); ptr(g._holes()[4],'pointerdown'); ptr(g._holes()[4],'pointerdown');
  ok(g._state().score===1,'a mole cannot be scored twice (rapid repeated taps)');
  g._holes()[4].dispatchEvent(new w.MouseEvent('click',{bubbles:true,detail:1}));
  ok(g._state().score===1,'a mouse/touch click after the pointer event is not counted again');
  advance(CFG.gapMs.afterHit); const idx=g._state().active.index;
  g._holes()[idx].click(); ok(g._state().score===2,'a keyboard activation (click with no pointer) scores');
  g.destroy(); host.innerHTML='';

  // ---- timeout: a missed mole disappears, costs nothing, and the next one follows
  g=begin(script(0.1,0.5,0.6,0.5));               // hole 0 then hole 5
  advance(CFG.tiers[0].visibleMs-1); ok(up().length===1,'a mole is still up just before its time runs out');
  advance(1); ok(up().length===0&&g._state().score===0&&g._state().running,'a mole disappears when its time is up; no penalty, game continues');
  ptr(g._holes()[0],'pointerdown'); ok(g._state().score===0,'tapping the hole after the mole left awards nothing');
  advance(CFG.gapMs.afterMiss); ok(g._state().active&&g._state().active.index===5,'the next mole comes after a short pause, in a different hole');
  g.destroy(); host.innerHTML='';

  // ---- one mole at a time, never the same hole twice in a row, ~10% golden
  g=begin(seeded); let maxUp=0, golden=0, total=0, prev=-1;
  for(let i=0;i<120000;i+=25){
    advance(25);
    const a=g._state().active; maxUp=Math.max(maxUp,up().length,a?1:0);
    if(a&&a.index!==prev){ total++; if(a.golden) golden++; prev=a.index; }
    if(a&&Math.floor(i/25)%7===0) ptr(g._holes()[a.index],'pointerdown');   // sometimes hit, sometimes let it time out
  }
  ok(maxUp===1&&g._state().up<=1,'only one mole is active at a time, over 2 minutes of play');
  ok(total>300&&golden/total>0.06&&golden/total<0.14,`golden moles are rare: ${golden} of ${total} appearances (~10%)`);
  g.destroy(); host.innerHTML='';

  // ---- the next mole never uses the same hole as the one before (even if the random source repeats)
  g=begin(()=>0.5); ptr(g._holes()[4],'pointerdown'); advance(CFG.gapMs.afterHit);
  ok(g._state().active&&g._state().active.index!==4,'the next mole appears in a different hole'); g.destroy(); host.innerHTML='';

  // ---- difficulty progression
  const dif=WG.difficulty;
  const table=[[0,1,1500],[9,1,1500],[10,2,1300],[19,2,1300],[20,3,1100],[29,3,1100],[30,4,900],[39,4,900],[40,5,750],[500,5,750]];
  ok(table.every(([s,l,ms])=>dif(s).level===l&&dif(s).visibleMs===ms),'visible time by score: 0–9 1500, 10–19 1300, 20–29 1100, 30–39 900, 40+ 750 ms (levels 1–5)');
  ok([NaN,-4,undefined,null,'x'].every(s=>dif(s).visibleMs===1500&&dif(s).level===1),'bad score input is treated as 0');
  for(const [score,ms] of [[0,1500],[10,1300],[20,1100],[30,900],[40,750]]){
    g=begin(script(0.5,0.5,0.7,0.5),score);
    advance(ms-1); const still=up().length===1; advance(1);
    ok(still&&up().length===0,`the real mole stays up for ${ms} ms at score ${score}`);
    ok(host.querySelector('.pz-level').textContent===`Level ${dif(score).level}`,`Level ${dif(score).level} is shown at score ${score}`);
    g.destroy(); host.innerHTML='';
  }
  ok(CFG.gapMs.afterMiss>=300&&CFG.gapMs.afterHit>=150,'there is a short pause between moles');

  // ---- leaving: destroy stops everything
  g=begin(script(0.5,0.5)); const hole4=g._holes()[4];
  g.destroy();
  ok(g._state().timers===0&&!g._state().running&&queue.length===0,'leaving clears every timer');
  ptr(hole4,'pointerdown'); advance(10000);
  ok(g._state().score===0&&up().length===0&&g._state().active===null,'after leaving, no mole appears and nothing can score');
  host.innerHTML='';

  // ---- Screen-time usage tracking through the real Playzone flow (unchanged)
  w.MQStore.addProfile('Kid','🦊');
  const profile=w.MQStore.getProfiles()[0];
  const card=id=>d.querySelector(`#pzGames .pz-card[data-game="${id}"]`);
  const hidden=id=>$(id).classList.contains('hidden');
  let T=1000; w.performance.now=()=>T;
  const elapse=(sec)=>{ let left=sec*1000; while(left>0){ const s=Math.min(5000,left); T+=s; left-=s; w.dispatchEvent(new w.Event('pagehide')); } };
  click($('playzoneButton'));
  ok(w.MQPlayzone.games().join()==='designer,reaction,balloon,whack'&&!!card('whack')&&card('whack').textContent.includes('Whack-a-Mole')&&card('whack').textContent.includes('Pay as you play'),'Whack-a-Mole is on the Playzone menu as the fourth game');
  click(card('whack')); ok($('pzPlay').disabled&&$('pzConfirm').textContent.includes('above 0 minutes'),'balance 0: Play is disabled with the usual message');
  click($('pzCancel'));
  profile.rewards.earned+=5; w.MQStore.save(); w.MQPlayzone.open();
  const R0=profile.rewards.redeemed;
  click(card('whack')); click($('pzPlay'));
  ok(!hidden('pzStageView')&&profile.rewards.redeemed===R0&&!profile.playzone.session&&!!$('pzWhackStart'),'Play opens the game; nothing is charged and no session runs until Start');
  click($('pzWhackStart'));
  const inst=w.MQPlayzone.current();
  ok(!!profile.playzone.session&&profile.playzone.session.game==='whack'&&inst._state().running,'Start begins the usual Playzone usage session');
  advance(CFG.firstDelayMs); const a=inst._state().active; ptr(inst._holes()[a.index],'pointerdown');
  ok(inst._state().score>=1,'playing through the real flow scores');
  elapse(30); click($('pzLeave'));
  ok(hidden('pzStageView')&&profile.rewards.redeemed===R0+1&&!profile.playzone.session&&queue.length===0,'leaving ends the session, charges 30 s as 1 min and clears all timers');
  ptr(inst._holes()[0],'pointerdown'); advance(5000); ok(inst._state().score>=0&&inst._state().active===null,'the left game stays stopped');
  // a game that cannot start (balance used up) shows the shell message and starts nothing
  profile.rewards.redeemed=profile.rewards.earned; w.MQStore.save(); w.MQPlayzone.open();
  const stage=WG.mount(host,{ctx:{profiles:()=>[],defaults:[null,null],begin:()=>'Bank is 0.'}});
  host.querySelector('#pzWhackStart').click(); advance(5000);
  ok(!stage._state().running&&host.querySelector('.pz-block-note').textContent==='Bank is 0.'&&up().length===0,'a refused session start keeps the game stopped and shows why');
  stage.destroy();
})();
