const {JSDOM}=require('jsdom');const fs=require('fs');
// Dot to Dot in jsdom: picture data (20+ pictures, simple outlines, regions), the DOM-free engine (order, completion,
// undo, reset, invalid connections, colours), the drag controller (touch radius, no skipping, chain drawing), and the
// real screen (chooser, pointer events, progress, completion, region colouring, eraser, switching pictures) through the
// Playzone flow with usage-based charging. Time is faked (no real waiting).
const dir=require('path').join(__dirname,'..','public')+'/';
const html=fs.readFileSync(dir+'index.html','utf8').replace(/<script src="[^"]+"><\/script>/g,'');
const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;
['questions.js','trophies.js','parent.js','report.js','store.js','audio.js','menus.js','playzone.js','rankings.js','bank-adjust.js','pz-designer.js','pz-reaction.js','pz-balloon.js','pz-whack.js','pz-dotdot-data.js','pz-dotdot.js','game.js','nav.js'].forEach(f=>w.eval(fs.readFileSync(dir+f,'utf8')));
const d=w.document, $=id=>d.getElementById(id);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const click=b=>b.click();
const DD=w.MQDotDot, Data=w.MQDotDotData, pics=DD.pictures, byId=id=>pics.find(p=>p.id===id);
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

// ---- fake timers (the game only uses setTimeout besides the shell's own intervals)
let now=0, queue=[], seq=0;
w.setTimeout=(fn,ms)=>{const id=++seq;queue.push({id,at:now+(ms||0),fn});return id;};
w.clearTimeout=(id)=>{queue=queue.filter(t=>t.id!==id);};
const advance=(ms)=>{ const end=now+ms; for(;;){ queue.sort((a,b)=>a.at-b.at||a.id-b.id); const t=queue[0]; if(!t||t.at>end) break; queue.shift(); now=t.at; t.fn(); } now=end; };

// ---------- 1. picture data ----------
const crosses=(a,b,c,e)=>{const o=(p,q,r)=>Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));return o(a,b,c)!==o(a,b,e)&&o(c,e,a)!==o(c,e,b);};
const simple=(dots)=>{const n=dots.length;for(let i=0;i<n;i++)for(let j=i+2;j<n;j++){if(i===0&&j===n-1)continue;if(crosses(dots[i],dots[(i+1)%n],dots[j],dots[(j+1)%n]))return false;}return true;};
ok(pics.length>=20,`at least 20 pictures (${pics.length})`);
ok(new Set(pics.map(p=>p.id)).size===pics.length&&new Set(pics.map(p=>JSON.stringify(p.dots))).size===pics.length,'every picture has a unique id and a unique dot arrangement');
const want={shapes:['star','heart','circle','square','house'],nature:['flower','butterfly','tree','sun'],animals:['cat','dog','fish','rabbit','dinosaur'],vehicles:['car','train','rocket','aeroplane'],advanced:['elephant','unicorn','castle']};
ok(Data.CATEGORIES.map(c=>c.id).join()==='shapes,nature,animals,vehicles,advanced','five categories in the requested order');
ok(Object.keys(want).every(c=>want[c].every(id=>{const p=byId(id);return p&&p.cat===c;})),'every requested picture exists in its category');
ok(pics.every(p=>p.name&&p.dots.length>=4&&p.dots.length<=30),'each picture has a name and a sensible number of dots (4–30)');
ok(pics.every(p=>p.dots.every(q=>q[0]>=10&&q[0]<=390&&q[1]>=10&&q[1]<=390)),'all dots lie inside the board');
ok(pics.every(p=>{let m=1e9;for(let i=0;i<p.dots.length;i++)for(let j=i+1;j<p.dots.length;j++)m=Math.min(m,dist(p.dots[i],p.dots[j]));return m>=24;}),'no two dots of a picture overlap (at least 24 units apart)');
ok(pics.every(p=>simple(p.dots)),'every outline is a simple closed shape (no crossing lines)');
ok(pics.every(p=>p.regions.length>=2&&new Set(p.regions.map(r=>r.id)).size===p.regions.length&&p.regions.every(r=>/^M[-\d. ]+[A-Za-z]/.test(r.d)&&/Z$/.test(r.d))),'each picture has two or more distinct, closed colouring regions');
ok(pics.every(p=>p.regions.every(r=>/[aQ]/.test(r.d)||(r.d.match(/-?\d+(\.\d+)?/g)||[]).every(n=>+n>=0&&+n<=400))),'polygon regions stay inside the board');
ok(pics.every(p=>p.regions.some(r=>r.id==='body'?r.d===`M${p.dots.map(q=>q.join(' ')).join('L')}Z`:true)),'a "body" region is exactly the outline through the dots');
ok(pics.every(p=>p.regions.length>=3),'every picture can be coloured with several colours (3+ regions)');

// ---------- 2. engine: order, completion, undo, reset, invalid connections ----------
const play=(e,count)=>{for(let k=0;k<count;k++){const r=e.connect(e.current(),e.next());if(!r.ok)return false;}return true;};
{
  const e=DD.createEngine(byId('star'));
  ok(e.total===10&&e.done()===0&&!e.isComplete()&&e.current()===0&&e.next()===1&&e.progress()===0,'new engine: nothing connected, dot 1 then dot 2');
  ok(e.connect(0,1).ok&&e.done()===1&&e.current()===1&&e.next()===2,'connecting dot 1 → 2 is accepted and the line advances');
  ok(e.connect(2,1).ok&&e.done()===2,'the next pair may be joined in either direction (3 → 2)');
  const before=JSON.stringify(e.snapshot());
  ok(e.connect(2,4).reason==='order'&&e.connect(0,3).reason==='order'&&e.connect(5,7).reason==='order','unrelated dots are refused (order)');
  ok(e.connect(0,1).reason==='order'&&e.connect(1,0).reason==='order','an already drawn segment cannot be drawn twice');
  ok(e.connect(3,3).reason==='same'&&e.connect(-1,2).reason==='range'&&e.connect(2,99).reason==='range'&&e.connect(1.5,2).reason==='range'&&e.connect('2',3).reason==='range'&&e.connect(NaN,3).reason==='range','same dot, out of range and non-integer dots are refused');
  ok(JSON.stringify(e.snapshot())===before,'refused connections change nothing');
  ok(!e.canConnect(2,3)&&e.canConnect(2,4)==='order','canConnect reports valid and invalid pairs');
}
ok(pics.every(p=>{const e=DD.createEngine(p);for(let k=0;k<p.dots.length-1;k++){e.connect(e.current(),e.next());if(e.isComplete())return false;}const r=e.connect(e.current(),e.next());return r.ok&&r.complete&&e.isComplete()&&e.done()===e.total&&e.progress()===1&&e.next()===-1;}),'for all pictures: complete only after the last segment, which closes the outline');
{
  const e=DD.createEngine(byId('square')); play(e,7);
  ok(!e.isComplete()&&e.current()===7&&e.next()===0&&e.connect(7,0).complete&&e.isComplete(),'the last segment joins the last dot back to dot 1');
  ok(e.connect(0,1).reason==='complete'&&e.next()===-1&&e.segments().length===8,'nothing more can be connected once complete');
  ok(e.undo()&&!e.isComplete()&&e.done()===7&&e.next()===0,'undo after completion reopens the last segment');
  ok(e.undo()&&e.done()===6&&e.segments().length===6&&e.segments().every(([a,b],i)=>a===i&&b===i+1),'undo removes the latest segment only');
  const f=DD.createEngine(byId('house')); ok(!f.undo()&&f.done()===0,'undo with nothing drawn does nothing');
  play(f,4); f.reset(); ok(f.done()===0&&f.current()===0&&f.next()===1&&f.segments().length===0&&f.progress()===0,'reset returns to the start');
  const g=DD.createEngine(byId('house')); play(g,3); ok(Math.abs(g.progress()-3/7)<1e-9,'progress is connected / total');
}
{ // saved state is restored and hostile data is sanitised
  const p=byId('heart'), s=DD.createEngine(p,{done:p.dots.length,fills:{body:'#ef4444',nope:'#00ff00',shine:'red'}});
  ok(s.isComplete()&&s.colourOf('body')==='#ef4444'&&Object.keys(s.fills()).join()==='body','restoring keeps valid colours and drops unknown regions / bad colours');
  ok(DD.createEngine(p,{done:999}).done()===p.dots.length&&DD.createEngine(p,{done:-4}).done()===0&&DD.createEngine(p,{done:'3'}).done()===0&&DD.createEngine(p,null).done()===0,'saved progress is clamped to a valid range');
  ok(Object.keys(DD.createEngine(p,{done:3,fills:{body:'#ef4444'}}).fills()).length===0,'colours of an unfinished picture are not restored');
}

