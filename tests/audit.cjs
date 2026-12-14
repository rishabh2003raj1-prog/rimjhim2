// Money audit: one day with every kind of income and payment; the dashboard, calendar, records, cash
// count and bank must all agree with hand-worked figures.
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
  await E(p, `(function(){ var T = fmtDate(new Date()), Y = addDays(T,-1);
    settings.openingCash = 1000; settings.openingCashDate = T; settings.parkingOn = true; settings.storeOn = true;
    sales = [
      {id:'s1',date:T,customer:'Counter',amount:100,gst:0,mode:'Cash',order:{no:1,items:[{name:'Chai',qty:5,price:20}],type:'take'}},
      {id:'s2',date:T,customer:'Counter',amount:200,gst:0,mode:'UPI',order:{no:2,items:[{name:'Thali',qty:2,price:100}],type:'dine'}},
      {id:'s3',date:T,customer:'Sharma',amount:50,gst:0,mode:'Credit',order:{no:3,items:[{name:'Chai',qty:1,price:50}],type:'take'}},
      {id:'s4',date:T,customer:'Zomato #11',amount:80,gst:0,mode:'Zomato',order:{no:4,items:[{name:'Momo',qty:1,price:100}],type:'zomato',platform:'zomato',pid:'11',gross:100,commission:20}},
      {id:'s5',date:T,customer:'Neha',desc:'Tiffin',amount:400,gst:0,mode:'UPI',tiffin:'t1'},
      {id:'s6',date:T,customer:'Mehta',desc:'Catering advance',amount:1000,gst:0,mode:'Cash',catering:'c1'},
      {id:'s7',date:T,customer:'Hotel Sunrise',amount:430,gst:0,mode:'Credit',order:{no:5,items:[{name:'Thali',qty:2,price:135}],type:'hotel'}},
      {id:'s8',date:T,customer:'Walk-in',desc:'manual sale with GST',amount:100,gst:5,mode:'Cash'},
      {id:'s9',date:Y,customer:'Counter',amount:999,gst:0,mode:'Cash'}
    ];
    purchases = [{id:'p1',date:T,item:'Milk',qty:2,unit:'litre',rate:10,gst:0,paidBy:'Cafe cash',mode:'Cash'}];
    expenses = [{id:'e1',date:T,category:'Other',description:'Gas',amount:30,mode:'Cash'}];
    creditPayments = [{id:'cp1',customerId:'cu1',date:T,amount:50,mode:'Cash'},{id:'cp2',customerId:'cu2',date:T,amount:300,mode:'UPI'}];
    customers = [{id:'cu1',name:'Sharma'},{id:'cu2',name:'Hotel Sunrise'}];
    parking = [{id:'pk',vtype:'truck',vno:'X',rate:150,inDate:T,inAt:Date.now()-3600000,status:'out',outDate:T,outAt:Date.now(),payments:[{date:T,amount:150,mode:'Cash'},{date:T,amount:100,mode:'UPI'}]}];
    storeSales = [{id:'ss1',date:T,at:Date.now(),lines:[{itemId:'x',qty:1,price:60,cost:50}],total:60,mode:'Cash'}];
    investments = []; loans = []; cashMoves = []; cashDays = [];
    saveSales(); savePurch(); saveExpense(); saveCreditPayments(); saveCustomers(); saveParking(); saveStoreSales(); saveSettings(); renderAll(); })()`);
  const r = JSON.parse(await E(p, `(function(){ var T = fmtDate(new Date()), oneDay = function(d){ return d===T; };
    var m = cashMovement(T);
    return JSON.stringify({
      salesToday: r2(sales.filter(function(s){ return s.date===T; }).reduce(function(a,s){ return a+saleTotal(s); },0)),
      other: otherIncomeIn(oneDay),
      profitToday: allTimeProfit(T, T),
      cashIn: r2(m.inflow), cashOut: r2(m.outflow), expected: r2(expectedCash(T)),
      bankToday: r2(bankRows().filter(function(x){ return x.date===T; }).reduce(function(a,x){ return a+x.amt; },0)),
      hotelDue: hotelDue({ name:'Hotel Sunrise' })
    }); })()`));
  console.log('   '+JSON.stringify(r));
  // sales: 100+200+50+80+400+1000+430+105 = 2365; other income: parking 250
  assert(r.salesToday===2365, 'sales today ₹2,365 (incl. ₹5 GST on the manual sale, Zomato at payout ₹80)');
  assert(r.other===250, 'other income: parking ₹250 (store not counted)');
  // profit = 2365 - 20 - 30 + 250 = 2565
  assert(r.profitToday===2565, 'profit today ₹2,565');
  // cash in: 100 + 1000 + 105 + 50 (udhaar back) + 150 (parking) = 1405 ; out: 20 + 30 = 50 ; expected = 1000 + 1355 = 2355
  assert(r.cashIn===1405 && r.cashOut===50 && r.expected===2355, 'counter cash: in ₹1,405, out ₹50, expected ₹2,355');
  // bank: UPI 200 + 400 + udhaar UPI 300 + parking UPI 100 = 1000
  assert(r.bankToday===1000, 'bank today ₹1,000');
  assert(r.hotelDue===130, 'hotel owes ₹430 − ₹300 = ₹130');
  // Cancelling a bill also cancels its kitchen ticket, hotel order and parking free night
  await E(p, `(function(){ var T = fmtDate(new Date());
    liveOrders = [{ id:'k1', no:7, type:'take', status:'cooking', paid:true, saleId:'s1', date:T, items:[] }];
    hotels = [{ id:'h1', name:'Hotel Sunrise', active:true }]; hotelOrders = [{ id:'ho1', no:1, hotelId:'h1', date:T, total:430, mode:'Credit', saleId:'s7', status:'sent' }];
    sales.find(function(x){ return x.id==='s7'; }).order.hotelOrder = 'ho1';
    parking = [{ id:'pk2', vtype:'truck', vno:'Y', rate:150, inDate:addDays(T,-1), inAt:Date.now()-86400000, status:'in', payments:[], waiveDays:[T], meals:[{ date:T, saleId:'s2', amount:200 }] }];
    sales.find(function(x){ return x.id==='s2'; }).order.parkId = 'pk2';
    saveLive(); saveHotels(); saveHotelOrders(); saveParking(); saveSales(); })()`);
  assert(await E(p, `parkBill(parking[0]).waived`)===1, 'truck: one free night from the linked meal');
  await E(p, `openCounterBills(fmtDate(new Date()))`);
  for (const id of ['s1','s7','s2']) { await p.click('[data-void="'+id+'"]'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150); }
  const after = await E(p, `JSON.stringify([liveOrders[0].status, hotelOrders[0].status, parkBill(parking[0]).waived, (parking[0].meals||[]).length, sales.some(function(x){ return ['s1','s7','s2'].indexOf(x.id)>=0; })])`);
  assert(after==='["cancelled","cancelled",0,0,false]', 'cancelled bills: kitchen ticket cancelled, hotel order cancelled, free night removed: '+after);
  // A second meal in the same stay: the message says the free night was already given
  await E(p, `closeForm(); menuItems=[{id:'thali',name:'Thali',category:'Thali',price:150,active:true}]; saveMenu(); parking[0].waiveDays=[addDays(fmtDate(new Date()),-1)]; saveParking(); setCounterType('take'); renderAll(); showView('counter');`);
  await p.click('.ctile[data-add="thali"]'); await p.click('#ct_go'); await p.waitForSelector('#pp_park');
  await p.selectOption('#pp_park', 'pk2'); await p.waitForTimeout(100);
  assert(/Free night already given/.test(await p.textContent('#sheet')), 'bill screen: free night already used for this stay');
  await p.click('[data-pay="cash"]'); await p.click('#pp_done'); await p.waitForTimeout(200);
  assert(/free night already given/.test(await p.textContent('.pdone')) && await E(p, 'parkBill(parking[0]).waived')===1, 'saved screen says so; still one free night');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
