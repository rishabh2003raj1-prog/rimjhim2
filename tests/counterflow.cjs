// Counter flow (P3): in-place tile taps, the saved counter draft, ✕ with Undo, the table picker,
// the shift count running total and done card, and the store bill that keeps the search.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function open(b, errs){ const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1500); return p; }

(async () => {
  const b = await chromium.launch(); const errs = []; const p = await open(b, errs);
  await E(p, `menuItems=[{id:'c1',name:'Masala Chai',category:'Tea',price:20,veg:'veg',active:true},{id:'c2',name:'Veg Thali',category:'Thali',price:120,veg:'veg',active:true}];
    sales=[]; dishLog=[]; liveOrders=[]; shiftCash=[]; settings.tables=null; settings.openingCash=0; saveMenu(); saveSales(); saveDishLog(); saveLive(); saveShiftCash(); saveSettings();
    setCounterType('take'); renderAll(); showView('counter'); document.querySelector('.ctile[data-add="c1"]').__p3 = 1;`);
  await p.waitForTimeout(300);
  // A tap changes only that tile and the bar
  await p.click('.ctile[data-add="c1"]'); await p.click('.ctile[data-add="c1"]'); await p.click('.ctile[data-add="c2"]');
  assert(await E(p, `document.querySelector('.ctile[data-add="c1"]').__p3===1`), 'tile taps update the tile in place (same element)');
  assert((await p.textContent('.ctile[data-add="c1"] .cqty'))==='2' && await p.$('.ctile[data-add="c1"] .cminus'), 'tile shows 2 and a minus');
  const bar = await p.textContent('.cbar');
  assert(/₹160/.test(bar) && /3 items/.test(bar), 'bar: ₹160 for 3 items: '+bar);
  // The unfinished order is kept on the phone and comes back after a reload
  assert(await E(p, `JSON.stringify(JSON.parse(localStorage.getItem(ctDraftKey())).o)`)==='{"c1":2,"c2":1}', 'counter draft saved');
  await E(p, `var d = localStorage.getItem(ctDraftKey()); counterOrder = {}; ctDraftTried = false; localStorage.setItem(ctDraftKey(), d); renderCounter();`); await p.waitForTimeout(150);
  assert(await E(p, `JSON.stringify(counterOrder)`)==='{"c1":2,"c2":1}' && /Unfinished order restored/.test(await p.textContent('#rjToast')), 'draft restored with a toast');
  assert(!(await p.$('#dlgBg.on')), 'the restore opens no dialog');
  // ✕ clears at once, Undo brings the order back
  await p.click('#ct_clear'); await p.waitForTimeout(100);
  assert(await E(p, `Object.keys(counterOrder).length`)===0 && /Order cleared/.test(await p.textContent('#rjToast')) && !(await p.$('#dlgBg.on')), '✕ clears at once, no question');
  assert(await E(p, `!localStorage.getItem(ctDraftKey())`), 'draft removed with the order');
  await p.click('#rjToast button'); await p.waitForTimeout(100);
  assert(await E(p, `JSON.stringify(counterOrder)`)==='{"c1":2,"c2":1}', 'Undo puts the order back');
  await p.click('#ct_clear'); await p.waitForTimeout(100);
  // Dine-in without a table: the bar button opens a table picker
  await p.click('[data-ctype="dine"]'); await p.click('.ctile[data-add="c1"]'); await p.click('#ct_go'); await p.waitForTimeout(150);
  assert(/Pick a table/.test(await p.textContent('#dlgMsg')) && /Cancel/.test(await p.textContent('#dlgBtns button')), 'picker: message and Cancel first');
  const nt = await E(p, `cafeTables().length`).catch(() => null), np = (await p.$$('[data-pickt]')).length;
  assert(np > 0 && (nt===null || nt===np), 'picker lists the tables: '+np);
  await p.click('[data-pickt]'); await p.waitForTimeout(150);
  assert(!(await p.$('#dlgBg.on')) && await E(p, 'counterTable') && /Send to kitchen/.test(await p.textContent('#ct_go')), 'table picked: dialog closed, bar says Send to kitchen');
  await p.click('#ct_go'); await p.waitForTimeout(200);
  assert(await E(p, `liveOrders.filter(function(t){ return t.type==='dine'; }).length`)===1 && /Sent to kitchen/.test(await p.textContent('#rjToast')) && !(await p.$('#dlgBg.on')), 'sent to the kitchen with a toast, no dialog');
  // Shift count: notes first, the running total stays in the pinned row; the end is a done card
  await p.click('[data-ctype="take"]'); await p.click('#ct_shiftcash'); await p.waitForSelector('#sc_save');
  for (const [k, n] of [['n500','2'],['n100','4'],['c10','8']]) await p.fill('[data-dn="sc_'+k+'"]', n);
  await p.waitForTimeout(100);
  assert(/Total · कुल\s*₹1,480/.test(await p.textContent('#sc_run')) && /Should be about/.test(await p.textContent('#sc_run')), 'running total in the pinned row: '+await p.textContent('#sc_run'));
  assert(await E(p, `(function(){ var s = document.getElementById('sheet'), d = s.querySelector('.dnbox, [data-dn]'), f = document.getElementById('sc_shift'); return !!(d && f && (d.compareDocumentPosition(f) & 4)); })()`), 'note rows come before the shift fields');
  await p.click('#sc_save'); await p.waitForTimeout(200);
  const card = await p.textContent('#dlgMsg');
  assert(/Shift (handed over|counted)/.test(card) && /₹1,480/.test(card) && !/Should be about/.test(card), 'done card: total, no expected amount');
  await p.click('#dlgBtns button');
  // Store bill: a tap keeps the search and does not move the tiles
  await E(p, `settings.storeOn = true; storeItems = [{id:'p1',name:'Parle-G',cat:STORE_CATS[0],unit:'pcs',sell:10,cost:8,open:50,openDate:fmtDate(new Date()),min:5},{id:'p2',name:'Bisleri 1L',cat:STORE_CATS[0],unit:'pcs',sell:20,cost:16,open:24,openDate:fmtDate(new Date()),min:6}];
    storeSales = []; storeCart = {}; saveStoreItems(); saveStoreSales(); showView('records'); switchRecordsSub('store'); storeSub = 'bill'; renderStoreView();`);
  await p.waitForTimeout(300);
  await p.fill('#st_q', 'par');
  await p.click('[data-sadd="p1"]'); await p.click('[data-sadd="p1"]');
  assert(await p.inputValue('#st_q')==='par' && !(await p.isVisible('[data-sadd="p2"]')), 'search kept after taps');
  assert((await p.textContent('[data-sadd="p1"] i'))==='2' && /2× Parle-G/.test(await p.textContent('#st_cart')), 'tile badge 2 and the bill below the grid');
  await E(p, 'renderAll()'); await p.waitForTimeout(100);
  assert(await p.inputValue('#st_q')==='par' && !(await p.isVisible('[data-sadd="p2"]')), 'a sync redraw keeps the search');
  await p.click('[data-spay="Cash"]'); await p.waitForTimeout(150);
  assert(await E(p, `storeSales.length===1 && storeSales[0].total===20`) && /Store bill saved/.test(await p.textContent('#rjToast')), 'store bill saved with a toast');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
