// Purchases that are expenses (gas, water jars, decoration, repairs, furniture & assets), each Essential or Optional;
// expenses tagged the same way; Convert purchases to expenses; profit breakdown and survival check use the tag.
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
  await E(p, `sales=[{id:'s1',date:'${T}',customer:'Walk-in',amount:10000,gst:0,mode:'Cash'}];
    purchases=[{id:'p1',billId:'b1',date:'${T}',vendor:'Dairy',item:'Milk',category:'Dairy',qty:10,unit:'l',rate:60,gst:0,mode:'Cash'},
      {id:'p2',billId:'b2',date:'${T}',vendor:'Indane',item:'Gas cylinder',category:'Grocery',qty:1,unit:'pcs',rate:1100,gst:0,mode:'Cash'},
      {id:'p3',billId:'b3',date:'${T}',vendor:'Bisleri',item:'Water jar 20L',category:'Cold drinks & water',qty:4,unit:'pcs',rate:50,gst:0,mode:'Cash'},
      {id:'p4',billId:'b4',date:'${T}',vendor:'Market',item:'Diwali lights decoration',category:'Other',qty:1,unit:'lot',rate:900,gst:0,mode:'Cash'},
      {id:'p5',billId:'b5',date:'${T}',vendor:'Shop',item:'Plastic chairs',category:'Other',qty:4,unit:'pcs',rate:500,gst:0,mode:'Cash'}];
    expenses=[{id:'e1',date:'${T}',category:'Electricity',description:'Bill',amount:3000,mode:'UPI'},{id:'e2',date:'${T}',category:'Maintenance',description:'AC service',amount:800,mode:'Cash'}];
    savePurch(); saveSales(); saveExpense(); recPeriod='month'; showView('records'); switchRecordsSub('purchases'); renderAll();`);
  await p.waitForTimeout(200);
  assert(JSON.stringify(await E(p, `['Gas (LPG)','Decoration','Furniture & assets','Repairs & maintenance','Dairy'].map(function(c){ return purchNeed({category:c}); })`))==='["essential","optional","optional","optional",""]', 'defaults: gas Essential; decoration, assets, repairs Optional; food not an expense');
  assert(/Convert purchases to expenses/.test(await p.textContent('#purchList')), 'Records → Purchases: "Purchases that are expenses" card with Convert');
  await p.click('#cv_open'); await p.waitForTimeout(150);
  const looks = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  console.log('   '+(looks.match(/Look like[^·]*· \d+/)||[''])[0]);
  assert(/Look like expenses, filed as stock · [1-4]/.test(looks) && ['Gas cylinder','Water jar','Diwali lights','Plastic chairs'].every(n => looks.indexOf(n)>=0) && !/filed as stock · \d+ Milk/.test(looks), 'gas, water jar, lights, chairs all on the convert screen (as stock to convert or already expenses); milk not suggested');
  await p.click('#cv_auto'); await p.waitForTimeout(100);
  const sug = await p.$$eval('[data-cvc]', a => a.map(x => x.getAttribute('data-cvc')+'='+x.value));
  assert(sug.indexOf('p2=Gas (LPG)')>=0 && sug.indexOf('p3=Drinking water jars')>=0 && sug.indexOf('p4=Decoration')>=0 && sug.indexOf('p5=Furniture & assets')>=0, 'suggested kinds: '+sug.join(', '));
  await p.selectOption('[data-cvn="p5"]', 'essential');   // chairs were essential for this cafe
  await p.click('#cv_s'); await p.waitForTimeout(200); await p.click('#dlgBtns button').catch(()=>{});
  const got = await E(p, `purchases.map(function(x){ return x.id+':'+x.category+':'+(purchNeed(x)||'stock'); })`);
  assert(JSON.stringify(got)==='["p1:Dairy:stock","p2:Gas (LPG):essential","p3:Drinking water jars:essential","p4:Decoration:optional","p5:Furniture & assets:essential"]', 'saved: '+JSON.stringify(got));
  // Expense form: Essential / Optional
  await E(p, `openForm('expense', expenses.find(function(x){ return x.id==='e2'; }))`); await p.waitForTimeout(150);
  assert(await p.$('#f_need') && /Auto · Optional/.test(await p.textContent('#f_need')), 'expense form: Maintenance is Optional by default');
  await p.selectOption('#f_need', 'essential'); await p.click('#f_save'); await p.waitForTimeout(200); await p.click('#dlgBtns button').catch(()=>{});
  assert(await E(p, `expNeed(expenses.find(function(x){ return x.id==='e2'; }))`)==='essential', 'AC service marked Essential');
  // Purchase form shows the choice for running categories only
  await E(p, `closeForm(); openBillForm('b4')`); await p.waitForTimeout(200);
  assert(await p.isVisible('[data-needwrap="0"]') && await p.inputValue('select.bi[data-f="need"]')==='', 'bill form: decoration line shows Essential / Optional (Auto)');
  await p.selectOption('select.bi[data-f="category"]', 'Dairy'); await p.dispatchEvent('select.bi[data-f="category"]', 'change'); await p.waitForTimeout(80);
  assert(!(await p.isVisible('[data-needwrap="0"]')), 'changing it to a food category hides the choice');
  await E(p, 'closeForm()');
  // Profit breakdown
  await E(p, `setRange && setRange(1); showView('dashboard'); renderAll();`).catch(()=>{}); await E(p, `showView('dashboard'); renderAll();`); await p.waitForTimeout(300);
  const pb = (await p.textContent('#profitBreak')).replace(/\s+/g,' ');
  console.log('   '+pb);
  assert(/Ingredients, drinks & packaging\s*₹600/.test(pb), 'goods: only the milk ₹600');
  assert(/Essential expenses.*\(gas, water…\)\s*₹7,100/.test(pb), 'essential ₹7,100 = electricity 3,000 + AC 800 + gas 1,100 + water 200 + chairs 2,000');
  assert(/Optional expenses.*\)\s*₹900/.test(pb) && /Net profit\s*₹1,400/.test(pb), 'optional ₹900 (lights); net profit unchanged in total: ₹1,400');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
