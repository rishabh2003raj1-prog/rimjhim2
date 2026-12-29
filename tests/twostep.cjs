// Owner two-step code (authenticator app): set up with a QR / key, then past-record changes, deletes and partner
// money need a fresh code once per sign-in; today's entries don't. Cancel puts the old record back.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const crypto = require('crypto');
let fails = 0;
function assert(c, m){ if(!c) fails++; console.log((c?'ok: ':'FAIL: ')+m); }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32dec(s){ let bits = 0, val = 0; const out = []; for (const c of s.replace(/[^A-Z2-7]/g,'')) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
function totp(secret, off){ const step = Math.floor(Date.now()/30000) + (off||0); const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step)); const h = crypto.createHmac('sha1', b32dec(secret)).update(msg).digest(); const o = h[19] & 15; return String((((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3]) % 1000000).padStart(6,'0'); }
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const HTML = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
async function login(b){ const ctx = await b.newContext({ viewport:{width:400,height:850} }); const p = await ctx.newPage(); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in slow'));
  await p.waitForTimeout(1200); return p; }
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const Q = '?outlet=rimjhim';
const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
(async () => {
  const b = await chromium.launch(), errs = [];
  const A = await login(b); A.on('pageerror', e => errs.push(e.message));
  async function put(p, key, value){ const cur = await call(p, 'GET', '/api/data'+Q); const it = ((cur.json||{}).items||{})[key]; return call(p, 'PUT', '/api/data/'+key+Q, { value, baseRev: it ? it.rev : 0 }); }
  async function val(p, key){ const it = (((await call(p, 'GET', '/api/data'+Q)).json||{}).items||{})[key]; return it ? it.value : null; }
  await put(A, 'sales_v1', [{id:'old',date:'2026-09-01',customer:'Walk-in',amount:500,mode:'Cash'}]);
  assert((await call(A, 'GET', '/api/2fa')).json.on === false, 'two-step code is off at first');
  // Set up in Owner security (QR + key)
  await E(A, 'openOwnerSecurity()'); await A.waitForSelector('#tf_on', { timeout:15000 });
  await A.click('#tf_on'); await A.waitForSelector('#tf_code', { timeout:15000 }); await A.waitForTimeout(500);
  const secret = (await A.textContent('.reccode')).replace(/\s+/g,'');
  assert(/^[A-Z2-7]{32}$/.test(secret) && await A.$('#tf_qr svg'), 'setup shows a QR code and the key: '+secret.slice(0,8)+'…');
  await A.fill('#tf_code', '000000'); await A.click('#tf_ok'); await A.waitForTimeout(400);
  assert(/doesn’t match|doesn't match/.test(await A.textContent('#tf_err')), 'a wrong code is refused');
  await A.fill('#tf_code', totp(secret)); await A.click('#tf_ok'); await A.waitForTimeout(800);
  assert((await call(A, 'GET', '/api/2fa')).json.on === true, 'right code: two-step code on');
  // A second sign-in (another phone / later): old changes need the code; today's don't
  const B = await login(b); B.on('pageerror', e => errs.push(e.message));
  let r = await put(B, 'sales_v1', [{id:'old',date:'2026-09-01',customer:'Walk-in',amount:50,mode:'Cash'}]);
  assert(r.status===403 && r.json.needCode, 'changing a September sale without the code: refused (needs code)');
  r = await put(B, 'sales_v1', [{id:'old',date:'2026-09-01',customer:'Walk-in',amount:500,mode:'Cash'},{id:'tod',date:today,customer:'Walk-in',amount:120,mode:'UPI'}]);
  assert(r.status===200, 'adding today’s sale: no code needed');
  r = await put(B, 'sales_v1', [{id:'old',date:'2026-09-01',customer:'Walk-in',amount:500,mode:'Cash'}]);
  assert(r.status===403 && r.json.needCode, 'deleting a sale (even today’s): needs the code');
  r = await put(B, 'investments_v1', [{id:'i1',date:today,partner:'Amit',invType:'Investment',amount:1000}]);
  assert(r.status===403 && r.json.needCode, 'adding partner money: needs the code');
  assert((await call(B, 'POST', '/api/2fa/check', { code:'123456' })).status===400, 'wrong code at the check: refused');
  assert((await call(B, 'POST', '/api/2fa/check', { code:totp(secret) })).status===200, 'right code: accepted for this sign-in');
  r = await put(B, 'sales_v1', [{id:'old',date:'2026-09-01',customer:'Walk-in',amount:550,mode:'Cash'},{id:'tod',date:today,customer:'Walk-in',amount:120,mode:'UPI'}]);
  assert(r.status===200 && (await val(B, 'sales_v1')).find(x => x.id==='old').amount===550, 'after the code: the old sale changes');
  // Phone: the app asks for the code, then saves; Cancel puts the old record back
  const C = await login(b); C.on('pageerror', e => errs.push(e.message));
  await E(C, `sales.find(function(x){ return x.id==='old'; }).amount = 600; saveSales();`); await C.waitForSelector('#tfAsk', { timeout:10000 }).catch(()=>{});
  assert(await C.$('#tfAsk') && /past records or partner money/.test(await C.textContent('#tfAsk')), 'app asks for the code when saving an old change');
  await C.fill('#tfa_code', totp(secret)); await C.click('#tfa_ok'); await C.waitForTimeout(2500);
  assert(!(await C.$('#tfAsk')) && (await val(C, 'sales_v1')).find(x => x.id==='old').amount===600, 'code typed: the change is saved');
  const D = await login(b); D.on('pageerror', e => errs.push(e.message));
  await E(D, `sales.find(function(x){ return x.id==='old'; }).amount = 9; saveSales();`); await D.waitForSelector('#tfAsk', { timeout:10000 }).catch(()=>{});
  await D.click('#tfa_no'); await D.waitForTimeout(500);
  assert(await E(D, `sales.find(function(x){ return x.id==='old'; }).amount`) === 600 && (await val(D, 'sales_v1')).find(x => x.id==='old').amount===600, 'Cancel the change: the old record is back, server unchanged');
  // Turn off (needs the code)
  assert((await call(A, 'POST', '/api/2fa/off', { code:'111111' })).status===400, 'turning off needs the current code');
  assert((await call(A, 'POST', '/api/2fa/off', { code:totp(secret) })).status===200 && (await call(A, 'GET', '/api/2fa')).json.on===false, 'turned off with the code');
  r = await put(D, 'sales_v1', [{id:'old',date:'2026-09-01',customer:'Walk-in',amount:610,mode:'Cash'}]);
  assert(r.status===200, 'off: old changes save without a code again');
  console.log('ERRORS', JSON.stringify(errs));
  await b.close(); if(fails) process.exitCode = 1;
})();
