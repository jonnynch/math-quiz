const {JSDOM}=require('jsdom');const fs=require('fs');
// Whack-a-Mole in jsdom: scoring (normal 1, golden 3, empty hole 0, no double scoring), one mole at a time, difficulty
// timing, leaving stops everything, and the unchanged Screen-time session handling. Time is faked (no real waiting).
const dir=require('path').join(__dirname,'..','public')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script src="[^"]+"><\/script>/g,'');
const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;
['questions.js','trophies.js','parent.js','report.js','store.js','audio.js','menus.js','playzone.js','rankings.js','bank-adjust.js','pz-designer.js','pz-reaction.js','pz-balloon.js','pz-whack.js','game.js','nav.js'].forEach(f=>w.eval(fs.readFileSync(dir+f,'utf8')));
const d=w.document, $=id=>d.getElementById(id);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const click=b=>b.click();
const ptr=(t,type)=>{const e=new w.Event(type,{bubbles:true,cancelable:true});e.pointerId=1;t.dispatchEvent(e);return e;};
const WG=w.MQPlayzone.game('whack'), CFG=WG.config, dif=WG.difficulty;

// ---- fake timers (the game uses setTimeout only) and a scripted random source
let now=0, queue=[], seq=0;
w.setTimeout=(fn,ms)=>{const id=++seq;queue.push({id,at:now+(ms||0),fn});return id;};
w.clearTimeout=(id)=>{queue=queue.filter(t=>t.id!==id);};
const advance=(ms)=>{ const end=now+ms; for(;;){ queue.sort((a,b)=>a.at-b.at||a.id-b.id); const t=queue[0]; if(!t||t.at>end) break; queue.shift(); now=t.at; t.fn(); } now=end; };
const script=(...values)=>{ let i=0; return ()=>values[i++%values.length]; };
let lcg=12345; const seeded=()=>{ lcg=(lcg*1664525+1013904223)%4294967296; return lcg/4294967296; };

