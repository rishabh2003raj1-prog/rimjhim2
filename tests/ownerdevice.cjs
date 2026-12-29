// Owner sign-in needs the PIN AND an approved phone. A new phone waits; the owner approves / refuses it from an
// approved phone; a one-time recovery code approves a phone; phones already signed in as owner are approved.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
async function phone(b, ua){
  const ctx = await b.newContext({ viewport:{width:400,height:850}, userAgent: ua });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  return { ctx, p };
}
const login = (p, body) => p.evaluate(b => fetch('/api/login', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(b) }).then(r => r.json().then(d => ({ status:r.status, d }))), body);
(async () => {
  const b = await chromium.launch();
  const A = await phone(b, 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36');
  await A.p.fill('#loginPin', '1234'); await A.p.click('#loginGo');
  await A.p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{});
  assert(!(await A.p.$('#loginBg.on')), 'first owner phone of a new install signs in and is approved by itself');
  // A second phone: right PIN, but waits
  const B = await phone(b, 'Mozilla/5.0 (Linux; Android 13; Redmi Note 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36');
  await B.p.fill('#loginPin', '1234'); await B.p.click('#loginGo'); await B.p.waitForTimeout(600);
  assert(await B.p.isVisible('#loginWait') && /Redmi Note 12/.test(await B.p.textContent('#loginWaitDev')) && await B.p.$('#loginBg.on'), 'new phone with the right PIN: "needs the owner\'s approval" (Redmi Note 12), not signed in');
  const w = await login(B.p, { password:'9999' });
  assert(w.status===401, 'wrong PIN is still just wrong (401)');
  // Owner approves from A
  await E(A.p, 'openOwnerSecurity()'); await A.p.waitForSelector('[data-dva="approve"]');
  const sec = (await A.p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Waiting for approval · 1/.test(sec) && /Redmi Note 12/.test(sec) && /SM-A546E/.test(sec) && /this phone/.test(sec), 'Owner security: Redmi waiting; this phone (SM-A546E) approved');
  await A.p.click('[data-dva="approve"]'); await A.p.waitForTimeout(500);
  await B.p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:15000 }).catch(()=>{});
  assert(!(await B.p.$('#loginBg.on')), 'the waiting phone opens by itself once approved');
  // A third phone is refused
  const C = await phone(b, 'Mozilla/5.0 (Linux; Android 12; Nokia G20) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36');
  let r = await login(C.p, { password:'1234' });
  assert(r.status===403 && r.d.needApproval, 'third phone waits too');
  await E(A.p, 'openOwnerSecurity()'); await A.p.waitForSelector('[data-dva="refuse"]');
  await A.p.click('[data-dva="refuse"]'); await A.p.click('#dlgBtns .dlgyes'); await A.p.waitForTimeout(500);
  r = await login(C.p, { password:'1234' });
  assert(r.status===403 && r.d.refused, 'refused phone: "The owner refused this phone", even with the PIN');
  // Recovery code
  await E(A.p, 'openOwnerSecurity()'); await A.p.waitForSelector('#dv_rec');
  await A.p.click('#dv_rec'); await A.p.click('#dlgBtns .dlgyes'); await A.p.waitForSelector('.reccode');
  const code = (await A.p.textContent('.reccode')).trim();
  assert(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), 'recovery code shown once: '+code);
  const D = await phone(b, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  r = await login(D.p, { password:'1234', recovery:'AAAA-BBBB-CCCC' });
  assert(r.status===403 && /recovery code is not right/.test(r.d.error), 'a wrong recovery code is refused');
  r = await login(D.p, { password:'1234', recovery: code.toLowerCase() });
  assert(r.status===200 && r.d.role==='owner', 'the recovery code (with the PIN) approves this phone');
  const Ep = await phone(b, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36');
  r = await login(Ep.p, { password:'1234', recovery: code });
  assert(r.status===403, 'the recovery code works only once');
  // A phone already signed in as owner (no phone key yet) is approved on its next start
  const ck = (await A.ctx.cookies()).filter(c => c.name !== 'rj_dev');
  const F = await b.newContext(); await F.addCookies(ck); const fp = await F.newPage(); await fp.goto('http://127.0.0.1:8787/build.json');
  const s1 = await fp.evaluate(() => fetch('/api/session').then(r => r.json()));
  const hasDev = (await F.cookies()).some(c => c.name==='rj_dev');
  assert(s1.role==='owner' && hasDev, 'old owner session without a phone key: approved on start (gets its key)');
  const list = await A.p.evaluate(() => fetch('/api/devices').then(r => r.json()));
  assert(list.devices.filter(d => d.status==='trusted').length===4 && list.devices.filter(d => d.status==='refused').length===1, 'devices: 4 approved (A, Redmi, iPhone by recovery, old session), 1 refused');
  // Store logins are not affected; they cannot manage owner phones
  const st = await A.p.evaluate(() => fetch('/api/devices', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ action:'remove', id: 'x' }) }).then(r => r.status));
  assert(st===400, 'bad device id rejected');
  await A.p.evaluate(() => fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'bill-1', outlet:'rimjhim', name:'Raju', access:'billing', password:'secret123' }) }));
  const G = await phone(b, 'Mozilla/5.0 (Linux; Android 11; X) Chrome/120');
  r = await login(G.p, { login:'bill-1', password:'secret123' });
  const g2 = await G.p.evaluate(() => fetch('/api/devices').then(r => r.status));
  assert(r.status===200 && g2===403, 'a counter login signs in as before and cannot see owner phones');
  // Where to find it: More → Settings, and Counter → Settings
  await E(A.p, 'closeForm(); openMoreSheet()'); await A.p.waitForTimeout(150); await A.p.click('[data-more="settings"]'); await A.p.waitForTimeout(150);
  assert(await A.p.$('[data-more="security"]') && /Owner security/.test(await A.p.textContent('[data-more="security"]')), 'More → ⚙️ Settings: "Owner security · approved phones"');
  await A.p.click('[data-more="security"]'); await A.p.waitForSelector('#dv_close');
  await E(A.p, "closeForm(); showView('counter'); openUpiSettings()"); await A.p.waitForTimeout(200);
  assert(await A.p.$('#up_security'), 'Counter → Settings: Owner security button');
  await E(A.p, 'closeForm()');
  // Partner logins need an approved phone too
  await A.p.evaluate(() => fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'rishabh', outlet:'rimjhim', name:'Rishabh', access:'partner', password:'partner123' }) }));
  const P1 = await phone(b, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36');
  r = await login(P1.p, { login:'rishabh', password:'partner123' });
  assert(r.status===200, "partner's first phone is approved by itself (new partner login)");
  const P2 = await phone(b, 'Mozilla/5.0 (Linux; Android 13; OnePlus 11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36');
  await P2.p.fill('#loginId', 'rishabh'); await P2.p.fill('#loginPin', 'partner123'); await P2.p.click('#loginGo'); await P2.p.waitForTimeout(600);
  assert(await P2.p.isVisible('#loginWait') && /new for this login/.test(await P2.p.textContent('#loginWaitTxt')) && !(await P2.p.isVisible('#loginWait details')), 'partner on a new phone: waits ("new for this login"), no recovery-code option');
  r = await login(P1.p, { login:'rishabh', password:'wrong' });
  assert(r.status===401, 'wrong partner password still 401');
  const pl = await P1.p.evaluate(() => fetch('/api/devices').then(r => r.json()));
  assert(!pl.owner && pl.devices.length===2 && pl.devices.every(d => d.account==='rishabh'), 'partner sees only their own phones (2)');
  const pend = pl.devices.find(d => d.status==='pending'), ownerDev = list.devices[0];
  const cross = await P1.p.evaluate(id => fetch('/api/devices', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ action:'remove', id }) }).then(r => r.status), ownerDev.id);
  assert(cross===403, "partner cannot touch the owner's phones");
  const all = await A.p.evaluate(() => fetch('/api/devices').then(r => r.json()));
  assert(all.devices.some(d => d.account==='rishabh' && d.accountName==='Rishabh' && d.status==='pending'), 'owner sees the partner phone waiting (Rishabh)');
  await P1.p.evaluate(id => fetch('/api/devices', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ action:'approve', id }) }), pend.id);
  await P2.p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:15000 }).catch(()=>{});
  assert(!(await P2.p.$('#loginBg.on')), 'partner approves their own new phone from the approved one → it opens');
  // owner and partner on the same phone keep separate keys
  r = await login(A.p, { login:'rishabh', password:'partner123' });
  assert(r.status===403 && r.d.needApproval, "partner signing in on the owner's phone still needs approval for the partner login");
  r = await login(A.p, { password:'1234' });
  assert(r.status===200, "…and the owner's own key on that phone still works");
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
