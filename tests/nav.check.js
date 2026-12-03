const {JSDOM}=require('jsdom');const fs=require('fs');
// Main navigation: Quiz / Playzone / Parent Area (jsdom, real page and scripts).
const dir=require('path').join(__dirname,'..','public')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script src="[^"]+"><\/script>/g,'');
const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window, d=w.document, $=id=>d.getElementById(id);
['questions.js','trophies.js','parent.js','report.js','store.js','audio.js','menus.js','playzone.js','rankings.js','bank-adjust.js','pz-designer.js','pz-reaction.js','pz-balloon.js','pz-whack.js','game.js','nav.js'].forEach(f=>w.eval(fs.readFileSync(dir+f,'utf8')));
const ok=(cond,msg)=>{console.log((cond?'PASS ':'FAIL ')+msg); if(!cond) process.exitCode=1;};
const hidden=id=>$(id).classList.contains('hidden');
const tick=()=>new Promise(r=>setTimeout(r,0));   // lets the MutationObserver run
const nav=[...d.querySelectorAll('#mainNav button')];

(async()=>{
  // ---- structure
  ok(nav.map(b=>b.textContent.trim().replace(/^\S+\s/,'')).join()==='Quiz,Playzone,Parent Area','the main navigation has exactly Quiz, Playzone and Parent Area');
  ok(nav.every(b=>b.type==='button'&&b.closest('nav'))&&!d.querySelector('.top-actions #reportButton, .top-actions #settingsButton, .top-actions #bankButton')&&!d.querySelector('#mainNav #reportButton, #mainNav #settingsButton'),'Progress and Settings are no longer separate top-level buttons');
  ok(d.querySelectorAll('#playzoneButton').length===1&&!d.querySelector('#setupPanel #playzoneButton'),'Playzone is not duplicated below the quiz set-up');

  // ---- default
  ok(w.MQNav.current()==='quiz'&&!hidden('setupPanel')&&hidden('playzonePanel')&&hidden('parentPanel')&&hidden('gamePanel'),'Quiz is the default destination');
  ok($('quizNavButton').classList.contains('active')&&$('quizNavButton').getAttribute('aria-current')==='page'&&!$('playzoneButton').classList.contains('active'),'the Quiz button is marked as the current page');
  ok(!!$('startButton')&&!!$('profile1')&&!!$('difficulty1')&&d.querySelectorAll('.mode-button').length===2,'the existing quiz set-up (mode, players, levels, Start) is unchanged');

  // ---- Playzone opens straight on the game selection
  $('playzoneButton').click();
  ok(w.MQNav.current()==='playzone'&&hidden('setupPanel')&&!hidden('playzonePanel')&&!hidden('pzMenuView')&&hidden('pzStageView'),'Playzone opens directly on the game selection screen');
  ok(d.querySelectorAll('#pzGames .pz-card').length>=3&&$('playzoneButton').classList.contains('active')&&!$('quizNavButton').classList.contains('active'),'the game cards show and Playzone is the current page');
  ok(!!$('pzRankButton'),'the Playzone screen has a Ranking button');
  $('quizNavButton').click();
  ok(w.MQNav.current()==='quiz'&&!hidden('setupPanel')&&hidden('playzonePanel'),'Quiz returns to the quiz set-up');
  $('playzoneButton').click(); $('pzBack').click();
  ok(w.MQNav.current()==='quiz'&&!hidden('setupPanel'),'the Playzone Back button still returns to the Quiz');
  await tick(); ok($('quizNavButton').classList.contains('active'),'the navigation follows even when Playzone is closed by its own button');

  // ---- Parent Area
  $('parentNavButton').click();
  ok(w.MQNav.current()==='parent'&&!hidden('parentPanel')&&hidden('setupPanel')&&hidden('playzonePanel')&&$('parentNavButton').classList.contains('active'),'Parent Area opens as its own page');
  ok(!!$('parentPanel').querySelector('#reportButton')&&!!$('parentPanel').querySelector('#settingsButton')&&!!$('parentPanel').querySelector('#bankButton'),'Parent Area contains Progress, Screen time and Settings');
  ok(/Progress/.test($('reportButton').textContent)&&/Settings/.test($('settingsButton').textContent)&&/Screen time/.test($('bankButton').textContent),'the buttons are labelled Progress, Screen time and Settings');
  ok(!$('parentPanel').querySelector('#startButton, #pzGames, #profile1'),'no child-facing quiz or Playzone content sits inside Parent Area');
  $('reportButton').click(); ok(!hidden('reportModal'),'Progress opens the existing progress report'); $('reportClose').click();
  $('settingsButton').click(); ok(!hidden('settingsModal'),'Settings opens the existing settings window'); $('settingsClose').click();
  $('bankButton').click(); ok(!hidden('bankModal'),'Screen time opens the existing Screen-time Bank'); $('bankClose').click();
  $('playzoneButton').click(); ok(w.MQNav.current()==='playzone'&&hidden('parentPanel')&&!hidden('pzMenuView'),'Parent Area to Playzone goes straight to the game list');
  $('parentNavButton').click(); $('quizNavButton').click();
  ok(w.MQNav.current()==='quiz'&&!hidden('setupPanel')&&hidden('parentPanel'),'Parent Area to Quiz returns to the set-up');

  // ---- a running quiz round blocks leaving it by accident; the existing flow still works
  $('startButton').click(); await tick();
  ok(!hidden('gamePanel')&&$('playzoneButton').disabled&&$('parentNavButton').disabled&&!$('quizNavButton').disabled,'while a quiz round runs, Playzone and Parent Area are switched off');
  $('playzoneButton').click(); ok(hidden('playzonePanel')&&!hidden('gamePanel'),'a disabled button does not leave the running round');
  $('stopButton').click(); await tick();
  ok(hidden('gamePanel')&&!$('playzoneButton').disabled&&!$('parentNavButton').disabled,'after the round ends the navigation works again');
  $('playzoneButton').click(); ok(hidden('resultPanel')&&!hidden('playzonePanel'),'Playzone can be opened from the result screen without showing both');
  $('quizNavButton').click();
  ok(!hidden('setupPanel')&&hidden('resultPanel'),'back to Quiz shows only the set-up');

  // ---- mobile / tablet: navigation is visible, large and wraps safely (real layout runs in tests/layout-*.check.js)
  const css=fs.readFileSync(dir+'style.css','utf8');
  ok(/\.main-nav\s*\{[^}]*display:\s*flex/.test(css)&&/\.nav-button\s*\{[^}]*flex:\s*1 1 0[^}]*min-height:\s*5\d/.test(css),'the navigation is a full-width row of large (50px+) buttons');
  ok(/body\.playing \.main-nav/.test(css)&&/max-width:\s*420px\)\s*\{\s*\.nav-button/.test(css),'it is hidden while playing (keeps the phone landscape quiz layout) and has a narrow-phone variant');
  ok(/name="viewport"[^>]*width=device-width/.test(html),'the viewport meta tag is present for phones and tablets');
})();
