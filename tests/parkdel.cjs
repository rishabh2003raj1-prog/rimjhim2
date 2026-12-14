// Removing a parking entry: a vehicle that has left can be deleted by the owner / manager (not a counter login);
// its payments leave the parking money and a record of the deletion is kept.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, deviceScaleFactor:2 })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `(function(){ var T = fmtDate(new Date()), Y = addDays(T,-1);
    settings.parkingOn = true; saveSettings(); checks = [];
    parking = [{ id:'pk1', no:1, vtype:'truck', vno:'BR06AB6575', driver:'Raju', rate:150, inDate:Y, inAt:parseDate(Y).getTime()+20*3600000, inTime:'20:00', outDate:T, outAt:Date.now(), outTime:'08:00', status:'out', bel:{}, payments:[{ date:T, amount:150, mode:'Cash' }], waiveDays:[] }];
    saveParking(); renderAll(); showView('records'); switchRecordsSub('parking'); })()`);
  assert(await E(p, `parkPaymentsIn(function(d){ return d===fmtDate(new Date()); })`)===150, 'before: ₹150 parking collected today');
  // A counter login sees no Delete on a vehicle that has left
  const who = await E(p, 'JSON.stringify(cloud.who||null)');
  await E(p, `cloud.who = { role:'store', access:'billing', login:'c1', perms:{ parking_v1:'rw', checks_v1:'append2' } }; openParkIn('pk1')`);
  assert(!(await p.$('#pk_del')), 'counter login: no Delete for a vehicle that has left');
  await E(p, `closeForm(); cloud.who = ${who};`);
  // Owner: open from "Recently left" and delete
  await E(p, 'renderAll()'); await p.click('#parkingView [data-pk="pk1"]'); await p.waitForSelector('#pk_del');
  await p.screenshot({ path: process.env.S+'/park_delete.png' });
  await p.click('#pk_del'); await p.waitForTimeout(100);
  const msg = await p.textContent('#dlgMsg');
  assert(/Delete parking entry BR06AB6575/.test(msg) && /₹150 collected on it will also be removed/.test(msg), 'asks first and warns about the ₹150 collected');
  await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150);
  const r = await E(p, `JSON.stringify({ n:parking.length, money:parkPaymentsIn(function(d){ return d===fmtDate(new Date()); }), rec:checks.filter(function(c){ return c.kind==='parkdel'; }).map(function(c){ return [c.vno, c.amount, !!c.byName]; }) })`);
  assert(r==='{"n":0,"money":0,"rec":[["BR06AB6575",150,true]]}', 'entry removed, its ₹150 out of parking money, deletion recorded (vehicle, amount, who): '+r);
  assert(/No vehicle parked/.test(await p.textContent('#parkingView')) && !/BR06AB6575/.test(await p.textContent('#parkingView')), 'gone from Recently left');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
