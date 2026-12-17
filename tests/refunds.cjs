// Change & refunds at the Counter:
// - no change in the counter: part from the counter, the rest given later / kept as advance / paid by someone
//   from their own money (the cafe owes them) / sent from cafe UPI
// - customer sent extra by UPI: cash back from the counter, checked by the owner / manager against the bank
// - customer advance (jama), used up on later udhaar bills
// Counter cash and bank follow every case.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const synced = (p) => p.waitForFunction(() => window.__ev && !window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing'), null, { timeout:30000 }).then(() => p.waitForTimeout(300));
async function open(b, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(id+': '+e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(()=>{});
  await p.waitForTimeout(800); return p;
}
async function bill(p, mode){   // ₹137 bill
  await p.click('.ctile[data-add="thali"]'); await p.click('.ctile[data-add="chai"]'); await p.click('#ct_go'); await p.waitForTimeout(150);
  await p.click('[data-pay="'+mode+'"]'); await p.waitForTimeout(100);
}
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  await E(O, `menuItems=[{id:'chai',name:'Chai',category:'Tea',price:20,veg:'veg',active:true},{id:'thali',name:'Veg Thali',category:'Thali',price:117,veg:'veg',active:true}];
    liveOrders=[]; sales=[]; customers=[]; creditPayments=[]; changeBook=[]; cashMoves=[]; staff=[{id:'s1',name:'Ravi',role:'Cashier',status:'Active'}];
    settings.serviceStyle=''; saveMenu(); saveLive(); saveSales(); saveCustomers(); saveCreditPayments(); saveChangeBook(); saveStaff(); saveSettings();
    showView('counter'); setCounterType('take'); setCounterCat('__all'); renderAll();`);
  const T = await E(O, 'fmtDate(new Date())');
  const till = async () => E(O, `(function(m){ return [r2(m.inflow), r2(m.outflow), m.chgIn, m.chgOut]; })(cashMovement(fmtDate(new Date())))`);
  // ---------- 1. ₹500 for ₹137: counter has ₹300 change, Ravi pays the other ₹63 by UPI ----------
  await bill(O, 'cash'); await O.click('[data-note="500"]'); await O.waitForTimeout(80);
  assert(await O.$('#pp_nochange'), 'change due → "No change in the counter?" offered');
  await O.click('#pp_nochange'); await O.waitForTimeout(150);
  assert(await E(O, 'sales.length')===1 && await E(O, 'sales[0].mode')==='Cash' && await E(O, 'saleTotal(sales[0])')===137, 'the bill is saved first (₹137 cash)');
  assert(/Change due\s*₹363/.test(await O.textContent('#sheet')), 'change screen: ₹363 due');
  await O.fill('#cg_now', '300'); await O.waitForTimeout(50);
  assert(/Rest to return another way: ₹63/.test(await O.textContent('#cg_rest')), 'gave ₹300 from the counter → rest ₹63');
  await O.click('[data-cvia="person"]'); await O.waitForTimeout(50);
  const ppl = await O.$$eval('#cg_person option', a => a.map(x => x.textContent));
  assert(ppl.indexOf('Ravi')>=0 && ppl.indexOf('Owner')<0 && !(await E(O, 'PARTNERS')).some(n => ppl.indexOf(n)>=0) && ppl[ppl.length-1]==='Someone else…', 'Who paid: staff names (no owner / partners) + Someone else: '+JSON.stringify(ppl));
  await O.selectOption('#cg_person', '__other'); await O.waitForTimeout(50);
  assert(await O.isVisible('#cg_pother'), 'Someone else → type a name');
  await O.selectOption('#cg_person', 'Ravi'); await O.selectOption('#cg_pmode', 'UPI'); await O.click('#cg_save'); await O.waitForTimeout(150);
  assert(/Ravi paid ₹63 \(UPI\)\. The cafe owes Ravi/.test(await O.textContent('#sheet')), 'saved: the cafe owes Ravi ₹63');
  await O.click('#cg_ok');
  let t = await till();
  assert(t[0]===200 && t[2]===63, 'counter cash: bill ₹137 + ₹63 extra kept = ₹200 (₹500 in, ₹300 out): '+JSON.stringify(t));
  // ---------- 2. ₹200 for ₹137, no change: give later to Ramu ----------
  await bill(O, 'cash'); await O.click('[data-note="200"]'); await O.click('#pp_nochange'); await O.waitForTimeout(150);
  await O.fill('#cg_cust', 'Ramu'); await O.fill('#cg_phone', '98765 00001'); await O.click('#cg_save'); await O.waitForTimeout(150); await O.click('#cg_ok');
  // ---------- 3. ₹200 for ₹137, known customer: keep ₹63 as advance ----------
  await bill(O, 'cash'); await O.click('[data-note="200"]'); await O.click('#pp_nochange'); await O.waitForTimeout(150);
  await O.click('[data-cvia="advance"]'); await O.click('#cg_save'); await O.waitForTimeout(100);
  assert(/name for the advance/.test(await O.textContent('#cg_err')), 'advance needs a name');
  await O.fill('#cg_cust', 'Sharma ji'); await O.click('#cg_save'); await O.waitForTimeout(150); await O.click('#cg_ok');
  assert(await E(O, `advanceByName('Sharma ji')`)===63, 'Sharma ji has ₹63 advance (jama)');
  t = await till();
  assert(t[0]===137*3+63+63+63 && t[2]===126, 'counter: 3 bills + ₹63 (Ravi) + ₹63 (Ramu owed) + ₹63 (Sharma advance, as udhaar cash): '+JSON.stringify(t));
  // ---------- 4. UPI: customer sent ₹237 for ₹137; ₹100 cash back from the counter ----------
  await bill(O, 'upi'); await O.click('.pupix summary'); await O.fill('#pp_upisent', '237'); await O.click('#pp_upiextra'); await O.waitForTimeout(150);
  assert(await E(O, 'sales[sales.length-1].mode')==='UPI' && /Extra received\s*₹100/.test(await O.textContent('#sheet')) && await O.$('[data-cvia="counter"].on'), 'UPI bill saved; ₹100 extra, cash back from the counter by default');
  await O.click('#cg_save'); await O.waitForTimeout(150); await O.click('#cg_ok');
  t = await till();
  assert(t[3]===100, 'counter: ₹100 out for the extra UPI: '+JSON.stringify(t));
  let bank = await E(O, `bankRows().filter(function(r){ return r.date===fmtDate(new Date()); }).map(function(r){ return r.text+':'+r.amt; })`);
  assert(bank.some(x => /Extra UPI from customer.*:100$/.test(x)) && bank.some(x => /UPI \/ card sales:137/.test(x)), 'bank: UPI ₹137 + extra ₹100: '+JSON.stringify(bank));
  // ---------- 5. next day: Sharma ji buys ₹50 on udhaar → advance used ----------
  await O.click('.ctile[data-add="chai"]'); await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.waitForTimeout(100); await O.click('[data-pay="udhaar"]'); await O.waitForTimeout(100);
  assert(/Sharma ji\s*jama ₹63/.test(await O.textContent('[data-cust="Sharma ji"]')), 'udhaar names show "jama ₹63"');
  await O.click('[data-cust="Sharma ji"]'); await O.waitForTimeout(150); await E(O, 'closeForm()');
  assert(await E(O, `advanceByName('Sharma ji')`)===23 && !(await E(O, `udhaarOwedToUs().some(function(u){ return u.name==='Sharma ji'; })`)), '₹40 bill used the advance: ₹23 left, nothing owed');
  // ---------- board ----------
  await E(O, 'renderAll()');
  assert(/Change & refunds · 3/.test(await O.textContent('#ct_change')), 'Counter button shows 3 open (Ravi, Ramu, 1 to check)');
  await O.click('#ct_change'); await O.waitForTimeout(150);
  let bd = (await O.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/To give back to customers · ₹63/.test(bd) && /Ramu · 9876500001 · ₹63/.test(bd), 'board: give ₹63 back to Ramu');
  assert(/Cafe owes \(paid from own money\) · ₹63/.test(bd) && /Ravi · ₹63 · UPI/.test(bd), 'board: cafe owes Ravi ₹63 (UPI)');
  assert(/Extra UPI to check in the bank · 1/.test(bd) && await O.$('[data-cgv]'), 'board: 1 extra UPI to check; owner can check it');
  assert(/Customer advances \(jama\) · ₹23/.test(bd), 'board: advances ₹23');
  // Ramu comes back: given from the counter
  await O.click('[data-cgs][data-how="counter"]'); await O.waitForTimeout(100); await O.click('#dlgBtns .dlgyes'); await O.waitForTimeout(200);
  // Ravi paid back from counter
  await O.click('[data-cgs][data-how="counter"]'); await O.waitForTimeout(100); await O.click('#dlgBtns .dlgyes'); await O.waitForTimeout(200);
  t = await till();
  assert(t[3]===100+63+63, 'counter: ₹100 extra UPI + ₹63 Ramu + ₹63 Ravi paid out: '+JSON.stringify(t));
  // Verify: not received → bank row dropped, shown in history
  await O.click('[data-cgv][data-ok="0"]'); await O.waitForTimeout(200);
  bd = (await O.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Nothing owed to customers/.test(bd) && /The cafe owes nobody/.test(bd) && /Nothing to check/.test(bd), 'all settled and checked');
  assert(/✗ not received in bank/.test(bd) && /Paid from counter cash/.test(bd), 'history shows the settlements and the failed bank check');
  bank = await E(O, `bankRows().filter(function(r){ return /Extra UPI/.test(r.text); }).length`);
  assert(bank===0, 'not received → no extra UPI in the bank');
  // Advance taken directly
  await O.click('#cgb_adv'); await O.fill('#av_name', 'Mehta'); await O.fill('#av_amt', '500'); await O.selectOption('#av_mode', 'UPI'); await O.click('#av_save'); await O.waitForTimeout(150);
  assert(await E(O, `advanceByName('Mehta')`)===500 && /Mehta/.test(await O.textContent('#sheet')), 'advance of ₹500 from Mehta (UPI) on the board');
  // Change owed without a bill, sent by cafe UPI
  await O.click('#cgb_chg'); await O.fill('#cg_amt', '40'); await O.click('[data-cvia="cafeupi"]'); await O.click('#cg_save'); await O.waitForTimeout(150); await O.click('#cg_ok'); await O.waitForTimeout(100);
  bank = await E(O, `bankRows().filter(function(r){ return /Change sent by cafe UPI/.test(r.text); }).map(function(r){ return r.amt; })`);
  assert(JSON.stringify(bank)==='[-40]', 'change sent by cafe UPI: −₹40 in the bank');
  await synced(O);
  // ---------- billing login: can record, cannot check the bank or pay people back ----------
  await O.evaluate(() => fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'bill-1', outlet:'rimjhim', name:'Ravi', access:'billing', password:'secret123' }) }));
  const B = await open(b, 'bill-1', 'secret123');
  await E(B, `showView('counter'); setCounterType('take'); setCounterCat('__all'); renderAll();`);
  await B.click('.ctile[data-add="chai"]'); await B.click('#ct_go'); await B.waitForTimeout(150); await B.click('[data-pay="upi"]'); await B.waitForTimeout(100);
  await B.click('.pupix summary'); await B.fill('#pp_upisent', '50'); await B.click('#pp_upiextra'); await B.waitForTimeout(150);
  await B.click('[data-cvia="person"]'); await B.waitForTimeout(50);
  assert(await B.inputValue('#cg_person')==='Ravi', 'counter login: Who paid defaults to the staff member using it (Ravi)');
  await B.click('#cg_save'); await B.waitForTimeout(150); await B.click('#cg_ok'); await synced(B);
  await B.click('#ct_change'); await B.waitForTimeout(150);
  const bb = (await B.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Waiting for owner \/ manager to check/.test(bb) && !(await B.$('[data-cgv]')), 'billing: extra UPI waits for the owner / manager check');
  assert(/Owner \/ manager pays it back/.test(bb) && !(await B.$('[data-cgs][data-how="other"]')), 'billing: cannot mark staff as paid back');
  await E(O, 'closeForm()');
  for(let i=0;i<20 && (await E(O, 'changeBook.length'))<9;i++){ await E(O, `pollRemote()`); await O.waitForTimeout(1000); }
  const al = await E(O, `PATTERN_CACHE.at = 0, patternAlerts().filter(function(a){ return a.kind==='refund'; }).map(function(a){ return a.t; })`);
  assert(al.some(x => /1 extra UPI refund to check in the bank \(₹30\)/.test(x)) && al.some(x => /Cafe owes Ravi ₹30/.test(x)), 'owner alerts: check ₹30 UPI; cafe owes Ravi ₹30: '+JSON.stringify(al));
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
