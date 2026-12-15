// Who made each bill: new bills are stamped with the login that made them (the server stamps counter logins itself,
// so it can't be faked); the owner / partners see "Billed by" on Today's bills, the bill, Records → Sales and a
// "Bills by staff" summary. Counter staff don't see it; old bills are never re-stamped.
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
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(()=>{});
  await p.waitForTimeout(800); return p;
}
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  const T = await E(O, 'fmtDate(new Date())');
  await put(O, 'menu_v1', [{id:'chai',name:'Chai',category:'Tea',price:20,veg:'veg',active:true}]);
  await put(O, 'staff_v1', [{id:'s1',name:'Raju',role:'Billing',status:'Active',joinDate:'2026-01-01',login:'bill-1'}]);
  await put(O, 'sales_v1', [{id:'old',date:T,customer:'Counter',amount:40,gst:0,mode:'Cash',order:{no:1,time:'09:00',type:'take',items:[{menuId:'chai',name:'Chai',qty:2,price:20}]}}]);
  await call(O, 'POST', '/api/users', { login:'bill-1', outlet:'rimjhim', name:'Counter One', access:'billing', password:'secret123' });
  // Counter staff makes a bill
  const B = await open(b, 'bill-1', 'secret123');
  await E(B, `showView('counter'); setCounterCat('__all'); renderAll();`);
  await B.click('.ctile[data-add="chai"]'); await B.click('#ct_go'); await B.click('[data-pay="cash"]'); await B.click('#pp_done'); await B.waitForTimeout(200);
  await B.click('#pd_ok').catch(()=>{}); await synced(B);
  let sv = (await data(O)).sales_v1.value;
  const bs = sv.find(x => x.id!=='old');
  assert(bs && bs.by==='bill-1', 'counter bill stamped with the login that made it: '+(bs && bs.by));
  assert(!sv.find(x => x.id==='old').by, 'the bill that was already there is not re-stamped');
  // Faking the maker: the server keeps the real login
  const bd = (await data(B)).sales_v1;
  await call(B, 'PUT', '/api/data/sales_v1'+Q, { value: bd.value.concat([{id:'fake',date:T,customer:'Counter',amount:20,gst:0,mode:'Cash',by:'owner',byName:'Owner'}]), baseRev: bd.rev });
  sv = (await data(O)).sales_v1.value;
  assert(sv.find(x => x.id==='fake').by==='bill-1', 'a counter login can’t claim someone else made the bill');
  // Counter staff don't see who billed
  await E(B, `openCounterBills ? openCounterBills(fmtDate(new Date())) : null`).catch(()=>{});
  // Owner makes a bill too
  await O.reload(); await O.waitForFunction(() => window.__ev && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:30000 }).catch(()=>{}); await O.waitForTimeout(500);
  await E(O, `showView('counter'); setCounterCat('__all'); renderAll();`);
  await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.click('[data-pay="cash"]'); await O.click('#pp_done'); await O.waitForTimeout(200); await O.click('#pd_ok').catch(()=>{}); await synced(O);
  sv = (await data(O)).sales_v1.value;
  assert(sv.filter(x => x.by==='owner').length===1, 'owner’s own bill is stamped "owner"');
  // Owner sees who billed
  const names = await E(O, `sales.map(function(x){ return [x.id, billerName(x)]; })`);
  assert(names.find(x => x[0]===bs.id)[1]==='Raju' && names.find(x => x[0]==='old')[1]==='', 'names: the staff member linked to the login (Raju); old bill not recorded');
  const todayFn = await E(O, `typeof openTodayBills==="function" ? "openTodayBills" : (typeof openCounterBills==="function" ? "openCounterBills" : "")`);
  await E(O, `${todayFn}(fmtDate(new Date()))`); await O.waitForTimeout(200);
  const tb = (await O.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Bills by staff/.test(tb) && /Raju · 1 bill\s*₹20/.test(tb) && /Owner · 1 bill\s*₹20/.test(tb) && /not recorded · 1 bill/.test(tb), 'Today’s bills: Bills by staff summary: '+(tb.match(/Bills by staff.*?(“Not|$)/)||[''])[0].slice(0,250));
  assert(/Billed by Raju/.test(tb) && /Billed by Owner/.test(tb) && /Billed by — \(not recorded\)/.test(tb), 'each bill says who made it');
  await E(O, `closeForm(); openForm('sale', sales.find(function(x){ return x.by==='bill-1'; }))`);
  assert(/Billed by Raju/.test(await O.textContent('#sheet')), 'opening a bill shows who made it');
  await E(O, `closeForm(); showView('records'); switchRecordsSub('sales'); renderAll();`);
  assert(/Bills by staff/.test(await O.textContent('#salesList')), 'Records → Sales has the Bills by staff summary');
  // Counter staff don't see it
  await E(B, `${todayFn}(fmtDate(new Date()))`); await B.waitForTimeout(200);
  assert(!/Billed by|Bills by staff/.test(await B.textContent('#sheet')), 'counter staff don’t see who made each bill');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
