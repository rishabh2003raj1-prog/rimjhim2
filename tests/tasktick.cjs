// Chef / counter logins can tick tasks done (and undo their own tick), but cannot add, change or delete tasks.
const { chromium } = require('playwright');
let fails = 0;
function assert(c, m){ if(!c) fails++; console.log((c?'ok: ':'FAIL: ')+m); }
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
async function login(b, id, pw){ const ctx = await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' /* like the phones: the test's dates are India dates */ }); const p = await ctx.newPage(); await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForTimeout(2000); return p; }
const Q = '?outlet=rimjhim';
const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
(async () => {
  const b = await chromium.launch();
  const O = await login(b, '', '1234');
  async function put(p, key, value){ const cur = await call(p, 'GET', '/api/data'+Q); const it = (cur.json.items||{})[key]; return call(p, 'PUT', '/api/data/'+key+Q, { value, baseRev: it ? it.rev : 0 }); }
  async function tasks(p){ const it = ((await call(p, 'GET', '/api/data'+Q)).json.items || {}).tasks_v1; return it ? it.value : []; }
  const byId = (list) => Object.fromEntries(list.map(t => [t.id, t]));

  await put(O, 'staff_v1', [{id:'s1',name:'Suresh',role:'Cook',defaultShift:'Morning',status:'Active'}]);
  await put(O, 'tasks_v1', [
    {id:'t1',title:'Clean the fryer',date:today},
    {id:'t2',title:'Check gas cylinder',date:today,staffId:'s1'},
    {id:'t3',title:'Mop the floor',date:today,done:true,doneAt:today}]);
  for(const u of [['suresh','chef'],['ramesh','billing'],['mgr-1','manager']])
    assert((await call(O, 'POST', '/api/users', { login:u[0], outlet:'rimjhim', name:u[0], access:u[1], password:'secret123' })).status===200, 'created '+u[1]+' login');
  const C = await login(b, 'suresh', 'secret123'), B = await login(b, 'ramesh', 'secret123'), M = await login(b, 'mgr-1', 'secret123');

  // Server: a chef's write can only change the done state
  const sess = await call(C, 'GET', '/api/session');
  assert(JSON.stringify(sess.json).includes('"tasks_v1":"mytasks"'), 'chef gets the tick rule for tasks (own and unassigned tasks)');
  let r = await put(C, 'tasks_v1', [
    {id:'t1',title:'HACKED',date:'2020-01-01',done:true,doneAt:today},
    {id:'t3',title:'Mop the floor',date:today,done:false},
    {id:'t9',title:'New task from chef',date:today}]);
  assert(r.status===200, 'chef can save the task list');
  let T = byId(await tasks(O));
  assert(T.t1 && T.t1.done===true && T.t1.doneBy==='suresh' && T.t1.title==='Clean the fryer' && T.t1.date===today, 't1 ticked by suresh; title and date unchanged');
  assert(!!T.t2, 'chef cannot delete a task');
  assert(!T.t9, 'chef cannot add a task');
  assert(T.t3 && T.t3.done===true, 'chef cannot undo a tick someone else made');
  // The counter login cannot undo the chef's tick either; the chef can
  r = await put(B, 'tasks_v1', (await tasks(B)).map(t => t.id==='t1' ? Object.assign({}, t, { done:false }) : t));
  assert(r.status===200 && byId(await tasks(O)).t1.done===true, 'counter login cannot undo the chef’s tick');
  r = await put(C, 'tasks_v1', (await tasks(C)).map(t => t.id==='t1' ? Object.assign({}, t, { done:false }) : t));
  T = byId(await tasks(O));
  assert(r.status===200 && T.t1.done===false && !T.t1.doneBy, 'chef undoes their own tick');
  // The manager still manages tasks
  r = await put(M, 'tasks_v1', (await tasks(M)).concat([{id:'t4',title:'Restock tissues',date:today}]));
  assert(r.status===200 && !!byId(await tasks(O)).t4, 'manager still adds tasks');

  // App: chef ticks from Home
  await C.reload(); await C.waitForTimeout(2500);
  assert(await C.$('#view-home.active') && (await C.$$('#homeView .htick')).length >= 2, 'chef Home shows tick buttons');
  assert(!/Tell the manager/.test(await C.textContent('#homeView')), 'no "tell the manager" note when staff can tick');
  await C.click('#homeView .htick'); await C.waitForTimeout(2500);
  T = await tasks(O);
  assert(T.filter(t => t.done && t.doneBy==='suresh').length===1, 'tick on Home saved to the server as done by suresh');
  // App: Tasks tab has no add button or edit form for staff
  await C.evaluate(() => { document.querySelector('nav.tabs button[data-v="staff"]').click(); });
  await C.waitForTimeout(300);
  await C.evaluate(() => { const t = document.querySelector('#staffCtl button[data-s="tasks"]'); if(t) t.click(); });
  await C.waitForTimeout(300);
  assert(!(await C.$('#taskAddBtn')), 'staff Tasks tab has no "+ Add task"');
  assert(/Tap the circle when a task is done/.test(await C.textContent('#tasksView')), 'staff Tasks tab explains the tick');
  await C.click('#tasksView .taskbody'); await C.waitForTimeout(300);
  assert(!(await C.$('#sheetBg.on')), 'tapping a task does not open the edit form for staff');
  await C.screenshot({ path: (process.env.S||'.')+'/tasktick.png' });
  await b.close();
  console.log(fails ? fails+' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