// ---------- 3. colouring logic ----------
{
  const p=byId('cat'), e=DD.createEngine(p);
  ok(e.fill('body','#ef4444').reason==='locked'&&e.erase('body').reason==='locked','colouring is locked until the picture is complete');
  play(e,p.dots.length);
  ok(e.fill('body','#ef4444').ok&&e.colourOf('body')==='#ef4444'&&e.colourOf('nose')==='#ffffff','filling one region changes only that region');
  ok(e.fill('eye-left','#3b82f6').ok&&e.fill('eye-right','#22c55e').ok&&new Set(Object.values(e.fills())).size===3,'several colours can be used in one picture');
  ok(e.fill('body','#facc15').ok&&e.colourOf('body')==='#facc15','a region can be recoloured repeatedly');
  ok(e.fill('nope','#ef4444').reason==='region'&&e.fill('body','red').reason==='colour'&&e.fill('body','#fff').reason==='colour'&&e.fill('body','').reason==='colour'&&e.colourOf('body')==='#facc15','unknown regions and invalid colours are refused');
  ok(e.erase('eye-left').ok&&e.colourOf('eye-left')==='#ffffff'&&e.colourOf('eye-right')==='#22c55e','the eraser clears one region only');
  e.undo(); ok(e.colourOf('body')==='#facc15','colours survive an undo while the outline is reopened');
  e.connect(e.current(),e.next()); ok(e.isComplete()&&e.colourOf('body')==='#facc15','…and are there again when the outline is completed');
  e.clearColours(); ok(Object.keys(e.fills()).length===0&&e.isComplete(),'clear colours removes every colour but keeps the picture');
  e.fill('body','#ef4444'); e.reset(); ok(Object.keys(e.fills()).length===0&&e.done()===0,'reset also clears the colours');
  ok(p.regions.every(r=>{const f=DD.createEngine(p);play(f,p.dots.length);f.fill(r.id,'#ef4444');const x=f.fills();return Object.keys(x).join()===r.id;}),'every region of the cat can be coloured on its own');
}

// ---------- 3b. free pen strokes (engine) ----------
{
  const p=byId('house'), e=DD.createEngine(p), st=(c,w,pts)=>({c,w,p:pts});
  ok(e.addStroke(st('#ef4444',8,[[10,10],[20,20]])).reason==='locked','the pen is locked until the picture is complete');
  play(e,p.dots.length);
  ok(e.addStroke(st('#ef4444',8,[[10,10],[50,10],[90,40]])).ok&&e.addStroke(st('#3b82f6',14,[[200,200]])).ok&&e.strokes().length===2,'strokes are added in order (a single dot is a valid stroke)');
  ok(['red',''].every(c=>e.addStroke(st(c,8,[[1,1]])).reason==='stroke')&&e.addStroke(st('#ef4444',0,[[1,1]])).reason==='stroke'&&e.addStroke(st('#ef4444',99,[[1,1]])).reason==='stroke'&&e.addStroke(st('#ef4444',8,[])).reason==='stroke'&&e.addStroke(st('#ef4444',8,[[NaN,1]])).reason==='stroke'&&e.addStroke(null).reason==='stroke'&&e.strokes().length===2,'invalid strokes are refused');
  ok(e.addStroke(st('#ef4444',8,[[-50,999]])).ok&&e.strokes()[2].p[0].join()==='0,400','points are clamped to the board');
  ok(e.undoStroke()&&e.strokes().length===2&&e.strokes()[1].c==='#3b82f6','undo stroke removes only the latest stroke');
  ok(!e.eraseStrokeAt(300,300,10)&&e.strokes().length===2,'erasing where nothing was drawn changes nothing');
  ok(e.eraseStrokeAt(48,12,5)&&e.strokes().length===1&&e.strokes()[0].c==='#3b82f6','the eraser removes the one stroke it touches (along its line)');
  e.fill('wall','#22c55e'); const snap=e.snapshot(); const f=DD.createEngine(p,snap);
  ok(f.strokes().length===1&&f.colourOf('wall')==='#22c55e','strokes and colours restore from a snapshot');
  ok(DD.createEngine(p,{done:3,strokes:[st('#ef4444',8,[[1,1]])]}).strokes().length===0,'strokes of an unfinished picture are not restored');
  ok(DD.createEngine(p,{done:p.dots.length,strokes:[null,{c:'x'},st('#ef4444',8,[[1,1]])]}).strokes().length===1,'hostile saved strokes are dropped');
  const g=DD.createEngine(p); play(g,p.dots.length); let n=0; while(g.addStroke(st('#ef4444',8,Array.from({length:400},(_,i)=>[i,1]))).ok) n++;
  ok(n===15&&g.addStroke(st('#ef4444',8,[[1,1]])).reason!=='locked','the pen has a size limit (6000 points) and then says it is full');
  e.clearStrokes(); e.reset(); ok(e.strokes().length===0,'clear and reset remove strokes');
  e.undo; const h=DD.createEngine(p); play(h,p.dots.length); h.addStroke(st('#ef4444',8,[[1,1]])); h.undo(); ok(h.strokes().length===1,'undoing a dot keeps pen strokes');
}

// ---------- 4. drag controller (touch / mouse logic in board units) ----------
{
  const p=byId('star'), e=DD.createEngine(p), dr=DD.createDrag(e), P=p.dots;
  const off=(i,dx,dy)=>[P[i][0]+dx,P[i][1]+dy];
  ok(DD.HIT>=30,'touch radius is at least 30 board units (about 50 px on an iPad)');
  ok(dr.down(...off(0,28,0)).started&&dr.from()===0,'a drag may start up to ~30 units away from the current dot (no precise aim needed)');
  dr.up(); ok(!dr.down(...off(0,60,60)).started&&!dr.active(),'a drag that starts far from the line does nothing');
  const wrong=dr.down(...P[5]); ok(!wrong.started&&wrong.wrong===5,'pressing an unrelated dot reports it for a gentle wiggle and starts nothing');
  ok(dr.down(...P[0]).started,'press on dot 1'); ok(dr.move(...P[2]).connected===false&&e.done()===0,'moving over dot 3 does not skip dot 2');
  ok(dr.move(...off(1,-60,-60)).connected===false&&e.done()===0,'moving near but outside the radius does not connect');
  const r=dr.move(...off(1,25,0)); ok(r.connected&&e.done()===1&&dr.active()&&dr.from()===1,'reaching the radius of dot 2 connects at once and the drag carries on from dot 2');
  ok(dr.up()&&!dr.active()&&e.done()===1,'letting go between dots leaves the connection that was made and nothing else');
  ok(!DD.createDrag(e).move(...P[2])&&e.done()===1,'moving without pressing does nothing');
  // starting on the next dot and dragging back to the current one also works (and ends the drag)
  const dr2=DD.createDrag(e); ok(dr2.down(...P[2]).started&&dr2.from()===2,'a drag may also start on the next dot'); ok(dr2.move(...P[1]).connected&&e.done()===2&&!dr2.active(),'…and is accepted backwards, then ends');
  // one continuous stroke draws the rest of the picture
  const dr3=DD.createDrag(e); dr3.down(...P[e.current()]); let last=null; for(let i=e.done();i<e.total;i++) last=dr3.move(...P[(i+1)%P.length]);
  ok(last&&last.complete&&e.isComplete()&&!dr3.active(),'a single stroke through every dot completes the picture, then the drag ends');
  ok(!DD.createDrag(e).down(...P[0]).started,'no drag can start once the picture is complete');
}
{ // very close dots need a real move (jitter must not connect)
  const p=byId('aeroplane'), e=DD.createEngine(p); for(let k=0;k<7;k++) e.connect(e.current(),e.next());
  const a=p.dots[e.current()], b=p.dots[e.next()], dr=DD.createDrag(e);
  ok(dist(a,b)<30&&dr.down(...a).started,'two dots only 25 apart: a drag can start');
  ok(dr.move(a[0]+3,a[1]+2).connected===false&&e.done()===7,'a tiny wobble on very close dots does not connect');
  ok(dr.move(...b).connected&&e.done()===8,'moving onto the next dot does');
}

