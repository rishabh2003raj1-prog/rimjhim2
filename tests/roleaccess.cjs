// Who can do what. Billing (counter) staff: Counter, Stock (view only, no prices), ask for stock (purchase order) and
// receive approved orders (purchases only through an order), My duty (own shifts, own tasks — tick them off — and own
// attendance, read-only). Attendance, roster and other people's tasks can't be edited by them; chef likewise.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const Q = '?outlet=rimjhim';
async function data(p){ return (await call(p, 'GET', '/api/data'+Q)).json.items || {}; }
async function put(p, key, value){ const it = (await data(p))[key]; return call(p, 'PUT', '/api/data/'+key+Q, { value, baseRev: it ? it.rev : 0 }); }
const errs = [];
const synced = (p) => p.waitForFunction(() => window.__ev && !window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing'), null, { timeout:30000 }).then(() => p.waitForTimeout(300));
async function open(b, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(id+': '+e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  const t0 = Date.now();
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 })
    .catch(() => console.log('NOTE: '+id+' sign-in not finished after 60 s'));
  const le = await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || ''); if(le) console.log('NOTE: '+id+' sign-in says: '+le);
  if(Date.now() - t0 > 10000) console.log('NOTE: '+id+' sign-in took '+Math.round((Date.now()-t0)/1000)+' s');
  await p.waitForTimeout(800); return p;
}
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  const T = await E(O, 'fmtDate(new Date())');
  await put(O, 'staff_v1', [{id:'s1',name:'Raju',role:'Billing',status:'Active',joinDate:'2026-01-01',salary:9000,login:'bill-1',scope:'Counter billing; clean the counter at closing',dutyFrom:'08:00',dutyTo:'16:00'},
                            {id:'s2',name:'Sonu',role:'Chef',status:'Active',joinDate:'2026-01-01',salary:15000,login:'chef-1'}]);
  await put(O, 'roster_v1', [{id:'r1',staffId:'s1',date:T,shift:'Morning'},{id:'r2',staffId:'s2',date:T,shift:'Evening'}]);
  await put(O, 'attendance_v1', [{id:'a1',staffId:'s1',date:T,status:'Present'},{id:'a2',staffId:'s2',date:T,status:'Absent'}]);
  await put(O, 'tasks_v1', [{id:'t1',title:'Clean the counter',staffId:'s1',date:T,done:false},{id:'t2',title:'Buy lemons',staffId:'s2',date:T,done:false}]);
  await put(O, 'ingredients_v1', [{id:'milk',name:'Milk',unit:'ml',type:'Raw material',openingStock:1000,openingDate:T,minStock:5000,vendor:'Sharma Dairy'}]);
  await put(O, 'purchases_v1', [{id:'p0',billId:'b0',date:T,vendor:'Sharma Dairy',item:'Milk',category:'Dairy',qty:2,unit:'litre',rate:55,gst:0,mode:'Cash',paidBy:'Cafe cash'}]);
  for(const u of [['bill-1','billing'],['chef-1','chef'],['mgr-1','manager']]) await call(O, 'POST', '/api/users', { login:u[0], outlet:'rimjhim', name:u[0], access:u[1], password:'secret123' });

  // ---------- Billing ----------
  const B = await open(b, 'bill-1', 'secret123');
  const tabs = await B.$$eval('nav.tabs button', a => a.filter(x => x.style.display!=='none').map(x => x.getAttribute('data-v')));
  assert(JSON.stringify(tabs)==='["home","counter","kitchen","notes","staff","records"]', 'billing: Home, Counter, Kitchen, Notes, Staff, Records only: '+tabs);
  const recs = await B.$$eval('#recCtl button', a => a.filter(x => x.style.display!=='none').map(x => x.getAttribute('data-r')));
  assert(recs.indexOf('stock')>=0 && recs.indexOf('orders')>=0 && ['purchases','expenses','investments','vendors','menu'].every(k => recs.indexOf(k)<0), 'billing records: Stock and Orders; no Purchases, Expenses, partner money, Vendors, Menu editing: '+recs);
  const subs = await B.$$eval('#staffCtl button', a => a.filter(x => x.style.display!=='none').map(x => x.getAttribute('data-s')));
  assert(JSON.stringify(subs)==='["mine","roster"]', 'billing staff: My duty and the roster only (no attendance marking, team, tasks of others): '+subs);
  // My duty
  await E(B, `showView('staff'); switchStaffSub('mine'); renderAll();`); await B.waitForTimeout(150);
  const md = (await B.textContent('#mineView')).replace(/\s+/g,' ');
  assert(/Raju · Billing/.test(md) && /Today · आज\s*Morning/.test(md) && /Duty hours/.test(md) && /Counter billing; clean the counter/.test(md), 'My duty: who, today’s shift, duty hours, scope of work');
  assert(/Clean the counter/.test(md) && !/Buy lemons/.test(md), 'My duty: only their own tasks');
  assert(/Attendance today\s*Present/.test(md) && /My attendance/.test(md) && !(await B.$('#mineView [data-att]')), 'My duty: own attendance, nothing to edit');
  await B.click('[data-mytask="t1"]'); await synced(B);
  let tk = (await data(O)).tasks_v1.value;
  assert(tk.find(t => t.id==='t1').done===true && tk.find(t => t.id==='t1').doneBy, 'ticking off their own task is saved (with who did it)');
  // Server: can't tick someone else's task, can't change attendance or roster
  const bt = (await data(B)).tasks_v1;
  await call(B, 'PUT', '/api/data/tasks_v1'+Q, { value: bt.value.map(t => Object.assign({}, t, { done:true, title:'changed' })), baseRev: bt.rev });
  tk = (await data(O)).tasks_v1.value;
  assert(tk.find(t => t.id==='t2').done===false && tk.find(t => t.id==='t1').title==='Clean the counter', 'server: other people’s tasks and task details stay as they were');
  const ba = (await data(B)).attendance_v1;
  assert((await call(B, 'PUT', '/api/data/attendance_v1'+Q, { value: ba.value.map(a => Object.assign({}, a, { status:'Present' })), baseRev: ba.rev })).status===403, 'server: billing can’t edit attendance');
  // Roster / attendance screens are view-only (if shown)
  await E(B, `showView('staff'); switchStaffSub('roster'); renderAll();`); await B.waitForTimeout(150);
  assert(await B.$('#rosterView .ronote') && (await B.$$('#rosterView .rcell:not([disabled])')).length===0, 'roster: view only, boxes can’t be tapped');
  await E(B, `attMode = 'day'; renderAttendView();`);
  assert((await B.$$('#attendView [data-att]:not([disabled])')).length===0, 'attendance screen (one day): Present / Absent buttons disabled for billing');
  await E(B, `attMode = 'month'; renderAttendView();`);
  assert((await B.$$('#attendView [data-ad]')).length > 0 && (await B.$$('#attendView [data-ad]:not([disabled])')).length===0 && !(await B.$eval('#amNext', x => x.disabled)), 'attendance screen (month): day boxes disabled, month arrows still work');
  await E(B, `renderTasksView()`);
  assert(!(await B.$('#taskAddBtn')), 'tasks: no “+ Add task” for billing');
  // Stock: view only, no prices
  await E(B, `showView('records'); switchRecordsSub('stock'); renderAll();`); await B.waitForTimeout(150);
  const sv = (await B.textContent('#stockView')).replace(/\s+/g,' ');
  assert(/Milk/.test(sv) && /low|out/.test(sv) && /last bought/.test(sv) && !/₹/.test(sv) && !(await B.$('#waste_add')) && !(await B.$('#ing_add')), 'stock: levels, low mark, last bought — no prices, no edit buttons');
  const bp = (await data(B)).purchases_v1.value;
  assert(bp.length===1 && bp[0].rate===undefined && bp[0].qty===2, 'server: billing gets purchases without prices (for stock levels)');
  // Ask for stock → purchase order request
  await B.click('#ss_req'); await B.waitForTimeout(200);
  assert(/Milk/.test(await B.inputValue('[data-pl="0"][data-f="item"]').catch(()=> '')), 'Ask for stock: purchase order filled with the low item');
  await B.click('#po_save'); await B.waitForTimeout(300); await B.click('#dlgBtns button').catch(()=>{}); await synced(B);
  let pos = (await data(O)).pos_v1.value;
  assert(pos.length===1 && pos[0].status==='requested' && pos[0].by==='bill-1', 'request saved, waiting for approval');
  // A free purchase (no approved order) is refused
  const bp2 = (await data(B)).purchases_v1;
  await call(B, 'PUT', '/api/data/purchases_v1'+Q, { value: bp2.value.concat([{id:'free',billId:'x',date:T,vendor:'X',item:'Milk',qty:5,unit:'litre',rate:60}]), baseRev: bp2.rev });
  assert(!(await data(O)).purchases_v1.value.some(p => p.id==='free'), 'server: billing can’t add a purchase without an approved order');
  // Owner approves and places the order; billing receives the delivery
  pos = (await data(O)).pos_v1.value; pos[0].status = 'ordered'; pos[0].lines[0].rate = 55; pos[0].lines[0].qty = 5; pos[0].lines[0].unit = 'litre';
  await put(O, 'pos_v1', pos);
  await B.reload(); await B.waitForFunction(() => window.__ev && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:30000 }).catch(()=>{}); await B.waitForTimeout(500);
  const poId = pos[0].id;
  await E(B, `openPoDetail('${poId}')`); await B.waitForTimeout(150);
  assert(await B.$('#pd_rcv'), 'billing can receive an ordered purchase order');
  await B.click('#pd_rcv'); await B.waitForTimeout(150);
  await B.fill('[data-rq="0"]', '5'); await B.fill('[data-rr="0"]', '56'); await B.selectOption('#rc_pay', 'cash'); await B.click('#rc_s'); await B.waitForTimeout(300); await synced(B);
  const op = (await data(O)).purchases_v1.value.find(p => p.poId===poId);
  assert(op && op.qty===5 && op.rate===56 && op.by==='bill-1', 'the delivery is saved as a purchase (stock goes up, books get the bill price)');
  assert((await data(O)).pos_v1.value[0].status==='received', 'order marked received');
  // ---------- Chef ----------
  const C = await open(b, 'chef-1', 'secret123');
  const csubs = await C.$$eval('#staffCtl button', a => a.filter(x => x.style.display!=='none').map(x => x.getAttribute('data-s')));
  assert(JSON.stringify(csubs)==='["mine","roster","meals"]', 'chef staff: My duty, roster, meals: '+csubs);
  await E(C, `showView('staff'); switchStaffSub('mine'); renderAll();`);
  assert(/Buy lemons/.test(await C.textContent('#mineView')) && !/Clean the counter/.test(await C.textContent('#mineView')), 'chef sees only their own task');
  // ---------- Manager ----------
  const M = await open(b, 'mgr-1', 'secret123');
  const msubs = await M.$$eval('#staffCtl button', a => a.filter(x => x.style.display!=='none').map(x => x.getAttribute('data-s')));
  assert(['team','roster','attendance','tasks'].every(k => msubs.indexOf(k)>=0) && msubs.indexOf('salary')<0, 'manager: team, roster, attendance, tasks — no salaries: '+msubs);
  await E(M, `showView('staff'); switchStaffSub('attendance'); attMode = 'day'; renderAll();`);
  assert((await M.$$('#attendView [data-att]:not([disabled])')).length > 0 && await E(M, 'canEditKey(TASKS_KEY)'), 'manager can mark attendance and manage tasks');
  // Owner: no My duty tab; staff profile has the App login link
  await E(O, `showView('staff'); renderAll();`);
  assert(await O.$eval('#staffCtl button[data-s="mine"]', x => x.style.display) === 'none', 'owner: no My duty tab');
  await E(O, `openStaffForm('s1')`);
  assert(await O.inputValue('#s_login') === 'bill-1', 'staff profile: App login field');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
