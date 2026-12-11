const {JSDOM}=require('jsdom');const fs=require('fs');
// End-to-end UI flow in jsdom: topics, profiles, settings, streaks, stickers, personal bests, saving.
const dir=require('path').join(__dirname,'..','public')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script src="[^"]+"><\/script>/g,'');
const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;
['questions.js','trophies.js','learning.js','parent.js','report.js','store.js','audio.js','menus.js','game.js'].forEach(f=>w.eval(fs.readFileSync(dir+f,'utf8')));
const d=w.document;
const $=id=>d.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const tap=b=>b.dispatchEvent(new w.Event('pointerdown',{bubbles:true,cancelable:true}));
const click=b=>b.click();
const change=(sel,val)=>{sel.value=val;sel.dispatchEvent(new w.Event('change',{bubbles:true}));};
const ok=(cond,msg)=>{console.log((cond?'PASS ':'FAIL ')+msg); if(!cond) process.exitCode=1;};
const btns=(i=0)=>[...d.querySelectorAll('.question-board')[i].querySelectorAll('.answer-button')];
const solve=(i=0)=>{ // answers tables questions
  const t=d.querySelectorAll('.question-board')[i].querySelector('.question-text').textContent;
  let m;
  if(m=t.match(/^(\d+) ([+−×÷]) (\d+) = \?$/)) return String({'+':+m[1]+ +m[3],'−':+m[1]- +m[3],'×':+m[1]*+m[3],'÷':+m[1]/+m[3]}[m[2]]);
  if(m=t.match(/^\? × (\d+) = (\d+)$/)) return String(+m[2]/+m[1]);
  if(m=t.match(/^(\d+) ÷ \? = (\d+)$/)) return String(+m[1]/+m[2]);
  if(m=t.match(/^(\d+) × \? = (\d+)$/)) return String(+m[2]/+m[1]);
  throw new Error('cannot solve '+t);
};
const answerBtn=(i=0)=>{const a=solve(i);return btns(i).find(b=>{const txt=b.textContent.replace(/^[A-E]\. /,'');return txt===a||txt.startsWith(a+' ');});};
const wrongBtn=(i=0)=>btns(i).find(b=>b!==answerBtn(i));
const store=()=>JSON.parse(w.localStorage.getItem('mathQuizBattle.v1')||'{}');
// Parent verification: solve the shown question through the public API (the answer is never exposed).
const {solveParent}=require('./parent-solver');
const unlockParent=()=>w.MQParent.submit(solveParent(w.MQParent.current().text));