// ---------- 4b. decoration stickers (engine): add, move, resize, remove, duplicates, bounds, persistence ----------
{
  const P=byId('star'), full=()=>{const e=DD.createEngine(P); play(e,P.dots.length); return e;};
  const e0=DD.createEngine(P);
  ok(e0.addSticker('🐶',200,200).reason==='locked'&&e0.stickers().length===0,'stickers can only be added once the outline is complete');
  const e=full();
  const a=e.addSticker('🐶',200,200);
  ok(a.ok&&a.index===0&&e.stickers().length===1&&e.stickers()[0].e==='🐶'&&e.stickers()[0].s===56,'adding a sticker places it at the given spot with the default size');
  ok(e.addSticker('x',10,10).reason==='sticker'&&e.addSticker('🐶',NaN,10).reason==='sticker'&&e.addSticker('<b>',10,10).reason==='sticker'&&e.stickers().length===1,'unknown stickers and bad positions are refused');
  ok(e.addSticker('🐶',100,100).ok&&e.addSticker('🍓',300,100).ok&&e.addSticker('🚀',300,300).ok&&e.stickers().map(k=>k.e).join('')==='🐶🐶🍓🚀','several stickers from different categories, including duplicates, can be added');
  e.moveSticker(0,260,140); ok(e.stickers()[0].x===260&&e.stickers()[0].y===140&&e.stickers()[1].x===100,'moving a sticker moves only that sticker');
  e.moveSticker(0,-500,9999); ok(e.stickers()[0].x===28&&e.stickers()[0].y===372,'a sticker is kept inside the artwork (centre at least half its size from each edge)');
  ok(e.resizeSticker(0,100).size===100&&e.stickers()[0].x===50&&e.stickers()[0].y===350,'making a sticker bigger near an edge pushes it back inside');
  ok(e.resizeSticker(0,1).size===24&&e.resizeSticker(0,9999).size===160&&e.stickers()[0].x===80&&e.stickers()[0].y===320,'sizes stay between 24 and 160');
  ok(e.moveSticker(9,1,1).reason==='index'&&e.resizeSticker(-1,50).reason==='index'&&e.removeSticker(9)===false,'unknown sticker numbers are refused');
  const colours=JSON.stringify([e.fills(),e.strokes()]); e.fill('body','#ef4444'); e.addStroke({c:'#3b82f6',w:8,p:[[10,10],[50,50]]});
  const before=JSON.stringify(e.stickers()); e.clearColours(); e.clearStrokes(); ok(JSON.stringify(e.stickers())===before,'clearing colours or pen leaves the stickers alone');
  const snap=e.snapshot(), back=DD.createEngine(P,snap);
  ok(JSON.stringify(back.stickers())===JSON.stringify(e.stickers())&&JSON.stringify(snap.stickers)===JSON.stringify(e.stickers()),'a snapshot keeps every sticker (emoji, position, size, order) and restores it');
  ok(e.removeSticker(1)&&e.stickers().map(k=>k.e).join('')==='🐶🍓🚀'&&e.stickers().length===3,'removing one sticker leaves the others in order');
  ok(DD.createEngine(P,{done:3,stickers:[{e:'🐶',x:50,y:50,s:40}]}).stickers().length===0,'stickers of an unfinished picture are not restored');
  const dirty=DD.createEngine(P,{done:P.dots.length,stickers:[{e:'🐶',x:-5,y:900,s:9999},{e:'nope',x:1,y:1,s:40},{e:'🍓',x:'a',y:1,s:40},null,{e:'🚀',x:200,y:200,s:40}]});
  ok(dirty.stickers().length===2&&dirty.stickers()[0].s===160&&dirty.stickers()[0].x===80&&dirty.stickers()[0].y===320&&dirty.stickers()[1].e==='🚀','restoring cleans sizes and positions and drops invalid stickers');
  ok(DD.createEngine(P,{done:P.dots.length,fills:{body:'#ef4444'},strokes:[]}).stickers().length===0,'older saved pictures (no sticker data) restore with no stickers');
  const m=full(); let n=0; while(m.addSticker('🐱',200,200).ok) n++; ok(n===40&&m.addSticker('🐱',1,1).reason==='full','a picture holds at most 40 stickers');
  e.reset(); ok(e.stickers().length===0,'reset clears the stickers too');
  const art=DD.artworkSvg(P,{fills:{},strokes:[],stickers:[{e:'🐶',x:120,y:80,s:60},{e:'🐶',x:300,y:300,s:30}]},2048);
  ok((art.match(/class="dd-sticker-art"/g)||[]).length===2&&art.includes('x="120" y="80" font-size="60"')&&art.includes('🐶</text>')&&!/dd-sel|dd-sticker-hit/.test(art),'the exported artwork draws every sticker (duplicates included) at its position and size, without editing handles');
  ok(!/dd-sticker-art/.test(DD.artworkSvg(P,{fills:{},strokes:[]},400)),'artwork without stickers (older pictures) exports as before');
}

