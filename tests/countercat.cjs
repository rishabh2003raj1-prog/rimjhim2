// Counter: the chosen category (e.g. Paratha, Coolers) stays chosen and in sight while adding items, after a sync
// re-draw and after a reload; the category strip stays pinned while scrolling the dishes.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const ctx = await b.newContext({ viewport:{width:400,height:850} }), p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  const cats = ['Tea','Coffee','Snacks','Thali','Momos','Chinese','Rolls','Paratha','Coolers','Desserts'];
  await E(p, `menuItems = ${JSON.stringify(cats)}.reduce(function(a, c, i){ for(var k=0;k<6;k++) a.push({ id:c+k, name:c+' item '+k, category:c, price:20+k*10+i, veg:'veg', active:true }); return a; }, []);
    sales=[]; dishLog=[{id:'d1',date:fmtDate(new Date()),menuId:'Tea0',qty:9}]; saveMenu(); saveSales(); saveDishLog(); renderAll(); showView('counter');`);
  await p.waitForTimeout(200);
  const on = () => p.$eval('.ccats button.on', x => x.getAttribute('data-cat'));
  const chipInView = () => p.$eval('.ccats', g => { const b = g.querySelector('button.on'); const gr = g.getBoundingClientRect(), br = b.getBoundingClientRect(); return br.left >= gr.left - 1 && br.right <= gr.right + 1; });
  assert(await on()==='__all', 'starts on All items');
  const groups = await p.$$eval('.cgrouped .cgroup', a => a.map(x => x.getAttribute('data-cgroup')));
  assert(JSON.stringify(groups) === JSON.stringify(cats), 'All items: every section, in the menu order: '+groups.join(','));
  assert((await p.$$eval('.cgrouped .ctile', a => a.map(x => x.getAttribute('data-add')))).join() === (await E(p, `menuItems.map(function(m){ return m.id; })`)).join(), 'All items: every dish in menu order');
  assert((await p.$$eval('.ccats button', a => a.map(x => x.getAttribute('data-cat')))).pop() === '__top', 'Most sold is still there, at the end of the strip');
  await p.$eval('.ccats', g => { g.scrollLeft = g.scrollWidth; }); await p.waitForTimeout(100);
  await p.click('.ccats button[data-cat="Coolers"]'); await p.waitForTimeout(150);
  assert(await on()==='Coolers' && await chipInView(), 'Coolers chosen and in sight');
  const sl = await p.$eval('.ccats', g => g.scrollLeft);
  assert(sl > 0, 'strip stays scrolled to Coolers: '+sl);
  for(let i=0;i<3;i++){ await p.click('.ctile[data-add="Coolers'+i+'"]'); await p.waitForTimeout(80); }
  assert(await on()==='Coolers' && await chipInView() && Math.abs(await p.$eval('.ccats', g => g.scrollLeft) - sl) < 2, 'adding items: still on Coolers, strip did not jump back');
  assert((await p.$$eval('.cgrid .ctile', a => a.map(x => x.getAttribute('data-add')))).every(id => /^Coolers/.test(id)), 'only Coolers dishes shown');
  await E(p, 'renderAll()'); await p.waitForTimeout(100);
  assert(await on()==='Coolers' && await chipInView(), 'a sync re-draw keeps Coolers');
  await p.click('.ccats button[data-cat="Paratha"]'); await p.waitForTimeout(100);
  assert(await on()==='Paratha' && await chipInView(), 'Paratha chosen');
  // Pinned strip while scrolling down the dishes
  await p.setViewportSize({ width:400, height:420 }); await p.evaluate(() => window.scrollTo(0, 600)); await p.waitForTimeout(100);
  const top = await p.$eval('.ccats', g => g.getBoundingClientRect().top), tb = await p.$eval('.topbar', t => t.getBoundingClientRect().bottom);
  assert(top >= 0 && Math.abs(top - tb) < 3, 'category strip pinned under the top bar while scrolling: '+top+' / '+tb);
  await p.setViewportSize({ width:400, height:850 });
  // Reload / app coming back
  await p.reload(); await p.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await p.waitForTimeout(2500); await E(p, `showView('counter'); renderAll();`); await p.waitForTimeout(150);
  assert(await on()==='Paratha' && await chipInView(), 'after a reload: still Paratha');
  // A category that disappears falls back to All items, and comes back when the dishes return
  await E(p, `menuItems.forEach(function(m){ if(m.category==='Paratha') m.active=false; }); renderAll();`); await p.waitForTimeout(100);
  assert(await on()==='__all', 'all Paratha dishes off: shows All items');
  await E(p, `menuItems.forEach(function(m){ if(m.category==='Paratha') m.active=true; }); renderAll();`); await p.waitForTimeout(100);
  assert(await on()==='Paratha', 'dishes back on: Paratha again');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
