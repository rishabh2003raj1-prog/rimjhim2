// Purchase form with several items: "+ Add another item" keeps the place and puts the cursor in the new item's name;
// changing who paid / mode or removing an item doesn't jump to the top; a fresh form starts at the top.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:390,height:740} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `showView('records'); switchRecordsSub('purchases'); openBillForm(null);`); await p.waitForTimeout(150);
  const top = () => p.$eval('#sheet', s => s.scrollTop);
  const inView = sel => p.$eval(sel, el => { const r = el.getBoundingClientRect(), s = document.getElementById('sheet').getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; });
  assert(await top() === 0, 'a fresh purchase form starts at the top');
  await p.fill('#b_vendor', 'Sharma Dairy').catch(()=>{});
  const item = i => '.bi[data-f="item"][data-i="'+i+'"]';
  await p.fill(item(0), 'Milk'); await p.fill('.bi[data-f="qty"][data-i="0"]', '10'); await p.fill('.bi[data-f="rate"][data-i="0"]', '60');
  for(let i=1;i<=3;i++){
    await p.click('#b_additem'); await p.waitForTimeout(150);
    assert(await top() > 0, 'after adding item '+(i+1)+' the form did not jump to the top ('+(await top())+')');
    assert(await p.evaluate(s => document.activeElement === document.querySelector(s), item(i)) && await inView(item(i)), 'cursor in item '+(i+1)+'’s name, and it is on screen');
    await p.keyboard.type(['Curd','Paneer','Butter'][i-1]);
    await p.fill('.bi[data-f="qty"][data-i="'+i+'"]', '2'); await p.fill('.bi[data-f="rate"][data-i="'+i+'"]', '100');
  }
  const names = await p.$$eval('.bi[data-f="item"]', a => a.map(x => x.value));
  assert(names.join()==='Milk,Curd,Paneer,Butter', 'all four items kept: '+names.join());
  // Changing who paid / removing an item keeps the place
  await p.$eval('#b_additem', b => b.scrollIntoView({ block:'center' })); const y = await top();
  await p.selectOption('#b_paid', { index:1 }); await p.waitForTimeout(150);
  assert(Math.abs(await top() - y) < 40, 'changing who paid keeps the place');
  await p.click('[data-rm="3"]').catch(()=>{}); await p.waitForTimeout(150);
  assert(await top() > 0 && (await p.$$('.bi[data-f="item"]')).length===3, 'removing an item keeps the place');
  // Open again: starts at the top
  await E(p, 'closeForm(); openBillForm(null);'); await p.waitForTimeout(150);
  assert(await top() === 0, 'opening the form again starts at the top');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