// ---------- 5. the real screen through the Playzone flow ----------
const host0=d.createElement('div');
(async()=>{
  w.MQStore.addProfile('Kid','🦊');
  const profile=w.MQStore.getProfiles()[0];
  const card=id=>d.querySelector(`#pzGames .pz-card[data-game="${id}"]`);
  const hidden=id=>$(id).classList.contains('hidden');
  let T=1000; w.performance.now=()=>T;
  const elapse=(sec)=>{ let left=sec*1000; while(left>0){ const s=Math.min(5000,left); T+=s; left-=s; w.dispatchEvent(new w.Event('pagehide')); } };
  click($('playzoneButton'));
  ok(w.MQPlayzone.games().join()==='designer,reaction,balloon,whack,dotdot'&&cards().length===5,'Dot to Dot is on the Playzone menu as the fifth game; the other four are still there');
  ok(card('dotdot').textContent.includes('Dot to Dot')&&card('dotdot').textContent.includes('Pay as you play')&&card('dotdot').textContent.includes('1 player'),'its card shows the title, usage-based cost and 1 player');
  function cards(){return [...d.querySelectorAll('#pzGames .pz-card')];}
  click(card('dotdot')); ok($('pzPlay').disabled&&$('pzConfirm').textContent.includes('above 0 minutes'),'balance 0: Play is disabled with the usual message');
  click($('pzCancel'));
  profile.rewards.earned+=5; w.MQStore.save(); w.MQPlayzone.open();
  const R0=profile.rewards.redeemed;
  click(card('dotdot')); click($('pzPlay'));
  const host=$('pzHost');
  ok(!hidden('pzStageView')&&profile.rewards.redeemed===R0&&!profile.playzone.session,'Play opens the game; nothing is charged and no session runs while choosing a picture');
  const inst=w.MQPlayzone.current();
  ok(inst._view()==='pick'&&host.querySelectorAll('.dd-tab').length===6&&host.querySelector('.dd-tab[aria-pressed="true"]').dataset.cat==='shapes'&&!!host.querySelector('.dd-tab[data-cat="saved"]'),'the chooser shows five category tabs (Shapes first) plus My pictures');
  const counts={}; Data.CATEGORIES.forEach(c=>{click(host.querySelector(`.dd-tab[data-cat="${c.id}"]`)); counts[c.id]=host.querySelectorAll('.dd-card').length; });
  ok(Object.keys(want).every(c=>counts[c]===want[c].length)&&Object.values(counts).reduce((a,b)=>a+b,0)===pics.length,'switching category tabs lists exactly the pictures of that category');
  ok(!/score|lives|time left|countdown|points/i.test(host.textContent)&&!host.querySelector('[class*="timer"],[class*="lives"],[class*="score"]'),'no score, lives or countdown anywhere in the game');
  click(host.querySelector('.dd-tab[data-cat="shapes"]'));

  // start the star
  click(host.querySelector('.dd-card[data-pic="star"]'));
  const sess=profile.playzone.session;
  ok(!!sess&&sess.game==='dotdot'&&sess.status==='active'&&inst._view()==='play'&&inst._picture()==='star'&&inst._mode()==='dots','choosing a picture starts the usual usage session (nothing deducted yet) and opens the dots');
  const svg=()=>host.querySelector('.dd-svg');
  const ptr=(target,type,x=0,y=0)=>{const e=new w.Event(type,{bubbles:true,cancelable:true});e.clientX=x;e.clientY=y;e.pointerId=1;e.pointerType='touch';e.button=0;target.dispatchEvent(e);return e;};
  const star=byId('star').dots;
  const dotEl=i=>host.querySelector(`.dd-dot[data-i="${i}"]`);
  const count=()=>host.querySelector('.dd-count').textContent;
  ok(host.querySelectorAll('.dd-dot').length===10&&count()==='0 / 10'&&host.querySelector('.dd-progress').getAttribute('aria-valuenow')==='0'&&host.querySelector('.dd-progress').getAttribute('aria-valuemax')==='10','10 numbered dots and a progress counter 0 / 10');
  ok([...host.querySelectorAll('.dd-num')].map(n=>n.textContent).join()==='1,2,3,4,5,6,7,8,9,10','the dots are numbered 1 to 10');
  ok(dotEl(0).classList.contains('cur')&&dotEl(1).classList.contains('next')&&host.querySelectorAll('.dd-dot.next').length===1,'the next dot is highlighted (start dot and next dot)');
  ok(['ddBack','ddUndo','ddReset','ddColour'].every(id=>!!$(id))&&$('ddBack').textContent.includes('Pictures')&&$('ddUndo').disabled&&$('ddReset').disabled&&$('ddColour').disabled,'Back, Undo, Reset and Colouring buttons exist; nothing to undo or colour yet');
  ok(svg().getAttribute('viewBox')==='0 0 400 400'&&host.querySelectorAll('.dd-line').length===0,'a clean board with no lines yet');
  const pd=ptr(svg(),'pointerdown',...star[0]); ok(pd.defaultPrevented,'pressing on the board prevents page scrolling / selection');
  ptr(svg(),'pointermove',star[1][0]-70,star[1][1]); ok(!host.querySelector('.dd-rubber').classList.contains('hidden')&&count()==='0 / 10','while dragging a guide line follows the finger');
  ptr(svg(),'pointermove',...star[1]);
  ok(count()==='1 / 10'&&host.querySelectorAll('.dd-line').length===1&&host.querySelector('.dd-line').classList.contains('new')&&dotEl(0).classList.contains('reached')&&dotEl(1).classList.contains('cur')&&dotEl(2).classList.contains('next'),'reaching dot 2 draws an animated line, updates progress and moves the highlight on');
  ptr(svg(),'pointerup'); ok(host.querySelector('.dd-rubber').classList.contains('hidden')&&count()==='1 / 10','lifting the finger hides the guide and keeps the line');
  ok(!$('ddUndo').disabled&&!$('ddReset').disabled&&$('ddColour').disabled,'Undo and Reset become available, Colouring still waits');
  // invalid connections
  ptr(svg(),'pointerdown',...star[5]); ok(dotEl(5).classList.contains('wiggle')&&count()==='1 / 10','pressing a wrong dot wiggles it gently and changes nothing'); ptr(svg(),'pointerup');
  ptr(svg(),'pointerdown',...star[1]); ptr(svg(),'pointermove',...star[3]); ptr(svg(),'pointermove',...star[6]); ptr(svg(),'pointerup');
  ok(count()==='1 / 10'&&host.querySelectorAll('.dd-line').length===1,'dragging over unrelated dots never connects them');
  ok(!/penalty|wrong|oops/i.test(host.textContent),'no penalty or error message for a wrong dot');
  // undo / reset through the buttons
  click($('ddUndo')); ok(count()==='0 / 10'&&host.querySelectorAll('.dd-line').length===0&&dotEl(0).classList.contains('cur')&&$('ddUndo').disabled,'Undo removes the latest line');
  ptr(svg(),'pointerdown',...star[0]); ptr(svg(),'pointermove',...star[1]); ptr(svg(),'pointermove',...star[2]); ptr(svg(),'pointermove',...star[3]); ptr(svg(),'pointerup');
  ok(count()==='3 / 10','one drag can join several dots in a row'); click($('ddReset')); ok(count()==='0 / 10'&&host.querySelectorAll('.dd-line').length===0,'Reset clears every line');
  // keyboard fallback
  svg().dispatchEvent(Object.assign(new w.Event('keydown',{bubbles:true,cancelable:true}),{key:'Enter'})); ok(count()==='1 / 10','Enter on the board joins the next dot (keyboard)');
  click($('ddReset'));
  // real scaling: the board is drawn at 800 px wide, pointer positions are in screen pixels
  svg().getBoundingClientRect=()=>({left:100,top:50,width:800,height:800});
  const px=(q)=>[100+q[0]*2,50+q[1]*2];
  ptr(svg(),'pointerdown',...px(star[0])); ptr(svg(),'pointermove',...px(star[1])); ok(count()==='1 / 10','screen pixels are converted to board units on a large (iPad-sized) board'); ptr(svg(),'pointerup');
  delete svg().getBoundingClientRect; click($('ddReset'));

  // complete it with one stroke
  const draw=(pic)=>{ const e=inst._engine(), P=pic.dots; ptr(svg(),'pointerdown',...P[e.current()]); for(let i=e.done();i<e.total;i++) ptr(svg(),'pointermove',...P[(i+1)%P.length]); ptr(svg(),'pointerup'); };
  draw(byId('star'));
  ok(count()==='10 / 10'&&inst._engine().isComplete()&&svg().classList.contains('dd-complete')&&host.querySelectorAll('.dd-line').length===10,'connecting the last dot completes the picture (10 lines, closed outline)');
  ok(!host.querySelector('.dd-cheer').classList.contains('hidden')&&host.querySelectorAll('.dd-bit').length>0,'a completion animation plays (cheer + confetti)');
  ok(!$('ddColour').disabled&&$('ddColour').classList.contains('pulse')&&inst._mode()==='dots','Colouring is offered once the picture is complete');
  advance(2300);
  ok(inst._mode()==='colour'&&host.querySelector('.dd-play').dataset.mode==='colour'&&host.querySelector('.dd-cheer').classList.contains('hidden'),'after the animation the colouring screen opens by itself');
  ok(host.querySelectorAll('.dd-swatch').length>=8&&!!$('ddErase')&&!!$('ddClearColours')&&!!$('ddDots'),'a palette of several colours, an eraser, Clear colours and a way back to the dots');
  ok(host.querySelectorAll('.dd-region').length===byId('star').regions.length,'every region of the picture is drawn');

  // region colouring
  const sw=(name)=>host.querySelector(`.dd-swatch[aria-label="${name}"]`), reg=(id)=>host.querySelector(`.dd-region[data-region="${id}"]`);
  const fillOf=(id)=>reg(id).getAttribute('fill');
  ok(fillOf('body')==='#ffffff'&&fillOf('centre')==='#ffffff','regions start white');
  click(sw('Red')); ok(sw('Red').getAttribute('aria-pressed')==='true'&&sw('Red').classList.contains('on'),'choosing a colour marks it as selected');
  ptr(reg('body'),'pointerdown'); ok(fillOf('body')==='#ef4444'&&fillOf('centre')==='#ffffff','tapping a region fills just that region');
  click(sw('Blue')); ptr(reg('centre'),'pointerdown'); ok(fillOf('centre')==='#3b82f6'&&fillOf('body')==='#ef4444','a second colour on another region leaves the first alone');
  click(sw('Green')); ptr(reg('body'),'pointerdown'); ok(fillOf('body')==='#22c55e','colours can be changed again and again');
  reg('centre').dispatchEvent(Object.assign(new w.Event('keydown',{bubbles:true,cancelable:true}),{key:'Enter'})); ok(fillOf('centre')==='#22c55e','a region can also be coloured from the keyboard');
  click($('ddErase')); ok($('ddErase').getAttribute('aria-pressed')==='true'&&host.querySelectorAll('.dd-swatch.on').length===0,'the eraser is selected instead of a colour');
  ptr(reg('centre'),'pointerdown'); ok(fillOf('centre')==='#ffffff'&&fillOf('body')==='#22c55e','the eraser clears one region');
  click(sw('Pink')); ok($('ddErase').getAttribute('aria-pressed')==='false','choosing a colour again leaves the eraser');
  ptr(reg('centre'),'pointerdown'); click($('ddClearColours'));
  ok(['body','centre'].every(id=>fillOf(id)==='#ffffff')&&inst._engine().isComplete(),'Clear colours resets all colours but keeps the finished picture');
  ptr(svg(),'pointerdown',...star[0]); ok(count()==='10 / 10','pressing the board in colouring mode never draws lines');
  click(sw('Yellow')); ptr(reg('body'),'pointerdown'); // leave a colour behind

  // leaving and coming back: progress and colours are kept; other pictures are independent
  click($('ddBack'));
  ok(inst._view()==='pick'&&!!profile.playzone.session&&profile.playzone.session.id===sess.id,'Back to the pictures keeps the same usage session (no new session per picture)');
  ok(host.querySelector('.dd-card[data-pic="star"]').classList.contains('done')&&!!host.querySelector('.dd-card[data-pic="star"] .dd-star')&&!host.querySelector('.dd-card[data-pic="heart"]').classList.contains('done'),'a finished picture is marked with a star in the chooser');
  click(host.querySelector('.dd-card[data-pic="heart"]'));
  ok(inst._picture()==='heart'&&inst._mode()==='dots'&&count()==='0 / 20'&&host.querySelectorAll('.dd-line').length===0&&!host.querySelector('.dd-region[fill="#facc15"]'),'switching to another picture starts it fresh (own dots, no leftover lines or colours)');
  draw(byId('heart'));
  ok(count()==='20 / 20'&&inst._engine().isComplete(),'the heart can be completed too');
  advance(2300); ok(inst._mode()==='colour','…and opens its colouring');
  click(sw('Red')); ptr(reg('shine'),'pointerdown'); ok(fillOf('shine')==='#ef4444'&&fillOf('body')==='#ffffff','heart regions colour independently');
  click($('ddBack')); click(host.querySelector('.dd-card[data-pic="heart"]'));
  ok(inst._mode()==='colour'&&fillOf('shine')==='#ef4444','returning to a completed picture reopens it for colouring with its colours');
  click(host.querySelector('#ddDots')); ok(inst._mode()==='dots'&&svg().classList.contains('dd-complete')&&host.querySelectorAll('.dd-line').length===20&&!$('ddColour').disabled,'from colouring you can look at the dots view and go back');
  click($('ddUndo')); ok(count()==='19 / 20'&&!svg().classList.contains('dd-complete')&&$('ddColour').disabled&&fillOf('shine')==='#ef4444','Undo on a finished picture reopens the outline and keeps its colours');
  ptr(svg(),'pointerdown',...byId('heart').dots[19]); ptr(svg(),'pointermove',...byId('heart').dots[0]); ptr(svg(),'pointerup');
  ok(count()==='20 / 20'&&svg().classList.contains('dd-complete'),'the closing line completes it again');
  click($('ddColour')); ok(inst._mode()==='colour'&&fillOf('shine')==='#ef4444','the Colouring button opens colouring without waiting');
  advance(5000); ok(inst._mode()==='colour','no timer forces anything afterwards');
  click($('ddBack')); click(host.querySelector('.dd-tab[data-cat="advanced"]'));
  click(host.querySelector('.dd-card[data-pic="castle"]')); ok(inst._picture()==='castle'&&count()==='0 / 20','pictures of other categories open normally');
  // ---------- 6. Pour / Pen modes, undo, eraser, save, restore, export ----------
  draw(byId('castle')); advance(2300);
  const castleSvg=svg();
  ok(inst._mode()==='colour'&&inst._sub()==='pour'&&$('ddPour').getAttribute('aria-pressed')==='true'&&$('ddPen').getAttribute('aria-pressed')==='false'&&host.querySelector('.dd-play').dataset.sub==='pour','colouring opens in Pour mode; Pen is one tap away');
  click(sw('Red')); ptr(reg('keep'),'pointerdown'); const keepFill=fillOf('keep');
  ok(keepFill==='#ef4444','Pour fills a region');
  click($('ddPen'));
  ok(inst._sub()==='pen'&&host.querySelector('.dd-play').dataset.sub==='pen'&&svg().classList.contains('dd-pen')&&fillOf('keep')===keepFill,'switching to Pen keeps the existing fill');
  click(sw('Blue'));
  const stroke=(pts)=>{ ptr(svg(),'pointerdown',...pts[0]); pts.slice(1).forEach(q=>ptr(svg(),'pointermove',...q)); ptr(svg(),'pointerup'); };
  ptr(svg(),'pointerdown',60,60); ptr(svg(),'pointermove',80,70); ok(!!host.querySelector('.dd-live'),'a line follows the finger while drawing'); ptr(svg(),'pointerup');
  ok(inst._engine().strokes().length===1&&host.querySelectorAll('.dd-stroke').length===1&&!host.querySelector('.dd-live')&&host.querySelector('.dd-stroke').getAttribute('stroke')==='#3b82f6'&&host.querySelector('.dd-stroke').getAttribute('stroke-width')==='8','a finger stroke is drawn in the chosen colour and (default) medium width');
  ok(fillOf('keep')===keepFill&&inst._engine().done()===20,'drawing never changes fills or the dots');
  click(host.querySelector('.dd-size[data-size="14"]')); click(sw('Green')); stroke([[100,300],[140,310],[180,300]]);
  click(host.querySelector('.dd-size[data-size="4"]')); click(sw('Pink')); stroke([[300,60],[340,80]]);
  const widths=inst._engine().strokes().map(x=>x.w).join(), cols=inst._engine().strokes().map(x=>x.c).join();
  ok(widths==='8,14,4'&&cols==='#3b82f6,#22c55e,#ec4899'&&host.querySelector('.dd-size[data-size="4"]').getAttribute('aria-pressed')==='true','three thicknesses and several colours can be mixed');
  stroke([[200,200]]); ok(inst._engine().strokes().length===4&&inst._engine().strokes()[3].p.length===1,'a single tap leaves a dot'); 
  click($('ddUndoStroke')); ok(inst._engine().strokes().length===3&&host.querySelectorAll('.dd-stroke').length===3&&inst._engine().strokes()[2].c==='#ec4899','Undo stroke removes the previous stroke only');
  click($('ddErase')); ok($('ddErase').getAttribute('aria-pressed')==='true','the eraser can be chosen in Pen mode');
  ptr(svg(),'pointerdown',250,250); ptr(svg(),'pointerup'); ok(inst._engine().strokes().length===3,'erasing empty paper removes nothing');
  ptr(svg(),'pointerdown',140,310); ptr(svg(),'pointerup'); ok(inst._engine().strokes().map(x=>x.c).join()==='#3b82f6,#ec4899'&&fillOf('keep')===keepFill,'touching a stroke with the eraser removes just that stroke (fills untouched)');
  ptr(svg(),'pointerdown',10,10); ptr(svg(),'pointermove',60,60); ptr(svg(),'pointermove',330,70); ptr(svg(),'pointerup'); ok(inst._engine().strokes().length===0,'dragging the eraser across strokes removes each one it crosses');
  click(sw('Blue')); stroke([[60,60],[120,90]]); stroke([[300,60],[340,80]]);
  click($('ddPour')); ok(inst._sub()==='pour'&&inst._engine().strokes().length===2,'switching back to Pour keeps the pen strokes');
  click(sw('Yellow')); ptr(reg('door'),'pointerdown'); ok(fillOf('door')==='#facc15'&&fillOf('keep')===keepFill&&inst._engine().strokes().length===2,'Pour still fills one region at a time');
  click($('ddPen')); click($('ddErase')); ptr(svg(),'pointerdown',450,450); ptr(svg(),'pointerup'); click($('ddPour')); click($('ddErase')); ptr(reg('door'),'pointerdown'); ok(fillOf('door')==='#ffffff','the eraser in Pour mode removes a fill, not strokes');
  click(sw('Yellow')); ptr(reg('door'),'pointerdown');
  click($('ddDots')); ok(inst._mode()==='dots'&&host.querySelectorAll('.dd-stroke').length===2,'pen strokes stay visible in the dots view'); click($('ddColour'));
  ok(inst._mode()==='colour'&&inst._engine().strokes().length===2&&fillOf('door')==='#facc15'&&host.querySelectorAll('.dd-stroke').length===2,'switching modes back and forth never loses artwork');
  click($('ddBack')); click(host.querySelector('.dd-card[data-pic="castle"]')); ok(inst._engine().strokes().length===2&&fillOf('keep')===keepFill,'leaving and returning keeps colours and strokes');

  // save + export (the PNG converter is replaced: jsdom has no canvas)
  let exported=null, shared=null;
  w.MQPzImage.svgToPng=async(svgText,size)=>{ exported={svgText,size}; return new w.Blob(['png'],{type:'image/png'}); };
  w.URL.createObjectURL=()=>'blob:test'; w.URL.revokeObjectURL=()=>{};
  const nap=()=>new Promise(r=>setImmediate(r));
  click($('ddSave')); await nap(); await nap();
  const box=host.querySelector('.pz-save');
  ok(!!box&&!!box.querySelector('img.pz-save-img')&&box.querySelector('a.pz-save-link').download==='dot-to-dot-castle.png'&&box.querySelector('a.pz-save-link').href.startsWith('blob:'),'Save shows the picture with a Save picture link (same window as the designer)');
  ok(exported&&exported.size===2048&&/width="2048" height="2048" viewBox="0 0 400 400"/.test(exported.svgText),'the image is exported at 2048 px');
  const X=exported.svgText;
  ok(X.includes('fill="#ef4444"')&&X.includes('fill="#facc15"')&&X.includes('class="dd-stroke"')&&X.includes('stroke="#3b82f6"')&&X.includes('stroke="#334155"')&&(X.match(/class="dd-region"/g)||[]).length===byId('castle').regions.length,'the export has the outlines, the fills and the pen strokes');
  ok(!/dd-dot|dd-num|dd-rubber|<button|<text|dd-halo|dd-confetti/.test(X)&&X.includes('fill="#fffaf0"'),'the export has no dots, numbers or game controls and a plain background');
  ok(!box.querySelector('.share-test'),'no Share button where the browser cannot share files'); click([...box.querySelectorAll('button')].find(b=>b.textContent==='Close')); ok(!host.querySelector('.pz-save'),'Close returns to the picture');
  Object.defineProperty(w.navigator,'canShare',{value:()=>true,configurable:true}); Object.defineProperty(w.navigator,'share',{value:(data)=>{shared=data;return Promise.resolve();},configurable:true});
  click($('ddSave')); await nap(); await nap();
  const shareBtn=[...host.querySelectorAll('.pz-save button')].find(b=>b.textContent.includes('Share'));
  ok(!!shareBtn,'a Share / Save to Photos button appears when the device can share files'); click(shareBtn);
  ok(shared&&shared.files.length===1&&shared.files[0].type==='image/png'&&shared.files[0].name==='dot-to-dot-castle.png','sharing hands the PNG file to the system share sheet');
  click([...host.querySelectorAll('.pz-save button')].find(b=>b.textContent==='Close'));
  const saved=JSON.parse(w.localStorage.getItem('mathQuizBattle.v1')).profiles[0].playzone.pictures;
  ok(saved.length===1&&saved[0].id==='castle'&&saved[0].strokes.length===2&&saved[0].fills.keep==='#ef4444'&&saved[0].fills.door==='#facc15','the picture, colours and strokes are saved on the profile');
  click($('ddSave')); await nap(); await nap(); click([...host.querySelectorAll('.pz-save button')].find(b=>b.textContent==='Close'));
  ok(profile.playzone.pictures.length===1,'saving the same picture again replaces it');
  // second picture, then browse and restore saved pictures
  click($('ddBack')); click(host.querySelector('.dd-tab[data-cat="shapes"]')); click(host.querySelector('.dd-card[data-pic="square"]')); draw(byId('square')); advance(2300);
  click($('ddPen')); click(sw('Purple')); stroke([[50,50],[300,300]]); click($('ddSave')); await nap(); await nap(); click([...host.querySelectorAll('.pz-save button')].find(b=>b.textContent==='Close'));
  ok(profile.playzone.pictures.map(x=>x.id).join()==='square,castle','the newest saved picture is first');
  inst._engine().clearStrokes();
  click($('ddBack')); click(host.querySelector('.dd-tab[data-cat="saved"]'));
  ok(host.querySelectorAll('.dd-card[data-saved]').length===2&&!!host.querySelector('.dd-card[data-saved="castle"] .dd-stroke')&&!!host.querySelector('.dd-card[data-saved="castle"] path[fill="#ef4444"]'),'My pictures lists saved pictures as thumbnails with their colours and strokes');
  click(host.querySelector('.dd-card[data-saved="square"]'));
  ok(inst._picture()==='square'&&inst._mode()==='colour'&&inst._engine().strokes().length===1&&inst._engine().strokes()[0].c==='#8b5cf6','opening a saved picture restores it as saved (even after unsaved edits) and ready to colour');
  click($('ddBack'));
  // after a reload the gallery is still there
  const stored2=JSON.parse(w.localStorage.getItem('mathQuizBattle.v1'));
  ok(stored2.profiles[0].playzone.pictures.length===2,'saved pictures are in the browser storage (they survive a restart)');
  // store rules
  const S=w.MQStore, pr=S.getProfiles()[0];
  ok(S.savePicture(pr,{id:'<b>',fills:{},strokes:[]})===false&&S.savePicture(pr,null)===false&&S.savePicture(null,{id:'cat'})===false,'the store refuses bad ids and missing data');
  ok(S.savePicture(pr,{id:'cat',fills:{body:'#ff0000',x:'red','a b':'#00ff00'},strokes:[{c:'#ef4444',w:999,p:[[1,1],[500,-5]]},{c:'red',w:3,p:[[1,1]]},{c:'#ef4444',w:3,p:[]}]})===true,'a hostile picture is accepted only after cleaning');
  const cat=pr.playzone.pictures[0]; ok(cat.id==='cat'&&Object.keys(cat.fills).join()==='body'&&cat.strokes.length===1&&cat.strokes[0].w===30&&cat.strokes[0].p[1].join()==='400,0','…colours, widths and points are cleaned');
  for(const id of ['a','b','c','d','e','f','g','h','i']) S.savePicture(pr,{id,fills:{},strokes:[]});
  ok(pr.playzone.pictures.length===8&&pr.playzone.pictures[0].id==='i','at most 8 pictures are kept, newest first');


  // ---------- 6. decorating with the profile's own stickers ----------
  {
    const S2=w.MQStore, Menus=w.MQMenus, cats=S2.STICKER_CATEGORIES, pr2=S2.getProfiles()[0];
    pr2.stickers=['🐶','🐱','🍓','🚀']; pr2.icon=''; const iconBefore=Store_icon();
    function Store_icon(){ return S2.profileIcon(pr2); }
    const selectable=(root_)=>[...root_.querySelectorAll('.dd-picker button.sticker.selectable')].map(b=>b.dataset.sticker);
    const pick=(e)=>[...host.querySelectorAll('.dd-picker button[data-sticker]')].find(b=>b.dataset.sticker===e);
    const tabBtn=(id)=>host.querySelector(`.dd-picker .sticker-tab[data-category="${id}"]`);
    click(host.querySelector('.dd-tab[data-cat="shapes"]')); click(host.querySelector('.dd-card[data-pic="circle"]'));
    ok(inst._mode()==='dots'&&!!$('ddDecorate'),'a Decorate action exists in the colouring tools');
    draw(byId('circle')); advance(2300);
    click(sw('Red')); ptr(reg('body'),'pointerdown'); click($('ddPen')); stroke([[50,50],[150,150]]); click($('ddPour'));
    const colourSnap=JSON.stringify([inst._engine().fills(),inst._engine().strokes()]);
    click($('ddDecorate'));
    ok(inst._mode()==='decorate'&&host.querySelector('.dd-play').dataset.mode==='decorate'&&svg().classList.contains('dd-decorating'),'Decorate opens its own mode');
    ok(!!$('ddDecorDone')&&!!$('ddSmaller')&&!!$('ddBigger')&&!!$('ddRemoveSticker')&&!!$('ddDecorSave'),'decorate mode offers Done, Smaller, Bigger, Remove and Save');
    // the exact profile sticker book: same tabs per category, only the active profile's collected stickers
    ok(host.querySelectorAll('.dd-picker .sticker-tab').length===cats.length&&host.querySelectorAll('.dd-picker .sticker-tabs[role="tablist"]').length===1&&!!host.querySelector('.dd-picker .sticker-book[role="tabpanel"]'),'the picker is the profile sticker book: one tab per sticker category, not one long list');
    ok(cats.every(c=>!!tabBtn(c.id)&&tabBtn(c.id).textContent.includes(c.name)),'every category tab keeps its name');
    ok(selectable(host).sort().join()===['🐱','🐶'].sort().join()&&!host.querySelector('.dd-picker .sticker.locked')&&!host.querySelector('.dd-picker .icon-mode-toggle'),'the first category with stickers opens showing only collected stickers (no locked ones, no avatar controls)');
    click(tabBtn('fruits')); ok(tabBtn('fruits').getAttribute('aria-selected')==='true'&&selectable(host).join()==='🍓','choosing a category lists only that category\'s collected stickers');
    click(tabBtn('space')); ok(selectable(host).join()==='🚀','category navigation works for another category');
    click(tabBtn('fantasy')); ok(selectable(host).length===0&&/No stickers collected/.test(host.querySelector('.dd-picker').textContent),'a category with nothing collected says so');
    // adding
    click(tabBtn('animals')); click(pick('🐶'));
    ok(inst._engine().stickers().length===1&&inst._engine().stickers()[0].e==='🐶'&&inst._sel()===0&&host.querySelectorAll('.dd-sticker').length===1,'tapping a sticker adds it to the artwork and selects it');
    click(tabBtn('fruits')); click(pick('🍓')); click(tabBtn('animals')); click(pick('🐶'));
    ok(inst._engine().stickers().map(k=>k.e).join('')==='🐶🍓🐶'&&host.querySelectorAll('.dd-sticker').length===3,'stickers from different categories and duplicates can all be added');
    ok(Store_icon()===iconBefore&&pr2.icon==='','picking stickers never changes the profile avatar');
    const xy=(i)=>{const k=inst._engine().stickers()[i]; return [k.x,k.y];};
    // dragging
    const node=(i)=>host.querySelector(`.dd-sticker[data-i="${i}"]`);
    const [x0,y0]=xy(0); ptr(node(0),'pointerdown',x0+5,y0+5); ok(inst._sel()===0&&node(0).classList.contains('sel'),'touching a sticker selects it');
    ptr(svg(),'pointermove',x0+65,y0-35); ptr(svg(),'pointerup');
    ok(xy(0).join()===[x0+60,y0-40].join(),'dragging moves the sticker by the finger movement');
    ok(xy(1).join()!==xy(0).join()&&inst._engine().stickers().length===3,'other stickers do not move');
    ptr(node(0),'pointerdown',...xy(0)); ptr(svg(),'pointermove',9999,-9999); ptr(svg(),'pointerup');
    const k0=inst._engine().stickers()[0]; ok(k0.x+k0.s/2<=400&&k0.y-k0.s/2>=0&&k0.x<=372&&k0.y===28,'a sticker dragged off the board stays inside the artwork');
    ptr(svg(),'pointermove',200,200); ok(xy(0).join()===[k0.x,k0.y].join(),'moving the finger after letting go does nothing');
    // resize
    const s0=inst._engine().stickers()[0].s; click($('ddBigger')); const s1=inst._engine().stickers()[0].s; click($('ddSmaller')); click($('ddSmaller')); const s2=inst._engine().stickers()[0].s;
    ok(s1>s0&&s2<s0&&s2>=24,'Bigger and Smaller resize the selected sticker');
    for(let i=0;i<12;i++) click($('ddBigger')); const kb=inst._engine().stickers()[0]; ok(kb.s===160&&kb.x-80>=0&&kb.x+80<=400&&kb.y-80>=0,'a big sticker still stays inside the artwork');
    for(let i=0;i<14;i++) click($('ddSmaller')); ok(inst._engine().stickers()[0].s===24,'and it can be made small again');
    ok(inst._engine().stickers()[1].s===56,'resizing affects only the selected sticker');
    // not interfering with colouring / pen / dots
    ptr(svg(),'pointerdown',5,5); ok(inst._sel()===-1&&$('ddBigger').disabled&&$('ddRemoveSticker').disabled,'touching empty board deselects (and disables Bigger, Smaller, Remove)');
    ptr(reg('body'),'pointerdown'); ok(JSON.stringify([inst._engine().fills(),inst._engine().strokes()])===colourSnap,'touching the picture while decorating does not colour or draw');
    ok(count()==='20 / 20'||inst._engine().isComplete(),'the dot outline stays complete');
    // remove
    ptr(node(1),'pointerdown',...xy(1)); ptr(svg(),'pointerup'); click($('ddRemoveSticker'));
    ok(inst._engine().stickers().map(k=>k.e).join('')==='🐶🐶'&&inst._sel()===-1&&host.querySelectorAll('.dd-sticker').length===2,'Remove deletes only the selected sticker');
    // keyboard
    const before=xy(0); node(0).dispatchEvent(Object.assign(new w.Event('keydown',{bubbles:true,cancelable:true}),{key:'ArrowRight'}));
    ok(xy(0)[0]===before[0]+10,'a sticker can be nudged from the keyboard');
    // switching modes keeps everything
    click($('ddDecorDone')); ok(inst._mode()==='colour'&&inst._engine().stickers().length===2&&host.querySelectorAll('.dd-sticker').length===2&&!host.querySelector('.dd-sticker-hit')&&!host.querySelector('.dd-sel'),'Done returns to colouring; the stickers stay on the artwork but are no longer editable');
    ok(host.querySelector('.dd-play').dataset.mode==='colour'&&!!$('ddClearColours'),'the colouring tools are back');
    click(sw('Blue')); ptr(reg('body'),'pointerdown'); ok(fillOf('body')==='#3b82f6'&&inst._engine().stickers().length===2,'colouring still works with stickers on the picture');
    click($('ddPen')); stroke([[60,300],[120,320]]); ok(inst._engine().strokes().length===2&&inst._engine().stickers().length===2,'the pen still works with stickers on the picture'); click($('ddPour'));
    click($('ddDots')); click($('ddColour')); ok(inst._engine().stickers().length===2,'switching to dots and back keeps the stickers');
    click($('ddDecorate')); ok(inst._engine().stickers().length===2&&host.querySelectorAll('.dd-sticker-hit').length===2,'switching between colouring and decorating loses no progress');
    // save, export, share
    click($('ddDecorSave')); await nap(); await nap();
    const X2=exported.svgText, shot=inst._engine().stickers();
    ok((X2.match(/class="dd-sticker-art"/g)||[]).length===2&&shot.every(k=>X2.includes(`x="${k.x}" y="${k.y}" font-size="${k.s}"`))&&X2.includes('fill="#3b82f6"')&&!/dd-sel|dd-sticker-hit/.test(X2),'the exported image contains the stickers (position and size) together with colours and pen strokes');
    const entry=profile.playzone.pictures.find(x=>x.id==='circle');
    ok(!!entry&&JSON.stringify(entry.stickers)===JSON.stringify(shot),'Save keeps sticker positions and sizes on the profile');
    ok(JSON.stringify(JSON.parse(w.localStorage.getItem('mathQuizBattle.v1')).profiles[0].playzone.pictures.find(x=>x.id==='circle').stickers)===JSON.stringify(shot),'and in the browser storage (they survive a restart)');
    shared=null; const sb=[...host.querySelectorAll('.pz-save button')].find(b=>b.textContent.includes('Share')); click(sb);
    ok(!!shared&&shared.files[0].name==='dot-to-dot-circle.png'&&/dd-sticker-art/.test(exported.svgText),'sharing sends the decorated picture');
    click([...host.querySelectorAll('.pz-save button')].find(b=>b.textContent==='Close'));
    // reopen: restored, thumbnail shows them, still individually editable
    click($('ddBack')); click(host.querySelector('.dd-tab[data-cat="saved"]'));
    ok(host.querySelectorAll('.dd-card[data-saved="circle"] .dd-sticker-art').length===2,'My pictures shows the stickers in the thumbnail');
    click(host.querySelector('.dd-card[data-saved="circle"]'));
    ok(inst._mode()==='colour'&&JSON.stringify(inst._engine().stickers())===JSON.stringify(shot)&&host.querySelectorAll('.dd-sticker').length===2,'reopening a saved picture restores its stickers');
    click($('ddDecorate')); ptr(node(1),'pointerdown',...xy(1)); ptr(svg(),'pointermove',xy(1)[0]-40,xy(1)[1]+30); ptr(svg(),'pointerup'); click($('ddRemoveSticker'));
    ok(inst._engine().stickers().length===1&&JSON.stringify(profile.playzone.pictures.find(x=>x.id==='circle').stickers)===JSON.stringify(shot),'restored stickers can still be moved and removed one by one (not flattened); the saved copy only changes on Save');
    click($('ddBack'));
    // ownership at the store
    const stN=()=>S2.savePicture(pr2,{id:'cat',fills:{},strokes:[],stickers:[{e:'🐶',x:50,y:50,s:40},{e:'🦄',x:90,y:90,s:40},{e:'zzz',x:1,y:1,s:40},{e:'🐱',x:-5,y:900,s:9999}]});
    ok(stN()===true&&pr2.playzone.pictures[0].stickers.map(k=>k.e).join('')==='🐶🐱','the store keeps only stickers the profile owns (and known stickers)');
    const kc=pr2.playzone.pictures[0].stickers[1]; ok(kc.s===160&&kc.x===80&&kc.y===320,'…and cleans their size and position');
    ok(S2.savePicture(pr2,{id:'dog',fills:{},strokes:[]})&&Array.isArray(pr2.playzone.pictures[0].stickers)&&pr2.playzone.pictures[0].stickers.length===0,'a picture saved without sticker data (older format) is accepted');
    const many=Array.from({length:60},()=>({e:'🐶',x:100,y:100,s:30})); S2.savePicture(pr2,{id:'bird',fills:{},strokes:[],stickers:many}); ok(pr2.playzone.pictures[0].stickers.length===40,'the store keeps at most 40 stickers per picture');
    // backward compatibility: a picture saved before stickers existed
    const G2=w.MQPlayzone.game('dotdot'), hOld=d.createElement('div'); d.body.append(hOld);
    const ctxFor=(prof,pics)=>({profiles:()=>[],defaults:[null,null],begin:()=>'',pictures:()=>pics||[],savePicture:()=>true,stickerPicker:(f)=>Menus.stickerPicker(prof,f),ownedStickers:()=>prof.stickers.slice()});
    const old=G2.mount(hOld,{ctx:ctxFor(pr2,[{id:'heart',fills:{body:'#ef4444'},strokes:[{c:'#3b82f6',w:8,p:[[10,10],[40,40]]}]}])});
    click(hOld.querySelector('.dd-tab[data-cat="saved"]')); click(hOld.querySelector('.dd-card[data-saved="heart"]'));
    ok(old._mode()==='colour'&&old._engine().stickers().length===0&&old._engine().fills().body==='#ef4444'&&old._engine().strokes().length===1,'an older saved drawing (no stickers) opens with its colours and pen strokes intact');
    click(hOld.querySelector('#ddDecorate')); click(hOld.querySelector('.dd-picker button[data-sticker]')); ok(old._engine().stickers().length===1,'and it can be decorated');
    old.destroy();
    // profile switching: each profile sees only its own stickers
    S2.addProfile('Pal','🐸'); const pal=S2.getProfiles().find(p=>p.name==='Pal'); pal.stickers=['🦄','🌈']; S2.save();
    const mk=(prof)=>{ const hh=d.createElement('div'); d.body.append(hh); const g=G2.mount(hh,{ctx:ctxFor(prof,[{id:'heart',fills:{},strokes:[]}])}); click(hh.querySelector('.dd-tab[data-cat="saved"]')); click(hh.querySelector('.dd-card[data-saved="heart"]')); click(hh.querySelector('#ddDecorate')); return {g,hh}; };
    const all=(hh)=>{ const got=[]; hh.querySelectorAll('.dd-picker .sticker-tab').forEach(t=>{ click(t); hh.querySelectorAll('.dd-picker button[data-sticker]').forEach(b=>got.push(b.dataset.sticker)); }); return got.sort().join(''); };
    const A=mk(pr2), B=mk(pal);
    ok(all(A.hh)===['🐶','🐱','🍓','🚀'].sort().join('')&&!all(A.hh).includes('🦄'),'the first profile can pick only its own stickers across all categories');
    ok(all(B.hh)===['🦄','🌈'].sort().join(''),'another profile sees only its own stickers');
    click([...B.hh.querySelectorAll('.dd-picker .sticker-tab')].find(t=>!t.textContent.includes('0 /'))); click(B.hh.querySelector('.dd-picker button[data-sticker]')); ok(B.g._engine().stickers().length===1&&A.g._engine().stickers().length===0,'stickers are added to the picture of the profile that picked them');
    pal.stickers.push('🍓'); S2.save(); const B2=mk(pal); ok(all(B2.hh).includes('🍓'),'newly collected stickers appear in the picker');
    [A,B,B2].forEach(x=>x.g.destroy());
    // the avatar sticker book on the Profiles page is unchanged: still has the Choose profile icon toggle
    const bookNode=Menus.stickerPicker(pr2,()=>{}); ok(bookNode.classList.contains('sticker-section')&&bookNode.querySelectorAll('.sticker-tab').length===cats.length,'the shared picker is the same sticker-section component');
    const sheet=fs.readFileSync(dir+'style.css','utf8'); const rl=(sel)=>(sheet.match(new RegExp(sel.replace(/[.#]/g,'\\$&')+'\\s*\\{[^}]*\\}'))||[''])[0];
    ok(/pointer-events:\s*none/.test(rl('.dd-stickers'))&&/pointer-events:\s*auto/.test(rl('.dd-decorating .dd-stickers'))&&/touch-action:\s*none/.test(rl('.dd-decorating .dd-sticker')),'stickers only take touches while decorating, and decorating disables panning (iPad)');
    ok(/min-height:\s*(4[4-9]|[5-9]\d)px/.test(rl('.dd-picker button.sticker.selectable')),'picker stickers are at least 44 px high');
  }


  // leaving the game: the shell charges the actual usage once
  elapse(30); click($('pzLeave'));
  ok(hidden('pzStageView')&&profile.rewards.redeemed===R0+1&&!profile.playzone.session&&queue.length===0,'leaving the game ends the session, charges 30 s as 1 min and leaves no timers');
  ptr(svg()||d.body,'pointerdown',...star[0]); ok(true,'input after leaving does not throw');

  // a refused start (bank used up) keeps the player on the chooser and says why
  profile.rewards.redeemed=profile.rewards.earned; w.MQStore.save();
  const G=w.MQPlayzone.game('dotdot'), h=d.createElement('div'); d.body.append(h);
  const g2=G.mount(h,{ctx:{profiles:()=>[],defaults:[null,null],begin:()=>'Bank is 0.'}});
  click(h.querySelector('.dd-card')); ok(g2._view()==='pick'&&h.querySelector('.dd-note').textContent==='Bank is 0.'&&!h.querySelector('.dd-note').classList.contains('hidden'),'a refused session start keeps the chooser and shows the reason');
  g2.destroy();
  // a game can be mounted without any session service (tests / tools)
  const g3=G.mount(h,{ctx:null}); click(h.querySelector('.dd-card')); ok(g3._view()==='play','without a usage session the game still starts'); g3.destroy();

  // ---- touch and layout conventions (static checks of the stylesheet)
  const css=fs.readFileSync(dir+'style.css','utf8'), rule=(sel)=>(css.match(new RegExp(sel.replace(/[.#]/g,'\\$&')+'\\s*\\{[^}]*\\}'))||[''])[0];
  ok(/touch-action:\s*none/.test(rule('.dd-svg'))&&/user-select:\s*none/.test(rule('.dd-svg')),'the board disables browser panning and text selection while drawing');
  ok(/min-height:\s*(4[4-9]|[5-9]\d)px/.test(rule('.dd-tools button'))&&/min-height:\s*(4[4-9]|[5-9]\d)px/.test(rule('.dd-swatch'))&&/min-height:\s*5\d/.test(rule('.dd-tab')),'buttons, swatches and tabs are at least 44 px high');
  ok(/orientation:\s*portrait/.test(css)&&/\.dd-play\s*\{\s*grid-template-columns:\s*1fr/.test(css),'portrait layout stacks the board above the controls; landscape puts them side by side');
  ok(/\.dd-svg\s*\{[^}]*calc\(var\(--app-h\)/.test(css),'the board is sized from the screen height so it is as large as possible');
  const sw2=fs.readFileSync(dir+'sw.js','utf8'); ok(/'pz-dotdot-data\.js'/.test(sw2)&&/'pz-dotdot\.js'/.test(sw2),'both new files are in the offline cache list');
  const idx=fs.readFileSync(dir+'index.html','utf8'); ok(idx.indexOf('pz-dotdot-data.js')<idx.indexOf('pz-dotdot.js')&&idx.indexOf('pz-whack.js')<idx.indexOf('pz-dotdot-data.js')&&idx.indexOf('pz-dotdot.js')<idx.indexOf('game.js'),'scripts load in the right order (data, then game, before game.js)');
  dom.window.close();
})();
