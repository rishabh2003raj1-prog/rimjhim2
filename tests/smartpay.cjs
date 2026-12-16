// Smart billing at the Counter:
// - Pay later token: one tap on an indoor / outdoor table + optional comment (recent comments offered again)
// - Cash: coins (₹1 ₹2 ₹5 ₹10), likely notes (₹137 → 140 / 150 / 200 / 500), undo, "rest by UPI / on udhaar"
// - Split bill: part cash, part UPI, part udhaar — one bill, counted right in cash, UPI and udhaar everywhere
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:60000 }).catch(()=>{});
  await p.waitForTimeout(800);
  await E(p, `menuItems=[{id:'chai',name:'Chai',category:'Tea',price:20,veg:'veg',active:true},{id:'thali',name:'Veg Thali',category:'Thali',price:117,veg:'veg',active:true}];
    liveOrders=[]; sales=[]; customers=[]; creditPayments=[]; settings.serviceStyle='cafe'; settings.tables=['Table 1','Table 2','Garden 1','Garden 2']; settings.tableZones={'Garden 1':'out','Garden 2':'out'};
    saveMenu(); saveLive(); saveSales(); saveSettings(); showView('counter'); setCounterCat('__all'); renderAll();`);
  // ---------- Pay later: table + comment ----------
  await p.click('.ctile[data-add="chai"]'); await p.click('#ct_later'); await p.waitForTimeout(150);
  const zones = await p.$$eval('.tzlbl', a => a.map(x => x.textContent));
  assert(zones.length===2 && /Indoor/.test(zones[0]) && /Outdoor/.test(zones[1]), 'token: tables grouped indoor / outdoor');
  assert(await p.$$eval('.tspots [data-spot]', a => a.length)===4 && await p.$('#tb_edit'), 'all 4 tables offered; owner can edit tables there');
  await p.click('[data-spot="Garden 1"]'); await p.waitForTimeout(100);
  assert(await E(p, `liveOrders[0].label`)==='Garden 1' && await p.$('[data-spot="Garden 1"].on'), 'one tap saves the table on the token');
  await p.fill('#tb_note', 'blue shirt'); await p.click('#tb_ok'); await p.waitForTimeout(150);
  let t1 = await E(p, `[liveOrders[0].label, liveOrders[0].spot, liveOrders[0].note]`);
  assert(JSON.stringify(t1)==='["Garden 1 · blue shirt","Garden 1","blue shirt"]', 'token label = table · comment: '+JSON.stringify(t1));
  assert(/Garden 1 · blue shirt/.test(await p.textContent('[data-tab]')), 'token chip shows the table and comment');
  // second token: busy table marked, recent comment offered
  await p.click('.ctile[data-add="thali"]'); await p.click('#ct_later'); await p.waitForTimeout(150);
  assert(/Token 1/.test(await p.$eval('[data-spot="Garden 1"]', x => x.textContent)), 'table with an open token shows "Token 1"');
  assert(await p.$('[data-cmt="blue shirt"]'), 'recent comment offered as a chip');
  await p.click('[data-spot="Table 2"]'); await p.waitForTimeout(80); await p.click('[data-cmt="blue shirt"]'); await p.click('#tb_ok'); await p.waitForTimeout(100);
  assert(await E(p, `liveOrders[1].label`)==='Table 2 · blue shirt', 'tap table + tap comment, no typing');
  // ---------- Cash: coins, likely notes, undo ----------
  await E(p, `liveOrders=[]; saveLive(); counterOrder={}; renderAll();`);
  await p.click('.ctile[data-add="thali"]'); await p.click('.ctile[data-add="chai"]'); await p.click('#ct_go'); await p.waitForTimeout(150);  // ₹137
  await p.click('[data-pay="cash"]'); await p.waitForTimeout(100);
  const sug = await p.$$eval('[data-given]', a => a.map(x => +x.getAttribute('data-given')));
  assert(JSON.stringify(sug)==='[140,150,200,500]', 'likely notes for ₹137: '+sug);
  assert(JSON.stringify(await p.$$eval('[data-coin]', a => a.map(x => x.textContent)))==='["₹1","₹2","₹5","₹10"]', 'coins ₹1 ₹2 ₹5 ₹10');
  await p.click('[data-given="150"]'); await p.waitForTimeout(80);
  const gb = (await p.textContent('.pchange')).replace(/\s/g,''); assert(/back₹13$/.test(gb), '₹150 → give back ₹13: '+gb);
  await p.click('#pp_reset'); await p.click('[data-note="100"]'); await p.click('[data-note="20"]'); await p.click('[data-coin][data-note="10"]'); await p.click('[data-coin][data-note="5"]'); await p.click('[data-coin][data-note="2"]'); await p.waitForTimeout(80);
  assert(await E(p, 'payGiven')===137 && /back₹0$/.test((await p.textContent('.pchange')).replace(/\s/g,'')), 'notes + coins = ₹137 exact');
  await p.click('#pp_undo'); await p.waitForTimeout(80);
  assert(await E(p, 'payGiven')===135 && /₹2 more needed/.test(await p.textContent('.pchange.short')), 'undo takes back the last coin');
  // ---------- short cash → rest by UPI ----------
  await p.click('#pp_reset'); await p.click('[data-note="100"]'); await p.waitForTimeout(80);
  await p.click('[data-rest="UPI"]'); await p.waitForTimeout(100);
  assert(await p.inputValue('[data-part="Cash"]')==='100' && await p.inputValue('[data-part="UPI"]')==='37' && /Adds up/.test(await p.textContent('#pp_left')), 'Rest ₹37 by UPI → split filled: cash 100 + UPI 37');
  await p.click('#pp_split'); await p.waitForTimeout(200);
  let s1 = await E(p, `(function(){ var s = sales[sales.length-1]; return [s.mode, s.split, saleTotal(s), modeAmt(s,'Cash'), modeAmt(s,'UPI'), s.order.items.length]; })()`);
  assert(s1[0]==='Split' && s1[1].Cash===100 && s1[1].UPI===37 && s1[2]===137 && s1[3]===100 && s1[4]===37 && s1[5]===2, 'one bill, Split: '+JSON.stringify(s1));
  assert(/Cash ₹100 \+ UPI ₹37/.test(await p.textContent('.pdone')), 'done screen shows the parts');
  await E(p, 'closeForm()');
  assert(Math.round(await E(p, `cashMovement(fmtDate(new Date())).inflow`))===100, 'cash count gets only the ₹100 cash part');
  // ---------- split with udhaar ----------
  await p.click('.ctile[data-add="thali"]'); await p.click('.ctile[data-add="chai"]'); await p.click('#ct_go'); await p.waitForTimeout(150);
  await p.click('[data-pay="split"]'); await p.waitForTimeout(100);
  assert(!(await p.isVisible('#pp_custwrap')), 'no name asked until there is an udhaar part');
  await p.fill('[data-part="Cash"]', '50'); await p.fill('[data-part="UPI"]', '30'); await p.waitForTimeout(50);
  assert(/₹57 still to cover/.test(await p.textContent('#pp_left')), 'shows what is left: ₹57');
  await p.click('[data-fill="Credit"]'); await p.waitForTimeout(80);
  assert(await p.inputValue('[data-part="Credit"]')==='57' && await p.isVisible('#pp_custwrap'), 'Rest → udhaar ₹57, asks whose name');
  await p.click('#pp_split'); await p.waitForTimeout(100);
  assert(/tap a name/.test(await p.textContent('#pp_err')), 'udhaar part needs a name');
  await p.fill('#pp_scust', 'Ramesh'); await p.click('#pp_split'); await p.waitForTimeout(200); await E(p, 'closeForm()');
  let s2 = await E(p, `(function(){ var s = sales[sales.length-1]; return [s.mode, s.customer, s.split]; })()`);
  assert(s2[0]==='Split' && s2[1]==='Ramesh' && s2[2].Credit===57, 'saved with Ramesh for the udhaar part: '+JSON.stringify(s2));
  const ud = await E(p, `udhaarOwedToUs().map(function(u){ return [u.name, u.due]; })`);
  assert(JSON.stringify(ud)==='[["Ramesh",57]]', 'Udhaar board: Ramesh owes ₹57 (not the whole ₹137): '+JSON.stringify(ud));
  assert(Math.round(await E(p, `cashMovement(fmtDate(new Date())).inflow`))===150, 'cash count: 100 + 50');
  // ---------- one part only → normal bill ----------
  await p.click('.ctile[data-add="chai"]'); await p.click('#ct_go'); await p.waitForTimeout(150);
  await p.click('[data-pay="split"]'); await p.click('[data-fill="UPI"]'); await p.click('#pp_split'); await p.waitForTimeout(200); await E(p, 'closeForm()');
  assert(await E(p, `sales[sales.length-1].mode`)==='UPI' && !(await E(p, `sales[sales.length-1].split`)), 'all in one part saves as a plain UPI bill');
  // ---------- records: edit form keeps the split ----------
  await E(p, `openForm('sale', sales.filter(function(x){ return x.mode==='Split'; })[0])`); await p.waitForTimeout(150);
  assert(await p.inputValue('#f_mode')==='Split' && /Cash ₹100 \+ UPI ₹37/.test(await p.textContent('#sheet')), 'Records → edit sale shows Split with its parts');
  await E(p, 'closeForm()');
  // reports by mode
  const modes = await E(p, `(function(){ var m = {}; sales.forEach(function(x){ saleParts(x).forEach(function(q){ m[q.mode] = (m[q.mode]||0) + q.amt; }); }); return m; })()`);
  assert(modes.Cash===150 && modes.UPI===87 && modes.Credit===57, 'mode totals: '+JSON.stringify(modes));
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
