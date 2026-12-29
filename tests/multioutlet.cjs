// A partner, investor or area manager login for a chosen few stores ("rimjhim,b"): opens only those, the store list
// shows only those, staff roles can't be for several stores, and the owner picks the stores with tick boxes.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
function assert(c, m){ if(!c) process.exitCode = 1; console.log((c?'ok: ':'FAIL: ')+m); }
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const HTML = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
async function login(b, id, pw){ const ctx = await b.newContext({ viewport:{width:400,height:850} }); const p = await ctx.newPage(); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished'));
  await p.waitForTimeout(1500); return p; }
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
(async () => {
  const b = await chromium.launch(), errs = [];
  const O = await login(b, '', '1234'); O.on('pageerror', e => errs.push(e.message));
  async function put(p, key, value, q){ const cur = await call(p, 'GET', '/api/data'+q); const it = ((cur.json||{}).items||{})[key]; return call(p, 'PUT', '/api/data/'+key+q, { value, baseRev: it ? it.rev : 0 }); }
  await put(O, 'outlets_v1', [{id:'rimjhim',name:'Rimjhim Cafe'},{id:'b',name:'Highway Dhaba'},{id:'c',name:'Food Cart'}], '?outlet=_global');
  await put(O, 'sales_v1', [{id:'b1',date:'2026-10-05',amount:700,mode:'Cash'}], '?outlet=b');
  await put(O, 'sales_v1', [{id:'c1',date:'2026-10-05',amount:300,mode:'Cash'}], '?outlet=c');
  assert((await call(O, 'POST', '/api/users', { login:'inv-2', outlet:'rimjhim,b', name:'Investor Two', access:'investor', password:'secret123' })).status===200, 'owner makes an investor login for Rimjhim + Highway Dhaba');
  assert((await call(O, 'POST', '/api/users', { login:'wt-9', outlet:'rimjhim,b', name:'x', access:'waiter', password:'secret123' })).status===400, 'a waiter can’t be for several stores');
  assert((await call(O, 'POST', '/api/users', { login:'pt-9', outlet:'rimjhim,_global', name:'x', access:'partner', password:'secret123' })).status===400, 'the store list itself can’t be picked');
  const u = ((await call(O, 'GET', '/api/users')).json.users || []).find(x => x.login==='inv-2');
  assert(u && u.outlet==='rimjhim,b', 'saved as rimjhim,b');
  const I = await login(b, 'inv-2', 'secret123'); I.on('pageerror', e => errs.push(e.message));
  assert((await call(I, 'GET', '/api/data?outlet=b')).status===200, 'opens Highway Dhaba');
  assert((await call(I, 'GET', '/api/data?outlet=rimjhim')).status===200, 'opens Rimjhim Cafe');
  assert((await call(I, 'GET', '/api/data?outlet=c')).status===403, 'can’t open Food Cart (not chosen)');
  const gl = (await call(I, 'GET', '/api/data?outlet=_global')).json.items.outlets_v1.value.map(o => o.id).join(',');
  assert(gl==='rimjhim,b', 'store list shows only the chosen stores: '+gl);
  assert((await put(I, 'sales_v1', [], '?outlet=b')).status===403, 'still view only');
  assert(await E(I, 'canSwitchStores()') && await E(I, 'outletList.map(function(o){ return o.id; }).join(",")')==='rimjhim,b', 'phone: can switch, between the two chosen stores only');
  const ses = (await call(I, 'GET', '/api/session')).json;
  assert(/Rimjhim Cafe, Highway Dhaba/.test(ses.outletName||''), 'session names both stores: '+ses.outletName);
  // Owner: the login form with tick boxes
  await E(O, `outletList=[{id:'rimjhim',name:'Rimjhim Cafe'},{id:'b',name:'Highway Dhaba'},{id:'c',name:'Food Cart'}]; openLoginForm(null, '*'); document.getElementById('sheetBg').classList.add('on');`);
  await O.fill('#lf_id', 'area-2'); await O.fill('#lf_name', 'Area Two'); await O.selectOption('#lf_access', 'area'); await O.selectOption('#lf_outlet', '__pick');
  assert(await O.isVisible('#lf_pickwrap'), 'Chosen stores shows tick boxes');
  await O.fill('#lf_pw', 'secret123'); await O.click('#lf_save'); await O.waitForTimeout(300);
  assert(/Tick the stores/.test(await O.textContent('#lf_err')), 'nothing ticked: asks to tick the stores');
  await O.check('[data-lfo="b"]'); await O.check('[data-lfo="c"]'); await O.click('#lf_save'); await O.waitForTimeout(1500);
  const u2 = ((await call(O, 'GET', '/api/users')).json.users || []).find(x => x.login==='area-2');
  assert(u2 && u2.outlet==='b,c' && u2.access==='area', 'saved: area manager for Highway Dhaba + Food Cart');
  await O.click('#dlgBtns button').catch(()=>{});
  await O.waitForSelector('[data-lgedit="area-2"]', { timeout:10000 }).catch(()=>{});
  const lt = (await O.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/several stores/.test(lt) && /Highway Dhaba, Food Cart/.test(lt), 'Logins list shows it under several stores with the store names');
  await O.click('[data-lgedit="area-2"]'); await O.waitForTimeout(200);
  assert(await O.inputValue('#lf_outlet')==='__pick' && await O.isChecked('[data-lfo="b"]') && !(await O.isChecked('[data-lfo="rimjhim"]')), 'editing it shows the ticked stores');
  await O.selectOption('#lf_access', 'manager');
  assert(await O.inputValue('#lf_outlet')!=='__pick', 'switching to a one-store role leaves Chosen stores');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
