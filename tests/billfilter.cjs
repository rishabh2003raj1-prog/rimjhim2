// Today's bills: filter Cash / UPI / Udhaar (counts and totals), Cash | UPI side by side with totals, mode badges.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata', deviceScaleFactor:1 })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  await E(p, `var T = fmtDate(new Date()); sales=[];
    function bill(no, t, amt, mode, x){ sales.push(Object.assign({id:'s'+no,date:T,customer:'Counter',amount:amt,gst:0,mode:mode,order:{no:no,time:t,items:[{name:'Item',qty:1,price:amt}]}}, x||{})); }
    bill(24,'15:39',178,'UPI'); bill(25,'15:39',20,'Cash'); bill(26,'15:47',178,'Cash'); bill(27,'15:56',130,'UPI');
    bill(28,'16:10',137,'Split',{split:{Cash:100,UPI:37}}); bill(29,'16:20',60,'Credit',{customer:'Sharma'});
    saveSales(); cbView='all'; openCounterBills(T);`);
  await p.waitForTimeout(150);
  const chips = await p.$$eval('[data-cbv]', a => a.map(x => x.innerText.replace(/\s+/g,' ')));
  console.log('   '+JSON.stringify(chips));
  assert(/All · 6 ₹703/.test(chips[0]) && /Cash · 3 ₹298/.test(chips[1]) && /UPI · 3 ₹345/.test(chips[2]) && /Udhaar · 1 ₹60/.test(chips[3]) && /Cash \| UPI/.test(chips[4]), 'chips: All 6 ₹703 · Cash 3 ₹298 · UPI 3 ₹345 · Udhaar 1 ₹60 · side by side (split counts in both)');
  assert(await p.$('.modeb.m-upi') && await p.$('.modeb.m-cash') && await p.$('.modeb.m-split') && await p.$('.modeb.m-credit'), 'each bill has a coloured mode tag');
  await p.click('[data-cbv="Cash"]'); await p.waitForTimeout(100);
  let nos = await p.$$eval('.entry.cbill .who', a => a.map(x => x.textContent.match(/#(\d+)/)[1]));
  assert(JSON.stringify(nos)==='["28","26","25"]', 'Cash filter: bills 28 (split), 26, 25: '+nos);
  await p.click('[data-cbv="UPI"]'); await p.waitForTimeout(100);
  nos = await p.$$eval('.entry.cbill .who', a => a.map(x => x.textContent.match(/#(\d+)/)[1]));
  assert(JSON.stringify(nos)==='["28","27","24"]', 'UPI filter: bills 28 (split), 27, 24');
  await p.click('[data-cbv="side"]'); await p.waitForTimeout(100);
  const tbl = await p.$$eval('.cbside tr', a => a.map(x => Array.prototype.map.call(x.children, c => c.innerText.replace(/\s+/g,' ').trim()).join(' || ')));
  console.log('   '+JSON.stringify(tbl));
  assert(/Cash · 3 \|\| 📱 UPI · 3/.test(tbl[0]) && /#28 16:10 ₹100 of ₹137 \|\| #28 16:10 ₹37 of ₹137/.test(tbl[1]) && /₹298.00 \|\| ₹345.00|₹298 \|\| ₹345/.test(tbl[tbl.length-1]), 'side by side: Cash | UPI columns, split parts, totals ₹298 | ₹345');
  assert(/Not in these columns: #29 Udhaar/.test(await p.textContent('#sheet')) && !(await p.$('.entry.cbill')), 'udhaar bill noted below; bill cards hidden in this view');
  await p.screenshot({ path: (process.env.S||'.')+'/billfilter_side.png' });
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
