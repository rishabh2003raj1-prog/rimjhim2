// P4: the Live orders / Orders to cook boards stay live (orders from another phone show at once, a stale tap is not
// acted on), the kitchen "Make now" summary and Ready chip, the counter's filter chips, new-order alerts, the kitchen
// list surviving a reload with Undo on Clear, the kitchen done cards and the chef's Home "Make now" card.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
async function open(b, errs, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => { window.__said = []; Object.defineProperty(window, 'speechSynthesis', { configurable:true, value:{ speak:(u)=>window.__said.push(u.text), cancel:()=>{} } }); window.SpeechSynthesisUtterance = function(t){ this.text = t; }; });
  await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if (id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForTimeout(2000); return p; }
// Orders as they would arrive from another phone (pollRemote -> applyRemote), then the normal redraw.
// A real second phone (q): it fetches, adds the order and uploads it; then this phone (p) fetches the change.
async function remotePush(q, p, orderJs){
  await E(q, `pollRemote()`); await q.waitForTimeout(700);
  await E(q, `liveOrders.push(${orderJs}); saveLive();`);
  await q.waitForFunction(() => window.__ev('!cloud.dirty[LIVE_KEY] && !cloud.flushing'), null, { timeout:8000 }).catch(()=>{});
  await q.waitForTimeout(300);
  await E(p, `window.__deferredLive = false; pollRemote()`); await p.waitForTimeout(900);
}
// The phone's own upload must be finished first: applyRemote leaves a key alone while this phone still has changes to send.
const settle = (p) => p.waitForFunction(() => window.__ev('!cloud.dirty[LIVE_KEY]'), null, { timeout:5000 }).catch(()=>{});
const SEED = `(function(){ var now = Date.now(), M = 60000, T = fmtDate(new Date());
  menuItems=[{id:'chai',name:'Masala Chai',category:'Tea',price:20,active:true},{id:'thali',name:'Veg Thali',category:'Thali',price:150,active:true,prepTime:12},{id:'momo',name:'Veg Momos',category:'Momos',price:60,active:true}];
  liveOrders=[
    { id:'a1', no:1, date:T, type:'dine', table:'Table 1', status:'cooking', at:now-20*M, time:'10:00', steps:{}, items:[{menuId:'thali',name:'Veg Thali',qty:2,price:150,round:1},{menuId:'chai',name:'Masala Chai',qty:2,price:20,round:1}] },
    { id:'a2', no:2, date:T, type:'take', status:'cooking', at:now-5*M, time:'10:15', paid:true, steps:{}, items:[{menuId:'chai',name:'Masala Chai',qty:3,price:20}] },
    { id:'a3', no:3, date:T, type:'take', status:'ready', at:now-9*M, time:'10:11', paid:true, steps:{}, items:[{menuId:'momo',name:'Veg Momos',qty:1,price:60}] }];
  saveMenu(); saveLive(); renderAll(); })()`;
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await open(b, errs, '', '1234');
  await E(p, SEED);
  await settle(p);
  const q = await open(b, errs, '', '1234');   // a second phone signed in to the same cafe

  // ---- Orders to cook: one "Make now" summary, the guide said once, the board stays live ----
  await E(p, `showView('kitchen'); kView='home'; renderKitchen(); openLiveOrders(true);`);
  assert(/Orders to cook/.test(await p.textContent('#sheet h2')) && await p.getAttribute('#sheet h2', 'data-k')==='1', 'Orders to cook keeps its title, marked as the live kitchen board');
  const make = (await p.textContent('.lvmake')).replace(/\s+/g,' ');
  assert(/Make now/.test(make) && /5\s*×\s*Masala Chai/.test(make) && /2\s*×\s*Veg Thali/.test(make), 'Make now adds up each dish over the orders (5 chai, 2 thali): '+make.slice(0,120));
  assert(/2 orders/.test(make) && /oldest/.test(make) && await p.$('.lvmake .lvst.late'), 'status line: 2 orders, oldest, late in brick');
  assert((await p.$$('#sheet .ltk .lguide')).length===0 && (await p.$$('#sheet .lvmake .lguide')).length===1, 'kitchen guide shown once, not on every card');
  await p.waitForTimeout(1200); await settle(p);   // no redraw within a second of a touch on the sheet
  await remotePush(q, p, `{ id:'a4', no:4, date:fmtDate(new Date()), type:'take', status:'cooking', at:Date.now(), time:nowHM(), steps:{}, items:[{menuId:'momo',name:'Veg Momos',qty:2,price:60}] }`);
  let r = await E(p, `({ ok: liveOrders.some(function(t){ return t.id==='a4'; }), deferred: Object.keys(cloud.deferred).indexOf(LIVE_KEY)>=0 })`);
  assert(r.ok && !r.deferred, 'an order from another phone is applied while the board is open (not held back)');
  assert((await p.$$('#sheet .ltk')).length===3 && await p.$('#sheet .ltk.lnew'), 'the open board redraws with the new order, marked as new');
  // A tap on a card another phone already moved on is not acted on
  await E(p, `liveOrders.find(function(t){ return t.id==='a2'; }).status = 'ready';`);
  await p.click('#sheet .ltk.take [data-lstep][data-from="cooking"]');
  await p.waitForTimeout(150);
  assert(await E(p, `liveOrders.find(function(t){ return t.id==='a2'; }).status`)==='ready', 'stale Food ready tap does not move the order on again');
  // Food ready: saved at once, Ready chip, then the card leaves
  await p.click('#sheet .ltk.dine [data-lstep]');
  assert(await E(p, `liveOrders.find(function(t){ return t.id==='a1'; }).status`)==='ready', 'Food ready saves at once');
  assert(/Ready/.test(await p.textContent('#sheet .lvdone')), 'the button turns into a Ready chip');
  await p.waitForTimeout(900);
  assert(!(await p.$('#sheet .ltk.dine')) && (await p.$$('#sheet .ltk')).length===1, 'the ready card leaves the list after the fade');
  await E(p, `closeForm()`);

  // ---- Counter Live orders: next job first, filter chips reset on every open ----
  await E(p, `showView('counter'); openLiveOrders(false);`);
  const first = await p.textContent('#sheet .ltk .ltkh b');
  assert(await E(p, `liveOrders.filter(function(t){ return t.status==='ready'; }).length`)>=2 && /Takeaway|Table/.test(first), 'counter board opens');
  r = await E(p, `Array.prototype.map.call(document.querySelectorAll('#sheet .ltk'), function(c){ return c.querySelector('[data-lstep]') ? c.querySelector('[data-lstep]').getAttribute('data-from') : ''; })`);
  assert(r[0]==='ready', 'ready orders come first on the counter board: '+JSON.stringify(r));
  const chips = await p.$$eval('#sheet .lvchips [data-lvf]', a => a.map(x => x.getAttribute('data-lvf')));
  assert(chips[0]==='all' && chips.indexOf('ready')>0 && chips.indexOf('cooking')>0, 'filter chips: All, ready, cooking: '+JSON.stringify(chips));
  await p.click('#sheet [data-lvf="cooking"]'); await p.waitForTimeout(100);
  r = await E(p, `Array.prototype.map.call(document.querySelectorAll('#sheet .ltk [data-lstep]'), function(b){ return b.getAttribute('data-from'); })`);
  assert(r.length===1 && r[0]==='cooking', 'cooking chip shows only the cooking order: '+JSON.stringify(r));
  await E(p, `closeForm(); openLiveOrders(false);`);
  assert(await p.getAttribute('#sheet [data-lvf="all"]', 'aria-pressed')==='true' && (await p.$$('#sheet .ltk')).length===4, 'the filter is back to All when the board opens again');
  await E(p, `closeForm()`);

  // ---- New order alert on the Kitchen screen (another phone), banner opens the list ----
  await settle(p);
  await E(p, `window.__beeps = 0; window.__said = []; waiterBeep = function(){ window.__beeps++; }; showView('kitchen'); kView='home'; renderKitchen();`);
  await remotePush(q, p, `{ id:'a5', no:5, date:fmtDate(new Date()), type:'dine', table:'Table 3', status:'cooking', at:Date.now(), time:nowHM(), steps:{}, items:[{menuId:'chai',name:'Masala Chai',qty:1,price:20,round:1}] }`);
  await p.waitForTimeout(300);
  assert(await E(p, `window.__beeps`)>=1 && await E(p, `__said.indexOf('नया ऑर्डर')>=0`), 'new order from another phone: beep and "नया ऑर्डर"');
  assert(/New order/.test(await p.textContent('#kcBar')) && /Table 3/.test(await p.textContent('#kcBar')), 'banner names the new order');
  await p.click('#kcBar');
  assert(await p.getAttribute('#sheet h2', 'data-k')==='1' && !(await p.$('#kcBar')), 'banner opens Orders to cook and goes away');
  await E(p, `closeForm()`);
  await E(p, `saveLive(); renderAll();`);
  assert(!(await p.$('#kcBar')), 'changes made on this phone never raise the banner');

  // ---- Kitchen list: kept over a reload, Clear acts at once with Undo ----
  await E(p, `(function(){ var T = fmtDate(new Date());
    ingredients=[{id:'pan',name:'Paneer',unit:'g',vendor:'Sharma Dairy',openingStock:500,openingDate:addDays(T,-8),minStock:2000},{id:'on',name:'Onion',unit:'g',openingStock:5000,openingDate:addDays(T,-8)}];
    saveIngredients(); kView='buy'; renderKitchen(); })()`);
  await p.click('[data-kbuy="on"]'); await p.click('#kq_p'); await p.click('#kq_p'); await p.click('#kq_ok');
  await p.click('[data-kbuy="pan"]'); await p.click('[data-kc="2"]'); await p.click('#kq_ok');
  const kcart = async () => (await p.textContent('#kitchenView .cbar .ctot b')).trim()==='2' && !!(await p.$('#kitchenView .cbar .ctot b svg.lic'));
  assert(await kcart(), 'kitchen list has 2 items');
  r = await E(p, `kBasketFor = null; kBasket = {}; renderKitchen(); Object.keys(kBasket).length`);
  assert(r===2 && await kcart(), 'the list comes back after a reload');
  r = await E(p, `localStorage.setItem(kBasketKey(), JSON.stringify({ at:Date.now()-13*3600000, items:{ on:1 } })); kBasketFor = null; kBasket = {}; renderKitchen(); Object.keys(kBasket).length`);
  assert(r===0, 'a list older than 12 hours is not brought back');
  await E(p, `kBasket = { on:1, pan:2 }; kBasketSave(); renderKitchen();`);
  await p.click('#k_clear');
  assert(!(await p.isVisible('#dlgBg.on')) && await E(p, `Object.keys(kBasket).length===0 && !localStorage.getItem(kBasketKey())`), 'Clear list empties it at once, no question');
  assert(/List cleared/.test(await p.textContent('#rjToast')), 'toast says the list was cleared');
  await p.click('#rjToast button');
  assert(await E(p, `kBasket.on===1 && kBasket.pan===2 && !!localStorage.getItem(kBasketKey())`), 'Undo brings the list back');

  // ---- Done card after a kitchen job; the count shows how far it has got ----
  await E(p, `kView='waste'; renderKitchen();`);
  await p.click('[data-kwaste="on"]'); await p.click('#kq_p'); await p.click('[data-kr="Spoiled / expired"]'); await p.click('#kq_ok'); await p.waitForTimeout(200);
  assert(/Wastage saved/.test(await p.textContent('#dlgMsg')) && (await p.$$('#dlgBtns button')).length===1, 'wastage ends on a done card with one OK button');
  await p.click('#dlgBtns button');
  await E(p, `stockAudits = []; kView='count'; renderKitchen();`);
  assert(/Counted 0 of 2/.test(await p.textContent('#kitchenView .kcount')), 'count shows Counted 0 of 2');
  await E(p, `var T = fmtDate(new Date()); stockAudits = ingredients.map(function(g){ return { id:'c'+g.id, date:T, ingredientId:g.id, counted:1 }; }); renderKitchen();`);
  assert(/All counted/.test(await p.textContent('#kitchenView')), 'all items counted: thank-you line, no dialog');

  // ---- Chef Home: "Make now" card under Your work, never "New bill" ----
  assert((await call(p, 'POST', '/api/users', { login:'chef-p4', outlet:'rimjhim', name:'Suresh', access:'chef', password:'secret123' })).status===200, 'created a chef login');
  const C = await open(b, errs, 'chef-p4', 'secret123');
  await E(C, SEED.replace("saveMenu(); saveLive(); ", ""));   // a chef cannot save the menu: only set what this phone shows
  await E(C, `showView('home'); renderHome();`);
  const hv = await C.textContent('#homeView');
  assert(/Your work/.test(hv) && /Make now/.test(await C.textContent('#h_make')) && !/New bill/.test(hv), 'chef Home shows what to make now (and no New bill)');
  await C.click('#h_make');
  assert(await C.getAttribute('#sheet h2', 'data-k')==='1', 'the card opens Orders to cook');

  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
