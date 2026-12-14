// "Off the menu": each way a dish goes off records who, when and how; the dish says so and has "Put back on the menu".
// A dish photo that doesn't load falls back to the full photo, then to the letter with "photo not loading".
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `menuItems=[{id:'r1',name:'Double Egg Roll',category:'Rolls',price:79,veg:'egg',active:true,recipe:[],sop:[]},
    {id:'r2',name:'Paneer Roll',category:'Rolls',price:89,veg:'veg',active:true,recipe:[],sop:[]},
    {id:'r3',name:'Old Tikki',category:'Snacks',price:40,veg:'veg',active:false,recipe:[],sop:[]}];
    saveMenu(); showView('records'); switchRecordsSub('menu'); renderAll();`);
  const tile = id => p.$eval('.dishtile[data-menu="'+id+'"]', t => t.textContent.replace(/\s+/g,' '));
  assert(/switched off before the app noted who did it/.test(await tile('r3')), 'an old off dish says it was switched off before this was noted');
  // Dish form: untick "On the menu"
  await E(p, `openMenuForm('r1')`); await p.uncheck('#m_active'); await p.click('#m_save'); await p.waitForTimeout(200); await E(p, `closeForm(); renderAll();`);
  const r1 = await E(p, `menuById('r1')`);
  assert(r1.active===false && r1.offBy==='Owner' && r1.offAt>0 && /dish form/.test(r1.offWhy), 'dish form: who / when / how recorded');
  assert(/Off since .* · by Owner · unticked “On the menu” in the dish form/.test(await tile('r1')) && /Put back on the menu/.test(await tile('r1')), 'the off dish shows it, with Put back on the menu');
  await p.click('[data-menuon="r1"]'); await p.waitForTimeout(150);
  const r1b = await E(p, `menuById('r1')`);
  assert(r1b.active===true && !r1b.offAt && !r1b.offBy && !(await p.$('#sheetBg.on')), 'Put back on the menu: back on, note cleared, no form opened');
  // Paste a list with "hide the rest"
  await E(p, `openMenuImport()`); await p.fill('#mi_text', 'Rolls | Double Egg Roll | 79 | egg'); await p.check('#mi_hide'); await p.click('#mi_go'); await p.waitForTimeout(200);
  await p.click('#dlgBtns button').catch(()=>{}); await E(p, 'renderAll()');
  assert(/not in the pasted dish list/.test(await tile('r2')), 'pasted list: says the dish was not in the pasted list');
  // Broken photos
  await E(p, `var ok = null; menuItems[0].photo = null; saveMenu();`);
  const good = (await p.evaluate(async () => (await (await fetch('/api/photos?outlet=rimjhim', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })).json()).url));
  await E(p, `menuItems[0].photo = ${JSON.stringify(good)}; menuItems[0].thumb = '/api/photos/${'a'.repeat(32)}'; menuItems[0].thumbFor = menuItems[0].photo;
    menuItems[1].photo = '/api/photos/${'b'.repeat(32)}'; saveMenu(); renderAll();`);
  await p.waitForTimeout(800);
  assert(await p.$eval('.dishtile[data-menu="r1"] img', i => i.getAttribute('src')) === good, 'small copy missing: the full photo is used');
  assert(!(await p.$('.dishtile[data-menu="r2"] img')) && /photo not loading — add it again/.test(await tile('r2')) && /^P/.test(await p.$eval('.dishtile[data-menu="r2"] .dishimg span', s => s.textContent)), 'photo missing: letter shown and "photo not loading"');
  await E(p, `menuById('r2').active = true; saveMenu(); showView('counter'); renderAll();`); await p.waitForTimeout(800);
  assert(!(await p.$('.ctile[data-add="r2"] img')) && await p.$eval('.ctile[data-add="r2"] .cimg span', s => s.textContent)==='P', 'Counter tile: letter instead of a blank box');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
