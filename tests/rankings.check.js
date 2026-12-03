const {JSDOM}=require('jsdom');const fs=require('fs');
// Playzone Ranking: three boards built from the personal bests kept on the saved profiles (jsdom, real page + scripts).
const dir=require('path').join(__dirname,'..','public')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script src="[^"]+"><\/script>/g,'');
const SCRIPTS=['questions.js','trophies.js','parent.js','report.js','store.js','audio.js','menus.js','playzone.js','rankings.js','bank-adjust.js','pz-designer.js','pz-reaction.js','pz-balloon.js','pz-whack.js','game.js','nav.js'];
const ok=(cond,msg)=>{console.log((cond?'PASS ':'FAIL ')+msg); if(!cond) process.exitCode=1;};
const KEY='mathQuizBattle.v1';
function boot(saved){   // a fresh page ("application restart"), optionally with the previous page's saved data
  const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window; if(saved) w.localStorage.setItem(KEY,saved);
  SCRIPTS.forEach(f=>w.eval(fs.readFileSync(dir+f,'utf8')));
  return w;
}
const rows=(w)=>[...w.document.querySelectorAll('#pzRankList .pz-rank-row')];
const text=(r)=>r.textContent.replace(/\s+/g,' ').trim();

(()=>{
  let w=boot(); const d=w.document, $=id=>d.getElementById(id), S=w.MQStore, R=w.MQRankings, T=w.MQTrophies;
  ok(R.BOARDS.map(b=>b.id).join()==='balloon,whack,reaction','three boards: Balloon Pop, Whack-a-Mole, Reaction Battle (a new game is one more BOARDS entry)');

  // ---- empty state
  $('playzoneButton').click(); $('pzRankButton').click();
  ok(!$('pzRankView').classList.contains('hidden')&&$('pzMenuView').classList.contains('hidden'),'the Ranking button opens the ranking inside Playzone');
  ok(rows(w).length===0&&!$('pzRankEmpty').classList.contains('hidden')&&/No records yet/.test($('pzRankEmpty').textContent),'a friendly empty state shows when there are no profiles or records');
  const mia=S.addProfile('Mia','🐱').profile, sam=S.addProfile('Sam','🐶').profile, zoe=S.addProfile('Zoe','🦊').profile;
  $('pzRankBack').click(); $('pzRankButton').click();
  ok(rows(w).length===0&&!$('pzRankEmpty').classList.contains('hidden'),'profiles without any result are not listed (no invented records)');

  // ---- balloon: highest score, personal best only
  S.recordPlayzone(mia,'balloon',40); S.recordPlayzone(sam,'balloon',90); S.recordPlayzone(zoe,'balloon',65);
  ok(R.standings(S.getProfiles(),'balloon').map(r=>`${r.name}:${r.value}`).join()==='Sam:90,Zoe:65,Mia:40','Balloon Pop ranks the highest score first');
  S.recordPlayzone(sam,'balloon',50);
  ok(S.getProfiles()[1].playzone.balloonBest===90&&R.standings(S.getProfiles(),'balloon')[0].value===90,'a worse result does not overwrite the personal best');
  S.recordPlayzone(mia,'balloon',100);
  ok(R.standings(S.getProfiles(),'balloon').map(r=>r.name).join()==='Mia,Sam,Zoe'&&R.standings(S.getProfiles(),'balloon')[0].value===100,'a new personal best replaces the old record and changes the order');

  // ---- whack: highest score in one game (kept by the existing trophy bookkeeping, same call the game makes)
  T.recordWhack(mia,{level:3,score:30}); T.recordWhack(sam,{level:6,score:55}); T.recordWhack(mia,{level:2,score:10});
  ok(R.standings(S.getProfiles(),'whack').map(r=>`${r.name}:${r.value}`).join()==='Sam:55,Mia:30','Whack-a-Mole ranks the highest single-game score; a worse game keeps the best (Mia 30)');

  // ---- reaction: fastest time, lower is better, only valid results
  S.recordPlayzone(mia,'reaction',350); S.recordPlayzone(sam,'reaction',280); S.recordPlayzone(zoe,'reaction',410);
  ok(R.standings(S.getProfiles(),'reaction').map(r=>`${r.name}:${r.value}`).join()==='Sam:280,Mia:350,Zoe:410','Reaction Battle ranks the lowest time first');
  S.recordPlayzone(zoe,'reaction',500); S.recordPlayzone(zoe,'reaction',0); S.recordPlayzone(zoe,'reaction',NaN); S.recordPlayzone(zoe,'reaction',99999);
  ok(S.getProfiles()[2].playzone.reactionBest===410,'a slower or invalid reaction time never replaces the record');
  S.recordPlayzone(zoe,'reaction',200);
  ok(R.standings(S.getProfiles(),'reaction')[0].name==='Zoe'&&R.standings(S.getProfiles(),'reaction')[0].value===200,'a faster time replaces the old record and takes first place');

  // ---- association with profiles
  ok(S.getProfiles().every(p=>R.standings(S.getProfiles(),'balloon').filter(r=>r.id===p.id).every(r=>r.name===p.name&&r.value===p.playzone.balloonBest)),'every row carries its own profile id, name and best result');
  ok(S.getProfiles()[1].playzone.balloonBest===90&&S.getProfiles()[0].playzone.balloonBest===100,'recording for one profile never changes another profile');

  // ---- ties: same value shares a rank, then name order; stable
  const a=S.addProfile('Abe','🐯').profile; S.recordPlayzone(a,'balloon',65);
  const t1=R.standings(S.getProfiles(),'balloon');
  ok(t1.map(r=>`${r.rank}:${r.name}`).join()==='1:Mia,2:Sam,3:Abe,3:Zoe','ties share a rank (1, 2, 3, 3) and are ordered by name');
  ok(R.standings(S.getProfiles().slice().reverse(),'balloon').map(r=>`${r.rank}:${r.name}`).join()===t1.map(r=>`${r.rank}:${r.name}`).join(),'tie order does not depend on the order of the profiles');
  const tied=[{id:'b',name:'Same',playzone:{reactionBest:300}},{id:'a',name:'Same',playzone:{reactionBest:300}}];
  ok(R.standings(tied,'reaction').map(r=>r.id).join()==='a,b','equal names and results fall back to the profile id');
  ok(R.standings(S.getProfiles(),'nope').length===0,'an unknown board is empty');

  // ---- screen
  $('pzRankBack').click(); $('pzProfile').value=sam.id; $('pzProfile').dispatchEvent(new w.Event('change')); $('pzRankButton').click();
  let r=rows(w);
  ok(r.length===4&&text(r[0]).includes('Mia')&&text(r[0]).includes('100')&&text(r[1]).includes('Sam')&&text(r[1]).includes('90'),'the Balloon Pop board lists rank, name and score in order');
  ok(r[0].classList.contains('top-1')&&r[1].classList.contains('top-2')&&r[2].classList.contains('top-3')&&r[2].textContent.includes('🥉')&&r[3].classList.contains('top-3')===true&&!r[3].classList.contains('top-2'),'the first three ranks are styled (tied third place included)');
  ok(r.filter(x=>x.classList.contains('me')).length===1&&r[1].classList.contains('me')&&/\(you\)/.test(r[1].textContent),'the current Playzone player (Sam) is highlighted exactly once');
  d.querySelector('#pzRankTabs [data-board="reaction"]').click(); r=rows(w);
  ok(/Reaction Battle/.test($('pzRankMetric').textContent)&&text(r[0]).includes('Zoe')&&text(r[0]).includes('200 ms')&&text(r[1]).includes('Sam')&&text(r[1]).includes('280 ms'),'switching to Reaction Battle shows the fastest times in ms');
  d.querySelector('#pzRankTabs [data-board="whack"]').click(); r=rows(w);
  ok(r.length===2&&text(r[0]).includes('Sam')&&text(r[0]).includes('55'),'switching to Whack-a-Mole shows its own scores');
  ok(d.querySelectorAll('#pzRankTabs button').length===3&&d.querySelector('#pzRankTabs [aria-pressed="true"]').dataset.board==='whack','three tabs switch the board; the chosen one is marked');
  const evil=S.addProfile('<b>x</b>','🐸').profile; S.recordPlayzone(evil,'balloon',1); $('pzRankButton').click&&d.querySelector('#pzRankTabs [data-board="balloon"]').click();
  ok(!$('pzRankList').querySelector('b')&&$('pzRankList').textContent.includes('<b>x</b>'),'player names are shown as text only');

  // ---- leaving the ranking
  $('pzRankBack').click();
  ok($('pzRankView').classList.contains('hidden')&&!$('pzMenuView').classList.contains('hidden')&&d.querySelectorAll('#pzGames .pz-card').length>=3,'Back returns to the game list');
  $('pzRankButton').click(); $('quizNavButton').click();
  ok($('pzRankView').classList.contains('hidden')&&!$('setupPanel').classList.contains('hidden'),'leaving Playzone from the ranking goes to Quiz and closes the ranking');
  $('playzoneButton').click();
  ok(!$('pzMenuView').classList.contains('hidden')&&$('pzRankView').classList.contains('hidden'),'opening Playzone again starts at the game list');

  // ---- persistence across restart; shared by every profile; history not reset by new sessions
  const saved=w.localStorage.getItem(KEY);
  const w2=boot(saved);
  const R2=w2.MQRankings, S2=w2.MQStore;
  ok(R2.standings(S2.getProfiles(),'balloon').map(x=>`${x.name}:${x.value}`).join()===R.standings(S.getProfiles(),'balloon').map(x=>`${x.name}:${x.value}`).join()&&R2.standings(S2.getProfiles(),'reaction')[0].value===200&&R2.standings(S2.getProfiles(),'whack')[0].value===55,'all three rankings are the same after an application restart');
  w2.document.getElementById('playzoneButton').click(); w2.document.getElementById('pzRankButton').click();
  ok(w2.document.querySelectorAll('#pzRankList .pz-rank-row').length===5,'after restart the ranking screen shows every profile with a record (shared, not per player)');
  S2.startPlay(S2.getProfiles()[0],'balloon',1000);
  ok(R2.standings(S2.getProfiles(),'balloon').length===5&&S2.getProfiles()[0].playzone.balloonBest===100,'starting a new game session does not reset the records');
  // damaged saved values never break the board
  const bad=JSON.parse(saved); bad.profiles[0].playzone.balloonBest='x'; bad.profiles[1].playzone.reactionBest=-5; bad.profiles[2].trophies.whack={score:'many'};
  const w3=boot(JSON.stringify(bad));
  ok(w3.MQRankings.standings(w3.MQStore.getProfiles(),'balloon').every(x=>Number.isFinite(x.value)&&x.value>0)&&w3.MQRankings.standings(w3.MQStore.getProfiles(),'reaction').every(x=>x.value>0),'damaged saved records are ignored safely');
})();
