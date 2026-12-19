// Counter: search dishes by typing (English / Hindi name, section, spelling slips) or by voice ("2 chai" adds 2).
// Owner: Items sold — every menu item, today / week / month / custom, with change vs the period before, and a PDF.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata', acceptDownloads:true });
  // A fake speech recogniser: the next start() "hears" window.__heard.
  await ctx.addInitScript(() => {
    window.webkitSpeechRecognition = function(){ var r = this; r.start = function(){ setTimeout(function(){
      var alts = (window.__heard||[]).map(function(t){ return { transcript:t }; }); r.onresult && r.onresult({ results:[alts] }); r.onend && r.onend(); }, 50); }; r.abort = function(){}; };
    window.SpeechRecognition = window.webkitSpeechRecognition;
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:60000 }).catch(()=>{});
  await p.waitForTimeout(800);
  await E(p, `menuItems=[
      {id:'mchai',name:'Masala Chai',localName:'मसाला चाय',category:'Tea',price:20,active:true},
      {id:'gchai',name:'Ginger Chai',category:'Tea',price:25,active:true},
      {id:'ptk',name:'Paneer Tikka',category:'Starters',price:180,active:true},
      {id:'cdosa',name:'Masala Dosa',category:'South Indian',price:90,active:true},
      {id:'coff',name:'Cold Coffee',category:'Coolers',price:70,active:true},
      {id:'idli',name:'Idli',category:'South Indian',price:50,active:true}];
    sales=[]; dishLog=[]; liveOrders=[]; saveMenu(); saveSales(); saveDishLog(); saveLive(); settings.serviceStyle=''; saveSettings();
    showView('counter'); setCounterType('take'); setCounterCat('__all'); renderAll();`);
  // ---------- typed search ----------
  const found = async () => p.$$eval('#ct_menu .ctile[data-add]', a => a.map(x => x.getAttribute('data-add')));
  await p.fill('#ct_q', 'chai'); await p.waitForTimeout(80);
  assert(JSON.stringify(await found())==='["gchai","mchai"]' && /2 found/.test(await p.textContent('#ct_menu')), 'chai → Ginger Chai, Masala Chai');
  assert(await p.evaluate(() => document.activeElement.id)==='ct_q', 'typing keeps the cursor in the search box');
  await p.fill('#ct_q', 'masala'); await p.waitForTimeout(80);
  assert(JSON.stringify((await found()).sort())==='["cdosa","mchai"]', 'masala → Masala Chai, Masala Dosa');
  await p.fill('#ct_q', 'paner tika'); await p.waitForTimeout(80);
  assert(JSON.stringify(await found())==='["ptk"]', 'spelling slip "paner tika" → Paneer Tikka');
  await p.fill('#ct_q', 'चाय'); await p.waitForTimeout(80);
  assert((await found()).indexOf('mchai')>=0, 'Hindi "चाय" → मसाला चाय: '+JSON.stringify(await found()));
  await p.fill('#ct_q', 'south'); await p.waitForTimeout(80);
  assert(JSON.stringify((await found()).sort())==='["cdosa","idli"]', 'section name "south" → its dishes');
  await p.fill('#ct_q', 'cold cof'); await p.waitForTimeout(80);
  await p.click('#ct_menu .ctile[data-add="coff"]'); await p.click('#ct_menu .ctile[data-add="coff"]'); await p.waitForTimeout(80);
  assert(await E(p, 'counterOrder.coff')===2 && /2/.test(await p.textContent('#ct_menu .ctile[data-add="coff"] .cqty')), 'tap a result twice → 2 Cold Coffee on the bill');
  await p.fill('#ct_q', 'pizza'); await p.waitForTimeout(80);
  assert(/No dish matches/.test(await p.textContent('#ct_menu')), 'no match → message');
  await p.click('#ct_qx'); await p.waitForTimeout(80);
  assert(await p.inputValue('#ct_q')==='' && (await found()).length===6, '✕ clears: all dishes again');
  await p.fill('#ct_q', 'idli'); await p.waitForTimeout(50); await p.click('.ccats [data-cat="Tea"]'); await p.waitForTimeout(80);
  assert(await p.inputValue('#ct_q')==='' && JSON.stringify((await found()).sort())==='["gchai","mchai"]', 'tapping a section clears the search');
  // ---------- English dish names heard / typed in Hindi letters (sound-alike) ----------
  const snd = await E(p, `(function(){ var items = ['Fresh lime soda','Kala khatta','Aam panna','Mint mojito','Watermelon mojito','Orange mojito','Green apple mojito','Mango shake','Oreo shake','Strawberry shake','Classic cold coffee','Steam veg. Momo','Chilli potato'].map(function(n,i){ return { id:'s'+i, name:n, category:'X', price:99, active:true }; });
    var q = { 'ऑरेंज मोजीतो':'Orange mojito', 'कलकत्ता':'Kala khatta', 'लाइम सोड़ा':'Fresh lime soda', 'वाटरमेलन मोहित':'Watermelon mojito', 'मैंगो शेक':'Mango shake', 'ओरियो शेक':'Oreo shake', 'आम पना':'Aam panna', 'मोमोज':'Steam veg. Momo', 'चिली पोटैटो':'Chilli potato', 'कोल्ड कॉफी':'Classic cold coffee' };
    return Object.keys(q).map(function(k){ var r = searchDishes(items, k); return [k, q[k], r.length ? r[0].name : '-', r.length]; }); })()`);
  snd.forEach(x => assert(x[2]===x[1], 'heard "'+x[0]+'" → '+x[1]+' (got '+x[2]+')'));
  assert(snd.find(x => x[0]==='ओरियो शेक')[3]===1 && snd.find(x => x[0]==='मैंगो शेक')[3]===1, 'no look-alike extras (Oreo shake alone, Mango shake alone)');
  const none = await E(p, `searchDishes([{id:'a',name:'Masala Dosa',category:'X',price:1,active:true},{id:'b',name:'Cold Coffee',category:'X',price:1,active:true}], 'समोसा').length`);
  assert(none===0, 'a dish that is not on the menu finds nothing');
  // ---------- voice ----------
  assert(await p.$('#ct_mic'), 'mic button shown where the phone supports voice');
  await p.evaluate(() => { window.__heard = ['2 masala chai']; }); await p.click('#ct_mic'); await p.waitForTimeout(300);
  assert(await E(p, 'counterOrder.mchai')===2 && await p.inputValue('#ct_q')==='masala chai', 'voice "2 masala chai" → 2 Masala Chai added, search shows it');
  await p.evaluate(() => { window.__heard = ['do idli']; }); await p.click('#ct_mic'); await p.waitForTimeout(300);
  assert(await E(p, 'counterOrder.idli')===2, 'voice "do idli" → 2 Idli');
  await p.evaluate(() => { window.__heard = ['chai']; }); await p.click('#ct_mic'); await p.waitForTimeout(300);
  assert(JSON.stringify(await found())==='["gchai","mchai"]' && await E(p, 'counterOrder.gchai||0')===0, 'voice "chai" (no number) → just shows the chais');
  await p.evaluate(() => { window.__heard = ['3 chai']; }); await p.click('#ct_mic'); await p.waitForTimeout(300);
  assert(await E(p, 'counterOrder.mchai')===2 && !(await E(p, 'counterOrder.gchai')), 'voice "3 chai" with two chais → nothing added, pick one');
  // ---------- items sold ----------
  await E(p, `(function(){ var T = fmtDate(new Date()), Y = addDays(T,-1), L = addDays(T,-8);
    function bill(d, id, items){ sales.push({id:id,date:d,customer:'Counter',amount:items.reduce(function(a,i){ return a+i[1]*i[2]; },0),gst:0,mode:'Cash',order:{no:1,time:'10:00',items:items.map(function(i){ return {menuId:i[0],name:i[0],qty:i[1],price:i[2]}; })}});
      items.forEach(function(i){ dishLog.push({id:uid(),date:d,menuId:i[0],qty:i[1],orderId:id}); }); }
    bill(T,'s1',[['mchai',5,20],['ptk',1,180]]); bill(T,'s2',[['mchai',3,20],['cdosa',2,90]]);
    bill(Y,'s3',[['mchai',4,20],['idli',2,50]]); bill(L,'s4',[['coff',6,70]]);
    dishLog.push({id:'t1',date:T,menuId:'gchai',qty:2}); dishLog.push({id:'sm',date:T,menuId:'mchai',qty:5,staffMeal:true});
    saveSales(); saveDishLog(); counterOrder={}; showView('dashboard'); renderAll(); })()`);
  await p.waitForTimeout(300);
  assert(await p.$('#itemsSoldBox .isrow'), 'dashboard: Items sold card');
  await p.click('#is_open'); await p.waitForTimeout(150);
  await p.click('[data-isr="today"]'); await p.waitForTimeout(100);
  let rows = await p.$$eval('#sheet .isrow', a => a.map(x => x.innerText.replace(/\s+/g,' ').trim()));
  assert(/^1 Masala Chai मसाला चाय 8 ₹160/.test(rows[0]), 'today: Masala Chai 8 (staff meal not counted), ₹160: '+rows[0]);
  assert(rows.length===6 && /Not sold · 2/.test(await p.textContent('#sheet')), 'every menu item listed, 2 not sold');
  assert(/Ginger Chai 2 ₹50/.test(rows.join('|')), 'tallied plates counted at the menu price (2 × ₹25)');
  assert(/Masala Chai.*▲4/.test(rows[0]), 'vs yesterday: Masala Chai ▲4 (8 vs 4)');
  const sum = (await p.textContent('.issum')).replace(/\s+/g,' ');
  assert(/13 items sold · 4 of 6 dishes/.test(sum) && /₹570/.test(sum), 'today total: 13 items, 4 of 6 dishes, ₹570: '+sum);
  await p.click('[data-isr="7d"]'); await p.waitForTimeout(100);
  rows = await p.$$eval('#sheet .isrow', a => a.map(x => x.innerText.replace(/\s+/g,' ').trim()));
  assert(/^1 Masala Chai .*12/.test(rows[0]) && /Cold Coffee 0/.test(rows.join('|')), '7 days: Masala Chai 12; Cold Coffee (8 days ago) not in it');
  await p.click('[data-isr="custom"]'); await p.waitForTimeout(100);
  await p.fill('#is_from', await E(p, 'addDays(fmtDate(new Date()),-8)')); await p.dispatchEvent('#is_from', 'change'); await p.waitForTimeout(100);
  assert(/Cold Coffee 6 ₹420/.test((await p.$$eval('#sheet .isrow', a => a.map(x => x.innerText.replace(/\s+/g,' ')))).join('|')), 'custom range from 8 days ago: Cold Coffee 6, ₹420');
  await p.click('[data-iss="amt"]'); await p.waitForTimeout(80);
  assert(/Cold Coffee/.test(await p.textContent('#sheet .isrow')), 'sort by ₹: Cold Coffee (₹420) first');
  await p.click('[data-iss="cat"]'); await p.waitForTimeout(80);
  assert(/Tea · 14 sold/.test(await p.textContent('#sheet')), 'by section: Tea · 14 sold');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout:20000 }).catch(()=>null), p.click('#is_pdf')]);
  assert(dl && /Items_sold_.*\.pdf$/.test(dl.suggestedFilename()), 'PDF: '+(dl && dl.suggestedFilename()));
  assert(!(await E(p, `(function(){ var a = cloud.who; cloud.who = { role:'store', access:'billing', perms:{ dishlog_v1:'append2' } }; var r = canSeeItemsSold(); cloud.who = a; return r; })()`)), 'billing logins do not get the report');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
