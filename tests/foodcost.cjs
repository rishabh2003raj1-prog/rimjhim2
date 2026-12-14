// Food cost and margin formulas against hand-worked numbers: recipe cost, food cost %, earnings per plate,
// suggested price, cooked (batch) ingredients, unknown costs, menu engineering, dish revenue from real bills,
// drinks / store margins.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, deviceScaleFactor:2 })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `(function(){ var T = fmtDate(new Date());
    settings.targetFoodCost = 30;
    ingredients = [
      {id:'pan',name:'Paneer',unit:'g',type:'Raw material'}, {id:'but',name:'Butter',unit:'g',type:'Raw material'},
      {id:'tom',name:'Tomato',unit:'g',type:'Raw material'}, {id:'oil',name:'Oil',unit:'ml',type:'Raw material'},
      {id:'grv',name:'Makhani gravy',unit:'g',type:'Cooked'}, {id:'saf',name:'Saffron',unit:'g',type:'Raw material'}];
    purchases = [
      {id:'p1',date:T,item:'Paneer',qty:2,unit:'kg',rate:400,gst:0}, {id:'p2',date:T,item:'Butter',qty:1,unit:'kg',rate:500,gst:0},
      {id:'p3',date:T,item:'Tomato',qty:5,unit:'kg',rate:40,gst:0}, {id:'p4',date:T,item:'Oil',qty:1,unit:'litre',rate:150,gst:0},
      {id:'p5',date:addDays(T,-1),item:'Paneer',qty:1,unit:'kg',rate:360,gst:0}, {id:'p6',date:T,item:'Butter cookies',qty:1,unit:'pcs',rate:999,gst:0}];
    prepBatches = [{ id:'b1', date:T, outputId:'grv', outputQty:800, inputs:[{ingredientId:'tom',qty:1000},{ingredientId:'oil',qty:100}] }];
    menuItems = [
      {id:'pbm',name:'Paneer Butter Masala',category:'Main',price:200,active:true,recipe:[{ingredientId:'pan',qty:100},{ingredientId:'but',qty:20}]},
      {id:'pmk',name:'Paneer Makhani',category:'Main',price:220,active:true,recipe:[{ingredientId:'pan',qty:100},{ingredientId:'grv',qty:160}]},
      {id:'chai',name:'Chai',category:'Tea',price:20,active:true,recipe:[]},
      {id:'kes',name:'Kesar Kulfi',category:'Sweet',price:80,active:true,recipe:[{ingredientId:'saf',qty:1},{ingredientId:'but',qty:10}]},
      {id:'old',name:'Old dish',category:'Main',price:100,active:false,recipe:[]}];
    saveIngredients(); savePurch(); saveMenu(); renderAll(); })()`);
  // Paneer ₹400/kg (latest, not ₹360; not "Butter cookies") = ₹0.40/g; butter ₹0.50/g
  const d1 = JSON.parse(await E(p, `JSON.stringify(dishCost(menuById('pbm')))`));
  assert(Math.abs(d1.cost-50)<1e-9 && d1.fc===25 && d1.margin===150, 'Paneer Butter Masala: 100 g × ₹0.40 + 20 g × ₹0.50 = ₹50; food cost 50/200 = 25%; earns ₹150: '+JSON.stringify(d1));
  assert(await E(p, `suggestedPrice(50)`)===170, 'price for 30% food cost: 50 ÷ 0.30 = ₹166.7 → ₹170 (rounded up to ₹5)');
  // Gravy: (1000 g tomato × ₹0.04 + 100 ml oil × ₹0.15) / 800 g = ₹55 / 800 = ₹0.06875/g ; makhani = 40 + 160 × 0.06875 = 40 + 11 = ₹51
  const d2 = JSON.parse(await E(p, `JSON.stringify([costPerUnit(ingById('grv')).cost, dishCost(menuById('pmk'))])`));
  assert(Math.abs(d2[0]-0.06875)<1e-9 && Math.abs(d2[1].cost-51)<1e-9 && Math.abs(d2[1].fc-51/220*100)<1e-9, 'cooked gravy ₹0.06875/g from its batch; Paneer Makhani ₹51 = 23.2%');
  const d3 = JSON.parse(await E(p, `JSON.stringify([dishCost(menuById('chai')), dishCost(menuById('kes'))])`));
  assert(d3[0].fc===null && d3[0].margin===null && d3[0].costed===false, 'Chai has no recipe: food cost and earnings unknown (not 0% / ₹20)');
  assert(d3[1].missing===1 && d3[1].complete===false && d3[1].cost===5, 'Kesar Kulfi: saffron has no price, cost ₹5 is a lower bound');
  await E(p, `showView('records'); switchRecordsSub('menu'); renderAll();`);
  const tiles = await p.$$eval('.dishtile', a => a.map(x => x.textContent.replace(/\s+/g,' ')));
  assert(tiles.some(t => /Chai\s*₹20(?!\d)/.test(t) && !/%/.test(t)), 'menu: Chai shows no food cost %');
  assert(tiles.some(t => /Kesar Kulfi.*₹80 6%\+/.test(t)), 'menu: Kesar Kulfi shows 6%+ (incomplete)');
  assert(tiles.some(t => /Paneer Butter Masala.*₹200 25%/.test(t)), 'menu: Paneer Butter Masala 25%');
  // Menu engineering, last 30 days: PBM 40, PMK 10, Chai 50, Kulfi 0 → 100 plates over 4 dishes on the menu (old dish not counted)
  await E(p, `(function(){ var T = fmtDate(new Date()); dishLog = [{id:'d1',date:T,menuId:'pbm',qty:40},{id:'d2',date:T,menuId:'pmk',qty:10},{id:'d3',date:T,menuId:'chai',qty:50}]; saveDishLog(); })()`);
  const A = JSON.parse(await E(p, `(function(){ var A = menuAnalysis(30); return JSON.stringify({ total:A.total, avg:A.avgCm, n:A.rows.length, cls:A.rows.map(function(r){ return r.m.id+':'+r.cls; }).join(',') }); })()`));
  // popular line = 0.7 × 100 / 4 = 17.5 ; average earnings (costed only) = (40×150 + 10×169) / 50 = 7690/50 = ₹153.8
  assert(A.total===100 && A.n===4 && Math.abs(A.avg-153.8)<1e-9, 'average earnings per plate over costed dishes only: ₹153.80; 4 dishes on the menu: '+JSON.stringify(A));
  assert(A.cls==='pbm:plowhorse,pmk:puzzle,chai:uncosted,kes:uncosted', 'PBM sells well, earns below average = plowhorse; Makhani earns ₹169 but sells 10 (< 17.5) = puzzle; uncosted dishes not classed: '+A.cls);
  // Dish revenue from real bills: 10% discount bill; Zomato payout share; delivery charge excluded
  const rev = await E(p, `(function(){ var T = fmtDate(new Date());
    var s1 = { id:'s1', date:T, amount:360, mode:'Cash', order:{ no:1, items:[{menuId:'pbm',name:'PBM',qty:2,price:200}], subtotal:400, discount:40 } };
    var s2 = { id:'s2', date:T, amount:180, mode:'Zomato', order:{ no:2, items:[{menuId:'pbm',name:'PBM',qty:1,price:220}], platform:'zomato', gross:230, commission:50 } };
    var s3 = { id:'s3', date:T, amount:240, mode:'Cash', order:{ no:3, items:[{menuId:'pbm',name:'PBM',qty:1,price:200}], deliveryCharge:40 } };
    var idx = { s1:s1, s2:s2, s3:s3 }, m = menuById('pbm');
    return JSON.stringify([dishRevenue({orderId:'s1',menuId:'pbm',qty:2}, m, idx), Math.round(dishRevenue({orderId:'s2',menuId:'pbm',qty:1}, m, idx)*100)/100, dishRevenue({orderId:'s3',menuId:'pbm',qty:1}, m, idx), dishRevenue({menuId:'pbm',qty:3}, m, idx)]); })()`);
  // s1: 2×200 after 10% = 360 ; s2: payout 180 × 220/230 (packing ₹10 out) = 172.17 ; s3: 240 − 40 delivery = 200 ; tally 3×200 = 600
  assert(rev==='[360,172.17,200,600]', 'dish money: after discount ₹360, Zomato payout share ₹172.17, delivery charge left out ₹200, tally at menu price ₹600: '+rev);
  // Margins: store item and drinks
  assert(await E(p, `JSON.stringify([storeMargin({ sell:50, cost:40 }), storeMargin({ sell:0, cost:5 })])`)==='[0.2,null]', 'store margin = (sell − cost) ÷ sell = 20% (not markup 25%)');
  await E(p, `settings.storeMinMargin = 0; saveSettings();`);
  assert(await E(p, 'storeMinMargin()')===0 && !(await E(p, 'storeLowMargin({ sell:10, cost:10 })')) && await E(p, 'storeLowMargin({ sell:10, cost:11 })'), 'store "warn below 0%" stays 0% (was reset to 10%)');
  await E(p, `menuItems.push({id:'xx',name:'X',category:'Main',price:100,active:true,recipe:[]}); openMenuForm('xx')`); await p.waitForSelector('#m_costbox');
  assert(/Food cost\s*—/.test(await p.textContent('#m_costbox')) && /Earns per plate\s*—/.test(await p.textContent('#m_costbox')), 'dish form with no ingredients: food cost and earnings show —, not 0% / full price');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
