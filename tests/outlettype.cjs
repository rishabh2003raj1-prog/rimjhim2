// Outlet type (Counter → Settings): picking what an outlet is fills in billing style, waiters, multi-bill, tables,
// parking and store; each can still be changed before Save.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  await E(p, `settings.serviceStyle=''; settings.parkingOn=false; settings.storeOn=false; settings.tables=['Table 1','Table 2']; delete settings.outletType; saveSettings(); showView('counter'); openUpiSettings();`); await p.waitForTimeout(200);
  assert(await p.$('#up_otype') && (await p.$$eval('#up_otype option', o => o.length)) === 9, 'Settings: Outlet type with 8 types');
  await p.selectOption('#up_otype', 'dhaba'); await p.waitForTimeout(100);
  assert(await p.inputValue('#up_style') === 'restaurant' && await p.inputValue('#up_park') === 'on' && await p.inputValue('#up_store') === 'on', 'NH dhaba fills in: restaurant billing, parking on, store on');
  assert(/truck/.test(await p.textContent('#up_otnote')), 'explains what a dhaba gets');
  await p.click('#up_save'); await p.waitForTimeout(200);
  assert(await E(p, `JSON.stringify([settings.outletType, settings.serviceStyle, settings.parkingOn, settings.storeOn, settings.waiterService, cafeTables().length])`) === '["dhaba","restaurant",true,true,true,10]', 'saved: dhaba, restaurant, parking, store, waiters, 10 tables');
  await E(p, `openUpiSettings()`); await p.waitForTimeout(150);
  assert(await p.inputValue('#up_otype') === 'dhaba', 'reopens on NH dhaba');
  await p.selectOption('#up_otype', 'kiosk'); await p.waitForTimeout(100);
  assert(await p.inputValue('#up_style') === 'cafe' && await p.inputValue('#up_park') === 'off' && await p.inputValue('#up_store') === 'off', 'kiosk: token billing, no parking / store');
  await p.selectOption('#up_style', ''); await p.click('#up_save'); await p.waitForTimeout(200);
  assert(await E(p, `settings.outletType`) === 'kiosk' && await E(p, `settings.serviceStyle`) === '', 'a filled-in choice can be changed before Save (kiosk, standard counter)');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