(async()=>{
  // ---- topics only for grades
  const topicIds=s=>[...$(s).options].map(o=>o.value);
  ok(!$('topicRow1').classList.contains('hidden'),'topic row visible for default Grade 3');
  ok(topicIds('topic1')[0]==='all'&&$('topic1').options[0].textContent==='Mixed All Questions','Mixed All Questions is the first topic option');
  ok($('topic1').value==='all'&&$('topic2').value==='all','Mixed All Questions is selected by default for both players');
  ok(topicIds('topic1').join()==='all,mixed,add,sub,mul,div,tables,numbers,patterns,data,fractions,money,clock,shapes','Grade 3 offers its documented topics, including Mixed All Questions and no Comparing numbers');
  change($('difficulty1'),'grade1');
  ok(topicIds('topic1').join()==='all,mixed,add,sub,numbers,fractions,money,clock,shapes','Grade 1 excludes multiplication, division, times tables and comparing');
  change($('difficulty1'),'grade5');
  ok(topicIds('topic1').join()==='all,mixed,add,sub,mul,div,numbers,decimals,percentages,ratio,probability,fractions,shapes','Grade 5 offers its documented arithmetic, number and higher-grade topics');
  change($('difficulty1'),'grade3'); change($('topic1'),'tables'); change($('difficulty1'),'grade5');
  ok($('topic1').value==='all','a topic the new level does not offer falls back to Mixed All Questions');
  change($('topic1'),'mixed'); change($('difficulty1'),'grade6');
  ok($('topic1').value==='mixed','an explicitly chosen topic is kept when the new level still offers it');
  change($('topic1'),'all');
  for(const lv of ['toddler','age4','age5','age6']){ change($('difficulty1'),lv); ok($('topicRow1').classList.contains('hidden'),`no topic row for ${lv}`); }
  change($('difficulty1'),'grade3');

  // ---- settings
  click($('settingsButton')); ok(!$('settingsModal').classList.contains('hidden'),'settings window opens');
  click(d.querySelector('[data-setting=palette][data-value=cb]')); click(d.querySelector('[data-setting=text][data-value=large]'));
  ok(d.documentElement.dataset.palette==='cb'&&d.documentElement.dataset.text==='large','palette and text size applied to the page');
  ok(store().settings.palette==='cb'&&store().settings.text==='large','settings saved');
  click($('settingsClose')); ok($('settingsModal').classList.contains('hidden'),'settings window closes');
  d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));

  // ---- profiles
  click($('profilesButton')); ok(!$('profilesModal').classList.contains('hidden'),'profiles window opens');
  $('profileName').value='   '; click($('addProfileButton')); ok($('profileMessage').textContent.includes('name'),'empty name rejected');
  $('profileName').value='<b>Mia</b>'; click($('addProfileButton'));
  ok(store().profiles.length===1&&store().profiles[0].name==='<b>Mia</b>'.slice(0,14),'profile saved (name kept as plain text)');
  ok(!d.querySelector('#profileList b'),'profile names are shown as text, not HTML');
  $('profileName').value='Leo'; click(d.querySelectorAll('.avatar-button')[3]); click($('addProfileButton'));
  ok(store().profiles.length===2,'second profile added');
  $('profileName').value='leo'; click($('addProfileButton')); ok($('profileMessage').textContent.includes('already'),'duplicate name rejected');
  ok($('profile1').value===store().profiles[0].id,'new profile auto-selected for Player 1');
  click($('profilesClose'));

  // ---- play solo as first profile: Grade 2 times tables
  change($('difficulty1'),'grade2'); change($('topic1'),'tables');
  click($('startButton')); await sleep(80);
  const mia=()=>store().profiles[0];
  ok(d.querySelector('.score-name').textContent.includes('<b>Mia'),'scoreboard shows the profile name');
  ok(d.querySelector('.score-detail').textContent==='Grade 2 · Times tables','scoreboard shows level and topic');
  ok(d.body.classList.contains('playing'),'playing class set');
  tap(answerBtn()); await sleep(900);
  ok(!d.querySelector('.streak-badge'),'no streak badge after 1 correct');
  tap(answerBtn()); ok(!!d.querySelector('.streak-badge')&&d.querySelector('.streak-badge').textContent.includes('2'),'streak badge appears at 2 in a row'); await sleep(900);
  tap(answerBtn());
  const fb=$('roundFeedback').textContent;
  ok(fb.includes('3 in a row')&&fb.includes('New sticker'),'3 in a row shows streak message and a new sticker: '+fb);
  ok(d.querySelectorAll('.confetto').length>=50,'confetti launched ('+d.querySelectorAll('.confetto').length+' pieces)');
  ok(store().profiles[0].stickers.length===1,'sticker saved to the profile immediately');
  await sleep(900);
  tap(wrongBtn()); ok(!d.querySelector('.streak-badge'),'wrong answer resets the streak');
  tap(answerBtn()); await sleep(900);
  click($('stopButton'));
  const st=mia();
  ok(st.totals.games===1&&st.totals.correct===4&&st.totals.taps===5&&st.totals.correctTaps===4&&st.totals.bestStreak===3,'profile totals saved: '+JSON.stringify(st.totals));
  ok(st.trophies.grade2&&st.trophies.grade2.completed===4&&st.trophies.grade2.correct===3&&st.trophies.grade2.streak===0&&st.trophies.grade2.best===3,'trophy progress: 4 completed, 3 correct first tries (the retried question is completed but not correct): '+JSON.stringify(st.trophies.grade2));
  ok(st.learning.answers.length===4&&st.learning.answers.every(a=>a.g===2&&a.c==='tables')&&st.learning.answers.filter(a=>a.f===1).length===3&&st.learning.answers.filter(a=>a.f===0&&a.ok===1).length===1,'learning records: 4 questions, 3 right first time, 1 wrong first answer solved on a retry: '+JSON.stringify(st.learning.answers));
  ok(st.history.length===1&&st.history[0].level==='grade2'&&st.history[0].topic==='tables'&&st.history[0].mode==='solo','game added to history');
  ok(Number.isInteger(st.history[0].played)&&st.history[0].played>=1,'game history records the seconds actually played');
  ok(st.lastSetup.difficulty==='grade2'&&st.lastSetup.topic==='tables','last level and topic remembered');
  const card=$('finalScores').textContent;
  ok(card.includes('⭐')&&card.includes('Best streak')&&card.includes('🔥 3')&&card.includes('New stickers'),'result card shows stars, best streak and new stickers');
  ok(d.querySelector('.star-rating').textContent==='⭐⭐☆','4 of 5 answers correct = 80% → 2 stars');

  // ---- lastSetup restored when the profile is chosen again
  click($('changeSetupButton'));
  change($('profile1'),''); change($('difficulty1'),'age5');
  change($('profile1'),mia().id);
  ok($('difficulty1').value==='grade2'&&$('topic1').value==='tables','choosing the profile restores Grade 2 · Times tables');

  // ---- an old saved Comparing-numbers selection (Grade 1-4) loads safely and falls back to Mixed All Questions
  w.MQStore.getProfile(mia().id).lastSetup={difficulty:'grade3',topic:'compare'};
  change($('profile1'),''); change($('profile1'),mia().id);
  ok($('difficulty1').value==='grade3'&&$('topic1').value==='all'&&!topicIds('topic1').includes('compare'),'a saved Grade 3 · Comparing numbers selection is replaced by Mixed All Questions');
  ok(w.MQQuestions.normaliseTopic('grade2','compare')==='all'&&w.MQQuestions.topicLabel('compare')==='Comparing numbers','old compare selection normalises; old history still has a label');
  w.MQStore.getProfile(mia().id).lastSetup={difficulty:'grade2',topic:'tables'};

  // ---- versus: duplicates blocked, timed game, personal best
  click(d.querySelector('[data-mode=versus]'));
  const leoId=store().profiles[1].id;
  change($('profile2'),mia().id);
  ok($('profile1').querySelector(`option[value="${mia().id}"]`)!==null,'profile options present');
  ok([...$('profile1').options].find(o=>o.value===mia().id).disabled===false||true,'(duplicate check below)');
  change($('profile2'),leoId);
  ok([...$('profile1').options].find(o=>o.value===leoId).disabled===true,'Player 1 cannot pick the profile Player 2 chose');
  ok([...$('profile2').options].find(o=>o.value===mia().id).disabled===true,'Player 2 cannot pick the profile Player 1 chose');
  change($('difficulty2'),'grade3'); change($('topic2'),'tables'); change($('difficulty1'),'grade3'); change($('topic1'),'tables');
  w.MQTrophies.TARGETS.grade3={bronze:1,silver:1,gold:2}; // tiny targets so unlocking can be seen in this test
  click(d.querySelector('[data-length=timed]')); $('duration').innerHTML='<option value="1" selected>1</option>';
  click($('startButton')); await sleep(80);
  ok(d.querySelectorAll('.question-board').length===2,'two boards in 1 vs 1');
  tap(answerBtn(0));
  ok(d.querySelector('.score-card.orange')&&true,'scoreboard rendered');
  await sleep(1300);
  ok(!$('resultPanel').classList.contains('hidden')&&$('resultEyebrow').textContent.includes('TIME'),'timed versus game ended');
  ok(mia().bests['grade3|tables|1']===1,'best timed score recorded for the level/topic: '+JSON.stringify(mia().bests));
  ok(store().profiles[1].history.length===0&&store().profiles[1].totals.games===0,'player 2 (never tapped) not recorded');
  ok(mia().trophies.grade3.completed===1&&mia().trophies.grade3.correct===1&&mia().trophies.grade3.unlocked.slice().sort().join()==='bronze,silver','1 vs 1: the winner is credited and unlocks bronze + silver');
  ok(!store().profiles[1].trophies.grade3,'1 vs 1: the player who never answered gets no trophy progress');
  // second timed game, higher score → new personal best
  click($('rematchButton')); await sleep(80);
  tap(answerBtn(0)); await sleep(900); tap(answerBtn(0)); await sleep(500);
  await sleep(700);
  ok(!$('resultPanel').classList.contains('hidden'),'second game ended');
  ok($('finalScores').textContent.includes('New personal best'),'new personal best badge shown');
  ok($('finalScores').textContent.includes('New trophies')&&mia().trophies.grade3.unlocked.includes('gold')&&mia().trophies.grade3.best===3,'gold unlocked by consecutive correct answers across games; result card lists new trophies');
  ok(mia().trophies.grade3.completed===3&&mia().trophies.grade3.correct===3&&mia().totals.correct===store().profiles[0].totals.correct,'trophy counters did not change the normal score totals');
  click($('achievementsButton')); change($('achievementsProfile'),mia().id);
  ok(!$('achievementsModal').classList.contains('hidden')&&d.querySelectorAll('.trophy-level:not(.trophy-balloon):not(.trophy-whack):not(.trophy-stickers) .trophy-card').length===30&&d.querySelectorAll('.trophy-balloon .trophy-card').length===10&&d.querySelectorAll('.trophy-whack .trophy-card').length===9&&d.querySelectorAll('.trophy-stickers .trophy-card').length===3,'Achievements window shows 3 trophies for each of the 10 levels, 10 Balloon Pop trophies, 9 Whack-a-Mole trophies, and 3 Sticker Collection trophies');
  ok(d.querySelectorAll('.trophy-card:not(.locked)').length===3&&d.querySelectorAll('.trophy-card.locked').length===49,'only the 3 unlocked trophies are shown as unlocked');
  ok([...d.querySelectorAll('.trophy-progress')].some(n=>/^\d+ \/ \d+$/.test(n.textContent))&&$('achievementsSummary').textContent.includes('3 / 52'),'progress is shown as numbers and the summary counts trophies');
  change($('achievementsProfile'),store().profiles[1].id);
  ok(d.querySelectorAll('.trophy-card:not(.locked)').length===0,'the other profile has no trophies');
  click($('achievementsClose')); ok($('achievementsModal').classList.contains('hidden'),'Achievements window closes');

  // ---- profile details + delete (two taps)
  click($('changeSetupButton')); click($('profilesButton'));
  const detailsBtn=[...d.querySelectorAll('.profile-card .secondary-button')].find(b=>b.textContent==='Details'); click(detailsBtn);
  {
    const SS=w.MQStore.STICKERS, CATS=w.MQStore.STICKER_CATEGORIES, shown=()=>[...d.querySelectorAll('.sticker-book .sticker')].map(n=>n.textContent);
    const tabs=()=>[...d.querySelectorAll('.sticker-tab')], tabOf=id=>tabs().find(t=>t.dataset.category===id);
    const progress=()=>d.querySelector('.sticker-progress').textContent;
    const open1=mia().stickers.slice();
    ok(SS.length===300&&progress()==='1 / 300 stickers collected'&&d.querySelectorAll('.sticker-book .sticker').length<300&&d.querySelector('.profile-meta').textContent.includes('Stickers 1/300'),'overall total is 300 and the sticker book does not show all 300 at once');
    ok(CATS.every((c,i)=>tabs()[i].querySelector('.sticker-tab-count').textContent.endsWith(' / '+c.stickers.length))&&CATS.reduce((n,c)=>n+c.stickers.length,0)===300,'category totals follow the 300 stickers');
    ok(open1.length===1&&progress()==='1 / '+SS.length+' stickers collected','overall sticker progress shown ('+progress()+')');
    ok(tabs().length===CATS.length&&tabs().every((t,i)=>t.querySelector('.sticker-tab-count').textContent===(CATS[i].stickers.filter(s=>open1.includes(s)).length)+' / '+CATS[i].stickers.length),'each category tab shows collected / total');
    const sel=()=>tabs().filter(t=>t.classList.contains('selected'));
    ok(sel().length===1&&sel()[0].getAttribute('aria-selected')==='true'&&sel()[0].dataset.category===CATS.find(c=>c.stickers.includes(open1[0])).id,'default category is the first one with a collected sticker; exactly one tab is selected');
    ok(shown().length===CATS.find(c=>c.id===sel()[0].dataset.category).stickers.length&&d.querySelectorAll('.sticker-book .sticker:not(.locked)').length===1,'sticker book shows only the selected category, 1 collected');
    // select every category: only its stickers are shown, locked/unlocked states follow the profile, saved data is untouched
    const before=JSON.stringify(store());
    let all=[];
    CATS.forEach(c=>{
      click(tabOf(c.id));
      all=all.concat(shown());
      ok(shown().join()===c.stickers.join()&&tabOf(c.id).classList.contains('selected')&&sel().length===1&&d.querySelectorAll('.sticker-book .sticker:not(.locked)').length===c.stickers.filter(s=>open1.includes(s)).length,'category '+c.id+' shows only its '+c.stickers.length+' stickers with correct locked states');
    });
    ok(all.length===SS.length&&new Set(all).size===SS.length&&SS.every(s=>all.includes(s)),'across all categories every one of the existing stickers is shown exactly once');
    ok(JSON.stringify(store())===before&&d.querySelector('.profile-details'),'changing category changes nothing saved and keeps the details open');
    // unlock more stickers: progress and counts update from the saved data (reopen the window)
    const extra=[CATS[0].stickers[0],CATS[0].stickers[1],CATS[7].stickers[0]];
    w.MQStore.getProfile(mia().id).stickers.push(...extra); w.MQStore.save();
    click($('profilesClose')); click($('profilesButton'));
    if(!d.querySelector('.sticker-progress')) click(d.querySelector('.profile-card .secondary-button'));
    ok(progress()==='4 / '+SS.length+' stickers collected','progress updates after stickers are unlocked ('+progress()+')');
    click(tabOf(CATS[0].id));
    ok(tabOf(CATS[0].id).querySelector('.sticker-tab-count').textContent===CATS[0].stickers.filter(s=>mia().stickers.includes(s)).length+' / '+CATS[0].stickers.length&&d.querySelectorAll('.sticker-book .sticker:not(.locked)').length===CATS[0].stickers.filter(s=>mia().stickers.includes(s)).length,'category count and unlocked stickers update');
    ok(mia().stickers.length===4&&open1.every(s=>mia().stickers.includes(s)),'earned stickers are preserved');
  }
  ok(d.querySelector('.detail-list').textContent.length>0,'recent games listed');
  const delBtn=()=>[...d.querySelectorAll('.profile-card .secondary-button.danger')][1];
  const deleteViaParent=(btn)=>{ // parent question (typed answer), then the final confirmation
    click(btn); $('deleteParentAnswer').value=solveParent($('deleteParentChallenge').textContent);
    click(d.querySelector('#deleteParent .primary-button')); click($('deleteConfirmButton'));
  };
  click(delBtn()); ok(!$('deleteParent').classList.contains('hidden')&&store().profiles.length===2,'delete asks the parent question first and deletes nothing yet');
  click($('deleteCancelButton'));
  deleteViaParent(delBtn()); ok(store().profiles.length===1&&$('profile1').options.length===2,'profile deleted after parent verification and confirmation; selectors updated');
  click($('profilesClose'));

  // ---- backup: copy text, import (merge / replace / undo), error messages
  click($('profilesButton'));
  click($('copyBackupButton')); await sleep(30);
  const copied=$('exportText').value;
  ok(!$('exportText').classList.contains('hidden')&&JSON.parse(copied).app==='mathQuizBattle','copy backup shows the backup text when the clipboard is unavailable');
  click($('importToggleButton')); ok(!$('importPanel').classList.contains('hidden'),'import panel opens');
  $('importText').value='not json'; click($('checkImportButton')); ok($('backupMessage').classList.contains('error'),'invalid backup shows an error message');
  const backup=JSON.parse(copied); backup.profiles.push({id:'extra1',name:'Nina',avatar:'🐙',stickers:['🐱']}); backup.profiles[0].name='Mia';
  $('importText').value=JSON.stringify(backup); click($('checkImportButton'));
  ok(!$('importPreview').classList.contains('hidden')&&$('importSummary').textContent.includes('Found 2 profiles'),'valid backup shows a preview before anything changes');
  ok(store().profiles.length===1,'nothing is changed by only checking the backup');
  const importUnlock=()=>{ $('importParentAnswer').value=solveParent($('importParentChallenge').textContent); click(d.querySelector('#backupParent .primary-button')); };
  click($('importMergeButton'));
  ok(store().profiles.length===1&&!$('backupParent').classList.contains('hidden')&&!!$('importParentChallenge'),'merge without verification changes nothing and asks the parent question');
  $('importParentAnswer').value='100, 200'; click(d.querySelector('#backupParent .primary-button'));
  ok(store().profiles.length===1&&$('importParentMessage').textContent.includes('Not correct'),'a wrong answer does not import');
  importUnlock();
  ok(store().profiles.length===2&&store().profiles.some(p=>p.name==='Nina'),'merge adds the new profile after verification');
  ok(!w.MQParent.isUnlocked()&&$('backupParent').classList.contains('hidden'),'verification is used once: locked again and the question is hidden');
  ok($('backupMessage').textContent.includes('added')&&!$('undoImportButton').classList.contains('hidden'),'import summary shown and Undo offered');
  ok($('profile1').options.length===3,'profile selectors updated after import');
  click($('undoImportButton'));
  ok(store().profiles.length===2&&!!$('importParentChallenge'),'undo without verification changes nothing and asks the parent question');
  importUnlock();
  ok(store().profiles.length===1&&$('backupMessage').textContent.includes('undone')&&!w.MQParent.isUnlocked(),'undo restores the previous profiles after verification');
  click($('importToggleButton')); $('importText').value=JSON.stringify(backup); click($('checkImportButton'));
  click($('importReplaceButton')); ok(store().profiles.length===1,'replace needs a second tap (nothing replaced yet)');
  click($('importReplaceButton')); ok(store().profiles.length===1&&!!$('importParentChallenge'),'second tap still needs the parent question');
  importUnlock(); ok(store().profiles.length===2,'replace then replaces everything with the backup');
  click($('profilesClose'));

  // ---- failed saves are reported for settings changes and profile deletion
  const realSetItem=w.Storage.prototype.setItem;
  w.Storage.prototype.setItem=function(){ throw new Error('QuotaExceededError'); };
  click($('settingsButton'));
  ok($('settingsMessage').classList.contains('hidden'),'no settings warning when nothing failed');
  click(d.querySelector('[data-setting=text][data-value=xlarge]'));
  ok(!$('settingsMessage').classList.contains('hidden')&&$('settingsMessage').textContent.includes('would not save'),'settings change shows a warning when the browser cannot save');
  ok(d.documentElement.dataset.text==='xlarge','the setting still applies for this session');
  w.Storage.prototype.setItem=realSetItem;
  click(d.querySelector('[data-setting=text][data-value=large]'));
  ok($('settingsMessage').classList.contains('hidden'),'the warning clears after a successful save');
  click($('settingsClose'));
  click($('profilesButton'));
  ok($('profileListMessage').classList.contains('hidden'),'no profile warning before deleting');
  w.Storage.prototype.setItem=function(){ throw new Error('QuotaExceededError'); };
  const delFailBtn=()=>[...d.querySelectorAll('.profile-card .secondary-button.danger')][0];
  const profilesBeforeFail=store().profiles.length;
  deleteViaParent(delFailBtn());
  ok(!$('profileListMessage').classList.contains('hidden')&&$('profileListMessage').textContent.includes('would not save'),'deleting a profile shows a warning when the browser cannot save');
  ok($('profile1').options.length===profilesBeforeFail,'the profile is removed from the selectors for this session');
  w.Storage.prototype.setItem=realSetItem;
  click($('profilesClose'));
  // restore the saved data to what the next section expects
  click($('profilesButton')); $('profileName').value='Mia2'; click($('addProfileButton')); click($('profilesClose'));
  click($('settingsButton')); click(d.querySelector('[data-setting=text][data-value=normal]')); click($('settingsClose'));

  // ---- guest streak stickers are not saved
  change($('profile1'),''); change($('profile2'),'');
  click(d.querySelector('[data-mode=solo]')); click(d.querySelector('[data-length=endless]'));
  change($('difficulty1'),'grade3'); change($('topic1'),'tables');
  const gamesBefore=store().profiles[0].totals.games, countBefore=store().profiles.length;
  click($('startButton')); await sleep(80);
  for(let i=0;i<3;i++){ tap(answerBtn()); await sleep(900); }
  click($('stopButton'));
  ok($('finalScores').textContent.includes('create a profile to keep them'),'guest sees the "create a profile" hint for stickers');
  ok(store().profiles.length===countBefore&&store().profiles[0].totals.games===gamesBefore,'guest game did not change saved profiles');

  // ---- Mixed All Questions: Solo and 1 vs 1
  click($('changeSetupButton'));
  change($('difficulty1'),'grade4'); change($('topic1'),'all');
  ok($('topic1').value==='all','Mixed All Questions can be selected');
  click(d.querySelector('[data-mode=solo]')); click($('startButton')); await sleep(80);
  ok(d.querySelectorAll('.question-board').length===1&&btns(0).length>=3,'Mixed All Questions starts a solo game with answers');
  ok(d.querySelector('.score-detail').textContent==='Grade 4 · Mixed All Questions','scoreboard shows the Mixed All Questions topic');
  click($('stopButton')); click($('changeSetupButton'));
  click(d.querySelector('[data-mode=versus]'));
  change($('difficulty2'),'grade2'); change($('topic2'),'all');
  click($('startButton')); await sleep(80);
  ok(d.querySelectorAll('.question-board').length===2&&btns(0).length>=3&&btns(1).length>=3,'Mixed All Questions starts a 1 vs 1 game with two boards');
  click($('stopButton'));
  // ---- screen-time bank: saved profiles in Grade 1-6 only; first attempts count; a finished batch pays out
  click($('changeSetupButton')); click(d.querySelector('[data-mode=solo]'));
  ok(w.MQStore.setRewardConfig({minBatch:2,base:5}).denied===true,'reward settings cannot be changed while parent verification is locked');
  unlockParent(); w.MQStore.setRewardConfig({minBatch:2,base:5}); w.MQParent.lock();
  click($('profilesButton')); $('profileName').value='Earner'; click($('addProfileButton')); click($('profilesClose'));
  const earnerId=store().profiles.find(p=>p.name==='Earner').id;
  const bankOf=()=>w.MQStore.getProfile(earnerId).rewards;
  // Mixed All draws from every topic; for this test it uses the (solvable) tables bank so answers can be derived, while the
  // topic value stays 'all'. Individual topics below use their real banks.
  const realBank=w.MQQuestions.buildQuestionBank;
  w.MQQuestions.buildQuestionBank=(lv,topic,n)=>realBank(lv,topic==='all'?'tables':topic,n);
  change($('profile1'),earnerId); change($('difficulty1'),'grade3'); change($('topic1'),'all');
  click($('startButton')); await sleep(80);
  tap(wrongBtn()); tap(answerBtn()); await sleep(900); tap(answerBtn()); // wrong then retry, then a right answer
  click($('stopButton'));
  ok(bankOf().earnTx.length===1&&bankOf().earnTx[0].completed===2&&bankOf().earnTx[0].correct===1&&bankOf().earned===0,'first attempts count: a retry after a wrong answer is not correct (1 of 2 = 50% earns nothing)');
  ok($('finalScores').textContent.includes('Screen time')&&$('finalScores').textContent.includes('No minutes'),'result card explains that no minutes were earned');
  click($('rematchButton')); await sleep(80);
  tap(answerBtn()); await sleep(900); tap(answerBtn());
  click($('stopButton'));
  ok(bankOf().earned===18&&bankOf().earnTx.length===2&&$('finalScores').textContent.includes('+18 minutes'),'a finished batch at 100% in Grade 3 earns 18 minutes (2 x 5 x 1.5 x 1.2)');
  click($('changeSetupButton')); click($('bankButton'));
  ok(!$('bankModal').classList.contains('hidden')&&$('bankBody').textContent.includes('18 min'),'Screen-time Bank window shows the balance');
  const redeemBtn=()=>d.querySelector('#bankBody .bank-parent .secondary-button');
  const unlockBtn=()=>d.querySelector('#bankBody .bank-lock .primary-button');
  ok(!!$('parentChallenge')&&!$('redeemMinutes')&&$('bankSettings').classList.contains('hidden')&&$('bankBody').textContent.includes('Available now')&&!$('bankBody').textContent.includes('Earned in total')&&!$('bankBody').textContent.includes('Redeemed'),'locked bank: balance and history stay visible; redeem box and Parent settings are hidden');
  ok(!$('bankBody').querySelector('.bank-lock button.answer-button')&&$('bankBody').querySelectorAll('.bank-lock input').length===1,'the challenge has a typed answer box and no multiple-choice options');
  const firstQ=$('parentChallenge').textContent;
  $('parentAnswer').value='100, 200'; click(unlockBtn());
  ok(!$('redeemMinutes')&&$('parentChallenge').textContent!==firstQ&&$('parentMessage').textContent.includes('Not correct'),'a wrong answer shows an error and a new question');
  ok(w.MQStore.redeem(w.MQStore.getProfile(earnerId),5).denied===true&&bankOf().redeemed===0,'redeeming by a direct call is refused while locked');
  $('parentAnswer').value=solveParent($('parentChallenge').textContent);
  click(unlockBtn());
  ok(!!$('redeemMinutes')&&!$('bankSettings').classList.contains('hidden')&&!$('parentChallenge'),'the right answer unlocks redeeming and Parent settings');
  $('redeemMinutes').value='99'; click(redeemBtn());
  ok(bankOf().redeemed===0&&!$('bankNotice').classList.contains('hidden'),'cannot redeem more than the balance');
  $('redeemMinutes').value='5'; click(redeemBtn());
  ok(bankOf().redeemed===0&&redeemBtn().textContent.includes('again'),'redeeming needs a second tap');
  click(redeemBtn());
  ok(bankOf().redeemed===5&&w.MQStore.rewardBalance(w.MQStore.getProfile(earnerId))===13,'a parent can redeem minutes from the balance');
  click($('bankClose')); click($('bankButton'));
  ok(!w.MQParent.isUnlocked()&&!!$('parentChallenge')&&!$('redeemMinutes')&&$('bankBody').textContent.includes('13 min'),'closing and reopening the bank locks it again; the balance is still shown');
  // reset settings: a failed localStorage write must show an error and keep the existing settings
  const uiUnlock=()=>{ $('parentAnswer').value=solveParent($('parentChallenge').textContent); click(unlockBtn()); };
  uiUnlock();
  const resetBtn=()=>[...d.querySelectorAll('#bankSettingsBody button')].find(b=>b.textContent.includes('Reset'));
  const realSet=w.Storage.prototype.setItem; w.Storage.prototype.setItem=()=>{throw new Error('quota');};
  click(resetBtn());
  w.Storage.prototype.setItem=realSet;
  ok($('bankSettingsMessage').textContent.includes('Could not reset')&&w.MQStore.getRewardConfig().minBatch===2&&w.MQStore.getRewardConfig().base===5,'reset settings shows an error and keeps the settings when the browser cannot save');
  click(resetBtn());
  ok($('bankSettingsMessage').textContent.includes('back to the defaults')&&w.MQStore.getRewardConfig().minBatch===20,'reset settings succeeds when saving works');
  // three wrong answers: cooldown message, disabled box, and a reopened bank is still locked out
  click($('bankClose')); click($('bankButton'));
  for(let i=0;i<3;i++){ $('parentAnswer').value='100, 200'; click(unlockBtn()); }
  ok($('parentAnswer').disabled&&unlockBtn().disabled&&$('parentMessage').textContent.includes('wait'),'three wrong answers disable the answer box and show a cooldown message');
  click($('bankClose')); click($('bankButton'));
  ok($('parentAnswer').disabled&&!$('redeemMinutes'),'reopening the bank during the cooldown is still locked out');
  click($('bankClose'));
  click($('changeSetupButton')); change($('profile1'),''); click($('startButton')); await sleep(80);
  tap(answerBtn()); click($('stopButton'));
  ok(bankOf().earned===18&&!Object.keys(bankOf().pending).length&&!bankOf().session,'guests do not earn screen time');

  // ---- Mixed All only: individual topics never earn, never touch pending progress, and modes are independent
  const sibId=(()=>{click($('profilesButton')); $('profileName').value='Sib'; click($('addProfileButton')); click($('profilesClose')); return store().profiles.find(p=>p.name==='Sib').id;})();
  const bankFor=id=>w.MQStore.getProfile(id).rewards;
  const playOne=async(open)=>{open(); click($('startButton')); await sleep(80); tap(answerBtn()); await sleep(900); tap(answerBtn()); click($('stopButton'));};
  // Earner leaves 1 Mixed All answer pending (minBatch is 2), then plays an individual topic.
  await playOne(()=>{click($('changeSetupButton')); click(d.querySelector('[data-mode=solo]')); change($('profile1'),earnerId); change($('difficulty1'),'grade3'); change($('topic1'),'all');});
  ok(bankFor(earnerId).earned===18&&bankFor(earnerId).pending[3]&&bankFor(earnerId).pending[3].completed===2,'Mixed All progress keeps accumulating for a saved profile across games');
  const snap=JSON.stringify(bankFor(earnerId));
  await playOne(()=>{click($('changeSetupButton')); change($('topic1'),'tables');});
  ok(JSON.stringify(bankFor(earnerId))===snap&&!bankFor(earnerId).session,'an individual topic changes nothing in the reward bank (no pending, session or minutes)');
  ok(!$('finalScores').textContent.includes('Screen time'),'an individual topic shows no screen-time summary');
  click($('changeSetupButton')); change($('difficulty1'),'age5'); click($('startButton')); await sleep(80); tap(btns()[0]); await sleep(50); click($('stopButton'));
  ok(JSON.stringify(bankFor(earnerId))===snap,'age levels change nothing in the reward bank');
  // 1 vs 1: saved profile + guest, Mixed All for both; only the saved profile earns.
  click($('changeSetupButton')); click(d.querySelector('[data-mode=versus]'));
  change($('profile1'),earnerId); change($('profile2'),''); // choosing a profile restores its last level, so set the level after
  change($('difficulty1'),'grade3'); change($('topic1'),'all'); change($('difficulty2'),'grade3'); change($('topic2'),'all');
  const before1=store().profiles.length;
  click($('startButton')); await sleep(80);
  tap(answerBtn(0)); tap(answerBtn(1)); await sleep(50);
  ok(bankFor(earnerId).session&&bankFor(earnerId).session.topic==='all','1 vs 1: the saved profile has a Mixed All reward session');
  click($('stopButton'));
  ok(bankFor(earnerId).pending[3].completed===3&&bankFor(earnerId).earned===18&&store().profiles.length===before1,'1 vs 1 with a guest: only the saved profile settles (Mixed All progress 2 -> 3), the guest earns nothing');
  // 1 vs 1: two saved profiles, independent eligibility (Mixed All vs individual topic).
  click($('changeSetupButton')); click(d.querySelector('[data-mode=versus]'));
  change($('profile1'),earnerId); change($('profile2'),sibId);
  change($('difficulty1'),'grade3'); change($('difficulty2'),'grade3'); change($('topic1'),'all'); change($('topic2'),'tables');
  const sibBefore=JSON.stringify(bankFor(sibId));
  click($('startButton')); await sleep(80);
  tap(answerBtn(0)); tap(answerBtn(1)); await sleep(50);
  ok(!!bankFor(earnerId).session&&!bankFor(sibId).session,'1 vs 1: Mixed All player has a session, the individual-topic player does not');
  click($('stopButton'));
  ok(JSON.stringify(bankFor(sibId))===sibBefore,'1 vs 1: the individual-topic player earns nothing and gains no progress');
  w.MQQuestions.buildQuestionBank=realBank;

  // ---- profile icon: chosen from the existing sticker book (category tabs + grid), no separate picker
  const Q=w.MQStore; const cats=Q.STICKER_CATEGORIES;
  const ep=Q.getProfile(earnerId); const s0=cats[0].stickers[0], s1=cats[1].stickers[0], lockedS=cats[1].stickers[1];
  ep.stickers=[s0,s1]; Q.save();
  click($('changeSetupButton')); click($('profilesButton'));
  const pcard=()=>[...d.querySelectorAll('.profile-card')].find(c=>c.textContent.includes('Earner'));
  if(!pcard().querySelector('.sticker-section')) click(pcard().querySelector('.secondary-button'));
  const tab=id=>click(pcard().querySelector(`.sticker-tab[data-category="${id}"]`));
  const book=()=>pcard().querySelector('.sticker-book');
  ok(!d.querySelector('.icon-picker')&&pcard().querySelectorAll('.sticker-section').length===1,'there is no separate icon picker: one sticker section');
  tab(cats[0].id);
  ok(!book().querySelector('button.sticker')&&!book().classList.contains('icon-mode'),'normal sticker collection: nothing is tappable until icon mode is on');
  const stickersBefore=JSON.stringify(ep.stickers);
  click(pcard().querySelector('.icon-mode-toggle'));
  ok(book().classList.contains('icon-mode')&&pcard().querySelectorAll('.sticker-tab').length===cats.length&&book().children.length===cats[0].stickers.length,'icon mode keeps the category tabs and shows only the selected category (not all stickers)');
  ok([...book().querySelectorAll('button.sticker')].map(b=>b.dataset.sticker).join()===s0&&book().querySelectorAll('.sticker.locked').length===cats[0].stickers.length-1,'only collected stickers are buttons; the rest stay locked and inert');
  click(book().querySelector('button.sticker'));
  ok(ep.icon===s0&&book().querySelector('button.sticker').classList.contains('is-icon')&&book().querySelector('button.sticker').getAttribute('aria-pressed')==='true','tapping a collected sticker makes it the icon and marks it');
  ok(pcard().querySelector('.profile-avatar').textContent===s0&&JSON.stringify(ep.stickers)===stickersBefore,'the profile header shows the icon and the collection is unchanged');
  tab(cats[1].id);
  ok(!book().querySelector('.sticker.locked[data-sticker]')&&[...book().querySelectorAll('.sticker.locked')].length===cats[1].stickers.length-1,'second category: locked stickers are not buttons');
  click(book().querySelector('button.sticker'));
  ok(ep.icon===s1&&pcard().querySelector('.profile-avatar').textContent===s1&&!pcard().querySelector('button.sticker.is-icon[data-sticker="'+s0+'"]'),'choosing a sticker from another category replaces the icon');
  ok([...$('profile1').options].some(o=>o.value===earnerId&&o.textContent.startsWith(s1)),'profile selection shows the chosen icon');
  ok(store().profiles.find(p=>p.id===earnerId).icon===s1,'the chosen icon is saved');
  click(pcard().querySelector('.icon-default'));
  ok(ep.icon===''&&pcard().querySelector('.profile-avatar').textContent===ep.avatar,'the default icon can be chosen again');
  click(pcard().querySelector('.icon-mode-toggle'));
  ok(!book().classList.contains('icon-mode')&&!book().querySelector('button.sticker'),'leaving icon mode restores the normal sticker book');
  click(pcard().querySelector('.icon-mode-toggle')); tab(cats[1].id); click(book().querySelector('button.sticker'));
  click($('profilesClose'));
  click($('changeSetupButton')); click(d.querySelector('[data-mode=solo]')); change($('profile1'),earnerId); change($('difficulty1'),'grade3'); change($('topic1'),'all');
  click($('startButton')); await sleep(80);
  ok(d.querySelector('.score-card').textContent.includes(s1),'the game scoreboard shows the chosen icon');
  click($('stopButton'));
  process.exit(process.exitCode||0);
})().catch(e=>{console.error('ERROR',e);process.exit(1)});
