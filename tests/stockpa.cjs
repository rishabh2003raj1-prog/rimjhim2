// Stock → purchase analysis: every stock item shows when it was last bought and at what price; the item screen
// shows price change, average / lowest / highest, spend, how often it is bought, vendors and recent purchases.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const near = (a, b) => Math.abs(a - b) < 1e-6;
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1500);
  await E(p, `(function(){ var T = fmtDate(new Date()), d = function(n){ return addDays(T, -n); };
    ingredients = [{id:'milk',name:'Milk',unit:'ml',openingStock:0,openingDate:d(30),minStock:0},{id:'pan',name:'Paneer',unit:'g',openingStock:0,openingDate:d(30)},{id:'salt',name:'Salt',unit:'g',openingStock:500,openingDate:d(30)}];
    purchases = [
      {id:'p1',billId:'b1',date:d(11),vendor:'Sharma Dairy',item:'Milk',category:'Dairy',qty:10,unit:'litre',rate:55,gst:0,mode:'Cash',paidBy:'Cafe cash'},
      {id:'p2',billId:'b2',date:d(4),vendor:'Gupta Store',item:'Milk',category:'Dairy',qty:10,unit:'litre',rate:60,gst:0,mode:'Cash',paidBy:'Cafe cash'},
      {id:'p3',billId:'b3',date:d(0),vendor:'Sharma Dairy',item:'Milk',category:'Dairy',qty:5,unit:'litre',rate:58,gst:0,mode:'Cash',paidBy:'Cafe cash'},
      {id:'p4',billId:'b3',date:d(0),vendor:'Sharma Dairy',item:'Paneer',category:'Dairy',qty:2,unit:'kg',rate:300,gst:5,mode:'Cash',paidBy:'Cafe cash'},
      {id:'p5',billId:'b9',date:d(200),vendor:'Old Shop',item:'Milk',category:'Dairy',qty:1,unit:'litre',rate:40,gst:0,mode:'Cash',paidBy:'Cafe cash'}];
    saveIngredients(); savePurch(); showView('records'); switchRecordsSub('stock'); renderAll(); })()`);
  const row = id => p.$eval('#stockView .entry[data-ing="'+id+'"]', e => e.textContent.replace(/\s+/g,' '));
  assert(/🛒 Last bought .* · 5 litre @ ₹58\/litre · Sharma Dairy/.test(await row('milk')), 'stock list: last bought date, qty, price, vendor: '+(await row('milk')).match(/🛒[^·]*·[^·]*·[^·]*/));
  assert(/🛒 Last bought .* · 2 kg @ ₹315\/kg · Sharma Dairy/.test(await row('pan')), 'price includes GST (₹300 + 5%)');
  assert(/🛒 never bought yet/.test(await row('salt')), 'never bought: says so');
  const a = await E(p, `(function(){ var a = purchaseAnalysis(ingById('milk'), 90); return { count:a.count, spent:a.spent, qty:a.qty, avg:a.avg, min:a.min.perUnit, max:a.max.perUnit, change:a.change, every:a.everyDays, since:a.daysSince, vendors:a.vendors.map(function(v){ return [v.name, v.spent]; }), cheapest:a.cheapest && a.cheapest.name, all:a.all.length }; })()`);
  assert(a.count===3 && a.spent===1440 && a.qty===25000, 'last 90 days: bought 3 times, 25 litre, ₹1,440 (the 200-day-old one left out): '+JSON.stringify([a.count, a.spent, a.qty]));
  assert(near(a.avg, 1440/25000) && near(a.min, 0.055) && near(a.max, 0.06), 'average (by quantity), lowest and highest price per ml');
  assert(Math.round(a.change)===-3, 'last price vs the one before: −3%');
  assert(a.every===6 && a.since===0, 'bought about every 6 days; last today');
  assert(JSON.stringify(a.vendors)==='[["Sharma Dairy",840],["Gupta Store",600]]' && a.cheapest==='Sharma Dairy', 'vendors by spend; cheapest on average');
  assert(a.all===4, 'full history keeps older purchases');
  // Item screen
  await p.click('#stockView .entry[data-ing="milk"]'); await p.waitForTimeout(150);
  const card = (await p.textContent('#i_pa')).replace(/\s+/g,' ');
  assert(/Purchase analysis · last 90 days/.test(card) && /Last bought\s*\d+ \w+ \(today\)/.test(card), 'item screen: Purchase analysis card');
  assert(/Last price\s*₹58\/litre ▼ 3%/.test(card), 'last price and the change: '+card.match(/Last price[^L]*/));
  assert(/Average price\s*₹57\.60\/litre/.test(card) && /Lowest · highest\s*₹55\/litre .* · ₹60\/litre/.test(card) && /Bought\s*3 times · 25 litre · ₹1,440/.test(card) && /about every 6 days/.test(card), 'average / lowest / highest per litre, totals, how often: '+card.slice(0,400));
  assert(/Cheapest on average: Sharma Dairy/.test(card) && /Recent purchases/.test(card) && (await p.$$('#i_pa .psrow')).length >= 4 + 4, 'vendors tip and the recent purchases list');
  await E(p, 'closeForm(); openIngredientForm("salt")');
  assert(/Not bought yet/.test(await p.textContent('#i_pa')), 'never bought: the card says so');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
