// Speed guard: with ~4 months of a busy cafe (7,200 bills, 14,400 dish lines, 1,800 purchases, 40 stock items) a full
// re-draw must stay fast, and the cached stock figures must follow every change straight away.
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
  await E(p, `(function(){
    var cats=['Tea','Coffee','Snacks','Thali','Momos','Chinese','Rolls','Paratha','Coolers','Desserts'], M=[];
    cats.forEach(function(c,i){ for(var k=0;k<8;k++) M.push({id:c+k,name:c+' item '+k,category:c,price:20+k*10+i,veg:'veg',active:true,recipe:[{ingredientId:'i'+(k%20),qty:0.05}]}); });
    menuItems=M; ingredients=[]; for(var i=0;i<40;i++) ingredients.push({id:'i'+i,name:'Ing '+i,unit:'kg',openingStock:50,openingDate:'2026-01-01',minStock:2});
    sales=[]; dishLog=[]; purchases=[]; var now=new Date();
    for(var d=0; d<120; d++){ var day=fmtDate(new Date(now.getTime()-d*86400000));
      for(var n=1;n<=60;n++){ var m1=M[(n*7+d)%M.length], m2=M[(n*3+d)%M.length], id='b'+d+'_'+n;
        sales.push({id:id,date:day,customer:'Counter',amount:m1.price+m2.price,gst:0,mode:'Cash',order:{no:n,time:'12:00',type:'dine',items:[{menuId:m1.id,name:m1.name,qty:1,price:m1.price},{menuId:m2.id,name:m2.name,qty:1,price:m2.price}]}});
        dishLog.push({id:'a'+id,date:day,menuId:m1.id,qty:1,saleId:id}); dishLog.push({id:'b'+id,date:day,menuId:m2.id,qty:1,saleId:id}); }
      for(var q=0;q<15;q++) purchases.push({id:'p'+d+'_'+q,billId:'pb'+d,date:day,vendor:'V',item:'Ing '+q,category:'Dairy',qty:2,unit:'kg',rate:50,mode:'Cash',paidBy:'Cafe cash'}); }
    saveMenu(); saveIngredients(); saveSales(); saveDishLog(); savePurch(); })()`);
  await E(p, `showView('dashboard'); renderAll();`);
  const times = [];
  for(const v of ['dashboard','counter','records','kitchen']){ times.push(await E(p, `(function(){ showView('${v}'); var t0 = performance.now(); renderAll(); return performance.now() - t0; })()`)); }
  const worst = Math.max(...times);
  assert(worst < 1000, 'full re-draw with 4 months of data stays fast: worst '+Math.round(worst)+' ms ('+times.map(Math.round).join(', ')+')');
  // Cached figures follow changes at once
  const lvl0 = await E(p, `stockLevel('i3')`);
  await E(p, `purchases.push({id:'px',billId:'pbx',date:fmtDate(new Date()),vendor:'V',item:'Ing 3',category:'Dairy',qty:5,unit:'kg',rate:50,mode:'Cash',paidBy:'Cafe cash'}); savePurch();`);
  assert(Math.abs(await E(p, `stockLevel('i3')`) - lvl0 - 5) < 1e-6, 'a new purchase shows in the stock level straight away');
  const used0 = await E(p, `consumedQty('i3')`);
  await E(p, `dishLog.push({id:'dx',date:fmtDate(new Date()),menuId:'Tea3',qty:10}); saveDishLog();`);
  assert(Math.abs(await E(p, `consumedQty('i3')`) - used0 - 0.5) < 1e-6, 'a new sale uses up stock straight away');
  const r0 = await E(p, `latestRate(ingById('i3')).rate`);
  await E(p, `purchases.push({id:'py',billId:'pby',date:'2099-01-01',vendor:'V',item:'Ing 3',category:'Dairy',qty:1,unit:'kg',rate:80,mode:'Cash',paidBy:'Cafe cash'}); savePurch();`);
  assert(r0===50 && await E(p, `latestRate(ingById('i3')).rate`)===80, 'a newer purchase price is used straight away');
  await E(p, `menuItems.find(function(m){ return m.id==='Tea3'; }).recipe[0].qty = 1; renderAll();`);
  assert(await E(p, `consumedQty('i3')`) > used0 + 5, 'a recipe change shows after the next re-draw');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
