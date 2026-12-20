// Batch analysis of prepared items (chutney, sambhar, batter…): batches, cost per batch and per kg at today's rates,
// used / wasted, how long a batch lasts, suggested batch size, raw material per unit (usual vs last, flagged when
// ±10%), and the cooking batch form filled from the last batch, scaled to the quantity made.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const near = (a, b, e) => Math.abs(a - b) < (e || 1e-6);
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `(function(){ var T = fmtDate(new Date()), d = function(n){ return addDays(T, -n); };
    ingredients = [{id:'coco',name:'Coconut',unit:'g',type:'Raw material',openingStock:5000,openingDate:d(20)},{id:'dal',name:'Chana Dal',unit:'g',type:'Raw material',openingStock:2000,openingDate:d(20)},
      {id:'chut',name:'Coconut Chutney',unit:'g',type:'Cooked / prepared',openingStock:0,openingDate:d(20),shelfDays:2},{id:'samb',name:'Sambhar',unit:'ml',type:'Cooked / prepared',openingStock:0,openingDate:d(20)}];
    purchases = [{id:'p1',billId:'b1',date:d(10),vendor:'Mandi',item:'Coconut',category:'Vegetables',qty:5,unit:'kg',rate:80,gst:0,mode:'Cash',paidBy:'Cafe cash'},
                 {id:'p2',billId:'b1',date:d(10),vendor:'Mandi',item:'Chana Dal',category:'Grocery',qty:2,unit:'kg',rate:100,gst:0,mode:'Cash',paidBy:'Cafe cash'}];
    prepBatches = [{id:'k1',date:d(6),outputId:'chut',outputQty:2000,inputs:[{ingredientId:'coco',qty:1000},{ingredientId:'dal',qty:100}]},
                   {id:'k2',date:d(4),outputId:'chut',outputQty:2000,inputs:[{ingredientId:'coco',qty:1000},{ingredientId:'dal',qty:100}]},
                   {id:'k3',date:d(2),outputId:'chut',outputQty:2000,inputs:[{ingredientId:'coco',qty:1300},{ingredientId:'dal',qty:100}]}];
    menuItems = [{id:'dosa',name:'Plain Dosa',category:'South Indian',price:80,veg:'veg',active:true,recipe:[{ingredientId:'chut',qty:50}],sop:[]}];
    dishLog = []; for(var i=1;i<=6;i++) dishLog.push({id:'dl'+i,date:d(i),menuId:'dosa',qty:20});
    wastage = [{id:'w1',date:d(1),ingredientId:'chut',qty:500,reason:'Spoiled / expired'}];
    saveIngredients(); savePurch(); savePrep(); saveMenu(); saveDishLog(); lsSet(WASTE_KEY, wastage);
    showView('records'); switchRecordsSub('stock'); renderAll(); })()`);
  const a = await E(p, `(function(){ var a = batchAnalysis(ingById('chut'), 30); return { count:a.count, made:a.made, avgCost:a.avgCost, perUnit:a.perUnit, every:a.everyDays, wasted:a.wasted, wastePct:a.wastePct, used:a.used,
    inputs:a.inputs.map(function(x){ return [x.id, x.usual, x.last, Math.round(x.off)]; }), suggest:a.suggest, makeEvery:a.makeEvery }; })()`);
  assert(a.count===3 && a.made===6000, '3 batches, 6 kg made');
  assert(near(a.avgCost, 98) && near(a.perUnit, 294/6000), 'cost per batch ₹98 on average (₹90, ₹90, ₹114), ₹49/kg: '+JSON.stringify([a.avgCost, a.perUnit]));
  assert(a.every===2 && a.wasted===500 && Math.round(a.wastePct)===8, 'a batch lasts 2 days; 500 g wasted = 8%');
  assert(a.used===6000, 'used: 6 days × 20 dosa × 50 g = 6 kg: '+a.used);
  const coco = a.inputs.find(x => x[0]==='coco');
  assert(near(coco[1], 0.55) && near(coco[2], 0.65) && coco[3]===18, 'coconut per gram made: usual 0.55, last 0.65 (+18%)');
  assert(a.makeEvery===2 && a.suggest > 0, 'suggested batch covers 2 days (keeps 2 days): '+a.suggest);
  assert(await E(p, `stockLevel('chut')`) === -500 && await E(p, `purchasesOf(ingById('chut')).length`) === 0, 'buying "Coconut" does not count as buying "Coconut Chutney"');
  assert(await E(p, `purchasesOf(ingById('coco')).length`) === 1 && await E(p, `purchaseMatches({item:'Amul Milk 1L'}, {name:'Milk'}) && !purchaseMatches({item:'Green Peas'}, {name:'Green Chilli'})`), 'whole-name match: "Amul Milk 1L" is Milk, "Green Peas" is not Green Chilli');
  // Batch analysis screen
  await p.click('.stktools summary'); await p.click('#batch_an'); await p.waitForTimeout(150);
  const list = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Coconut Chutney check/.test(list) && /3 batches · 6 kg · ₹98\/batch · ₹49\/kg/.test(list) && /lasts ~2 d/.test(list) && /8% wasted/.test(list), 'list: chutney with batches, cost, how long, waste and a check flag: '+list.slice(0,400));
  assert(/Sambhar.*no batches logged yet/.test(list), 'items without batches say so');
  // Item screen
  await p.click('[data-bai="chut"]'); await p.waitForTimeout(150);
  const card = (await p.textContent('#i_ba')).replace(/\s+/g,' ');
  assert(/Batch analysis · last 30 days/.test(card) && /Cost of a batch\s*₹98 · ₹49\/kg/.test(card), 'item: batch card with cost');
  assert(/Raw material for 1 kg made/.test(card) && /Coconut\s*usual 550 g · last 650 g \(\+18%\)/.test(card) && /Chana Dal\s*usual 50 g/.test(card), 'raw material per kg: usual vs last, flagged: '+card.match(/Raw material.*?Batches/));
  assert(/Batches\s*\d+ \w+ · 2 kg\s*₹114/.test(card) && /lasted 2 d/.test(card), 'each batch with its cost and how long it lasted');
  // Cooking batch form: filled from the last batch, scaled
  await E(p, 'closeForm(); openPrepForm();'); await p.selectOption('#pr_out', 'chut'); await p.waitForTimeout(100);
  assert(await p.inputValue('#pr_qty')==='2000' && /Filled from the last batch/.test(await p.textContent('#pr_tpl')), 'picking the item fills the last batch');
  await p.fill('#pr_qty', '1000'); await p.waitForTimeout(100);
  const ins = await p.$$eval('.pri[data-f="qty"]', a => a.map(x => x.value));
  assert(JSON.stringify(ins)==='["650","50"]', 'scaled to 1 kg: 650 g coconut, 50 g dal: '+JSON.stringify(ins));
  await p.fill('.pri[data-f="qty"][data-i="0"]', '550'); await p.dispatchEvent('.pri[data-f="qty"][data-i="0"]', 'change'); await p.fill('#pr_qty', '1200'); await p.waitForTimeout(100);
  assert((await p.$$eval('.pri[data-f="qty"]', a => a.map(x => x.value)))[0]==='550', 'once changed by hand, it is not rescaled');
  await p.click('#pr_save'); await p.waitForTimeout(150);
  assert(await E(p, `prepBatches.length===4 && prepBatches[3].outputQty===1200 && prepBatches[3].inputs[0].qty===550`), 'batch saved as entered');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
