// Transfers between outlets: a central kitchen sends stock to an outlet. The server writes both outlets' copies;
// who may send / receive / cancel; stock leaves the sender and enters the receiver when received; profit / loss
// counts it at both ends so all outlets together are unchanged.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
let fails = 0;
function assert(c, m){ if(!c){ fails++; process.exitCode = 1; } console.log((c?'ok: ':'FAIL: ')+m); }
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const HTML = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
async function login(b, id, pw){ const ctx = await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' }); const p = await ctx.newPage(); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished'));
  await p.waitForTimeout(1500); return p; }
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const txt = async (p, s) => ((await p.textContent(s)) || '').replace(/\s+/g, ' ');
(async () => {
  const b = await chromium.launch(), errs = [];
  const O = await login(b, '', '1234'); O.on('pageerror', e => errs.push(e.message));
  async function put(p, key, value, q){ const cur = await call(p, 'GET', '/api/data'+q); const it = ((cur.json||{}).items||{})[key]; return call(p, 'PUT', '/api/data/'+key+q, { value, baseRev: it ? it.rev : 0 }); }
  async function data(p, q){ return ((await call(p, 'GET', '/api/data'+q)).json || {}).items || {}; }
  const T = await E(O, 'fmtDate(new Date())'), MK = T.slice(0,7), TOM = await E(O, 'addDays(fmtDate(new Date()), 1)'), OLD = await E(O, 'addDays(fmtDate(new Date()), -5)');
  await put(O, 'outlets_v1', [{id:'rimjhim',name:'Rimjhim Cafe'},{id:'ck',name:'Central Kitchen'}], '?outlet=_global');
  await put(O, 'ingredients_v1', [{id:'g1',name:'Paneer',unit:'kg',type:'Raw material',openingStock:20,openingDate:'2026-01-01'}], '?outlet=ck');
  for (const u of [['sk-ck','store','ck'],['bl-1','billing','rimjhim'],['pt-1','partner','*'],['mg-1','manager','rimjhim']])
    assert((await call(O, 'POST', '/api/users', { login:u[0], outlet:u[2], name:u[0], access:u[1], password:'secret123' })).status===200, 'owner makes a '+u[1]+' login');
  const S = await login(b, 'sk-ck', 'secret123'); S.on('pageerror', e => errs.push(e.message));
  // Store keeper at the central kitchen: list of outlets, then send 5 kg paneer to Rimjhim
  const ol = await call(S, 'GET', '/api/transfer');
  assert(ol.status===200 && ol.json.may && ol.json.outlets.length===2, 'store keeper gets the outlet list to send to');
  const line = [{ item:'Paneer', ingId:'g1', qty:5, unit:'kg', rate:300 }];
  assert((await call(S, 'POST', '/api/transfer', { action:'send', from:'rimjhim', to:'ck', lines:line })).status===403, 'store keeper can’t send from another outlet');
  assert((await call(S, 'POST', '/api/transfer', { action:'send', from:'ck', to:'ck', lines:line })).status===400, 'can’t send to the same outlet');
  assert((await call(S, 'POST', '/api/transfer', { action:'send', from:'ck', to:'rimjhim', lines:[] })).status===400, 'needs an item');
  assert((await call(S, 'POST', '/api/transfer', { action:'send', from:'ck', to:'rimjhim', lines:line, date:TOM })).status===400, 'no future date');
  assert((await call(S, 'POST', '/api/transfer', { action:'send', from:'ck', to:'rimjhim', lines:line, date:OLD })).status===403, 'only the owner enters an older transfer');
  await E(S, 'openMoreSheet()'); assert(/Transfers between outlets/.test(await txt(S, '#sheet')), 'store keeper: More has Transfers'); await E(S, 'closeForm()');
  const sent = await call(S, 'POST', '/api/transfer', { action:'send', from:'ck', to:'rimjhim', lines:line, note:'Monday batch' });
  assert(sent.status===200 && sent.json.transfer.total===1500 && sent.json.transfer.status==='sent' && sent.json.transfer.toName==='Rimjhim Cafe', 'sent: ₹1,500, on the way');
  const id = sent.json.transfer.id;
  let a = (await data(O, '?outlet=ck')).transfers_v1, r = (await data(O, '?outlet=rimjhim')).transfers_v1;
  assert(a && r && a.value.length===1 && r.value.length===1 && a.value[0].id===id && r.value[0].id===id, 'the same transfer is in both outlets');
  assert((await put(O, 'transfers_v1', [], '?outlet=rimjhim')).status===403, 'nobody changes transfers by normal saving (not even the owner)');
  // Who can receive
  const BL = await login(b, 'bl-1', 'secret123');
  assert((await call(BL, 'POST', '/api/transfer', { action:'receive', outlet:'rimjhim', id })).status===403, 'billing can’t receive');
  const PT = await login(b, 'pt-1', 'secret123');
  assert((await call(PT, 'POST', '/api/transfer', { action:'receive', outlet:'rimjhim', id })).status===403, 'partner (view only) can’t receive');
  assert((await call(S, 'POST', '/api/transfer', { action:'receive', outlet:'ck', id })).status===403, 'the sender can’t receive its own transfer');
  // Owner's phone at Rimjhim: Needs attention, the Transfers screen, receive → stock goes up
  await E(O, `ingredients=[{id:'r1',name:'paneer',unit:'kg',type:'Raw material',openingStock:0,openingDate:'2026-01-01'}]; saveIngredients(); refreshNow();`); await O.waitForTimeout(2500);
  assert(await E(O, 'trWaiting().length')===1, 'the transfer reached the owner’s phone');
  assert(await E(O, `attentionItems().some(function(x){ return x.go==='__tr' && /1 transfer to receive from Central Kitchen/.test(x.t); })`), 'Needs attention: 1 transfer to receive from Central Kitchen');
  assert(await E(O, `stockLevel('r1')`)===0, 'not in stock before it is received');
  await E(O, 'openTransfers()');
  let t = await txt(O, '#sheet');
  assert(/To receive · 1/.test(t) && /From Central Kitchen/.test(t) && /Paneer 5 kg/.test(t) && /Monday batch/.test(t), 'Transfers screen lists it to receive');
  await O.screenshot({ path:(process.env.S||'.')+'/transfers.png' });
  await O.click('[data-trrecv]'); await O.waitForTimeout(1500);
  assert(await E(O, `stockLevel('r1')`)===5, 'received: 5 kg paneer in Rimjhim stock (matched by name)');
  a = (await data(O, '?outlet=ck')).transfers_v1.value[0];
  assert(a.status==='received' && a.recvBy==='Owner', 'the central kitchen’s copy shows received');
  assert((await call(O, 'POST', '/api/transfer', { action:'receive', outlet:'rimjhim', id })).status===409, 'can’t receive twice');
  // Stock left the central kitchen (store keeper's phone)
  await E(S, 'refreshNow()'); await S.waitForTimeout(2500);
  assert(await E(S, `stockLevel('g1')`)===15, 'central kitchen stock 20 − 5 = 15');
  // Profit / loss: cost at Rimjhim, sent at the central kitchen; all outlets together unchanged
  const PL = JSON.parse(await E(O, `JSON.stringify(reportPL('${MK}-01', loanMonthEnd('${MK}')))`));
  assert(PL.tin===1500 && PL.tout===0 && PL.net===-1500, 'Rimjhim profit / loss: − ₹1,500 received from other outlets');
  const ckItems = JSON.stringify((await call(O, 'GET', '/api/data?outlet=ck')).json.items);
  const CK = JSON.parse(await E(O, `JSON.stringify(plFromItems(${ckItems}, '${MK}', 'ck'))`));
  assert(CK.tout===1500 && CK.net===1500, 'central kitchen profit / loss: + ₹1,500 sent to other outlets');
  await E(O, `outletList=[{id:'rimjhim',name:'Rimjhim Cafe'},{id:'ck',name:'Central Kitchen'}]; openAllOutletsPL('${MK}')`);
  await O.waitForFunction(() => !!document.getElementById('mc_allnet'), null, { timeout:10000 }).catch(()=>{});
  t = await txt(O, '#sheet');
  assert(await O.textContent('#mc_allnet')==='₹0' && /Sent to other outlets \(at cost\) ?₹1,500/.test(t) && /Received from other outlets ?₹1,500/.test(t), 'all outlets together: sent and received cancel out (₹0)');
  // Owner sends back 2 kg from Rimjhim with the form, then cancels it
  await E(O, `ingredients[0].costOverride=310; saveIngredients(); openTransfers();`);
  await O.click('#tr_new'); await O.waitForSelector('#tf_to');
  assert(await O.inputValue('#tf_to')==='ck', 'form: To lists the other outlet');
  await O.fill('[data-tfi="0"][data-f="item"]', 'paneer'); await O.dispatchEvent('[data-tfi="0"][data-f="item"]', 'change');
  assert(await O.inputValue('[data-tfi="0"][data-f="rate"]')==='310' && /In stock here: 5/.test(await txt(O, '#sheet')), 'picking the item fills its cost and shows the stock here');
  await O.fill('[data-tfi="0"][data-f="qty"]', '2'); await O.dispatchEvent('[data-tfi="0"][data-f="qty"]', 'change');
  await O.click('#tf_send'); await O.waitForTimeout(1500);
  assert(await E(O, `stockLevel('r1')`)===3, 'sent 2 kg: Rimjhim stock 3');
  const back = await E(O, `JSON.stringify(transfers.filter(function(x){ return x.from==='rimjhim'; }).map(function(x){ return [x.to, x.total, x.status]; }))`);
  assert(back==='[["ck",620,"sent"]]', 'transfer saved: to the central kitchen, ₹620, on the way: '+back);
  const bid = await E(O, `transfers.find(function(x){ return x.from==='rimjhim'; }).id`);
  await O.click(`[data-trid="${bid}"]`); await O.click('#tr_cancel'); await O.click('#dlgBtns .dlgyes'); await O.waitForTimeout(1500);
  assert(await E(O, `stockLevel('r1')`)===5 && (await data(O, '?outlet=ck')).transfers_v1.value.find(x => x.id===bid).status==='cancelled', 'cancelled: stock back to 5, cancelled in both outlets');
  // Manager at Rimjhim can send; month close warns about transfers not received
  const MG = await login(b, 'mg-1', 'secret123');
  assert((await call(MG, 'POST', '/api/transfer', { action:'send', from:'rimjhim', to:'ck', lines:[{item:'Paneer',qty:1,unit:'kg',rate:300}] })).status===200, 'outlet manager can send');
  await E(O, 'refreshNow()'); await O.waitForTimeout(2500);
  assert(await E(O, `monthChecks('${MK}').some(function(c){ return c.fix==='tr'; })`), 'month close: transfer not received yet is on the checklist');
  await E(O, 'openMoreSheet()'); assert(/Transfers between outlets/.test(await txt(O, '#sheet')), 'More has Transfers between outlets'); await E(O, 'closeForm()');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
