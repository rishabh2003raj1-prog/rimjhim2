// Month statement checks (synthetic month shaped like a real one): a salary for the month paid in the next month,
// a partner bill made their investment (counted as a cost), a setup bill made investment (left out), a partner loan
// paid straight to a repairman with no expense, a duplicate investment entry, a note saying "paid on <other month>",
// and electricity entered as "Cafe cash" but paid by UPI. The statement must explain every rupee between the loss and
// the change in cash + account − loans, list the entries to check, and label the electricity as the cafe account.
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
  await E(p, `PARTNERS=['Asha','Bhanu']; savePartners(); delete settings.openingCash; delete settings.openingCashDate; saveSettings();
    sales=[{id:'s1',date:'2026-08-03',amount:6000,mode:'UPI'},{id:'s2',date:'2026-08-10',amount:4000,mode:'UPI'}];
    purchases=[{id:'p1',date:'2026-08-04',vendor:'Grocer',item:'Rice',qty:1,unit:'kg',rate:2000,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank',category:'Grocery'},
               {id:'p2',date:'2026-08-08',vendor:'Hardware',item:'Door lock',qty:1,unit:'pc',rate:3000,gst:0,mode:'Cash',paidBy:'Asha (personal)',category:'Repairs'},
               {id:'p3',date:'2026-08-14',vendor:'Furniture shop',item:'Tables',qty:1,unit:'pc',rate:20000,gst:0,mode:'Cash',paidBy:'Bhanu (personal)',category:'Furniture & assets'}];
    bills=[{id:'p2',settled:true,settleMode:'capital',settledOn:'2026-08-31'},{id:'p3',settled:true,settleMode:'capital',settledOn:'2026-08-31'}];
    expenses=[{id:'e1',date:'2026-08-01',category:'Rent',description:'Rent - August 2026',amount:5000,mode:'UPI',paidBy:'Asha (personal)'},
              {id:'e2',date:'2026-08-31',category:'Electricity',description:'Electricity - August 2026',amount:1000,mode:'UPI',paidBy:'Cafe cash'},
              {id:'e3',date:'2026-09-03',category:'Staff Salary',description:'Helper - August 2026 salary (final settlement)',amount:600,mode:'Cash',paidBy:'Bhanu (personal)'}];
    investments=[{id:'c1',date:'2026-08-08',partner:'Asha',invType:'Investment',purpose:'Other capital',amount:3000,mode:'Cash',via:'direct',viaBill:true,fromOwed:'p2',notes:'Paid Hardware from own pocket'},
                 {id:'c1b',date:'2026-08-08',partner:'Asha',invType:'Investment',purpose:'Other capital',amount:3000,mode:'Cash',via:'direct',viaBill:true,notes:'Paid Hardware from own pocket'},
                 {id:'c2',date:'2026-08-14',partner:'Bhanu',invType:'Investment',purpose:'Equipment / furniture',amount:20000,mode:'Cash',via:'direct',viaBill:true,fromOwed:'p3',notes:'Paid Furniture shop from own pocket'},
                 {id:'c3',date:'2026-08-30',partner:'Asha',invType:'Investment',purpose:'Shop renovation / interiors',amount:5000,mode:'Cash',via:'direct',notes:'Light board, paid on 11 September'},
                 {id:'l1',date:'2026-08-27',partner:'Asha',invType:'Loan',purpose:'Working capital',amount:700,mode:'Cash',via:'direct',notes:'Stove repair'}];
    cashDays=[]; cashMoves=[]; loans=[]; payroll=[]; staff=[]; monthCloses=[]; transfers=[];
    saveSales(); savePurch(); saveExpense(); saveBills(); saveInvest(); saveCashDays(); saveCashMoves(); saveLoans(); savePayroll(); saveStaff(); p2Mem('rp_manual_v1', {}); renderAll();`);
  const MS = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-08-01','2026-08-31'))`));
  assert(MS.PL.net === -1600 && MS.PL.leftTotal === 20000, 'loss 10,000 − 5,000 − 6,600 = 1,600; tables 20,000 left out');
  assert(MS.exps.find(g => g.k==='2bank').items.some(i => /Electricity/.test(i.what)) && !MS.exps.some(g => g.k==='1cash'), 'electricity entered as "Cafe cash" but paid by UPI shows under the cafe account (as the bank counts it)');
  assert(MS.bank.close === 7000 && MS.cash.close === 0 && !MS.cash.counted, 'account 10,000 − 2,000 − 1,000 = 7,000; cash worked out from entries = 0');
  const helper = MS.exps.find(g => g.partner==='Bhanu').items[0];
  assert(helper.paidOn === '2026-09-03', 'salary for August paid 3 Sep shows its payment date');
  const A = MS.partners.find(x => x.name==='Asha'), Bh = MS.partners.find(x => x.name==='Bhanu');
  assert(A.end === 5700 && Bh.end === 0 && Bh.later === 600 && Bh.paid === 20000, 'dues: Asha 5,000 rent + 700 loan = 5,700; Bhanu 0 (his 600 was paid in September)');
  assert(Bh.start + Bh.paid + Bh.newLoan - Bh.repaid - Bh.cap === Bh.end, 'Bhanu’s rows add up: 0 + 20,000 − 20,000 = 0');
  assert(MS.bridge.change === 1300 && MS.bridge.other === 0, 'change in cash + account − loans = +1,300, nothing unexplained');
  const br = Object.fromEntries(MS.bridge.rows.map(r => [r.label, r.amt]));
  assert(br['+ Costs of this month paid in another month']===600 && br['+ Costs paid by a partner and made their investment']===3000 && br['- Partner loans paid straight to someone (no expense entered)']===-700, 'bridge: −1,600 + 600 paid later + 3,000 made investment − 700 loan with no expense = +1,300: '+JSON.stringify(br));
  const ck = MS.checks.map(c => c.t).join(' | ');
  assert(/Asha: two ₹3,000 investment entries on/.test(ck), 'check: duplicate investment entry');
  assert(/Asha’s loan ₹700 .*Stove repair.*no expense or bill/.test(ck), 'check: loan paid straight to someone with no expense');
  assert(/dated .* but the note says “paid on 11 September”/.test(ck), 'check: note says paid in another month');
  // PDF / screen
  await E(p, `reportState.preset='pick'; reportState.pk={y:2026,m:'2026-08',w:null}; openReportsSheet(true);`);
  await p.click('#rpStmtView'); await p.waitForTimeout(400);
  const t = (await p.textContent('#sheet')).replace(/\s+/g, ' ');
  assert(/Helper - August 2026 salary \(final settlement\) \(paid 3 Sept? 2026\)/.test(t), 'statement shows “(paid 3 Sep 2026)”: '+(t.match(/Helper[^₹]{0,120}/)||[''])[0]);
  assert(/Why cash \+ account - loans changed by \+(?:Rs\. ?|₹)1,300 and not by the loss/.test(t) && /Partner loans paid straight to someone \(no expense entered\) - CHECK/.test(t) && /= Change in cash \+ account - loans due ?\+(?:Rs\. ?|₹)1,300/.test(t), 'statement explains the change line by line, flags the loan');
  assert(/Please check these entries/.test(t) && /1\. Asha: two/.test(t), 'statement lists the entries to check');
  assert(/of this month's costs paid by Bhanu were paid after the month/.test(t), 'partner page notes Bhanu’s September payment');
  await p.screenshot({ path:(process.env.S||'.')+'/stmtchecks.png', fullPage:false });
  // Cash never below zero: payments "from the counter" when it had no cash are listed, not carried
  await E(p, `closeForm(); delete settings.openingCash; saveSettings(); cashDays=[]; saveCashDays(); sales=[{id:'k1',date:'2026-07-10',amount:1000,mode:'Cash'}]; purchases=[]; bills=[]; investments=[];
    expenses=[{id:'k0',date:'2026-06-28',category:'Gas',description:'Gas cylinder',amount:688,mode:'Cash',paidBy:'Cafe cash'},
              {id:'k2',date:'2026-07-05',category:'Cleaning',description:'Mop',amount:300,mode:'Cash',paidBy:'Cafe cash'},
              {id:'k3',date:'2026-07-20',category:'Gas',description:'Refill',amount:1000,mode:'Cash',paidBy:'Cafe cash'}];
    saveSales(); savePurch(); saveBills(); saveInvest(); saveExpense(); renderAll();`);
  const J = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-07-01','2026-07-31'))`));
  assert(J.cash.open === 0 && J.cash.close === 0, 'opening cash 0, not −688 (a June payment from an empty counter is not carried); closing 0: '+JSON.stringify([J.cash.open, J.cash.close]));
  assert(J.cash.empty.length === 2 && J.cash.empty[0].date === '2026-06-28' && /Gas cylinder/.test(J.cash.empty[0].what) && J.cash.empty[1].amt === 300, 'both payments from an empty counter found (28 Jun 688, 5 Jul 300)');
  assert(J.PL.net === -300 && J.bridge.change === 0 && J.bridge.other === 0 && J.bridge.rows.some(r => /no cash/.test(r.label) && r.amt === 300), 'bridge: −300 loss + 300 paid from an empty counter = 0 change, nothing unexplained');
  assert(/₹988 was entered as paid from the counter when it had no cash/.test(J.checks[0].t), 'check: lists the 988 paid from an empty counter');
  const AU = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-08-01','2026-08-31'))`));
  assert(AU.cash.open === 0 && !AU.checks.some(c => /no cash/.test(c.t)), 'next month: opening 0 and the old June / July items are not repeated');
  // "Paid by: cafe account" but payment mode Cash, counter counted at 0 → shows as a cash-count line, not "Other"
  await E(p, `sales=[{id:'m1',date:'2026-10-05',amount:5000,mode:'UPI'}]; purchases=[]; investments=[];
    expenses=[{id:'m2',date:'2026-10-31',category:'Staff Salary',description:'Helper - October 2026 salary (final settlement)',amount:333,mode:'Cash',paidBy:'Cafe UPI/bank'}];
    cashDays=[{date:'2026-10-31',counted:0,floatLeft:0,incharge:'Owner'}]; settings.openingCash=0; settings.openingCashDate='2026-10-01';
    saveSales(); savePurch(); saveInvest(); saveExpense(); saveCashDays(); saveSettings(); renderAll();`);
  const O = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-10-01','2026-10-31'))`));
  const cr = O.bridge.rows.find(r => /Cash counts/.test(r.label));
  assert(cr && cr.amt === 333 && cr.check && /31 Oct: counted ₹0, the entries said -?₹-?333/.test(cr.detail) && O.bridge.other === 0, 'bridge: “+ Cash counts: counter had more than the entries said” +333, nothing left as Other: '+JSON.stringify(O.bridge.rows));
  const ock = O.checks.map(c => c.t).join(' | ');
  assert(/Paid by says the cafe account but the payment mode is Cash, so it is taken from the counter/.test(ock), 'check: paid by account but mode Cash');
  assert(/Cash count on 31 Oct: counted ₹0 but the entries said .*below zero/.test(ock), 'check: the count says the counter would be below zero');
  // Handover cash held by a person is part of the cafe's cash
  await E(p, `sales=[{id:'h1',date:'2026-11-05',amount:1000,mode:'Cash'}]; expenses=[];
    cashDays=[{date:'2026-11-05',counted:1000,floatLeft:0,receivedBy:'Bhanu',incharge:'Owner'}]; settings.openingCash=0; settings.openingCashDate='2026-11-01';
    saveSales(); saveExpense(); saveCashDays(); saveSettings(); renderAll();`);
  const N = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-11-01','2026-11-30'))`));
  assert(N.cash.close === 0 && N.cash.heldClose === 1000 && N.bridge.change === 1000 && N.bridge.rows.length === 0, 'handover: counter 0 + Bhanu holds 1,000 = change +1,000 = the profit, nothing to explain');
  // Cash trail: cash sales → counter → handed over to Bhanu at the count → used to repay his loan → nothing left
  await E(p, `sales=[{id:'t1',date:'2026-07-25',amount:1500,mode:'Cash'},{id:'t2',date:'2026-07-26',amount:900,mode:'UPI'}];
    expenses=[{id:'t3',date:'2026-07-31',category:'Electricity',description:'Electricity - July 2026',amount:500,mode:'Cash',paidBy:'Cafe cash'}];
    cashMoves=[{id:'t4',date:'2026-07-31',type:'atm',amount:500,note:'for electricity'}];
    investments=[{id:'t5',date:'2026-07-20',partner:'Bhanu',invType:'Loan',purpose:'Working capital',amount:1500,mode:'Cash',via:'direct',notes:'groceries'},
                 {id:'t6',date:'2026-07-31',partner:'Bhanu',invType:'Loan repayment',purpose:'Working capital',amount:1500,mode:'Cash',via:'held:Bhanu'}];
    cashDays=[{date:'2026-07-25',counted:1500,floatLeft:0,receivedBy:'Bhanu',incharge:'Helper'}]; delete settings.openingCash; delete settings.openingCashDate;
    saveSales(); saveExpense(); saveCashMoves(); saveInvest(); saveCashDays(); saveSettings(); renderAll();`);
  const C = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-07-01','2026-07-31'))`));
  const tr = C.cash.trail, rw = Object.fromEntries(tr.rows.map(r => [r.label, r.amt]));
  assert(tr.open === 0 && tr.close === 0 && rw['+ Cash sales'] === 1500 && rw['- Expenses paid from the counter'] === -500 && rw['+ Cash put back / withdrawn from the bank into the counter'] === 500 && rw['- 25 Jul: handed over to Bhanu at the cash count (incharge Helper)'] === -1500 && !tr.rows.some(r => /Other/.test(r.label)), 'counter: 0 + 1,500 sales + 500 from bank − 500 electricity − 1,500 handed to Bhanu = 0: '+JSON.stringify(tr.rows));
  const hb = tr.holders.find(h => h.name==='Bhanu');
  assert(hb && hb.open === 0 && hb.close === 0 && hb.rows.length === 2 && hb.rows[0].amt === 1500 && /From the counter \(incharge Helper\)/.test(hb.rows[0].text) && hb.rows[1].amt === -1500 && /Loan repaid to Bhanu/.test(hb.rows[1].text), 'Bhanu: +1,500 from the counter (25 Jul), −1,500 loan repaid (31 Jul), still with him 0');
  await E(p, `reportState.preset='pick'; reportState.pk={y:2026,m:'2026-07',w:null}; openReportsSheet(true);`);
  await p.click('#rpStmtView'); await p.waitForTimeout(400);
  const ct = (await p.textContent('#sheet')).replace(/\s+/g, ' ');
  assert(/6\) Cash: from sales to where it is at the end/.test(ct) && /Handover cash - Bhanu/.test(ct) && /25 Jul 2026 From the counter \(incharge Helper\) ?\+ ?(?:Rs\. ?|₹)1,500/.test(ct) && /= Still with Bhanu at the end ?(?:Rs\. ?|₹)0/.test(ct), 'statement section 6 shows the counter and Bhanu’s handover cash with dates');
  await E(p, `(function(){ var els = document.querySelectorAll('#sheet *'); for(var i=0;i<els.length;i++){ if(/^6\\) Cash: from sales/.test(els[i].textContent.trim()) && els[i].children.length===0){ els[i].scrollIntoView({block:'start'}); break; } } })()`);
  await p.screenshot({ path:(process.env.S||'.')+'/cashtrail.png' });
  await E(p, `closeForm(); delete settings.openingCash; delete settings.openingCashDate; saveSettings(); cashDays=[]; saveCashDays(); cashMoves=[]; saveCashMoves();`);
  // Bank tally: the bank app shows 333 more than the entries (a salary entered as cafe UPI but sent from own UPI)
  await E(p, `sales=[{id:'b1',date:'2026-08-05',amount:5000,mode:'UPI'}]; investments=[]; purchases=[];
    expenses=[{id:'b2',date:'2026-08-31',category:'Staff Salary',description:'Helper - August 2026 salary (final settlement)',amount:333,mode:'UPI',paidBy:'Cafe UPI/bank',takenBy:'Asha'}];
    cashMoves=[{id:'bc1',date:'2026-07-31',type:'bankcheck',amount:1000},{id:'bc2',date:'2026-08-31',type:'bankcheck',amount:6000}];
    saveSales(); saveInvest(); savePurch(); saveExpense(); saveCashMoves(); renderAll();`);
  const BT = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-08-01','2026-08-31'))`));
  const btr = BT.bridge.rows.find(r => /Bank tallies/.test(r.label));
  assert(BT.bank.open === 1000 && BT.bank.close === 6000 && btr && btr.amt === 333 && /31 Aug: bank app ₹6,000, entries ₹5,667/.test(btr.detail) && BT.bridge.other === 0, 'bridge: “+ Bank tallies: bank app had more than the entries said” +333, nothing left as Other: '+JSON.stringify(BT.bridge.rows));
  assert(BT.checks.some(c => /Bank tally on 31 Aug: the bank app showed ₹6,000 but the entries said ₹5,667 .*Helper - August 2026 salary \(final settlement\) \(31 Aug\)/.test(c.t)), 'check names the ₹333 salary as the likely cause');
  await E(p, `cashMoves=[]; saveCashMoves();`);
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
