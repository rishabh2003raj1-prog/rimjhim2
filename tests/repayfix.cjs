// Paid back more than lent: a partner's bills (2,310 + 434) left owed, a 350 expense settled as "repaid by bank",
// and the payback entered as loan repayments (2,745 + 349) with no loans → dues −350 and 350 off the bank twice.
// The app flags it (Partners / Loans card, statement checks, partner page), the fix makes the covered bills the
// partner's loan so the loan repayments pay them, and the forms warn before it happens again.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const txt = async (p, s) => ((await p.textContent(s)) || '').replace(/\s+/g, ' ');
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  await E(p, `PARTNERS=['Asha','Bhanu']; savePartners();
    sales=[{id:'s1',date:'2026-07-20',amount:8000,mode:'UPI'}];
    purchases=[{id:'p1',date:'2026-07-19',vendor:'Plastic shop',item:'Cups',qty:1,unit:'pc',rate:2310,gst:0,mode:'Cash',paidBy:'Asha (personal)',category:'Packaging'},
               {id:'p2',date:'2026-07-19',vendor:'Online',item:'Milk',qty:1,unit:'pc',rate:434,gst:0,mode:'UPI',paidBy:'Asha (personal)',category:'Dairy'}];
    bills=[];
    expenses=[{id:'e1',date:'2026-07-18',category:'Bank charges',description:'Soundbox & QR',amount:350,mode:'UPI',paidBy:'Asha (personal)',settled:true,settleMode:'bank',settledOn:'2026-07-18'}];
    investments=[{id:'r1',date:'2026-07-31',partner:'Asha',invType:'Loan repayment',purpose:'Working capital',amount:2745,mode:'UPI',via:'bank',notes:'July loan clear'},
                 {id:'r2',date:'2026-07-31',partner:'Asha',invType:'Loan repayment',purpose:'Working capital',amount:349,mode:'UPI',via:'bank'}];
    cashDays=[]; cashMoves=[]; loans=[]; payroll=[]; staff=[]; monthCloses=[]; transfers=[];
    saveSales(); savePurch(); saveExpense(); saveBills(); saveInvest(); saveCashDays(); saveCashMoves(); saveLoans(); savePayroll(); saveStaff(); renderAll();`);
  const bank0 = await E(p, `bankBalanceAt('2026-08-01')`);
  assert(await E(p, `partnerDueAt('Asha','9999-12-31')`) === -350 && bank0 === 4556, 'before: Asha dues −350; account 8,000 − 350 − 3,094 = 4,556 (350 paid back twice)');
  const pl = JSON.parse(await E(p, `JSON.stringify(partnerRepayFixPlan('Asha'))`));
  assert(pl.over === 3094 && pl.due === -350 && pl.left === 0 && pl.steps.length === 3 && pl.steps.map(x => x.how).join() === 'owed,owed,bank', 'plan: repayments 3,094 over loans; make the 2 owed bills and the bank-repaid 350 her loan');
  // Flagged on the statement and the partner page
  const ck = JSON.parse(await E(p, `JSON.stringify(stmtChecks('2026-07-01','2026-07-31'))`)).map(c => c.t).join(' | ');
  assert(/Asha: loan repayments are ₹3,094 more than Asha’s loans and the cafe has paid back ₹350 more than Asha paid/.test(ck), 'statement check names it');
  await E(p, `reportState.preset='pick'; reportState.pk={y:2026,m:'2026-07',w:null}; openReportsSheet(true);`);
  await p.click('#rpStmtView'); await p.waitForTimeout(400);
  assert(/= Paid back (?:Rs\. ?|₹)350 too much - CHECK/.test(await txt(p, '#sheet')), 'partner page: “Paid back ₹350 too much - CHECK” instead of “Dues −350”');
  await E(p, 'closeForm()');
  // The repay form warns before settling another bill by bank
  await E(p, `purchases.push({id:'p3',date:'2026-07-25',vendor:'Shop',item:'Sugar',qty:1,unit:'kg',rate:100,gst:0,mode:'Cash',paidBy:'Asha (personal)',category:'Grocery'}); savePurch(); openSettleSheet('p3');`);
  await p.waitForSelector('#rp_mode'); await p.selectOption('#rp_mode', 'bank'); await p.dispatchEvent('#rp_mode', 'change');
  assert(/Careful: ₹3,094 already paid back to Asha as loan repayments is more than their loans/.test(await txt(p, '#rp_hint')), 'repay form warns: already paid back as loan repayments');
  await E(p, `closeForm(); purchases = purchases.filter(function(x){ return x.id!=='p3'; }); savePurch();`);
  // Partners screen card + fix
  await E(p, `closeForm(); showView('records'); switchRecordsSub('partners'); renderAll();`); await p.waitForTimeout(300);
  let t = await txt(p, '#rpfix_card');
  assert(/Paid back more than lent/.test(t) && /Asha: loan repayments are ₹3,094 more/.test(t) && /paid back ₹350 more than Asha paid/.test(t), 'Partners shows the “Paid back more than lent” card');
  await p.screenshot({ path:(process.env.S||'.')+'/repayfix.png' });
  await p.click('[data-rpfix="Asha"]'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(300);
  assert(await E(p, `partnerDueAt('Asha','9999-12-31')`) === 0 && await E(p, `partnerMoney('Asha').outstanding`) === 0, 'after the fix: Asha dues 0, loan 0');
  assert(await E(p, `bankBalanceAt('2026-08-01')`) === 4906, 'account back to 8,000 − 3,094 = 4,906 (paid back once)');
  assert(await E(p, `pendingReimbursements().filter(function(g){ return g.partner==='Asha'; }).length`) === 0 && !(await p.$('#rpfix_card')), 'no bills left showing as owed; card gone');
  const MS = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-07-01','2026-07-31'))`));
  const A = MS.partners.find(x => x.name==='Asha');
  assert(A.end === 0 && A.repaid === 3094, 'statement: Asha took back 3,094, nothing due');
  // Deleting a loan that a repayment relies on warns
  await E(p, `var L = investments.find(function(v){ return invKind(v)==='loan' && v.amount===2310; }); openForm('investment', L);`); await p.waitForTimeout(200);
  await p.click('#f_delete'); await p.waitForTimeout(150);
  assert(/loan repayments would then be more than their loans/.test(await txt(p, '#dlgMsg')), 'deleting a loan the repayments rely on warns first');
  await p.click('#dlgBtns .dlgno'); await E(p, 'closeForm()');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
