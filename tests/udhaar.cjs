// Records → Udhaar: who owes the cafe (customers and names without a customer record, e.g. hotels), since when
// (payments clear the oldest bills first), by age; payment received, WhatsApp reminder, add to customers; whom the
// cafe owes (vendor bills on credit, not for counter logins); the Counter's Udhaar button.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||''), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  await E(p, `(function(){ var T = fmtDate(new Date()), d = function(n){ return addDays(T, -n); };
    customers = [{id:'c1',name:'Amit',phone:'9876500001'},{id:'c2',name:'Neha',phone:''}];
    hotels = [{id:'h1',name:'Hotel Sunrise',active:true}];
    sales = [{id:'s1',date:d(40),customer:'Amit',amount:300,gst:0,mode:'Credit'},{id:'s2',date:d(10),customer:'Amit',amount:200,gst:0,mode:'Credit'},
             {id:'s3',date:d(70),customer:'Neha',amount:500,gst:0,mode:'Credit'},{id:'s4',date:d(3),customer:'Hotel Sunrise',amount:1000,gst:0,mode:'Credit'},
             {id:'s5',date:d(1),customer:'Walk-in',amount:150,gst:0,mode:'Cash'}];
    creditPayments = [{id:'cp1',customerId:'c1',date:d(5),amount:300,mode:'Cash'}];
    purchases = [{id:'p1',billId:'b1',date:d(12),vendor:'Sharma Dairy',item:'Milk',category:'Dairy',qty:2,unit:'kg',rate:50,gst:0,mode:'Credit'},
                 {id:'p2',billId:'b2',date:d(2),vendor:'Gupta Store',item:'Sugar',category:'Grocery',qty:1,unit:'kg',rate:45,gst:0,mode:'Cash'}];
    saveCustomers(); saveSales(); saveCreditPayments(); savePurch(); lsSet(HOTELS_KEY || 'hotels_v1', hotels);
    window.__wa = []; window.open = function(u){ window.__wa.push(String(u)); return null; };
    showView('records'); switchRecordsSub('udhaar'); renderAll(); })()`);
  await p.waitForTimeout(200);
  const u = await E(p, `udhaarOwedToUs().map(function(x){ return [x.name, x.kind, x.due, x.age, x.open, x.lastPay ? x.lastPay.amount : null, !!x.hotel]; })`);
  const byN = {}; u.forEach(x => byN[x[0]] = x);
  assert(byN.Amit && byN.Amit[2]===200 && byN.Amit[3]===10 && byN.Amit[4]===1 && byN.Amit[5]===300, 'Amit: ₹200 left, the ₹300 payment cleared the oldest bill, so since 10 days: '+JSON.stringify(byN.Amit));
  assert(byN.Neha && byN.Neha[2]===500 && byN.Neha[3]===70 && byN.Neha[5]===null, 'Neha: ₹500 for 70 days, no payment yet');
  assert(byN['Hotel Sunrise'] && byN['Hotel Sunrise'][1]==='name' && byN['Hotel Sunrise'][6]===true && byN['Hotel Sunrise'][2]===1000, 'hotel without a customer record is listed (hotel)');
  assert(u.length===3 && !byN['Walk-in'], 'only udhaar bills; paid bills not listed');
  const v = (await p.textContent('#udhaarView')).replace(/\s+/g,' ');
  assert(/To collect · लेना है\s*₹1,700/.test(v) && /People · लोग\s*3/.test(v) && /We owe vendors · देना है\s*₹100/.test(v), 'summary: ₹1,700 from 3 people; we owe ₹100: '+v.slice(0,200));
  const ages = await p.$$eval('.udage > div', a => a.map(x => x.textContent.replace(/\s+/g,' ').trim()));
  assert(JSON.stringify(ages)==='["0–7 days₹1,0001 person","8–30 days₹2001 person","31–60 days₹00 people","Over 60 days₹5001 person"]', 'by age: '+JSON.stringify(ages));
  assert(/Sharma Dairy/.test(v) && /1 bill on credit/.test(v) && !/Gupta Store/.test(v), 'we owe: vendor credit bills only');
  // Sort: oldest first
  await p.click('[data-us="old"]'); await p.waitForTimeout(100);
  assert((await p.$$eval('.udrow .who', a => a.map(x => x.textContent.trim().split(' ')[0])))[0]==='Neha', 'oldest first puts Neha (70 days) on top');
  // Remind on WhatsApp
  await p.click('[data-udrem="c1"]'); await p.waitForTimeout(100);
  const wa = await E(p, 'window.__wa.concat([location.href]).join(" ")');
  assert(/9876500001/.test(wa) && /200/.test(decodeURIComponent(wa)), 'Remind opens WhatsApp with the amount: '+decodeURIComponent(wa).slice(0,160));
  assert(!(await p.$('[data-udrem="c2"]')), 'no Remind without a phone number');
  // Payment received
  await p.click('[data-udpay="c1"]'); await p.waitForTimeout(150);
  assert(await p.inputValue('#cp_amt')==='200', 'payment form filled with the amount due');
  await p.click('#cp_save'); await p.waitForTimeout(200);
  assert(!(await E(p, `udhaarOwedToUs().some(function(x){ return x.name==='Amit'; })`)) && !(await p.$('#sheetBg.on')), 'after payment Amit is cleared and the board is back');
  // Add the hotel to customers so payments can be taken
  await p.click('[data-udadd="Hotel Sunrise"]'); await p.waitForTimeout(150);
  assert(await E(p, `udhaarOwedToUs().find(function(x){ return x.name==='Hotel Sunrise'; }).kind`)==='cust' && await p.$('.udrow [data-udpay]'), 'hotel added to customers: payments can be taken');
  // Counter button
  await E(p, `showView('counter'); renderAll();`); await p.waitForTimeout(100);
  await p.click('#ct_udhaar'); await p.waitForTimeout(150);
  assert(await E(p, 'recSub')==='udhaar' && await p.isVisible('#udhaarView'), 'Counter → Udhaar opens the board');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
