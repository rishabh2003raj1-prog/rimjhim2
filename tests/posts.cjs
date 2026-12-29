// New posts: area manager (manager rights, all stores), waiter (orders, no bills / cash), cook (kitchen only),
// store keeper (stock, purchases, orders, suppliers). Rules checked on the real server, screens on the phone.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
let fails = 0;
function assert(c, m){ if(!c) fails++; console.log((c?'ok: ':'FAIL: ')+m); }
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const HTML = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
async function login(b, id, pw){ const ctx = await b.newContext({ viewport:{width:400,height:850} }); const p = await ctx.newPage(); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished'));
  await p.waitForTimeout(1500); return p; }
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const Q = '?outlet=rimjhim';
(async () => {
  const b = await chromium.launch(), errs = [];
  const O = await login(b, '', '1234');
  async function put(p, key, value, q){ q = q || Q; const cur = await call(p, 'GET', '/api/data'+q); const it = ((cur.json||{}).items||{})[key]; return call(p, 'PUT', '/api/data/'+key+q, { value, baseRev: it ? it.rev : 0 }); }
  async function data(p, q){ return ((await call(p, 'GET', '/api/data'+(q||Q))).json || {}).items || {}; }
  await put(O, 'sales_v1', [{id:'s1',date:'2026-10-05',customer:'Walk-in',amount:500,mode:'Cash'}]);
  await put(O, 'menu_v1', [{id:'m1',name:'Chai',price:20,active:true}]);
  await put(O, 'investments_v1', [{id:'i1',date:'2026-10-01',partner:'Amit',invType:'Investment',amount:100000}]);
  await put(O, 'sales_v1', [{id:'v1',date:'2026-10-05',customer:'Walk-in',amount:700,mode:'Cash'}], '?outlet=vinayak');
  for (const u of [['wt-1','waiter','rimjhim'],['ck-1','cook','rimjhim'],['sk-1','store','rimjhim'],['am-1','area','*']])
    assert((await call(O, 'POST', '/api/users', { login:u[0], outlet:u[2], name:u[0], access:u[1], password:'secret123' })).status===200, 'owner makes a '+u[1]+' login');
  assert((await call(O, 'POST', '/api/users', { login:'bad-2', outlet:'*', name:'x', access:'waiter', password:'secret123' })).status===400, 'a waiter can’t be for all stores');
  // Waiter
  const W = await login(b, 'wt-1', 'secret123'); W.on('pageerror', e => errs.push(e.message));
  let d = await data(W);
  assert(!d.sales_v1 && !d.cashdays_v1 && !d.expenses_v1 && !d.investments_v1 && d.menu_v1 && d.liveorders_v1 !== null, 'waiter: menu and orders; no sales, cash, expenses or partner money');
  assert((await put(W, 'liveorders_v1', [{id:'t1',table:'T1',status:'new',items:[{id:'m1',qty:2}],at:Date.now()}])).status===200, 'waiter sends an order to the kitchen');
  assert((await put(W, 'sales_v1', [{id:'x',date:'2026-10-06',amount:5}])).status===403, 'waiter cannot make bills');
  assert((await put(W, 'menu_v1', [])).status===403, 'waiter cannot change the menu');
  // Cook
  const C = await login(b, 'ck-1', 'secret123'); C.on('pageerror', e => errs.push(e.message));
  d = await data(C);
  assert(d.liveorders_v1 && d.menu_v1 && !d.sales_v1 && !d.purchases_v1, 'cook: orders and menu; no sales or purchases');
  assert((await put(C, 'liveorders_v1', [{id:'t1',table:'T1',status:'ready',items:[{id:'m1',qty:2}],at:Date.now()}])).status===200, 'cook marks the order ready');
  assert((await put(C, 'menu_v1', [])).status===403, 'cook cannot change the menu');
  // Store keeper
  const S = await login(b, 'sk-1', 'secret123'); S.on('pageerror', e => errs.push(e.message));
  d = await data(S);
  assert(d.ingredients_v1 !== undefined && d.vendors_v1 !== undefined && !d.sales_v1 && !d.liveorders_v1, 'store keeper: stock and suppliers; no sales or orders');
  assert((await put(S, 'ingredients_v1', [{id:'g1',name:'Milk',unit:'ml'}])).status===200, 'store keeper adds stock items');
  assert((await put(S, 'vendors_v1', [{id:'vd1',name:'Sharma Dairy'}])).status===200, 'store keeper manages suppliers');
  assert((await put(S, 'sales_v1', [])).status===403, 'store keeper cannot touch sales');
  // Area manager: manager rights in every store, no partner money
  const A = await login(b, 'am-1', 'secret123'); A.on('pageerror', e => errs.push(e.message));
  d = await data(A, '?outlet=vinayak');
  assert(d.sales_v1 && d.sales_v1.value.length===1 && !d.investments_v1, 'area manager reads another store’s sales; no partner money');
  assert((await put(A, 'sales_v1', [{id:'v1',date:'2026-10-05',customer:'Walk-in',amount:750,mode:'Cash'}], '?outlet=vinayak')).status===200, 'area manager changes a sale in that store');
  assert((await put(A, 'investments_v1', [])).status===403, 'area manager cannot change partner money');
  // Screens
  const nav = async p => p.$$eval('nav.tabs button[data-v]', bs => bs.filter(b => getComputedStyle(b).display!=='none').map(b => b.getAttribute('data-v')));
  let n = await nav(W); assert(n.indexOf('counter')>=0 && n.indexOf('kitchen')>=0 && n.indexOf('dashboard')<0, 'waiter tabs: Home, Counter, Kitchen…: '+n.join());
  n = await nav(C); assert(n.indexOf('kitchen')>=0 && n.indexOf('counter')<0 && n.indexOf('dashboard')<0, 'cook tabs: Home, Kitchen…: '+n.join());
  n = await nav(S); assert(n.indexOf('counter')<0 && n.indexOf('kitchen')<0 && n.indexOf('records')>=0, 'store keeper tabs: Home, Notes, Staff, Records: '+n.join());
  n = await nav(A); assert(n.indexOf('dashboard')>=0 && n.indexOf('counter')>=0, 'area manager tabs like a manager: '+n.join());
  assert(await E(A, 'canSwitchStores()') && await E(A, 'myRole()')==='manager', 'area manager can switch stores, works as a manager');
  assert(/Waiter/.test(await W.textContent('#roleTag').catch(()=>'')) || await E(W, 'ACCESS_LABEL[myAccess()]')==='Waiter / captain', 'waiter role label');
  // Waiter on the Counter screen: dine-in only, "Send to kitchen", never a bill
  await E(W, `showView('counter'); counterType='take'; counterTable='Table 1'; counterOrder={}; counterOrder['m1']=2; renderAll();`); await W.waitForTimeout(300);
  const lbl = await W.textContent('#ct_go').catch(()=>'' );
  assert(/Send to kitchen|Add to Table 1/.test(lbl) && !(await W.$('#ct_later')), 'waiter counter: "Send to kitchen", no Pay later: '+lbl);
  const before = await E(W, 'liveOrders.length');
  await W.click('#ct_go'); await W.waitForTimeout(400);
  assert(await E(W, 'liveOrders.length') === before + 1 && await E(W, 'liveOrders[liveOrders.length-1].table') === 'Table 1' && await E(W, 'typeof sales==="undefined" || !sales.some(function(x){ return x.date===fmtDate(new Date()); })'), 'order goes to the kitchen for Table 1; no bill made');
  console.log('ERRORS', JSON.stringify(errs.filter(e => !/Not saved/.test(e))));
  await b.close(); if(fails) process.exitCode = 1;
})();
