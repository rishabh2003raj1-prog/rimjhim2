// Counted twice in what the cafe owes: a partner's 12,490 bill still "owed" while a loan entry made from it exists,
// and a 2,900 expense settled as their loan with two loan entries. Dues show 15,390 too much. The statement flags the
// partner's rows that don't add up, the Partners card fixes it (bill marked "their loan" / extra entry removed).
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
    sales=[{id:'s1',date:'2026-09-05',amount:20000,mode:'UPI'}];
    purchases=[{id:'p1',date:'2026-09-02',vendor:'Disposables shop',item:'Plates',qty:1,unit:'lot',rate:12490,gst:0,mode:'Cash',paidBy:'Asha (personal)',category:'Packaging'},
               {id:'p2',date:'2026-09-01',vendor:'Steel shop',item:'Katori',qty:1,unit:'lot',rate:320,gst:0,mode:'Cash',paidBy:'Asha (personal)',category:'Kitchen tools & equipment'}];
    bills=[{id:'p2',settled:true,settleMode:'capital',settledOn:'2026-09-30'}];
    expenses=[{id:'e1',date:'2026-09-02',category:'Gas Cylinder',description:'1 cylinder large',amount:2900,mode:'Cash',paidBy:'Asha (personal)',settled:true,settleMode:'invest',settledOn:'2026-09-30'},
              {id:'e2',date:'2026-09-02',category:'Rent',description:'Rent - September 2026',amount:30000,mode:'UPI',paidBy:'Asha (personal)'}];
    investments=[{id:'l1',date:'2026-09-02',partner:'Asha',invType:'Loan',purpose:'Working capital',amount:12490,mode:'Cash',via:'direct',viaBill:true,fromOwed:'p1',notes:'Paid Disposables shop from own pocket'},
                 {id:'l2',date:'2026-09-02',partner:'Asha',invType:'Loan',purpose:'Working capital',amount:2900,mode:'Cash',via:'direct',viaBill:true,fromOwed:'exp:e1',notes:'Paid Gas Cylinder from own pocket'},
                 {id:'l3',date:'2026-09-30',partner:'Asha',invType:'Loan',purpose:'Working capital',amount:2900,mode:'Cash',via:'direct',viaBill:true,notes:'Paid Gas Cylinder from own pocket'},
                 {id:'c1',date:'2026-09-01',partner:'Asha',invType:'Investment',purpose:'Equipment / furniture',amount:320,mode:'Cash',via:'direct',viaBill:true,fromOwed:'p2',notes:'Paid Steel shop from own pocket'}];
    cashDays=[]; cashMoves=[]; loans=[]; payroll=[]; staff=[]; monthCloses=[]; transfers=[];
    saveSales(); savePurch(); saveBills(); saveExpense(); saveInvest(); saveCashDays(); saveCashMoves(); saveLoans(); savePayroll(); saveStaff(); renderAll();`);
  // Right: 12,490 + 2,900 + 30,000 = 45,390 (the 320 is her investment). Shown: 15,390 more.
  assert(await E(p, `partnerDueAt('Asha','9999-12-31')`) === 60780, 'before: Asha shows 60,780 owed (45,390 + 15,390 counted twice)');
  const pr = JSON.parse(await E(p, `JSON.stringify(billLoanProblems())`));
  assert(pr.length === 2 && pr.find(x => x.amount===12490).how === 'owed' && pr.find(x => x.amount===2900).how === 'invest', 'found: 12,490 loan entry while the bill shows as owed; a second 2,900 entry for one bill');
  const BD = JSON.parse(await E(p, `JSON.stringify(partnerDueBreakdown('Asha'))`));
  assert(BD.total === 60780 && BD.rows.filter(r => r.flag).length === 2 && BD.rows.some(r => /Disposables shop — paid from own money, not settled/.test(r.what)), 'breakdown: every entry behind 60,780, both extra loan entries (12,490 and 2,900) flagged');
  const MS = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-09-01','2026-09-30'))`));
  const A = MS.partners.find(x => x.name==='Asha');
  assert(A.gap === 15390 && A.end === 60780 && A.paid === 45710 && A.cap === 320, 'statement: Asha’s rows don’t add up by 15,390 (0 + 45,710 − 320 = 45,390, but dues say 60,780)');
  assert(MS.bridge.rows.some(r => /Partner dues not from this month's entries/.test(r.label) && r.amt === -15390) && MS.bridge.other === 0, 'bridge: “Partner dues not from this month’s entries” −15,390, nothing left as Other: '+JSON.stringify(MS.bridge.rows));
  assert(MS.checks.some(c => /Asha: ₹15,390 counted twice in what the cafe owes — .*Disposables shop.*12,490 \(has a loan entry but still shows as owed\).*2,900 \(two entries for one bill\)/.test(c.t)), 'check explains both');
  await E(p, `reportState.preset='pick'; reportState.pk={y:2026,m:'2026-09',w:null}; openReportsSheet(true);`);
  await p.click('#rpStmtView'); await p.waitForTimeout(400);
  assert(/\+ Not from this month's entries - CHECK/.test(await txt(p, '#sheet')), 'partner block shows the 15,390 as “Not from this month’s entries - CHECK”');
  await E(p, `closeForm(); showView('records'); switchRecordsSub('partners'); renderAll();`); await p.waitForTimeout(300);
  const t = await txt(p, '#blfix_card');
  assert(/Counted twice in what the cafe owes/.test(t) && /Asha · Disposables shop/.test(t) && /bill still shows as owed — will be marked “their loan”/.test(t) && /a second entry for the same bill — will be removed/.test(t), 'Partners shows the “Counted twice” card');
  assert(/What makes up what the cafe owes Asha · ₹60,780/.test(await txt(p, '#partnersView')), 'partner card shows “What makes up what the cafe owes Asha · ₹60,780”');
  await p.screenshot({ path:(process.env.S||'.')+'/billloans.png' });
  await p.click('#blfix_go'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(300);
  assert(await E(p, `partnerDueAt('Asha','9999-12-31')`) === 45390, 'after the fix: Asha owed 45,390 (each bill once)');
  assert(await E(p, `billLoanProblems().length`) === 0 && !(await p.$('#blfix_card')), 'nothing left to fix; card gone');
  assert(await E(p, `getBill('p1').settled && getBill('p1').settleMode==='invest' && investments.filter(function(v){ return v.amount===2900; }).length===1`), '12,490 bill now “her loan”; one 2,900 entry left');
  const M2 = JSON.parse(await E(p, `JSON.stringify(monthStatement('2026-09-01','2026-09-30'))`));
  assert(M2.partners.find(x => x.name==='Asha').gap === 0, 'statement rows add up after the fix');
  // A settled bill whose own entry lost its link, plus a duplicate on another date: keep (re-link) one, remove one
  await E(p, `expenses.push({id:'e3',date:'2026-09-21',category:'Maintenance',description:'AC repair',amount:2000,mode:'Cash',paidBy:'Asha (personal)',settled:true,settleMode:'invest',settledOn:'2026-09-30'});
    investments.push({id:'l4',date:'2026-09-21',partner:'Asha',invType:'Loan',purpose:'Working capital',amount:2000,mode:'Cash',via:'direct',viaBill:true,notes:'AC repair, edited note'});
    investments.push({id:'l5',date:'2026-09-30',partner:'Asha',invType:'Loan',purpose:'Working capital',amount:2000,mode:'Cash',via:'direct',viaBill:true,notes:'AC repair again'});
    saveExpense(); saveInvest(); renderAll();`);
  const before = await E(p, `partnerDueAt('Asha','9999-12-31')`);
  const pl2 = JSON.parse(await E(p, `JSON.stringify(billLoanProblems())`));
  assert(before === 49390 && pl2.filter(x => x.how==='link').length === 1 && pl2.filter(x => x.how!=='link' && x.item).length === 1, 'one entry is re-linked to its bill, the other is the double (dues 49,390 = 47,390 + 2,000 extra): '+before+' '+JSON.stringify(pl2));
  await E(p, 'renderAll()'); await p.waitForTimeout(200);
  await p.click('#blfix_go'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(300);
  assert(await E(p, `partnerDueAt('Asha','9999-12-31')`) === 47390 && await E(p, `investments.filter(function(v){ return v.amount===2000; }).length`) === 1 && await E(p, `billLoanProblems().length`) === 0, 'after the fix: one AC repair loan kept and linked, the extra removed (47,390)');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
