// Partners and investors see everything in their stores but change nothing; only the owner (master partner) alters
// data. They send correction requests; the owner answers them. Checked on the real server, then on the phone.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
let fails = 0;
function assert(c, m){ if(!c) fails++; console.log((c?'ok: ':'FAIL: ')+m); }
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const HTML = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
async function login(b, id, pw){ const ctx = await b.newContext({ viewport:{width:400,height:850} }); const p = await ctx.newPage(); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML })); await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo');
  await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished'));
  await p.waitForTimeout(1500); return p; }
const Q = '?outlet=rimjhim';
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
(async () => {
  const b = await chromium.launch(), errs = [];
  const O = await login(b, '', '1234');
  async function put(p, key, value){ const cur = await call(p, 'GET', '/api/data'+Q); const it = (cur.json.items||{})[key]; return call(p, 'PUT', '/api/data/'+key+Q, { value, baseRev: it ? it.rev : 0 }); }
  async function data(p){ return (await call(p, 'GET', '/api/data'+Q)).json.items || {}; }
  await put(O, 'sales_v1', [{id:'s1',date:'2026-10-05',customer:'Walk-in',amount:500,mode:'Cash'}]);
  await put(O, 'investments_v1', [{id:'i1',date:'2026-10-01',partner:'Amit',invType:'Investment',amount:100000}]);
  await put(O, 'partners_v1', ['Amit','Rishabh']);
  for (const u of [['amit-p','partner','rimjhim','Amit'],['inv-1','investor','*','Seema']])
    assert((await call(O, 'POST', '/api/users', { login:u[0], outlet:u[2], name:u[3], access:u[1], password:'secret123' })).status===200, 'owner makes a '+u[1]+' login ('+u[0]+')');
  const P = await login(b, 'amit-p', 'secret123');
  P.on('pageerror', e => errs.push(e.message));
  // Server: reads everything, changes nothing
  const s = (await call(P, 'GET', '/api/session')).json;
  assert(s.access==='partner' && JSON.stringify(s.perms)==='{"*":"r","corrections_v1":"append"}', 'partner session: read everything, append correction requests only: '+JSON.stringify(s.perms));
  const d = await data(P);
  assert(d.sales_v1 && d.investments_v1 && d.investments_v1.value.length===1, 'partner reads sales and partner money');
  let r = await put(P, 'sales_v1', [{id:'s1',date:'2026-10-05',customer:'Walk-in',amount:5,mode:'Cash'}]);
  assert(r.status===403 && r.json.readOnly, 'partner cannot change a sale (403)');
  r = await put(P, 'investments_v1', [{id:'i1',date:'2026-10-01',partner:'Amit',invType:'Investment',amount:900000}]);
  assert(r.status===403, 'partner cannot change partner money');
  assert((await data(O)).investments_v1.value[0].amount===100000 && (await data(O)).sales_v1.value[0].amount===500, 'owner’s data unchanged');
  r = await call(P, 'POST', '/api/photos'+Q, { dataUrl:'data:image/png;base64,iVBORw0KGgo=' });
  assert(r.status===403, 'partner cannot upload photos');
  r = await call(P, 'POST', '/api/menucopy'+Q, { from:'x' });
  assert(r.status===403, 'partner cannot copy menus');
  r = await put(P, 'corrections_v1', [{id:'c1',at:Date.now(),date:'2026-10-06',about:'5 Oct sale ₹500',text:'Should be ₹550',status:'open'}]);
  assert(r.status===200, 'partner can send a correction request');
  let c = (await data(O)).corrections_v1.value;
  assert(c.length===1 && c[0].by==='amit-p', 'owner sees it, stamped with who sent it');
  await put(O, 'corrections_v1', (await data(O)).corrections_v1.value.concat([{id:'o1',at:Date.now(),date:'2026-10-06',by:'owner',about:'x',text:'owner note',status:'open'}]));
  r = await put(P, 'corrections_v1', []);
  c = (await data(O)).corrections_v1.value;
  assert(c.length===1 && c[0].id==='o1', 'partner can withdraw only their own request; others stay');
  await put(O, 'corrections_v1', [{id:'c1',at:Date.now(),date:'2026-10-06',by:'amit-p',byName:'Amit',access:'partner',about:'5 Oct sale ₹500',text:'Should be ₹550 (first)',status:'open'}]);
  // Investor
  const I = await login(b, 'inv-1', 'secret123');
  I.on('pageerror', e => errs.push(e.message));
  assert((await call(I, 'GET', '/api/session')).json.access==='investor', 'investor login');
  assert((await put(I, 'sales_v1', [])).status===403 && (await data(O)).sales_v1.value.length===1, 'investor cannot change anything');
  // Phone (partner): forms are view-only with "Ask the owner"; no add; correction request from the app
  await E(P, `showView('records'); switchRecordsSub('sales'); renderAll();`); await P.waitForTimeout(300);
  await E(P, `openForm('sale', sales.find(function(x){ return x.id==='s1'; }), '2026-10-05')`); await P.waitForTimeout(200);
  assert(/View only — only the owner can change this/.test(await P.textContent('#sheet')) && await P.$('#sheet [data-corrask]') && !(await P.isVisible('#f_save')), 'partner opens a sale: view only, with “Ask the owner to correct this”');
  await P.click('#sheet [data-corrask]'); await P.waitForTimeout(150);
  assert(/5 Oct/.test(await P.inputValue('#cr_about')), 'request form prefilled with the entry: '+await P.inputValue('#cr_about'));
  await P.fill('#cr_text', 'Customer paid ₹550'); await P.click('#cr_s'); await P.waitForTimeout(1500);
  await E(P, `openForm('expense', null, '2026-10-06')`); await P.waitForTimeout(150);
  assert(/View only — partners and investors can’t add/.test(await P.textContent('#dlgMsg')), 'partner tapping Add: told it is view only, offered Ask the owner');
  await P.click('#dlgBtns button:not(.dlgyes)').catch(()=>{});
  // Owner answers
  await O.reload(); await O.waitForSelector('#loginBg.on', { timeout:3000 }).then(async () => { await O.fill('#loginPin','1234'); await O.click('#loginGo'); }).catch(()=>{}); await O.waitForTimeout(3000);
  const n = await E(O, `corrOpen().length`);
  assert(n===2, 'owner phone: 2 requests waiting: '+n);
  assert(/correction request/.test(await O.textContent('#view-dashboard')), 'owner dashboard: “2 correction requests” under Needs attention');
  await E(O, `openCorrectionsInbox()`); await O.waitForTimeout(150);
  assert(/Customer paid ₹550/.test(await O.textContent('#sheet')) && /Amit/.test(await O.textContent('#sheet')), 'inbox lists who asked and what');
  const id = await E(O, `corrOpen().find(function(c){ return /550/.test(c.text); }).id`);
  await O.fill('[data-crreply="'+id+'"]', 'Changed to ₹550'); await O.click('[data-crdone="'+id+'"]'); await O.waitForTimeout(1500);
  assert(await E(O, `corrections.find(function(c){ return c.id==='${id}'; }).status`)==='done', 'owner marks it fixed with an answer');
  // Investor phone: only Dashboard, Calendar, Records
  await I.reload(); await I.waitForTimeout(3000);
  const nav = await I.$$eval('nav.tabs button[data-v]', bs => bs.filter(b => getComputedStyle(b).display!=='none' && !b.classList.contains('inmore')).map(b => b.getAttribute('data-v')));
  assert(JSON.stringify(nav)==='["dashboard","calendar","records"]', 'investor tabs: Dashboard, Calendar, Records: '+nav.join());
  console.log('ERRORS', JSON.stringify(errs.filter(e => !/Not saved/.test(e))));
  await b.close(); if(fails) process.exitCode = 1;
})();