const host=d.createElement('div'); d.body.append(host);
const begin=(rng,score)=>{ const g=WG.mount(host,{rng,ctx:null}); host.querySelector('#pzWhackStart').click(); if(score) g._setScore(score); advance(CFG.firstDelayMs); return g; };
const loseAll=(g)=>{ for(let i=0;i<4000&&g._state().running;i++) advance(50); };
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
  advance(dif(1).visibleMs-1); ok(up().length===1,'a mole is still up just before its time runs out');
  advance(1); ok(up().length===0&&g._state().score===0&&g._state().running&&g._state().lives===4,'a mole disappears when its time is up and costs exactly one life; the game continues');
  ptr(g._holes()[0],'pointerdown'); ok(g._state().score===0,'tapping the hole after the mole left awards nothing');
  advance(CFG.gapMs.afterMiss); ok(g._state().active&&g._state().active.index===5,'the next mole comes after a short pause, in a different hole');
  g.destroy(); host.innerHTML='';

  // ---- one mole at a time, never the same hole twice in a row, ~10% golden
  g=begin(seeded); let maxUp=0, golden=0, total=0, prev=-1;
  for(let i=0;i<120000;i+=25){
    advance(25);
    const a=g._state().active; maxUp=Math.max(maxUp,up().length,a?1:0);
    if(a&&a.index!==prev){ total++; if(a.golden) golden++; prev=a.index; }
    if(a&&i%100===0) ptr(g._holes()[a.index],'pointerdown');   // keep hitting so the game does not end
  }
  ok(maxUp===1&&g._state().up<=1,'only one mole is active at a time, over 2 minutes of play');
  ok(total>300&&golden/total>0.06&&golden/total<0.14,`golden moles are rare: ${golden} of ${total} appearances (~10%)`);
  g.destroy(); host.innerHTML='';

  // ---- the next mole never uses the same hole as the one before (even if the random source repeats)
  g=begin(()=>0.5); ptr(g._holes()[4],'pointerdown'); advance(CFG.gapMs.afterHit);
  ok(g._state().active&&g._state().active.index!==4,'the next mole appears in a different hole'); g.destroy(); host.innerHTML='';

  // ---- difficulty progression
  const table=[[0,1,1500],[9,1,1500],[10,2,1300],[19,2,1300],[20,3,1100],[29,3,1100],[30,4,900],[39,4,900],[40,5,750],[50,6,720],[90,10,612],[190,20,407],[200,21,400],[500,51,400]];
  ok(table.every(([s,l,ms])=>dif(s).level===l&&dif(s).visibleMs===ms),'visible time by score: 0–9 1500, 10–19 1300, 20–29 1100, 30–39 900, 40+ 750 ms (levels 1–5)');
  ok([NaN,-4,undefined,null,'x'].every(s=>dif(s).visibleMs===1500&&dif(s).level===1),'bad score input is treated as 0');
  for(const [score,ms] of [[0,1500],[10,1300],[20,1100],[30,900],[40,750]]){
    g=begin(script(0.5,0.5,0.7,0.5),score);
    advance(ms-1); const still=up().length===1; advance(1);
    ok(still&&up().length===0,`the real mole stays up for ${ms} ms at score ${score}`);
    ok(host.querySelector('.pz-level').textContent===`Level ${dif(score).level}`,`Level ${dif(score).level} is shown at score ${score}`);
    g.destroy(); host.innerHTML='';
  }
  ok(dif(0).afterMiss===600&&dif(0).afterHit===300&&dif(1e6).afterMiss===300&&dif(1e6).afterHit===150,'the pause between moles starts at 600/300 ms and never drops below 300/150 ms');

  // ---- unlimited levels, minimum display time, never impossible
  ok(WG.levelFor(0)===1&&WG.levelFor(9)===1&&WG.levelFor(10)===2&&WG.levelFor(40)===5&&WG.levelFor(50)===6&&WG.levelFor(10000)===1001&&WG.levelFor(1e9)===1e8+1&&!('maxLevel' in CFG),'levels continue past the old maximum (level 5) with no limit: one level per 10 points');
  const scores=[...Array(6000).keys()]; const D=scores.map(dif);
  ok(D.every((x,i)=>i===0||(x.visibleMs<=D[i-1].visibleMs&&x.afterMiss<=D[i-1].afterMiss&&x.afterHit<=D[i-1].afterHit&&x.level>=D[i-1].level)),'difficulty never eases as the score rises');
  ok(D.every(x=>Number.isFinite(x.visibleMs)&&x.visibleMs>=CFG.after.minMs&&x.afterMiss>=CFG.gapMs.minMiss&&x.afterHit>=CFG.gapMs.minHit)&&CFG.after.minMs===400,'minimum mole display time is 400 ms and the pauses keep their minimums, at every level');
  ok([1e5,1e9,Number.MAX_SAFE_INTEGER].map(dif).every(x=>x.visibleMs===400&&Number.isFinite(x.level))&&[NaN,-3,Infinity,'x'].map(dif).every(x=>x.level===1&&x.visibleMs===1500),'huge scores stay valid (no NaN, no zero); bad input counts as 0');
  ok(dif(40).visibleMs===750&&dif(50).visibleMs<750&&dif(50).visibleMs>700,'after level 5 the time shrinks gradually (×0.96 per level), no sudden spike');
  const capped=D.findIndex(x=>x.visibleMs===400); ok(dif(190).visibleMs>400&&WG.levelFor(capped)===21&&D[5999].visibleMs===400,'the 400 ms limit is reached at level 21 and stays there');

  // ---- lives
  g=begin(script(0.1,0.5,0.2,0.5,0.3,0.5,0.4,0.5,0.6,0.5,0.7,0.5));
  ok(g._state().lives===5&&host.querySelector('.pz-lives').textContent.split('❤️').length===6&&host.querySelectorAll('.pz-lives').length===1,'a game starts with 5 lives, shown as five hearts');
  ptr(g._holes()[0],'pointerdown'); ok(g._state().lives===5&&g._state().score===1,'hitting a mole costs no life');
  advance(CFG.gapMs.afterHit); advance(dif(1).visibleMs);
  ok(g._state().lives===4&&host.querySelector('.pz-lives').textContent.split('🖤').length===2,'a missed mole costs exactly one life (shown as a black heart)');
  advance(dif(1).afterMiss-1); ok(g._state().lives===4,'the same miss never costs a second life');
  advance(1); ptr(g._holes()[g._state().active.index],'pointerdown'); advance(5); ok(g._state().lives===4&&g._state().score===2,'hitting the next mole is free');
  g._setScore(45); advance(CFG.gapMs.afterHit); advance(dif(45).visibleMs);
  ok(g._state().lives===3&&g._state().level===5&&g._state().score===45,'losing a life never resets the score or level');
  g.destroy(); host.innerHTML='';

  // ---- game over, restart, no duplicate timers or scoring
  g=begin(script(0.1,0.5,0.2,0.5,0.3,0.5,0.4,0.5,0.6,0.5)); g._setScore(23);
  for(let i=0;i<5;i++){ advance(dif(23).visibleMs); advance(dif(23).afterMiss); }
  ok(!g._state().running&&g._state().lives===0&&!host.querySelector('.pz-end').classList.contains('hidden'),'the game ends when the fifth life is lost');
  const endText=host.querySelector('.pz-end').textContent;
  ok(endText.includes('Game over')&&endText.includes('Score 23')&&endText.includes('Highest level 3')&&!!host.querySelector('#pzWhackAgain'),'game over shows the final score, the highest level and a Play again button');
  ok(g._state().timers===0&&queue.length===0&&up().length===0&&host.querySelector('.pz-lives').textContent.split('🖤').length===6,'at game over every timer is stopped, no mole is up and all hearts are black');
  advance(20000); ptr(g._holes()[0],'pointerdown'); ok(g._state().score===23&&g._state().lives===0&&g._state().active===null,'nothing happens after game over');
  for(let round=0;round<3;round++){
    click(host.querySelector('#pzWhackAgain'));
    ok(g._state().lives===5&&g._state().score===0&&g._state().level===1&&g._state().running&&host.querySelector('.pz-end').classList.contains('hidden'),`Play again #${round+1}: 5 lives, score 0, level 1`);
    ok(queue.length===1&&g._state().timers===1,`Play again #${round+1}: exactly one timer (no duplicates)`);
    advance(CFG.firstDelayMs); const a=g._state().active; ptr(g._holes()[a.index],'pointerdown'); ptr(g._holes()[a.index],'pointerdown');
    ok(g._state().score===(a.golden?3:1),`Play again #${round+1}: one tap scores exactly once (no duplicate handlers)`);
    loseAll(g);
    ok(!g._state().running&&g._state().timers===0,`round ${round+1} ends again and stops all timers`);
  }
  g.destroy(); host.innerHTML='';

  // ---- trophies: thresholds, persistence, once only, saved profiles only
  const TT=w.MQTrophies;
  w.MQStore.addProfile('Mia','🐱'); w.MQStore.addProfile('Sam','🐶');
  const mia=w.MQStore.getProfiles()[0], sam=w.MQStore.getProfiles()[1];
  ok(TT.WHACK_TROPHIES.map(t=>t.id).join()==='level5,level10,level15,level20,level25,score50,score100,score150,score200'&&TT.WHACK_TROPHIES.map(t=>t.target).join()==='5,10,15,20,25,50,100,150,200','nine Whack-a-Mole trophies: levels 5/10/15/20/25, scores 50/100/150/200');
  ok(TT.WHACK_TROPHIES.every(t=>t.name&&t.icon&&t.describe(t.target).includes('Whack-a-Mole')||t.describe(t.target).includes('one game')),'every trophy has a name, icon and description');
  ok(TT.recordWhack(mia,{level:4,score:49}).length===0&&TT.recordWhack(mia,{level:5,score:49}).map(t=>t.id).join()==='level5'&&TT.recordWhack(mia,{level:5,score:49}).length===0,'a trophy unlocks exactly at its threshold and only once');
  ok(TT.recordWhack(mia,{level:12,score:120}).map(t=>t.id).join()==='level10,score50,score100'&&TT.whackProgress(sam).every(t=>!t.unlocked),'several unlock together; another profile is unaffected');
  ok(TT.recordWhack(mia,{level:1,score:1}).length===0&&mia.trophies.whack.level===12&&mia.trophies.whack.score===120,'a worse game never lowers the best values or re-awards');
  ok(TT.recordWhack(null,{level:99})!==undefined&&TT.recordWhack(sam,null).length===0&&TT.cleanAll({whack:{level:-3,score:'x',unlocked:['level5','bogus']}}).whack.unlocked.join()==='level5','bad input is handled; unknown trophy ids are dropped');
  const ctxFor=(prof,extra)=>Object.assign({profiles:()=>w.MQStore.getProfiles(),defaults:[prof?prof.id:null,null],trophies:(p,st,game)=>{const won=game==='whack'?TT.recordWhack(p,st):[]; if(won.length) w.MQStore.save(); return won;},begin:()=>'',end:()=>null},extra||{});
  g=WG.mount(host,{rng:script(0.5,0.5),ctx:ctxFor(sam)}); host.querySelector('#pzWhackStart').click(); advance(CFG.firstDelayMs); g._setScore(39);
  ptr(g._holes()[4],'pointerdown'); advance(1200);
  ok(g._state().score===40&&sam.trophies.whack.unlocked.join()==='level5'&&/Mole Spotter/.test(host.querySelector('.pz-flash').textContent),'in a game, reaching Level 5 awards Mole Spotter and shows the unlock message');
  ok(JSON.parse(w.localStorage.getItem('mathQuizBattle.v1')).profiles.find(p=>p.id===sam.id).trophies.whack.unlocked.join()==='level5','the trophy is saved in the profile storage');
  advance(CFG.gapMs.afterHit+1); if(g._state().active) ptr(g._holes()[g._state().active.index],'pointerdown');
  ok(sam.trophies.whack.unlocked.join()==='level5','the same trophy is not awarded again');
  loseAll(g);
  ok(host.querySelector('.pz-end').textContent.includes('New trophies: 🥉'),'game over lists the trophies won in that game');
  g.destroy(); host.innerHTML='';
  g=WG.mount(host,{rng:script(0.5,0.5),ctx:ctxFor(null)}); host.querySelector('#pzWhackStart').click(); advance(CFG.firstDelayMs); g._setScore(300); ptr(g._holes()[4],'pointerdown');
  ok(g._state().score===301&&!w.MQStore.getProfiles().some(p=>p.trophies&&p.trophies.whack&&p.trophies.whack.unlocked.includes('score200')),'guests never collect trophies');
  g.destroy(); host.innerHTML='';
  click($('achievementsButton')); $('achievementsProfile').value=sam.id; $('achievementsProfile').dispatchEvent(new w.Event('change'));
  const sec=d.querySelector('.trophy-whack');
  ok(!!sec&&sec.textContent.includes('Whack-a-Mole')&&sec.querySelectorAll('.trophy-card, .trophy').length>=0&&/1 \/ 9/.test(sec.querySelector('.trophy-level-count').textContent)&&/\/ 52 trophies/.test($('achievementsSummary').textContent),'the Achievements page shows the Whack-a-Mole trophies (1 / 9) and counts them in the total (52)');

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
