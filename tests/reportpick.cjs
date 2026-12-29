// Reports period: Year → Month → Week (Mon–Sun, cut to the month), opening on the Calendar's month; choosing a
// month moves the Calendar / Records there too. Quick presets and Custom still work.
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
  await E(p, `sales=[{id:'s1',date:'2026-07-03',customer:'Walk-in',desc:'Counter',amount:100,gst:0,mode:'UPI'}]; saveSales(); showView('calendar'); setAppMonth('2026-09'); renderAll(); openReportsSheet();`);
  let r = await E(p, 'JSON.stringify(reportRange())');
  assert(/"from":"2026-09-01","to":"2026-09-30"/.test(r) && /September 2026/.test(r), 'opens on the Calendar month (Sept 2026): '+r);
  assert(await p.$('.rpchip.on[data-pky="2026"]') && await p.$('.rpchip.on[data-pkm="2026-09"]') && /📅/.test(await p.textContent('[data-pkm="2026-09"]')) && await p.$('.rpchip.on[data-pkw=""]'), 'Year 2026, Sep (📅) and Whole month chosen');
  const wks = await E(p, `JSON.stringify(monthWeeks('2026-09').map(function(w){ return [w.n, w.from, w.to]; }))`);
  assert(wks === '[[1,"2026-09-01","2026-09-06"],[2,"2026-09-07","2026-09-13"],[3,"2026-09-14","2026-09-20"],[4,"2026-09-21","2026-09-27"],[5,"2026-09-28","2026-09-30"]]', 'Sept 2026 weeks run Monday–Sunday, cut to the month: '+wks);
  await p.click('[data-pkw="2"]'); r = await E(p, 'JSON.stringify(reportRange())');
  assert(/"from":"2026-09-07","to":"2026-09-13"/.test(r) && /Week 2 of September 2026 \(7–13 Sept?\)/.test(r) && /7–13/.test(await p.textContent('#sheet')), 'Week 2: 7–13 Sept: '+r);
  await p.click('[data-pkm="2026-08"]'); await p.waitForTimeout(100);
  r = await E(p, 'JSON.stringify(reportRange())');
  assert(/"from":"2026-08-01","to":"2026-08-31"/.test(r) && await E(p, `fmtDate(calCursor).slice(0,7)`) === '2026-08' && await E(p, 'lnMonth') === '2026-08', 'Aug chosen: whole August, and the Calendar / Records moved to August');
  await p.click('[data-pkm=""]'); r = await E(p, 'JSON.stringify(reportRange())');
  assert(/"from":"2026-01-01"/.test(r) && /Year 2026/.test(r) && !(await p.$('[data-pkw]')), 'Whole year: 1 Jan 2026 on, no week row');
  assert(await p.$('[data-pky="2026"]') && await E(p, `!!document.querySelector('[data-pkm="2026-12"]').disabled`) === false, 'December of the current year is open (today is in it)');
  // Quick presets and back
  await p.click('[data-rp="week"]'); r = await E(p, 'reportRange().label');
  assert(r === 'Last 7 days' && !(await p.$('[data-pkm]')), 'Quick: Last 7 days (year/month hidden)');
  await p.click('[data-rp="pick"]'); assert(await p.$('[data-pkm]'), 'back to Year / month / week');
  // Fresh open follows the Calendar again
  await E(p, `closeForm(); setAppMonth('2026-07'); openReportsSheet();`);
  r = await E(p, 'JSON.stringify(reportRange())');
  assert(/"from":"2026-07-01","to":"2026-07-31"/.test(r), 'opened again after the Calendar moved to July: July: '+r);
  await p.screenshot({ path:(process.env.S||'.')+'/reportpick.png' });
  // A report for the picked week builds on screen
  await p.click('[data-pkw="1"]'); await p.click('#rpView'); await p.waitForTimeout(200);
  assert(/Week 1 of July 2026/.test(await p.textContent('.rpscreen')) && /Profit & loss/.test(await p.textContent('.rpscreen')), 'report on screen for Week 1 of July');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
