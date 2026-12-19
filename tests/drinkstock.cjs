// Drinks are stock items (type "Drinks & water (sold as is)") sold through Counter bills: a dish whose recipe is
// 1 bottle takes a bottle off stock per bill; purchases in crates add bottles. The old "Drinks for resale" screen is gone.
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
  const T = await E(p, 'fmtDate(new Date())');
  await E(p, `ingredients=[{id:'campa',name:'Campa water',type:DRINK_TYPE,unit:'bottle',packSize:24,openingStock:10,openingDate:'${T}',minStock:12}];
    menuItems=[{id:'mc',name:'Campa water bottle',category:'Coolers',price:20,active:true,recipe:[{ingredientId:'campa',qty:1}]}];
    purchases=[{id:'pb',billId:'pb',date:'${T}',vendor:'Agency',item:'Campa water bottle 1L',category:'Cold drinks & water',qty:2,unit:'crate',rate:240,gst:0,mode:'Cash'}];
    sales=[]; dishLog=[]; stockAudits=[]; saveAudits(); saveIngredients(); saveMenu(); savePurch(); saveSales(); saveDishLog();
    settings.serviceStyle=''; saveSettings(); showView('counter'); setCounterType('take'); setCounterCat('__all'); renderAll();`);
  assert(await E(p, `stockLevel('campa')`)===58, 'opening 10 + 2 crates × 24 = 58 bottles');
  for(let i=0;i<3;i++) await p.click('.ctile[data-add="mc"]');
  await p.click('#ct_go'); await p.waitForTimeout(150); await p.click('[data-pay="cash"]'); await p.click('#pp_done'); await p.waitForTimeout(200); await E(p, 'closeForm()');
  assert(await E(p, `stockLevel('campa')`)===55, '3 billed at the Counter → 55 left');
  // Stock screen: Drinks & water tab lists it; no old resale screen
  await E(p, `showView('records'); switchRecordsSub('stock'); stockSub = DRINK_TYPE; renderAll();`); await p.waitForTimeout(200);
  const sv = (await p.textContent('#stockView')).replace(/\s+/g,' ');
  assert(/Campa water/.test(sv) && /drink/.test(sv) && /recipe is 1 bottle/.test(sv), 'Stock → Drinks & water: Campa listed (drink), with how-to');
  assert(!(await p.$('#rt_tally')) && !/Quick tally — tap per bottle sold/.test(sv), 'old "Drinks for resale" tally screen is gone');
  await E(p, `stockSub = 'retail'; renderAll();`); await p.waitForTimeout(100);
  assert(await E(p, 'stockSub===DRINK_TYPE') && !(await p.$('#rt_tally')), 'an old saved "retail" tab opens the new Drinks & water list');
  assert(await E(p, `ING_TYPES.indexOf(DRINK_TYPE)>=0`), 'stock item type "Drinks & water (sold as is)" offered');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
