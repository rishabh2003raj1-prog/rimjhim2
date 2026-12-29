// Month statement (notebook style): sales by payment method, purchases and expenses by who paid with each entry,
// each partner's own money and how it was settled, cash & account, then the final summary with both readings of the
// loss. Synthetic month: cash 1,500 + UPI 8,408 sales; purchases 680 (cafe UPI), 2,744 (Rishabh), 7,948 (Dashrath);
// expenses 5,000 salary (Dashrath), 350 sound box (Rishabh), 500 + 35 (cafe account). Rishabh repaid 3,094 by the
// cafe account; Dashrath's 12,948 made his loan, 1,500 repaid in cash → due 11,448. Loss 7,349; account 4,099.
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
  await E(p, `PARTNERS=['Sonam','Rishabh','Dashrath']; savePartners();
    sales=[{id:'s1',date:'2026-07-04',amount:1500,mode:'Cash'},{id:'s2',date:'2026-07-04',amount:3408,mode:'UPI'},{id:'s3',date:'2026-07-12',amount:5000,mode:'UPI'}];
    purchases=[{id:'p1',date:'2026-07-02',vendor:'Kirana',item:'Milk',qty:1,unit:'L',rate:680,gst:0,mode:'UPI',paidBy:'Cafe UPI/bank',category:'Dairy'},
               {id:'p2',date:'2026-07-03',vendor:'Mandi',item:'Vegetables',qty:1,unit:'kg',rate:2744,gst:0,mode:'Cash',paidBy:'Rishabh (personal)',category:'Vegetables'},
               {id:'p3',date:'2026-07-03',vendor:'Wholesale',item:'Rice',qty:1,unit:'kg',rate:7948,gst:0,mode:'Cash',paidBy:'Dashrath (personal)',category:'Grocery'}];
    expenses=[{id:'e1',date:'2026-07-30',category:'Staff salary',description:'Rohit',amount:5000,mode:'Cash',paidBy:'Dashrath (personal)',settled:true,settleMode:'invest',settledOn:'2026-07-31'},
              {id:'e2',date:'2026-07-05',category:'Equipment',description:'Sound box & QR',amount:350,mode:'UPI',paidBy:'Rishabh (personal)',settled:true,settleMode:'bank',settledOn:'2026-07-31'},
              {id:'e3',date:'2026-07-20',category:'Electricity',amount:500,mode:'UPI',paidBy:'Cafe UPI/bank'},{id:'e4',date:'2026-07-31',category:'Bank charges',amount:35,mode:'UPI',paidBy:'Cafe UPI/bank'}];
    bills=[{id:'p2',settled:true,settleMode:'bank',settledOn:'2026-07-31'},{id:'p3',settled:true,settleMode:'invest',settledOn:'2026-07-31'}];
    investments=[{id:'l1',date:'2026-07-03',partner:'Dashrath',invType:'Loan',purpose:'Working capital',amount:7948,mode:'Cash',viaBill:true,fromOwed:'p3'},
                 {id:'l2',date:'2026-07-30',partner:'Dashrath',invType:'Loan',purpose:'Working capital',amount:5000,mode:'Cash',viaBill:true,fromOwed:'exp:e1'},
                 {id:'r1',date:'2026-07-31',partner:'Dashrath',invType:'Loan repayment',amount:1500,mode:'Cash'},
                 {id:'c1',date:'2026-07-01',partner:'Sonam',invType:'Investment',purpose:'Shop purchase',amount:100000,mode:'Cash',via:'direct'},
                 {id:'c2',date:'2026-07-01',partner:'Rishabh',invType:'Investment',purpose:'Shop purchase',amount:10000,mode:'Cash',via:'direct'},
                 {id:'c3',date:'2026-07-01',partner:'Rishabh',invType:'Investment',purpose:'Rent / security deposit',amount:60000,mode:'Cash',via:'direct'}];
    cashDays=[]; cashMoves=[]; loans=[]; payroll=[]; staff=[]; monthCloses=[]; transfers=[];
    saveSales(); savePurch(); saveExpense(); saveBills(); saveInvest(); saveCashDays(); saveCashMoves(); saveLoans(); savePayroll(); saveStaff(); p2Mem('rp_manual_v1', {}); renderAll();`);
  const MS = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-07-01','2026-07-31'))`));
  assert(JSON.stringify(MS.sales.modes) === '[{"mode":"Cash","amt":1500},{"mode":"UPI","amt":8408}]' && MS.sales.total === 9908 && MS.sales.days.length === 2, 'sales by payment: cash 1,500, UPI 8,408 = 9,908, day by day');
  assert(JSON.stringify(MS.purch.map(g => [g.label, g.total])) === JSON.stringify([['By cafe account (UPI / card / bank)',680],['By Dashrath’s own money (partner)',7948],['By Rishabh’s own money (partner)',2744]]) && MS.purchTotal === 11372, 'purchases by who paid: 680 + 7,948 + 2,744 = 11,372');
  assert(MS.expTotal === 5885 && MS.exps.find(g => g.partner==='Dashrath').total === 5000 && MS.exps.find(g => g.partner==='Rishabh').total === 350 && MS.exps.find(g => g.k==='2bank').total === 535, 'expenses by who paid: 5,000 Dashrath, 350 Rishabh, 535 cafe account');
  const R = MS.partners.find(x => x.name==='Rishabh'), D = MS.partners.find(x => x.name==='Dashrath');
  assert(R.paid === 3094 && R.rep.bank === 3094 && R.end === 0, 'Rishabh: paid 2,744 + 350 = 3,094, repaid by cafe account, nothing due');
  assert(D.paid === 12948 && D.rep.cash === 1500 && D.end === 11448, 'Dashrath: paid 7,948 + 5,000 = 12,948, 1,500 repaid in cash, 11,448 due');
  assert(MS.cash.open === 0 && MS.cash.close === 0 && MS.bank.open === 0 && MS.bank.close === 4099, 'cash 0 → 0; account 0 → 4,099: '+JSON.stringify([MS.cash, MS.bank]));
  assert(MS.PL.net === -7349 && MS.dueEnd === 11448 && MS.netEnd === -7349 && MS.ifRepaid.left === 0 && MS.ifRepaid.stillDue === 7349, 'loss 7,349; as it is 4,099 with 11,448 due; if the account repays: 0 with 7,349 due');
  const PI = JSON.parse(await E(p, `JSON.stringify(partnerInvestStatement('2026-07-01','2026-07-31'))`));
  const pi = n => PI.find(x => x.name===n);
  assert(pi('Sonam').capTotal===100000 && pi('Rishabh').capTotal===70000 && pi('Dashrath').capTotal===0, 'capital: Sonam 1,00,000, Rishabh 70,000, Dashrath 0');
  assert(JSON.stringify(pi('Rishabh').cap.map(c => [c.amt, c.what])) === '[[10000,"Shop purchase"],[60000,"Rent / security deposit"]]', 'Rishabh capital: 10,000 shop purchase, 60,000 security deposit');
  assert(pi('Rishabh').loanTotal===3094 && pi('Rishabh').backTotal===3094 && pi('Rishabh').due===0, 'Rishabh loan: 350 + 2,744 = 3,094, took back 3,094, no dues');
  assert(pi('Rishabh').loan.some(l => l.amt===350 && /Sound box & QR/.test(l.what)) && pi('Rishabh').loan.some(l => l.amt===2744 && /Purchases support/.test(l.what)), 'loan lines say what for (sound box & QR, purchases support)');
  assert(pi('Sonam').loanTotal===0 && pi('Sonam').due===0, 'Sonam loan 0');
  assert(pi('Dashrath').loanTotal===12948 && pi('Dashrath').back[0].how==='cafe cash' && pi('Dashrath').back[0].amt===1500 && pi('Dashrath').due===11448, 'Dashrath: 5,000 + 7,948 = 12,948 − 1,500 repaid with cafe cash = 11,448 dues');
  // On screen and in the PDF
  await E(p, `reportState.preset='pick'; reportState.pk={y:2026,m:'2026-07',w:null}; openReportsSheet(true);`);
  assert(await p.$('#rpStmtView') && await p.$('#rpStmt'), 'Reports has Month statement buttons');
  await p.click('#rpStmtView'); await p.waitForTimeout(400);
  const t = (await p.textContent('#sheet')).replace(/\s+/g, ' ');
  assert(/Month statement/.test(t) && /1\) Sales - (?:Rs ?|₹)9,908 \(3 bills\)/.test(t), 'statement: 1) Sales 9,908 (3 bills)');
  assert(/2\) Purchases - (?:Rs ?|₹)11,372/.test(t) && /By Rishabh’s own money \(partner\)/.test(t) && /Mandi · Vegetables/.test(t), '2) Purchases with who paid and each bill');
  assert(/3\) Expenses - (?:Rs ?|₹)5,885/.test(t) && /Staff salary · Rohit/.test(t) && /Sound box & QR/.test(t), '3) Expenses with each entry');
  assert(/Repaid by cafe account ?(?:Rs ?|₹)3,094/.test(t) && /Repaid by cafe cash ?(?:Rs ?|₹)1,500/.test(t) && /= Due to Dashrath \(loan\) ?(?:Rs ?|₹)11,448/.test(t) && /= Nothing due to Rishabh/.test(t), '4) Partners: repaid by account / cash, Dashrath 11,448 due');
  assert(/Cafe closing account balance ?(?:Rs ?|₹)4,099/.test(t) && /Cafe closing cash ?(?:Rs ?|₹)0/.test(t), '5) cash and account');
  assert(/= LOSS ?(?:Rs ?|₹)7,349/.test(t) && /Loan due to partners ?(?:Rs ?|₹)11,448/.test(t) && /= Short by ?(?:Rs ?|₹)7,349/.test(t), 'final summary: loss 7,349; short by 7,349 after the 11,448 loan');
  assert(/As it is: account balance \/ loan due ?(?:Rs ?|₹)4,099 \/ (?:Rs ?|₹)11,448/.test(t) && /repays the loan now: balance \/ loan still due ?(?:Rs ?|₹)0 \/ (?:Rs ?|₹)7,349/.test(t), 'two ways to read it: 4,099 / 11,448 or 0 / 7,349');
  assert(/exactly the loss/.test(t), 'says the shortfall is exactly the loss (started from nothing)');
  assert(/Partner investment/.test(t) && /# Capital investment/.test(t) && /1\) Sonam ?(?:Rs ?|₹)1,00,000/.test(t) && /for Rent \/ security deposit/.test(t), 'Partner investment page: capital per partner with what for');
  assert(/# Loan/.test(t) && /Took back \(repaid with cafe account\) ?(?:Rs ?|₹)3,094/.test(t) && /= Settled, no dues/.test(t) && /Took back \(repaid with cafe cash\) ?(?:Rs ?|₹)1,500/.test(t) && /= Dues ?(?:Rs ?|₹)11,448/.test(t), 'Loan: Rishabh settled, Dashrath 11,448 dues');
  await p.screenshot({ path:(process.env.S||'.')+'/monthstatement.png' });
  // PDF
  await E(p, `window.__pdf=null; deliverPdf=function(doc, f){ window.__pdf={ name:f, txt: doc.output(), b64: doc.output('datauristring') }; };`);
  await E(p, `openReportsSheet(true)`); await p.click('#rpStmt');
  await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  const ptxt = raw => (raw.match(/\((?:[^()\\]|\\.)*\)\s*Tj/g)||[]).map(x => x.replace(/\)\s*Tj$/,'').slice(1).replace(/\\([()\\])/g,'$1')).join(' ');
  const pdf = ptxt(await E(p, 'window.__pdf.txt'));
  if(process.env.S) fs.writeFileSync(process.env.S+'/monthstatement.pdf', Buffer.from((await E(p, 'window.__pdf.b64')).split(',')[1], 'base64'));
  assert(/Month statement/.test(pdf) && /Final summary/.test(pdf) && /7,349/.test(pdf) && /11,448/.test(pdf) && /4,099/.test(pdf), 'PDF has the statement with 7,349 / 11,448 / 4,099');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
