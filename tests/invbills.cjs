// Bill / receipt photos on partner money entries (Add money): several per entry, view, remove; uploaded to the server.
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
  // a tiny real JPEG made in the page
  await E(p, `(function(){ var c = document.createElement('canvas'); c.width = 40; c.height = 30; var x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0,0,40,30);
    window.__img = c.toDataURL('image/jpeg', 0.8); window.__n = 0; pickPhoto = function(cb){ window.__n++; cb(window.__img); }; })()`);
  await E(p, `PARTNERS=['Rishabh','Amit']; savePartners(); investments=[]; saveInvest(); showView('records'); switchRecordsSub('partners'); recPeriod='month'; renderAll();`);
  await p.click('[data-pinv="Rishabh"]'); await p.waitForTimeout(150);
  assert(await p.isVisible('#f_invbill') && /Add bill photo/.test(await p.textContent('#f_invbill')), 'Add money has "Add bill photo"');
  await p.click('#f_invbill'); await p.click('#f_invbill'); await p.click('#f_invbill'); await p.waitForTimeout(100);
  await E(p, `document.getElementById('f_invbills').scrollIntoView({block:'center'})`); await p.screenshot({ path:(process.env.S||'.')+'/invbills.png' });
  assert((await p.$$('#f_invbills .invbill')).length === 3 && /Add another bill/.test(await p.textContent('#f_invbill')), 'three bills added, button says "Add another bill"');
  await p.click('[data-ibx="1"]'); await p.waitForTimeout(50);
  assert((await p.$$('#f_invbills .invbill')).length === 2, 'one removed');
  await p.fill('#f_amount', '80000'); await p.selectOption('#f_purpose', 'Shop renovation / interiors'); await p.click('#f_save'); await p.waitForTimeout(200);
  assert(await E(p, `investments.length===1 && investments[0].bills.length===2`), 'saved with 2 bills');
  await E(p, `switchRecordsSub('investments'); renderAll();`); await p.waitForTimeout(150);
  const row = (await p.locator('.entry[data-type="investment"]:visible').first().textContent()).replace(/\s+/g,' ');
  assert(/🧾 2 bills/.test(row), 'entry row shows 🧾 2 bills: '+row);
  // Uploaded to the server: the entry keeps /api/photos/ links, not the picture itself
  await p.waitForFunction(() => window.__ev(`investments[0].bills.every(function(b){ return /^\\/api\\/photos\\//.test(b.src); }) && !cloud.dirty['investments_v1']`), null, { timeout:30000 }).catch(()=>{});
  assert(await E(p, `investments[0].bills.every(function(b){ return /^\\/api\\/photos\\//.test(b.src); })`), 'bill photos uploaded; entry holds links');
  // Edit: bills shown, view one, remove all → field cleared
  await p.locator('.entry[data-type="investment"]:visible').first().click(); await p.waitForTimeout(150);
  assert((await p.$$('#f_invbills .invbill')).length === 2, 'editing shows the 2 bills');
  await p.click('[data-ibv="0"]'); await p.waitForTimeout(150);
  assert(await E(p, `!!document.querySelector('.photoview, #photoView, .pvbg.on, [data-photoview]') || /Bill 1/.test(document.body.innerText)`), 'tapping a bill opens it');
  await p.keyboard.press('Escape'); await E(p, `(function(){ var c = document.querySelector('.pvclose, #pv_close'); if(c) c.click(); })()`); await p.waitForTimeout(100);
  await p.click('[data-ibx="0"]'); await p.click('[data-ibx="0"]'); await p.click('#f_save'); await p.waitForTimeout(200);
  assert(await E(p, `investments.length===1 && !('bills' in investments[0])`), 'all bills removed: field cleared');
  // Partner statement PDF mentions the bills
  await E(p, `investments[0].bills=[{src:window.__img}]; saveInvest(); window.__pdf=null; sharePdf=function(doc, f){ window.__pdf = doc.output(); }; exportPartnerStatement('Rishabh', null);`);
  await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  const txt = ((await E(p, 'window.__pdf')).match(/\((?:[^()\\]|\\.)*\)\s*Tj/g)||[]).map(x => x.replace(/\)\s*Tj$/,'').slice(1).replace(/\\([()\\])/g,'$1')).join(' ');
  assert(/1 bill photo in\s+the app/.test(txt), 'statement PDF notes the bill photo');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
