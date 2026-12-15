// Checks for the bug fixes of December 2026 (money, counter, notes, staff, server security).
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const Q = '?outlet=rimjhim';
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
async function open(b, errs, id, pw, route){
  const ctx = await b.newContext({ viewport:{width:400,height:850} }); const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  if (route) await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if (id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForTimeout(1500);
  return { ctx, p };
}
(async () => {
  const b = await chromium.launch(); const errs = [];
  const { p } = await open(b, errs, '', '1234', true);
  const today = await E(p, 'fmtDate(new Date())');

  // ---- money ----
  assert(await E(p, 'rupee(-28200)') === '-₹28,200' && await E(p, 'rupee(1500)') === '₹1,500', 'negative money reads -₹28,200');
  await E(p, `cashDays=[{id:'cd1',date:'${today}',counted:6000,floatLeft:1000}]; sales=[]; purchases=[]; expenses=[]; saveCashDays(); renderAll();`);
  assert(await E(p, 'cashInHand()') === 1000, 'counted today with ₹5,000 handed over: cash in hand is the ₹1,000 float');
  await E(p, `settings.fixedCosts={Rent:25000}; settings.fixedCostHistory=[]; saveSettings();`);
  assert(await E(p, 'fixedCostPlans().length') === 0, 'removing the last bill plan does not bring old amounts back');
  await E(p, `delete settings.fixedCostHistory;`);
  assert(await E(p, 'fixedCostPlans().length') === 1, 'books that never had plans still use the old amounts');
  await E(p, `settings.fixedCostHistory=[]; delete settings.fixedCosts; saveSettings();`);

  // ---- notes reader ----
  const D = (t) => E(p, `parseNoteDate(${JSON.stringify(t)}, '2027-01-02')`);
  assert(await D('sabzi market 20 kg tomato rs 400') === '2027-01-02', '"market 20" is not 20 March');
  assert(await D('2 mayo jar rs 240') === '2027-01-02', '"2 mayo" is not 2 May');
  assert(await D('28 dec 2kg paneer rs 800') === '2026-12-28', '"28 dec" typed on 2 Jan is last December');
  assert(await D('paneer 5 nov 2026 rs 300') === '2026-11-05' && await D('rent 3 september') === '2026-09-03', 'real dates still read');
  const amts = JSON.parse(await E(p, `JSON.stringify(moneyAmounts('Sita advance 3 nov 1500 upi'))`));
  assert(amts.includes(1500) && await E(p, `parseNoteDate('Sita advance 3 nov 1500 upi','2026-12-13')`) === '2026-11-03', '"3 nov 1500": date 3 Nov, amount 1500 (not the year)');
  assert(!(await E(p, `hasWord('500 gram paneer','ram')`)) && await E(p, `hasWord('ram bought milk','Ram')`), 'names match whole words only');
  assert(await E(p, `matchPerson('2 kg rajma rs 300', ['Raj'])`) === null, '"rajma" does not match partner Raj');
  const bill = JSON.parse(await E(p, `JSON.stringify(parseExtraNote('electricity bill received 4100 due 15 nov','2026-11-01'))`));
  assert(!(bill && bill.type === 'udhaarpay') && !(bill && /Whose udhaar/.test(bill.reason||'')), 'bill note with "received … due" is not read as udhaar: '+JSON.stringify(bill).slice(0,90));

  // ---- staff ----
  await E(p, `staff=[{id:'z1',name:'Zed',role:'Helper',salary:9000,status:'Left',joinDate:'2026-07-01',leftDate:'2026-10-31'}];
    attendance=[{id:'za',date:'2026-11-02',staffId:'z1',status:'Absent'},{id:'zb',date:'2026-11-03',staffId:'z1',status:'Absent'}]; saveStaff(); saveAttend();`);
  assert(await E(p, `salaryFor(staffById('z1'),'2026-11').net`) === 0, 'marks after leaving do not make a negative salary');

  // ---- counter / customers ----
  await E(p, `menuItems=[{id:'mc',name:'Chai',price:100,category:'Drinks',active:true}]; customers=[]; creditPayments=[]; saveMenu(); saveCustomers();
    counterType='take'; counterOrder={mc:1}; counterDisc=null; counterMeta={}; finishCounterBill('Credit','Ramesh New',0); closeForm();`);
  assert(await E(p, `customers.some(function(c){ return c.name==='Ramesh New'; })`), 'udhaar to a new name creates the customer');
  const rid = await E(p, `customers.find(function(c){ return c.name==='Ramesh New'; }).id`);
  await E(p, `openCustomerForm('${rid}')`); await p.fill('#cu_name', 'Ramesh Kumar'); await p.click('#cu_save'); await p.waitForTimeout(200);
  assert(await E(p, `customerDue(customers.find(function(c){ return c.id==='${rid}'; }))`) === 100, 'renaming a customer keeps their udhaar');
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'store', access:'billing' }); counterOrder={mc:3}; counterDisc={label:'₹30 off',kind:'amt',value:30};`);
  assert(await E(p, `discountAmt(orderTotal())`) === 30, 'billing discount within 10% is kept');
  await E(p, `counterOrder={mc:1};`);
  assert(await E(p, `discountAmt(orderTotal())`) === 10, 'removing items keeps a billing discount within its 10% limit');
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'owner', access:'owner' }); counterOrder={}; counterDisc=null;`);
  await E(p, `dishLog=[{id:'d1',date:'${today}',menuId:'mc',qty:4}]; saveDishLog(); openMenuForm('mc');`);
  await p.click('#m_delete'); await p.waitForTimeout(150); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(200);
  assert(await E(p, `!!menuById('mc') && menuById('mc').active===false`), 'a dish that was sold is switched off, not deleted');

  // ---- dine-in table: cancel only the newest round; bill at the ordered prices ----
  const ok = () => p.click('#dlgBtns .dlgyes', { timeout:1500 }).catch(()=>{});
  await E(p, `menuItems=[{id:'mg',name:'Veg Maggi',price:60,category:'Food',active:true},{id:'ch',name:'Chai',price:30,category:'Tea',active:true},{id:'rl',name:'Roll',price:90,category:'Food',active:true}];
    saveMenu(); liveOrders=[]; saveLive(); showView('counter');
    counterType='dine'; counterTable='Table 1'; counterOrder={mg:2, rl:1}; counterGo();`); await ok();
  await E(p, `liveOrders[0].status='served'; saveLive(); counterType='dine'; counterTable='Table 1'; counterOrder={ch:1}; counterGo();`); await ok();
  assert(await E(p, `liveOrders.length===1 && liveOrders[0].items.length===3 && liveOrders[0].status==='cooking'`), 'second round added to Table 1');
  await E(p, `openLiveOrders()`); await p.waitForTimeout(150);
  assert(/Cancel the new items only/.test(await p.textContent('#sheet')), 'Live orders offers to cancel only the new items');
  await p.click('[data-lcancel]'); await p.waitForTimeout(150); await ok(); await p.waitForTimeout(150);
  assert(await E(p, `liveOrders[0].status==='served' && liveOrders[0].items.length===2 && !liveOrders[0].items.some(function(i){ return i.menuId==='ch'; })`), 'cancelling removes only the chai; the served round stays');
  await E(p, `closeForm(); menuItems.forEach(function(m){ if(m.id==='mg') m.price=70; }); menuItems = menuItems.filter(function(m){ return m.id!=='rl'; }); saveMenu();
    counterOrder={}; ticketAdvance(liveOrders[0].id);`); await ok(); await p.waitForTimeout(200);
  assert(await E(p, 'orderTotal()') === 210, 'bill uses the ordered prices (2×60 + deleted Roll 90 = 210), not today\'s menu: '+await E(p, 'orderTotal()'));
  await E(p, `counterOrder.mg = 3;`);
  assert(await E(p, 'orderTotal()') === 280, 'a plate added at billing time uses today\'s price (+70)');
  await E(p, `closeForm(); counterOrder={}; counterTicket=null; counterTable=null; counterType='take';`);

  // ---- house rent kept when allowances are edited in a rent-off month ----
  await E(p, `staff=[{id:'hr',name:'Hari',role:'Cook',salary:12000,status:'Active',joinDate:'2026-01-01',houseRent:3000,foodAllowance:500,rentMonths:{'2026-10':false}}]; saveStaff();
    openSalaryMonthForm(staffById('hr'),'2026-10');`); await p.waitForTimeout(150);
  assert(await p.inputValue('#sm_rent') === '3000', 'rent-off month still shows the real rent (3000)');
  await p.fill('#sm_food', '800'); await p.selectOption('#sm_scope', 'from'); await p.click('#sm_save'); await p.waitForTimeout(200);
  assert(await E(p, `allowConfig(staffById('hr'),'2026-11',true).houseRent`) === 3000 && await E(p, `allowConfig(staffById('hr'),'2026-11').foodAllowance`) === 800, 'changing food from October on keeps the 3000 rent for later months');
  assert(await E(p, `allowConfig(staffById('hr'),'2026-10').houseRent`) === 0, 'October rent stays switched off');

  // ---- server ----
  for (const u of [['old-bill','billing']]) await call(p, 'POST', '/api/users', { login:u[0], outlet:'rimjhim', name:u[0], access:u[1], password:'secret123' });
  const B = await open(b, errs, 'old-bill', 'secret123', false);
  const oldCookies = await B.ctx.cookies();
  assert((await call(B.p, 'GET', '/api/session')).status === 200, 'store login signed in');
  // counter login: own sale from 10 days ago can't be removed
  const old = await E(p, `addDays(fmtDate(new Date()), -10)`);
  const cur = await call(B.p, 'GET', '/api/data'+Q); const it = (cur.json.items||{}).sales_v1;
  await call(B.p, 'PUT', '/api/data/sales_v1'+Q, { value: [].concat(it ? it.value : [], [{ id:'oldsale', date: old, amount: 500, mode:'Cash' }]), baseRev: it ? it.rev : 0 });
  const cur2 = await call(B.p, 'GET', '/api/data'+Q); const it2 = cur2.json.items.sales_v1;
  await call(B.p, 'PUT', '/api/data/sales_v1'+Q, { value: it2.value.filter(s => s.id !== 'oldsale'), baseRev: it2.rev });
  const own = await call(p, 'GET', '/api/data'+Q);
  assert(own.json.items.sales_v1.value.some(s => s.id === 'oldsale'), 'counter login cannot delete its own sale from 10 days ago');
  // delete + re-create the login: the old phone stays signed out
  await call(p, 'DELETE', '/api/users/old-bill');
  await call(p, 'POST', '/api/users', { login:'old-bill', outlet:'rimjhim', name:'new person', access:'billing', password:'other1234' });
  const X = await b.newContext(); await X.addCookies(oldCookies); const xp = await X.newPage(); await xp.goto('http://127.0.0.1:8787/privacy.html');
  assert((await call(xp, 'GET', '/api/session')).status === 401, 're-creating a deleted login does not sign the old phone back in');
  // signed out: admin endpoints answer 401, not a crash
  const A = await b.newContext(); const ap = await A.newPage(); await ap.goto('http://127.0.0.1:8787/privacy.html');
  const st = [await call(ap,'GET','/api/clienterrors'), await call(ap,'GET','/api/backups'+Q), await call(ap,'GET','/api/audit'+Q)].map(r => r.status);
  assert(st.every(s => s === 401), 'signed-out admin endpoints return 401: '+st.join());
  // cookie signature is no longer HMAC(PIN, message)
  const tok = (await p.context().cookies()).find(c => c.name === 'rj_session');
  if (tok) {
    const parts = tok.value.split('.'); const crypto = require('crypto');
    const naive = crypto.createHmac('sha256', '1234').update('rimjhim-owner-v2|' + parts[1] + '|' + parts[2]).digest('hex');
    assert(parts[3] !== naive, 'owner cookie is not signed with the PIN alone');
  } else assert(false, 'owner cookie found');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
