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
  assert(/Profit & loss/.test(t) && !/Gross profit/.test(t) && !/How the cafe met its needs/.test(t), 'simple Profit & loss heading; no gross profit or old needs table');
  assert(/Sales \(money from customers\)\s*₹10,000/.test(t) && /- Purchases[^\n]*\s*₹12,000/.test(t) && /- Expenses \(salary, rent, bills\)\s*₹500/.test(t) && /= LOSS for this period\s*-₹2,500/.test(t), 'sales − purchases − expenses = LOSS −2,500');
  assert(/not income — they are not in this profit/.test(t), 'says capital and loans are not in the profit');
  // Loans table: owed at start (Ravi's 5 Jul loan before the period), taken, repaid, owed at end
  assert(/Cafe owes to/.test(t) && /Ravi \(partner\)\s*₹1,000\s*₹3,000\s*₹2,500\s*₹1,500/.test(t), 'Ravi: owed 1,000 at start, 3,000 taken, 2,500 repaid, 1,500 at end');
  assert(/Mohan \(partner\)\s*₹0\s*₹8,000\s*₹0\s*₹8,000/.test(t) && /Total\s*₹1,000\s*₹11,000\s*₹2,500\s*₹9,500/.test(t), 'Mohan 8,000; totals row');
  assert(/How the loss was covered/.test(t) && /Loss from running the cafe\s*-₹2,500/.test(t) && /Cafe cash & bank went (UP|DOWN) by/.test(t), 'how the loss was covered, ending with the cash & bank change');
  // Partner section: capital not profit, no all-time profit figure, partner loans for the period
  assert(!/profit so far \(all time\)/i.test(t) && !/₹1,9\d,\d{3}/.test(t), 'no "Cafe profit so far (all time)" next to partner money');
  assert(/Capital put in/.test(t) && /Sita\s*₹1,00,000\s*100%/.test(t), 'capital table: Sita 1,00,000, 100%');
  assert(/Working capital loans from partners/.test(t) && /Cafe owes on 31 Jul 2026/.test(t), 'partner loans table with owed at start / end');
  assert(/never counted as profit/.test(t), 'states partner money is never profit');
  // Profit month reads "PROFIT" and "Where the profit went"
  await E(p, `showReportOnScreen({from:'2026-09-01',to:'2026-09-30',label:'Sep'}, ['summary'])`); await p.waitForTimeout(150);
  const t2 = (await p.innerText('.rpscreen')).replace(/[ \t]+/g,' ');
  assert(/= PROFIT for this period\s*₹2,00,000/.test(t2) && /Where the profit went/.test(t2), 'a profit month: PROFIT and Where the profit went');
  // The real PDF builds (with the PDF library), with the new sections
  await E(p, `window.__pdf=null; ensurePdfLib().then(function(){ var o = buildReportPdf(${JSON.stringify(R)}, ['summary','invest']); window.__pdf = (o.doc || o).output(); }).catch(function(e){ window.__pdf = 'ERR '+e; })`);
  await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  const raw = await E(p, 'window.__pdf');
  try{ require('fs').writeFileSync((process.env.S||'.')+'/reportpl.pdf', Buffer.from(raw, 'latin1')); }catch(e){}
  assert(/LOSS for this period/.test(raw) && /Working capital loans from partners/.test(raw), 'PDF built with Profit & loss and partner loans');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
