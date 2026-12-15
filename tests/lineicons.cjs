// One icon set on the daily screens: line icons (svg.lic) instead of emoji next to words, token colours on
// danger buttons, no inline selected style on the salary leave buttons. The words stay in their own text node.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1500);

  // Counter: tool chips, order types, fixed category chips
  await E(p, `menuItems=[{id:'chai',name:'Masala Chai',category:'Tea',price:20,active:true},{id:'thali',name:'Veg Thali',category:'Thali',price:150,active:true}]; saveMenu(); showView('counter'); renderCounter();`);
  const chips = await p.$$eval('.ctools button', a => a.map(x => ({ t:x.textContent.trim(), svg:!!x.querySelector('svg.lic') })));
  assert(chips.length && chips.every(c => c.svg), 'every Counter tool chip has a line icon: '+JSON.stringify(chips.map(c => c.t)));
  assert(!chips.some(c => /[\u{1F300}-\u{1FAFF}]/u.test(c.t)), 'no emoji left in the Counter tool chips');
  assert(await p.$$eval('.ctype button', a => a.length>=2 && a.every(x => !!x.querySelector('svg.lic'))), 'Dine-in / Takeaway / Delivery use line icons');
  assert(await p.$('.ccats button[data-cat="__all"] svg.lic') && await p.$('.ccats button[data-cat="__top"] svg.lic'), 'All items (grid) and Most sold (star) chips use line icons');
  assert((await p.textContent('.ccats button[data-cat="__all"]')).trim()==='All items', 'All items keeps its words');

  // Pay sheet: Cash / UPI / Udhaar line icons, token colour on Cancel token
  await E(p, `counterOrder={}; counterOrder[menuItems[0].id]=1; renderCounter(); openCounterPay();`);
  assert(await p.$$eval('.ppay button', a => a.length===3 && a.every(x => !!x.querySelector('svg.lic') && !/[\u{1F300}-\u{1FAFF}]/u.test(x.textContent))), 'pay buttons: line icons, no emoji');
  await E(p, `closeForm(); counterOrder={};`);

  // Kitchen: bell = live orders, tally = count stock (clipboard stays for purchase orders)
  await E(p, `showView('kitchen'); kView='home'; renderKitchen();`);
  const live = await p.$('#k_live'), count = await p.$('.kbig.count');
  if(live) assert((await live.innerHTML()).includes('M6 16.5V11a6 6 0 0 1 12 0v5.5'), 'All live orders uses the bell');
  if(count) assert((await count.innerHTML()).includes('M6 5v14M10 5v14M14 5v14M18 5v14'), 'Count stock uses the tally marks');

  // Danger buttons built in the script use classes, not inline colours
  assert(await E(p, `!/color:#A6402D/.test(String(renderCounterPay)) && /btn-cancel danger/.test(String(renderCounterPay))`), 'Cancel token uses the danger class, no inline #A6402D');

  // Salary leave buttons: the selected state comes from the shared .on class
  await E(p, `showView('staff');`);
  const inl = await E(p, `Array.prototype.map.call(document.querySelectorAll('[data-slleave]'), function(b){ return b.getAttribute('style')||''; }).join('|')`);
  assert(!/border-style|font-weight/.test(inl), 'leave buttons carry no inline selected style');

  console.log('ERRORS', JSON.stringify(errs)); assert(!errs.length, 'no page errors'); await b.close();
})();
