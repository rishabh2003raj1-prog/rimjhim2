// Billing style per outlet, set once in Counter → Settings (never switched on the Counter):
// Cafe = token billing (rush hour) on every phone, with one-off Delivery / Zomato bills;
// Restaurant = waiters and indoor / outdoor tables, and a table can hold several bills at the same time.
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
const dlg = async (p, re) => { const btns = await p.$$('#dlgBtns button'); for(const x of btns){ if(re.test(await x.textContent())){ await x.click(); return true; } } return false; };
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  await E(O, `menuItems=[{id:'chai',name:'Chai',category:'Tea',price:20,veg:'veg',active:true},{id:'thali',name:'Veg Thali',category:'Thali',price:120,veg:'veg',active:true}];
    liveOrders=[]; sales=[]; settings.tables=['Table 1','Table 2','Garden 1']; settings.tableZones={'Garden 1':'out'}; saveMenu(); saveLive(); saveSales(); saveSettings(); showView('counter'); setCounterCat('__all'); renderAll();`);
  assert(!(await O.$('#ct_rush')), 'no Rush hour switch on the Counter');
  // ---------- Settings: Cafe ----------
  await E(O, 'openUpiSettings()'); await O.waitForTimeout(150);
  const opts = await O.$$eval('#up_style option', a => a.map(x => x.value));
  assert(JSON.stringify(opts)==='["","cafe","restaurant"]', 'Settings: Billing style — standard / cafe / restaurant');
  assert(/3 \(2 indoor · 1 outdoor\)/.test(await O.textContent('#sheet')), 'Settings: tables with indoor / outdoor count');
  await O.selectOption('#up_style', 'cafe'); await O.waitForTimeout(100);
  assert(/tokens/.test(await O.textContent('#up_stylenote')) && !(await O.isVisible('#up_multiwrap')) && !(await O.isVisible('#up_waiterwrap')), 'Cafe explained; no table / waiter options');
  await O.click('#up_save'); await O.waitForTimeout(300); await synced(O);
  assert(await E(O, 'settings.serviceStyle')==='cafe' && await E(O, 'rushOn()') && !(await E(O, 'waiterOn()')), 'saved: token billing on, waiter alerts off');
  await E(O, 'closeForm(); renderAll();');
  assert(await O.$('.rushbar') && !(await O.$('.ctype')), 'Counter: token billing (rush bar)');
  // Another phone of the outlet follows the setting; a reload keeps it
  await O.evaluate(() => fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'bill-1', outlet:'rimjhim', name:'Counter', access:'billing', password:'secret123' }) }));
  const B = await open(b, 'bill-1', 'secret123');
  await E(B, `showView('counter'); renderAll();`);
  assert(await E(B, 'rushOn()') && await B.$('.rushbar'), 'counter phone: token billing too (set for the outlet, not per phone)');
  // One-off delivery in a cafe, then back to tokens
  await E(O, 'renderAll()');
  assert(await O.$('[data-oneoff="delivery"]'), 'Cafe: Other order → Delivery offered');
  await O.click('[data-oneoff="delivery"]'); await O.waitForTimeout(100);
  assert(!(await E(O, 'rushOn()')) && await E(O, 'counterType')==='delivery' && await O.$('#ct_backtok'), 'this one bill is a delivery (with ← Back to tokens)');
  await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.waitForTimeout(100);
  await O.fill('#dl_name', 'Ravi'); await O.fill('#dl_phone', '9876500001'); await O.fill('#dl_addr', 'Ward 3');
  await O.click('#dl_cod'); await O.waitForTimeout(300); await dlg(O, /OK|Next/);
  await E(O, 'closeForm(); renderAll();');
  assert(await E(O, 'rushOn()') && await O.$('.rushbar') && await E(O, `liveOrders.some(function(t){ return t.type==='delivery'; })`), 'after the delivery order: back to tokens');
  // ---------- Settings: Restaurant ----------
  await E(O, 'openUpiSettings()'); await O.waitForTimeout(150);
  await O.selectOption('#up_style', 'restaurant'); await O.waitForTimeout(100);
  assert(await O.isVisible('#up_multiwrap') && await O.isChecked('#up_multibill'), 'Restaurant: several bills per table offered (on)');
  await O.click('#up_save'); await O.waitForTimeout(300); await synced(O); await E(O, 'closeForm(); renderAll();');
  assert(!(await E(O, 'rushOn()')) && await E(O, 'waiterOn()') && await E(O, 'multiBillOn()'), 'saved: tables and waiters, several bills per table');
  await O.click('.ctype [data-ctype="dine"]'); await O.waitForTimeout(100);
  const tz = await O.$$eval('.ctables .tbl', a => a.map(x => x.className.indexOf(' out')>=0 ? 'out' : 'in'));
  assert(JSON.stringify(tz)==='["in","in","out"]', 'tables shown indoor / outdoor: '+tz);
  // Bill 1 on Table 1
  await O.click('[data-table="Table 1"]'); await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.waitForTimeout(200);
  // Same table, a second bill
  await O.click('[data-table="Table 1"]'); await O.waitForTimeout(150);
  assert(/Table 1 · which bill/.test(await O.textContent('#dlgMsg')), 'tapping a table with a bill asks which bill');
  await dlg(O, /New bill on Table 1/); await O.waitForTimeout(100);
  await O.click('.ctile[data-add="thali"]');
  assert(/New bill · Table 1/.test(await O.textContent('#ct_go')), 'button: New bill · Table 1');
  await O.click('#ct_go'); await O.waitForTimeout(200);
  let t1 = await E(O, `ticketsFor('Table 1').map(function(t){ return [t.bill||1, tabTotal(t), ticketLabel(t)]; })`);
  assert(t1.length===2 && t1[0][1]===20 && t1[1][1]===120 && /Table 1 · Bill 1/.test(t1[0][2]) && /Table 1 · Bill 2/.test(t1[1][2]), 'Table 1 holds two bills at once: '+JSON.stringify(t1));
  await E(O, 'renderAll()');
  assert(/2 bills · ₹140/.test(await O.$eval('[data-table="Table 1"]', x => x.textContent)), 'table tile: 2 bills · ₹140');
  // Add to bill 1
  await O.click('[data-table="Table 1"]'); await O.waitForTimeout(150); await dlg(O, /Add to Bill 1/); await O.waitForTimeout(100);
  await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.waitForTimeout(200);
  t1 = await E(O, `ticketsFor('Table 1').map(function(t){ return tabTotal(t); })`);
  assert(JSON.stringify(t1)==='[40,120]', 'adding to Bill 1 leaves Bill 2 alone: '+JSON.stringify(t1));
  // Without several bills: one bill per table as before
  await E(O, `settings.multiBill = false; saveSettings(); renderAll();`);
  await O.click('[data-table="Table 2"]'); await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.waitForTimeout(150);
  await O.click('[data-table="Table 2"]'); await O.waitForTimeout(100); await O.click('.ctile[data-add="chai"]');
  assert(!(await O.$('#dlgBg.on')) && /Add to Table 2/.test(await O.textContent('#ct_go')), 'with the option off: one bill per table (no question)');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
