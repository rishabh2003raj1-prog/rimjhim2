// Business report: a plain profit & loss (sales − purchases − expenses = profit / loss), loans with owed at start and
// end, how the loss was covered; partner capital and loans never shown as profit (no all-time profit next to them).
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
  // Synthetic month shaped like a real one: a loss, partner loans paid directly and repaid, capital put in, a big later profit month
  await E(p, `PARTNERS=['Ravi','Mohan','Sita']; savePartners(); staff=[]; saveStaff(); cashMoves=[]; loans=[]; creditPayments=[]; parking=[];
    sales=[{id:'s1',date:'2026-07-20',customer:'Walk-in',desc:'Counter',amount:10000,gst:0,mode:'UPI'},
           {id:'s9',date:'2026-09-10',customer:'Walk-in',desc:'Counter',amount:200000,gst:0,mode:'UPI'}];
    purchases=[{id:'p1',date:'2026-07-21',vendor:'Shop',item:'Milk',category:'Dairy',qty:1,unit:'pcs',rate:12000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank'}];
    expenses=[{id:'e1',date:'2026-07-31',category:'Electricity',description:'Electricity - July 2026',amount:500,mode:'Cash',paidBy:'Cafe cash',forMonth:'2026-07'}];
    investments=[{id:'i0',date:'2026-07-05',partner:'Ravi',invType:'Loan',purpose:'Working capital',amount:1000,mode:'UPI',via:'bank',notes:''},
                 {id:'i1',date:'2026-07-18',partner:'Ravi',invType:'Loan',purpose:'Working capital',amount:3000,mode:'UPI',via:'bank',notes:''},
                 {id:'i2',date:'2026-07-22',partner:'Sita',invType:'Investment',purpose:'Shop purchase',amount:100000,mode:'Bank Transfer',via:'direct',notes:''},
                 {id:'i3',date:'2026-07-24',partner:'Mohan',invType:'Loan',purpose:'Working capital',amount:8000,mode:'Cash',via:'direct',notes:''},
                 {id:'i4',date:'2026-07-31',partner:'Ravi',invType:'Loan repayment',purpose:'Working capital',amount:2500,mode:'UPI',via:'bank',notes:''}];
    saveEverything();`);
  const R = { from:'2026-07-15', to:'2026-07-31', label:'Custom' };
  await E(p, `showReportOnScreen(${JSON.stringify(R)}, ['summary','invest'])`); await p.waitForTimeout(200);
  const t = (await p.innerText('.rpscreen')).replace(/[ \t]+/g,' ');
  // One order always: sales, then purchases, then expenses, then the profit or loss
  const iS = t.indexOf('1. Sales'), iP = t.indexOf('2. - Purchases'), iE = t.indexOf('3. - Expenses'), iL = t.indexOf('= LOSS');
  assert(/Profit & loss/.test(t) && iS>0 && iS<iP && iP<iE && iE<iL, 'sales, then purchases, then expenses, then the loss');
  assert(/1\. Sales \(money from customers\)\s*₹10,000/.test(t) && /2\. - Purchases[^\n]*\s*₹12,000/.test(t) && /3\. - Expenses[^\n]*\s*₹500/.test(t) && /= LOSS for this period\s*₹2,500/.test(t), 'amounts: 10,000 − 12,000 − 500 = LOSS 2,500');
  assert(/How the loss was covered/.test(t) && /Loss \(above\)\s*- ₹2,500/.test(t), 'how the loss was covered starts from the loss');
  assert(/Loan from Ravi\s*\+ ₹500/.test(t) && /took ₹3,000, repaid ₹2,500/.test(t), 'Ravi: one line, net +500 (took 3,000, repaid 2,500)');
  assert(/Loan from Mohan\s*\+ ₹8,000/.test(t), 'loan from Mohan + 8,000');
  assert(/= Cafe cash & bank went UP by\s*₹6,000/.test(t), 'cash & bank: −2,500 + 500 + 8,000 = up 6,000');
  const bb = await E(p, `[rupee(bankBalanceAt('2026-07-15')), rupee(bankBalanceAt('2026-08-01'))]`);
  const bl = (t.match(/Bank account[^\n]*/)||[''])[0];
  assert(/Actual balances/.test(t) && bl.indexOf(bb[0])>=0 && bl.indexOf(bb[1])>=0 && /not a balance/.test(t), 'Actual balances: bank on the first and last day, same as the Bank screen ('+bl+')');
  // Who paid, and every entry by bill with who paid
  const eS = t.indexOf('Walk-in - Counter'), eP = t.indexOf('Shop - Milk'), eE = t.indexOf('Electricity - July 2026');
  assert(/Who paid the purchases and expenses/.test(t) && /Cafe account \(UPI \/ card \/ bank\)\s*₹12,000\s*₹0\s*₹12,000/.test(t) && /Cafe counter cash\s*₹0\s*₹500\s*₹500/.test(t) && /Every entry/.test(t) && eS>0 && eS<eP && eP<eE && /Cafe account/.test(t.slice(eP, eE)), 'who paid: account 12,000 purchases, counter 500 expenses; every entry sales, purchases, expenses with who paid');
  assert(/Loans: owed at the start and end/.test(t) && /Ravi \(partner\)\s*₹1,000\s*₹3,000\s*₹2,500\s*₹1,500/.test(t), 'loans owed at start / end: Ravi 1,000 → 1,500');
  assert(!/Gross profit/.test(t) && !/How the cafe met its needs/.test(t), 'no gross profit / old needs table');
  // Partner section: no all-time profit, partner loans for the period
  assert(!/profit so far \(all time\)/i.test(t), 'no "Cafe profit so far (all time)" next to partner money');
  assert(/Capital put in/.test(t) && /Sita\s*₹1,00,000\s*100%/.test(t) && /Working capital loans from partners/.test(t) && /never counted as profit/.test(t), 'partner section: capital, partner loans, never profit');
  // PROFIT: sales, purchases, expenses, = profit, then from the profit (loan repaid), final balance
  await E(p, `investments.push({id:'i9',date:'2026-09-20',partner:'Mohan',invType:'Loan repayment',purpose:'Working capital',amount:5000,mode:'UPI',via:'bank',notes:''});
    purchases.push({id:'p9',date:'2026-09-12',vendor:'Shop',item:'Paneer',category:'Dairy',qty:1,unit:'pcs',rate:50000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank'});
    expenses.push({id:'e9',date:'2026-09-30',category:'Rent',description:'Rent - September 2026',amount:20000,mode:'UPI',paidBy:'Cafe UPI/bank',forMonth:'2026-09'}); saveEverything();
    showReportOnScreen({from:'2026-09-01',to:'2026-09-30',label:'Sep'}, ['summary'])`); await p.waitForTimeout(150);
  const t2 = (await p.innerText('.rpscreen')).replace(/[ \t]+/g,' ');
  const j1 = t2.indexOf('1. Sales'), j2 = t2.indexOf('2. - Purchases'), j3 = t2.indexOf('3. - Expenses'), j4 = t2.indexOf('= PROFIT');
  assert(/Profit & loss/.test(t2) && j1>0 && j1<j2 && j2<j3 && j3<j4, 'profit: sales, then purchases, then expenses, then the profit');
  assert(/= PROFIT for this period\s*₹1,30,000/.test(t2) && /Where the profit went/.test(t2) && /Loan repaid to Mohan\s*- ₹5,000/.test(t2) && /= Cafe cash & bank went UP by\s*₹1,25,000/.test(t2), 'profit 1,30,000 − loan repaid to Mohan 5,000 = cash & bank up 1,25,000');
  const k1 = t2.indexOf('Walk-in - Counter'), k2 = t2.indexOf('Shop - Paneer');
  assert(k1>0 && k1<k2, 'profit: every entry starts with sales');
  // Setup & equipment: one-time purchases shown apart from the running loss
  await E(p, `purchases.push({id:'su1',date:'2026-10-05',vendor:'Shahberi Shop',item:'Indoor Table',category:'Other',qty:1,unit:'pcs',rate:30000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank'},
      {id:'su2',date:'2026-10-06',vendor:'Ply Store',item:'Ply & Hardware',category:'Grocery',qty:1,unit:'pcs',rate:20000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank'},
      {id:'su3',date:'2026-10-07',vendor:'Rihan shop',item:'Coffee & disposable',category:'Beverages',qty:1,unit:'pcs',rate:4000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank'},
      {id:'su4',date:'2026-10-08',vendor:'Kabadi',item:'Dosa Tawa',category:'Kitchen tools & equipment',qty:1,unit:'pcs',rate:10000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank'});
    sales.push({id:'so1',date:'2026-10-10',customer:'Walk-in',desc:'Counter',amount:20000,gst:0,mode:'UPI'});
    expenses.push({id:'eo1',date:'2026-10-31',category:'Rent',description:'Rent - October 2026',amount:30000,mode:'UPI',paidBy:'Cafe UPI/bank',forMonth:'2026-10'}); saveEverything();
    showView('records'); switchRecordsSub('purchases'); renderAll();`);
  assert(await E(p, `isSetupPurch(purchases.find(function(x){ return x.id==='su4'; })) && isSetupPurch(purchases.find(function(x){ return x.id==='su1'; })) && !isSetupPurch(purchases.find(function(x){ return x.id==='su2'; }))`), 'setup by category: tawa (kitchen tools), table (auto-filed as furniture); ply filed as Grocery not yet');
  await E(p, `closeForm(); recPeriod='year'; renderAll();`); await p.click('#su_open'); await p.waitForTimeout(150);
  let sh = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  const looksPart = sh.split('Ticked as setup ·')[1] ? sh.slice(sh.indexOf('Look like setup'), sh.indexOf('Ticked as setup ·')) : '';
  assert(/Setup & equipment/.test(sh) && /Look like setup · 1/.test(sh) && /Ply/.test(looksPart) && !/Coffee/.test(looksPart) && /Ticked as setup · 2/.test(sh), 'ply looks like setup, coffee does not; table and tawa already ticked: '+sh.slice(0,300));
  // Only the period chosen in Records: August shows none of October's bills
  await E(p, `closeForm(); recPeriod='month'; setAppMonth('2026-08'); renderAll();`); await p.click('#su_open'); await p.waitForTimeout(150);
  sh = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Period\s*\S*\s*Aug/i.test(sh) && !/Ply|Indoor Table|Dosa Tawa/.test(sh), 'Aug 2026 chosen: the list has no October bills: '+sh.slice(0,260));
  await E(p, `closeForm(); recPeriod='year'; renderAll();`); await p.click('#su_open'); await p.waitForTimeout(150);
  await p.click('#su_auto'); await p.click('#su_s'); await p.waitForTimeout(200); await p.click('#dlgBtns button').catch(()=>{});
  assert(await E(p, `['su1','su2','su4'].every(function(id){ return isSetupPurch(purchases.find(function(x){ return x.id===id; })); }) && !isSetupPurch(purchases.find(function(x){ return x.id==='su3'; }))`), 'ticked and saved: table, ply, tawa are setup; coffee is not');
  await E(p, `showReportOnScreen({from:'2026-10-01',to:'2026-10-31',label:'Oct'}, ['summary'])`); await p.waitForTimeout(150);
  const t3 = (await p.innerText('.rpscreen')).replace(/[ \t]+/g,' ');
  assert(/2\. - Purchases[^\n]*\s*₹4,000/.test(t3) && /= LOSS for this period\s*₹14,000/.test(t3), 'setup left out automatically: 20,000 − 4,000 − 30,000 = LOSS 14,000');
  assert(/Left out of this profit \/ loss: ₹60,000 \(3 items, one-time setup\)/.test(t3) && /LEFT OUT of profit \/ loss/.test(t3) && /Total left out\s*₹60,000/.test(t3), 'setup 60,000 listed as left out');
  assert(/Left-out items, also paid\s*- ₹60,000/.test(t3), 'cash section counts the left-out items too');
  assert(/Total purchases\s*₹4,000/.test(t3), 'every entry: counted purchases total 4,000');
  // Profit month with setup bought from the profit
  await E(p, `sales.push({id:'so2',date:'2026-10-20',customer:'Walk-in',desc:'Counter',amount:100000,gst:0,mode:'UPI'}); saveSales(); showReportOnScreen({from:'2026-10-01',to:'2026-10-31',label:'Oct'}, ['summary'])`); await p.waitForTimeout(150);
  const t4 = (await p.innerText('.rpscreen')).replace(/[ \t]+/g,' ');
  assert(/= PROFIT for this period\s*₹86,000/.test(t4) && /Left-out items, also paid\s*- ₹60,000/.test(t4), 'profit 86,000; setup 60,000 paid from it, shown in where the profit went');
  // Manual: untick the rent, tick the table back in; the report follows; back to automatic resets
  await E(p, `closeForm(); reportState.preset='custom'; reportState.from='2026-10-01'; reportState.to='2026-10-31'; openReportsSheet();`); await p.waitForTimeout(150);
  assert(/Choose what counts in profit \/ loss · automatic · ₹60,000 left out/.test(await p.textContent('#rpManual')), 'Reports: Choose what counts (automatic, 60,000 left out)');
  await p.click('#rpManual'); await p.waitForTimeout(150);
  let mt = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Choose what counts/.test(mt) && /= PROFIT\s*₹86,000/.test(mt) && /Left out\s*₹60,000/.test(mt) && /One-time setup purchases · 3/.test(mt), 'manual sheet: live PROFIT 86,000 (1,20,000 − 4,000 − 30,000), 60,000 setup left out and listed');
  await p.click('[data-rpm="ex:eo1"]'); await p.waitForTimeout(100);
  mt = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/= PROFIT\s*₹1,16,000/.test(mt) && /changed by you/.test(mt), 'rent unticked: PROFIT 1,16,000, marked changed by you');
  await p.click('[data-rpm="pb:su1"]'); await p.waitForTimeout(100);
  assert(/= PROFIT\s*₹86,000/.test((await p.textContent('#sheet')).replace(/\s+/g,' ')), 'table ticked back in: PROFIT 86,000');
  await p.click('#rpm_done'); await p.waitForTimeout(100);
  assert(/your choice/.test(await p.textContent('#rpManual')), 'Reports sheet shows "your choice"');
  await E(p, `showReportOnScreen({from:'2026-10-01',to:'2026-10-31',label:'Oct'}, ['summary'])`); await p.waitForTimeout(150);
  const t5 = (await p.innerText('.rpscreen')).replace(/[ \t]+/g,' ');
  assert(/= PROFIT for this period\s*₹86,000/.test(t5) && /chosen by you/.test(t5) && /Rent - October 2026/.test(t5.slice(t5.indexOf('LEFT OUT'))), 'report: profit 86,000, rent listed under left out, "chosen by you"');
  await E(p, 'closeForm(); openReportManual()'); await p.click('#rpm_reset'); await p.waitForTimeout(100);
  assert(/= PROFIT\s*₹86,000/.test((await p.textContent('#sheet')).replace(/\s+/g,' ')) && !/changed by you/.test(await p.textContent('#sheet')), 'back to automatic: PROFIT 86,000, nothing marked changed');
  assert(await E(p, `Object.keys(rpManualMap()).length`) === 0, 'back to automatic: no ticks kept for this period');
  // The real PDF builds (with the PDF library), with the new sections
  await E(p, `window.__pdf=null; ensurePdfLib().then(function(){ var o = buildReportPdf(${JSON.stringify(R)}, ['summary','invest']); window.__pdf = (o.doc || o).output(); }).catch(function(e){ window.__pdf = 'ERR '+e; })`);
  await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  const raw = await E(p, 'window.__pdf');
  try{ require('fs').writeFileSync((process.env.S||'.')+'/reportpl.pdf', Buffer.from(raw, 'latin1')); }catch(e){}
  assert(/Profit & loss/.test(raw) && /Who paid the purchases and expenses/.test(raw) && /Working capital loans from partners/.test(raw), 'PDF built: profit & loss, who paid, partner loans');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
