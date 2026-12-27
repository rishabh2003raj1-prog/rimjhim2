// App chrome (P1B): the bottom bar keeps at most 5 tabs and the rest open from "More" (NAV-1); the staff "More" tab
// opens the same sheet; signing out with an unsent change warns first (FB-1); the login shows no empty error box (A11Y-10).
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status }; }, [method, path, body]); }
async function open(b, errs){ const p = await (await b.newContext({ viewport:{width:375,height:740} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); return p; }
async function signIn(p, id, pw){ if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForTimeout(2000); }
const shown = (p) => p.$$eval('nav.tabs button', a => a.filter(x => x.offsetParent !== null).map(x => x.getAttribute('data-v') || x.id));
(async () => {
  const b = await chromium.launch(), errs = [];
  const O = await open(b, errs);
  assert(await O.$eval('#loginErr', e => getComputedStyle(e).display) === 'none', 'login: no empty error box before anyone types');
  await signIn(O, '', '1234');
  const on = await shown(O);
  assert(on.length <= 6 && ['dashboard','counter','calendar','staff','records','navMore'].every(v => on.indexOf(v)>=0), 'owner bar: Dashboard, Counter, Calendar, Staff, Records and More: '+on.join());
  assert(!(await O.isVisible('#fabAdd')), 'no floating + button');
  await O.click('#navMore'); await O.waitForSelector('#sheetBg.on');
  const tiles = await O.$$eval('#sheet [data-morev]', a => a.map(x => x.getAttribute('data-morev')));
  assert(['kitchen','notes'].every(v => tiles.indexOf(v)>=0) && tiles.indexOf('calendar')<0, 'More lists Kitchen and Notes, not Calendar (it is in the bar): '+tiles.join());
  assert(await O.isVisible('#sheet [data-more="lang"]') && await O.isVisible('#more_signout'), 'More has Language and a separate Sign out');
  await O.click('#sheet [data-morev="kitchen"]'); await O.waitForTimeout(300);
  assert(await E(O, `document.getElementById('view-kitchen').classList.contains('active') && !document.getElementById('sheetBg').classList.contains('on')`), 'a More tile opens its screen and closes the sheet');
  assert(await O.$eval('#navMore', e => e.classList.contains('morecur') && e.getAttribute('aria-current')==='page'), 'More is marked as the current tab while Kitchen is open');
  await O.click('nav.tabs button[data-v="calendar"]'); await O.waitForTimeout(300);
  assert(await E(O, `document.getElementById('view-calendar').classList.contains('active')`) && await O.$eval('nav.tabs button[data-v="calendar"]', e => e.getAttribute('aria-current')==='page'), 'Calendar opens from the bar in one tap');
  // Records: "+ Add …" for the open tab, replacing the floating +
  await O.click('nav.tabs button[data-v="records"]'); await E(O, `switchRecordsSub('expenses')`); await O.waitForTimeout(200);
  assert(/\+ Add expense/.test(await O.textContent('#recAddBtn')) && await O.isVisible('#recAddBtn'), 'Records → Expenses has "+ Add expense"');
  await O.click('#recAddBtn'); await O.waitForTimeout(200);
  assert(await O.isVisible('#f_expcat'), '"+ Add expense" opens the expense form'); await E(O, 'closeForm()');
  await E(O, `switchRecordsSub('purchases')`); assert(/\+ Add purchase/.test(await O.textContent('#recAddBtn')), 'Purchases: "+ Add purchase"');
  await E(O, `switchRecordsSub('sales')`); assert(/\+ Add sale/.test(await O.textContent('#recAddBtn')), 'Sales: "+ Add sale"');
  await E(O, `switchRecordsSub('investments')`); assert(/\+ Add partner money/.test(await O.textContent('#recAddBtn')), 'Invest: "+ Add partner money"');
  await E(O, `switchRecordsSub('stock')`); assert(!(await O.isVisible('#recAddBtn')), 'other tabs: no extra add button (they have their own)');
  // An upload the server refuses: sign out must warn, not delete the entry silently.
  const refuse = r => r.request().method()==='PUT' ? r.fulfill({ status:503, body:'{}' }) : r.continue();
  const dataUrl = u => u.pathname.startsWith('/api/data/');
  await O.route(dataUrl, refuse);
  await E(O, `sales.push({id:'nm-pend',date:fmtDate(new Date()),customer:'NAVMORE',amount:5,mode:'Cash'}); saveSales();`);
  // wait for the refused save to show (a fixed 1.5 s was sometimes read just before it did, on a busy machine)
  await O.waitForFunction(() => /Server did not take 1 change/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:10000 }).catch(()=>{});
  assert(/Server did not take 1 change/.test(await O.textContent('#saveStatus')), 'status says the server refused, not "offline": '+await O.textContent('#saveStatus'));
  await E(O, 'signOut()'); await O.waitForTimeout(3000);
  assert(/not on the server yet/.test(await O.textContent('#dlgMsg')) && /Try upload again/.test(await O.textContent('#dlgBtns .dlgno')), 'sign out with an unsent change warns; keeping it is the safe button');
  await O.unroute(dataUrl, refuse);
  await O.click('#dlgBtns .dlgno');
  await O.waitForFunction(() => /Saved to cloud/.test(document.getElementById('saveStatus').textContent), null, { timeout: 20000 }).catch(()=>{});
  assert(await E(O, 'pendingCount()') === 0, 'Try upload again uploads it once the server takes it');
  await E(O, `sales = sales.filter(function(x){ return x.id!=='nm-pend'; }); saveSales();`); await O.waitForTimeout(1500);
  // Counter login: Home, Counter, Kitchen, Notes and More; More (the Records tab) opens the sheet with Staff and the Records sections.
  assert((await call(O, 'POST', '/api/users', { login:'nm-bill', outlet:'rimjhim', name:'Nm Bill', access:'billing', password:'secret123' })).status===200, 'billing login made');
  const B = await open(b, errs); await signIn(B, 'nm-bill', 'secret123');
  const bon = await shown(B);
  assert(JSON.stringify(bon)===JSON.stringify(['home','counter','kitchen','notes','records']), 'billing bar: '+bon.join());
  await B.click('nav.tabs button[data-v="records"]'); await B.waitForTimeout(300);
  assert(await B.isVisible('#sheet [data-morev="staff"]') && (await B.$$('#sheet [data-morer]')).length > 0, 'staff More sheet lists Staff and the Records sections');
  await B.click('#sheet [data-morer="sales"]'); await B.waitForTimeout(300);
  assert(await E(B, `document.getElementById('view-records').classList.contains('active') && recSub==='sales'`), 'a Records tile opens that section');
  console.log('ERRORS', JSON.stringify(errs)); assert(!errs.length, 'no page errors');
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
