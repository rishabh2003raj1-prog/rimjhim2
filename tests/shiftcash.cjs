// Counter cash by notes & coins, shift-wise counts (who, to whom, when) checked against cash bills by time,
// and the day's closing count filled from the last shift count.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, deviceScaleFactor:2 })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `(function(){ var T = fmtDate(new Date());
    settings.openingCash = 1000; settings.openingCashDate = T; settings.shifts = [{name:'Morning',time:'8am - 4pm'},{name:'Evening',time:'4pm - 12am'}];
    staff = [{id:'s1',name:'Ravi',role:'Cashier',status:'Active'},{id:'s2',name:'Sonu',role:'Cashier',status:'Active'}];
    sales = [{id:'b1',date:T,customer:'Counter',amount:500,gst:0,mode:'Cash',order:{no:1,time:'00:01',items:[{name:'Thali',qty:5,price:100}]}},
             {id:'b2',date:T,customer:'Counter',amount:999,gst:0,mode:'UPI',order:{no:2,time:'00:02',items:[]}}];
    purchases = []; expenses = []; cashDays = []; cashMoves = []; shiftCash = []; creditPayments = []; parking = [];
    saveSettings(); saveStaff(); saveSales(); saveCashDays(); saveShiftCash(); renderAll(); showView('counter'); })()`);
  assert(JSON.stringify(await E(p, `[shiftTimes({time:'8am - 4pm'}), shiftTimes({time:'4pm - 12am'}), shiftTimes({time:'7:30am-3:30pm'})]`))==='[["08:00","16:00"],["16:00","24:00"],["07:30","15:30"]]', 'shift times read from "8am - 4pm" etc.');
  // Shift count from the Counter
  await p.click('#ct_shiftcash'); await p.waitForSelector('#sc_save');
  await p.selectOption('#sc_shift', 'Evening'); await p.waitForTimeout(50);
  assert(await p.inputValue('#sc_from')==='16:00', 'shift start time filled from the shift (Evening 4pm → 16:00)');
  await p.selectOption('#sc_shift', 'Morning'); await p.waitForTimeout(50);
  assert(await p.inputValue('#sc_from')==='08:00' && /\d\d:\d\d/.test(await p.inputValue('#sc_time')), 'Morning starts 08:00; shift change time = now');
  await p.selectOption('#sc_by', 'Ravi'); await p.selectOption('#sc_to', 'Sonu');
  await p.click('#sc_save'); await p.waitForTimeout(100);
  assert(/how many of each note and coin/.test(await p.textContent('.err')), 'an empty count is not saved');
  for (const [k, n] of [['n500','2'],['n100','4'],['c10','8'],['c5','4']]) { await p.fill('[data-dn="sc_'+k+'"]', n); }
  await p.waitForTimeout(100);
  const box = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Notes \(6\)\s*₹1,400/.test(box) && /Coins \(12\)\s*₹100/.test(box) && /Total · कुल\s*₹1,500/.test(box), 'notes 2×500 + 4×100 = ₹1,400 (6 notes); coins 8×10 + 4×5 = ₹100 (12 coins); total ₹1,500');
  assert(/Opening cash\s*₹1,000/.test(box) && /Cash bills since opening\s*₹500/.test(box) && /Should be about\s*₹1,500/.test(box) && /Tallies/.test(box), 'should be: opening ₹1,000 + cash bills ₹500 (UPI not counted) = ₹1,500 → tallies');
  await p.screenshot({ path: process.env.S+'/shiftcash_form.png' });
  await p.click('#sc_save'); await p.waitForTimeout(150); await p.click('#dlgBtns button').catch(()=>{});
  assert(await E(p, `shiftCash[0].from`)==='08:00', 'shift start time saved');
  const rec = await E(p, `JSON.stringify(shiftCash.map(function(c){ return [c.shift, c.byName, c.handedTo, c.total, c.notes, c.coins, c.denoms.n500, c.denoms.c5]; }))`);
  assert(rec==='[["Morning","Ravi","Sonu",1500,1400,100,2,4]]', 'saved: Morning, Ravi → Sonu, ₹1,500 = ₹1,400 notes + ₹100 coins, each denomination kept: '+rec);
  // Evening: starts from the morning handover; a later cash bill
  const ev = await E(p, `(function(){ var T = fmtDate(new Date()), m = shiftCash[0];
    var later = { id:'x', date:T, time:'23:59', at:m.at+1000, total:1700 };
    sales.push({id:'b3',date:T,customer:'Counter',amount:250,gst:0,mode:'Cash',order:{no:3,time:'23:58',items:[]}});
    if(m.time >= '23:58') return 'skip';
    var e = shiftExpected(later); sales.pop(); return JSON.stringify([e.start, e.bills, e.expected, e.fromPrev]); })()`);
  assert(ev==='skip' || ev==='[1500,250,1750,true]', 'evening count starts from the morning handover ₹1,500 + its own cash bills ₹250 = ₹1,750: '+ev);
  // Cash screen lists the shift counts
  await E(p, `showView('records'); switchRecordsSub('cash'); renderAll();`); await p.waitForTimeout(150);
  const cv = (await p.textContent('#cashView')).replace(/\s+/g,' ');
  assert(/Shift counts/.test(cv) && /Morning · 08:00 → \d\d:\d\d · Ravi → Sonu/.test(cv) && /₹1,400 notes \+ ₹100 coins/.test(cv) && /tallies/.test(cv), 'Cash screen: Morning count by Ravi → Sonu, notes + coins, tallies');
  await p.screenshot({ path: process.env.S+'/shiftcash_view.png' });
  // Day's closing count: fill from the last shift count
  await E(p, `openCashDayForm(fmtDate(new Date()))`); await p.waitForSelector('#cd_fromshift');
  await p.click('#cd_fromshift'); await p.waitForTimeout(100);
  assert(await p.inputValue('#cd_counted')==='1500' && await p.inputValue('[data-dn="cdn_n500"]')==='2', 'closing count filled from the shift count (₹1,500, 2 × ₹500)');
  await p.fill('[data-dn="cdn_c1"]', '3'); await p.waitForTimeout(50);
  assert(await p.inputValue('#cd_counted')==='1503', 'adding 3 × ₹1 coins updates the cash counted to ₹1,503');
  assert(/^\d\d:\d\d$/.test(await p.inputValue('#cd_time')), 'closing count asks the time (now by default)');
  await p.fill('#cd_counted', '1600'); await p.selectOption('#cd_incharge', 'Ravi'); await p.fill('#cd_float', '1600');
  await p.click('#cd_save'); await p.waitForTimeout(100);
  assert(/add up to ₹1,503 but the cash counted says ₹1,600/.test(await p.textContent('#cd_err')), 'notes & coins must match the cash counted');
  await p.fill('[data-dn="cdn_c1"]', ''); await p.fill('#cd_float', '1500'); await p.click('#cd_save'); await p.waitForTimeout(150); await p.click('#dlgBtns button').catch(()=>{});
  assert(await E(p, `JSON.stringify((function(r){ return [r.counted, r.notes, r.coins, r.denoms.n100]; })(cashDayFor(fmtDate(new Date()))))`)==='[1500,1400,100,4]', 'day record keeps the notes & coins (₹1,400 + ₹100)');
  // Left in counter by notes & coins; the handover is worked out note by note
  await E(p, `closeForm(); openCashDayForm(fmtDate(new Date()))`); await p.waitForSelector('#cd_fldet');
  await p.click('#cd_fldet summary');
  await p.fill('[data-dn="cdf_n500"]', '3'); await p.waitForTimeout(50);
  assert(/More ₹500 notes left in the counter than were counted/.test(await p.textContent('#cd_handbox')), 'cannot leave 3 × ₹500 when only 2 were counted');
  await p.fill('[data-dn="cdf_n500"]', '1'); await p.fill('[data-dn="cdf_c10"]', '8'); await p.fill('[data-dn="cdf_c5"]', '4'); await p.waitForTimeout(50);
  const hb = (await p.textContent('#cd_handbox')).replace(/\s+/g,' ');
  assert(await p.inputValue('#cd_float')==='600' && /Stays in counter\s*₹600/.test(hb) && /To hand over\s*₹900/.test(hb) && /Hand over: ₹500 × 1 · ₹100 × 4/.test(hb), 'left in counter ₹600 (1 × ₹500 + coins ₹100) fills the float; hand over ₹900 = ₹500 × 1 + ₹100 × 4: '+hb);
  await p.screenshot({ path: process.env.S+'/shiftcash_float.png' });
  await p.selectOption('#cd_received', 'Sonu'); await p.click('#cd_save'); await p.waitForTimeout(150); await p.click('#dlgBtns button').catch(()=>{});
  assert(await E(p, `JSON.stringify((function(r){ return [r.floatLeft, r.floatDenoms.n500, r.floatDenoms.c10, r.receivedBy]; })(cashDayFor(fmtDate(new Date()))))`)==='[600,1,8,"Sonu"]', 'float notes & coins saved with the day (₹600: 1 × ₹500, 8 × ₹10 coins), ₹900 handed to Sonu');
  await E(p, `showView('records'); switchRecordsSub('cash'); renderAll();`); await p.waitForTimeout(100);
  assert(/Float kept in counter\s*₹500 × 1 · ₹10 coin × 8 · ₹5 coin × 4/.test((await p.textContent('#cashView')).replace(/\s+/g,' ')), 'Cash screen shows the float by notes & coins');
  // Calendar: shift badges on the dates and the day's shifts in the day panel
  await E(p, `(function(){ var Y = addDays(fmtDate(new Date()), -1);
    sales.push({id:'y1',date:Y,customer:'Counter',amount:800,gst:0,mode:'Cash',order:{no:1,time:'10:00',items:[]}});
    shiftCash.push({ id:'ym', date:Y, shift:'Morning', time:'16:00', at:shiftAt(Y,'16:00'), byName:'Ravi', handedTo:'Sonu', denoms:{n500:1}, total:500, notes:500, coins:0 });
    saveSales(); saveShiftCash(); openCalendarOn(Y); })()`);
  await p.waitForTimeout(200);
  const Y = await E(p, `addDays(fmtDate(new Date()), -1)`), T = await E(p, 'fmtDate(new Date())');
  const badges = await p.$$eval('.daycell[data-date="'+Y+'"] .shb i', a => a.map(x => x.textContent+':'+x.className));
  const exp = await E(p, `JSON.stringify(shiftExpected(shiftCash.find(function(c){ return c.id==='ym'; })))`);
  console.log('   badges '+JSON.stringify(badges)+' '+exp);
  assert(JSON.stringify(badges)==='["M:bad","E:none"]', 'yesterday on the calendar: M red (counted ₹500, should be more), E grey (not counted)');
  const tb = await p.$$eval('.daycell[data-date="'+T+'"] .shb i', a => a.map(x => x.textContent+':'+x.className));
  assert(tb[0]==='M:ok' && tb[1]==='E:none', 'today: M green (tallies), E not counted: '+JSON.stringify(tb));
  const dp = (await p.textContent('#dayPanel')).replace(/\s+/g,' ');
  assert(/By shift/.test(dp) && /Morning · 16:00 · Ravi → Sonu/.test(dp) && /short/.test(dp) && /Evening\s*not counted/.test(dp), 'day panel lists each shift: Morning count (short), Evening not counted');
  await p.screenshot({ path: process.env.S+'/shiftcash_calendar.png', fullPage:false });
  // Add yesterday's missed Evening count from the calendar, with its time
  await p.click('#dayPanel [data-shnew]'); await p.waitForSelector('#sc_time');
  assert(await p.inputValue('#sc_time')==='', 'a past day asks for the time counted');
  await p.selectOption('#sc_shift', 'Evening'); await p.fill('[data-dn="sc_n100"]', '8'); await p.click('#sc_save'); await p.waitForTimeout(100);
  assert(/Type the time/.test(await p.textContent('.err')), 'time needed for a past day');
  await p.fill('#sc_time', '23:30'); await p.dispatchEvent('#sc_time', 'change'); await p.click('#sc_save'); await p.waitForTimeout(150);
  const ye = await E(p, `JSON.stringify(shiftCash.filter(function(c){ return c.date===addDays(fmtDate(new Date()),-1) && c.shift==='Evening'; }).map(function(c){ return [c.time, c.total]; }))`);
  assert(ye==='[["23:30",800]]', 'yesterday Evening saved for that date at 23:30 (₹800): '+ye);
  await E(p, `openCalendarOn(addDays(fmtDate(new Date()), -1))`); await p.waitForTimeout(150);
  assert((await p.$$eval('.daycell[data-date="'+Y+'"] .shb i', a => a.map(x => x.textContent))).join('')==='ME', 'both shifts now show on yesterday');
  assert(/^\d\d:\d\d$/.test(await E(p, `cashDayFor(fmtDate(new Date())).time`)), 'closing count time saved');
  // Notes & coins report, from the calendar day
  await E(p, `openCalendarOn(fmtDate(new Date()))`); await p.waitForTimeout(150);
  assert(/Notes & coins · 2 counts/.test(await p.textContent('#dp_dnrep')), 'calendar day: Notes & coins · 2 counts (shift + closing)');
  if(await p.$('#dlgBg.on')) await p.click('#dlgBtns button'); await p.waitForTimeout(100);
  await p.click('#dp_dnrep'); await p.waitForTimeout(150);
  const T2 = await E(p, 'fmtDate(new Date())');
  assert(await p.$('.dncal [data-drday="'+T2+'"].on.has'), 'report calendar opens on that day (marked as counted)');
  const cards = await p.$$eval('.dncard', a => a.map(x => x.textContent.replace(/\s+/g,'')));
  assert(cards.length===2 && /Morning·08:00→\d\d:\d\d/.test(cards[0]) && /Ravi→Sonu/.test(cards[0]) && /₹500×2₹1,000/.test(cards[0]) && /₹10×8₹80/.test(cards[0]) && /Coins\(12\)₹100/.test(cards[0]), 'shift count with time span, who, and each note / coin: '+cards[0]);
  assert(/Dayclosing/.test(cards[1]) && /Leftincounter:₹500×1/.test(cards[1]), 'closing count with what was left in the counter');
  const wantRows = Y.slice(0,7)===T2.slice(0,7) ? 4 : 2;
  assert(await p.$$eval('.dntab.wide tbody tr', a => a.length)===wantRows, 'whole month table: every count of the month ('+wantRows+')');
  if(Y.slice(0,7)!==T2.slice(0,7)) await p.click('#dr_prev'), await p.waitForTimeout(100);
  await p.click('.dncal [data-drday="'+Y+'"]'); await p.waitForTimeout(100);
  assert((await p.$$eval('.dncard', a => a.length))===2, 'tap yesterday: its 2 shift counts');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout:20000 }).catch(()=>null), p.click('#dr_pdf')]);
  assert(dl && /Notes_Coins_\d{4}-\d\d\.pdf$/.test(dl.suggestedFilename()), 'month PDF: '+(dl && dl.suggestedFilename()));
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
