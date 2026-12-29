// ⚙️ Settings in one place: More keeps money items and requests plus one Settings entry; Settings groups this outlet,
// people & access, and app items; each row opens its screen and Back comes back to Settings.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const txt = async (p, s) => ((await p.textContent(s)) || '').replace(/\s+/g, ' ');
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  await p.click('#navMore'); await p.waitForSelector('#sheetBg.on');
  let keys = await p.$$eval('#sheet [data-more]', a => a.map(x => x.getAttribute('data-more')));
  assert(keys.indexOf('settings')>=0 && keys.indexOf('lang')>=0 && keys.indexOf('corrin')>=0 && keys.indexOf('monthclose')>=0, 'More: Correction requests, Month close, Settings, Language: '+keys.join());
  assert(['logins','backup','activity','outlets','security'].every(k => keys.indexOf(k)<0), 'More no longer lists every setting');
  await p.click('#sheet [data-more="settings"]'); await p.waitForTimeout(150);
  let t = await txt(p, '#sheet');
  keys = await p.$$eval('#sheet [data-more]', a => a.map(x => x.getAttribute('data-more')));
  assert(/⚙️ Settings/.test(t) && /This outlet · /.test(t) && /People & access/.test(t) && /App/.test(t), 'Settings groups: This outlet, People & access, App');
  assert(['counter','meals','shares','outlets','logins','roles','lang','backup','activity'].every(k => keys.indexOf(k)>=0), 'Settings has counter & billing, meals, profit shares, outlets, logins, roles, language, backup, activity: '+keys.join());
  await p.screenshot({ path:(process.env.S||'.')+'/settingshub.png' });
  await p.click('#sheet [data-more="counter"]'); await p.waitForTimeout(200);
  assert(/Counter settings/.test(await txt(p, '#sheet')) && await p.$('#up_otype'), 'Counter, billing & outlet type opens Counter settings (with outlet type)');
  await E(p, 'openSettingsHub()'); await p.click('#sheet [data-more="shares"]'); await p.waitForTimeout(150);
  assert(/Profit shares/.test(await txt(p, '#sheet h2')), 'Profit shares opens');
  await E(p, 'openSettingsHub()'); await p.click('#sheet [data-more="activity"]'); await p.waitForTimeout(800);
  await p.waitForSelector('#ac_back'); await p.click('#ac_back'); await p.waitForTimeout(300);
  assert(/⚙️ Settings/.test(await txt(p, '#sheet')), 'Back from Activity returns to Settings');
  await p.click('#set_back'); await p.waitForTimeout(150);
  assert(await p.$('#more_signout'), 'Settings → Back returns to More');
  await p.click('#sheet [data-more="settings"]'); await p.click('#set_close'); await p.waitForTimeout(150);
  assert(!(await E(p, `document.getElementById('sheetBg').classList.contains('on')`)), 'Close closes it');
  // A billing login: no outlet settings, no logins; still language and account
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'store', access:'billing', name:'Counter', login:'bl', outlet:'rimjhim', perms:{ sales_v1:'rw' } }); openSettingsHub();`);
  keys = await p.$$eval('#sheet [data-more]', a => a.map(x => x.getAttribute('data-more')));
  assert(keys.indexOf('counter')<0 && keys.indexOf('logins')<0 && keys.indexOf('shares')<0 && keys.indexOf('lang')>=0 && keys.indexOf('pw')>=0 && keys.indexOf('account')>=0, 'billing login: language, my account, password only: '+keys.join());
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'owner', access:undefined, perms:undefined, outlet:undefined }); closeForm();`);
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
