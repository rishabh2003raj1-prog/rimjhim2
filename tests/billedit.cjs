// Billing staff download bill PDFs (Last bill PDF on the Counter, Bill PDF in Today's bills).
// Owner / partner correct a bill (items, payment mode); every edit keeps who, when, why and the bill before.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const synced = (p) => p.waitForFunction(() => window.__ev && !window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing'), null, { timeout:30000 }).then(() => p.waitForTimeout(300));
async function open(b, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata', acceptDownloads:true })).newPage();
  p.on('pageerror', e => errs.push(id+': '+e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(()=>{});
  await p.waitForTimeout(800); return p;
}
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  await E(O, `menuItems=[{id:'chai',name:'Chai',category:'Tea',price:20,veg:'veg',active:true},{id:'dosa',name:'Masala Dosa',category:'South',price:90,veg:'veg',active:true},{id:'idli',name:'Idli',category:'South',price:50,veg:'veg',active:true}];
    liveOrders=[]; sales=[]; dishLog=[]; checks=[]; settings.serviceStyle=''; settings.billInfo={name:'Rimjhim Cafe',address:'Main Road, Town'}; saveMenu(); saveLive(); saveSales(); saveDishLog(); saveChecks(); saveSettings();`);
  await O.evaluate(() => fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'bill-1', outlet:'rimjhim', name:'Counter Raju', access:'billing', password:'secret123' }) }));
  await synced(O);
  // ---------- billing staff: bill, then PDF ----------
  const B = await open(b, 'bill-1', 'secret123');
  await E(B, `showView('counter'); setCounterType('take'); setCounterCat('__all'); renderAll();`);
  await B.click('.ctile[data-add="dosa"]'); await B.click('.ctile[data-add="chai"]'); await B.click('#ct_go'); await B.waitForTimeout(150);
  await B.click('[data-pay="cash"]'); await B.click('#pp_done'); await B.waitForTimeout(200);
  await B.click('.pdone'); await B.waitForTimeout(3000);
  assert(await B.$('#pd_pdf'), 'done screen stays open once touched (time to tap Bill PDF)');
  await E(B, 'closeForm(); renderAll();'); await synced(B);
  assert(/Last bill PDF · #1/.test(await B.textContent('#ct_lastpdf')), 'Counter: Last bill PDF · #1 button for billing staff');
  await B.click('#ct_lastpdf'); await B.waitForTimeout(150);
  let [dl] = await Promise.all([B.waitForEvent('download', { timeout:20000 }).catch(()=>null), B.click('#bp_go')]);
  assert(dl && /\.pdf$/i.test(dl.suggestedFilename()), 'billing downloads the bill PDF: '+(dl && dl.suggestedFilename()));
  await E(B, 'closeForm()'); await B.click('#ct_bills'); await B.waitForTimeout(150);
  assert(await B.$('[data-billpdf]') && !(await B.$('[data-bedit]')), "Today's bills: Bill PDF for billing, no Edit");
  await E(B, 'closeForm()');
  // ---------- owner edits ----------
  await O.waitForTimeout(2500); await E(O, `pollRemote()`); await O.waitForTimeout(1500);
  await E(O, `showView('counter'); renderAll();`);
  await O.click('#ct_bills'); await O.waitForTimeout(150);
  assert(await O.$('[data-bedit]'), 'owner sees Edit on the bill');
  await O.click('[data-bedit]'); await O.waitForTimeout(150);
  // staff billed Dosa + Chai in cash; customer actually had Idli instead of Dosa and paid by UPI
  await O.click('[data-eless="0"]'); await O.waitForTimeout(50);
  await O.selectOption('#be_add', 'idli'); await O.click('#be_addgo'); await O.waitForTimeout(50);
  await O.selectOption('#be_mode', 'UPI'); await O.waitForTimeout(50);
  await O.click('#be_save'); await O.waitForTimeout(100);
  assert(/why/.test(await O.textContent('#be_err')), 'a reason is required');
  await O.click('[data-ber="Wrong item"]'); await O.click('#be_save'); await O.waitForTimeout(300);
  const s = await E(O, `(function(){ var s = sales[0]; return { items: billText(s), amount: saleTotal(s), mode: s.mode, no: s.order.no, by: s.by, edits: s.edits }; })()`);
  assert(s.items==='1× Chai, 1× Idli' && s.amount===70 && s.mode==='UPI' && s.no===1, 'bill corrected: '+s.items+' ₹'+s.amount+' '+s.mode);
  assert(s.by==='bill-1', 'who billed it stays (bill-1)');
  const e = s.edits && s.edits[0];
  assert(e && e.byName==='Owner' && e.reason==='Wrong item' && e.before.items==='1× Masala Dosa, 1× Chai' && e.before.amount===110 && e.before.mode==='Cash' && e.after.amount===70, 'edit kept: who, why, before / after: '+JSON.stringify(e));
  const dl2 = await E(O, `dishLog.filter(function(d){ return d.orderId===sales[0].id; }).map(function(d){ return d.menuId+':'+d.qty; }).sort().join(',')`);
  assert(dl2==='chai:1,idli:1', 'dish counts follow the edit: '+dl2);
  const txt = await O.textContent('#sheet');
  assert(/✏️ Edited by Owner/.test(txt) && /Before: 1× Masala Dosa, 1× Chai · ₹110 · Cash/.test(txt), 'bill row shows the edit and what it was before');
  assert(/Bill 1 edited/.test(txt) && /₹110 → ₹70/.test(txt), 'day summary: Bill 1 edited ₹110 → ₹70');
  assert(await E(O, `checks.filter(function(c){ return c.kind==='billedit'; }).length`)===1, 'edit also logged in checks');
  // edit to split with udhaar
  await O.click('[data-bedit]'); await O.waitForTimeout(150);
  await O.selectOption('#be_mode', 'Split'); await O.waitForTimeout(50);
  await O.fill('[data-bepart="Cash"]', '50'); await O.fill('[data-bepart="Credit"]', '20'); await O.fill('#be_cust', 'Sharma ji'); await O.fill('#be_why', 'Paid part later');
  await O.click('#be_save'); await O.waitForTimeout(300);
  const s2 = await E(O, `[sales[0].mode, sales[0].customer, sales[0].split, sales[0].edits.length, udhaarOwedToUs().map(function(u){ return u.name+':'+u.due; }).join()]`);
  assert(s2[0]==='Split' && s2[1]==='Sharma ji' && s2[2].Credit===20 && s2[3]===2 && s2[4]==='Sharma ji:20', 'second edit: split with udhaar ₹20: '+JSON.stringify(s2));
  await synced(O);
  // the staff phone sees the edit note
  await E(B, `pollRemote()`); await B.waitForTimeout(2000); await B.click('#ct_bills'); await B.waitForTimeout(150);
  assert(/✏️ Edited 2× by Owner/.test(await B.textContent('#sheet')), 'staff phone shows the bill was edited by Owner');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
