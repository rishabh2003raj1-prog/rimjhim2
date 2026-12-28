// Bills settled "as their loan" must have a loan entry: the Loans tab finds ones that don't (old data), adds them in
// one tap (never twice), and deleting such a loan entry puts the bill back to "owed".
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
  await E(p, `PARTNERS=['Rishabh','Dashrath']; savePartners(); investments=[]; loans=[]; purchases=[]; bills=[]; owedAllMonths=true;
    expenses=[{id:'r1',date:'2026-08-01',category:'Rent',description:'Rent - August 2026',amount:30000,mode:'Cash',paidBy:'Rishabh (personal)'},
              {id:'s1',date:'2026-08-31',category:'Staff Salary',description:'Ravi - August 2026 salary',amount:1000,mode:'UPI',paidBy:'Dashrath (personal)'},
              {id:'m1',date:'2026-08-29',category:'Maintenance',description:'Fridge repair',amount:500,mode:'UPI',paidBy:'Rishabh (personal)'}];
    saveExpense(); saveInvest(); saveLoans(); saveBills(); openOwedSheet();`);
  for (const id of ['r1','s1','m1']) { await p.click('[data-settle="exp:'+id+'"]'); await p.selectOption('#rp_mode','invest'); await p.click('#rp_go'); await p.waitForTimeout(150); }
  assert(await E(p, 'investments.length') === 3, 'three bills settled as loans: three loan entries');
  // Old data: two loan entries lost, bills still marked "counted as their loan"
  await E(p, `investments = investments.filter(function(v){ return v.fromOwed==='exp:m1'; }); saveInvest(); closeForm();
    showView('records'); switchRecordsSub('loans'); lnMonth='2026-08'; renderAll();`); await p.waitForTimeout(200);
  let t = (await p.textContent('#view-records')).replace(/\s+/g,' ');
  assert(/Bills counted as a partner’s loan/.test(t) && /2 bills \(₹31,000\)/.test(t) && /Rent - August 2026/.test(t), 'Loans tab: 2 bills (₹31,000) counted as loan with no loan entry');
  await p.click('#ow_fix'); await p.waitForTimeout(200);
  assert(await E(p, 'investments.length') === 3 && await E(p, `partnerMoney('Rishabh').outstanding`) === 30500 && await E(p, `partnerMoney('Dashrath').outstanding`) === 1000, 'added: Rishabh owed 30,500, Dashrath 1,000');
  t = (await p.textContent('#view-records')).replace(/\s+/g,' ');
  assert(!/Bills counted as a partner’s loan/.test(t) && /Loan taken · Rishabh/.test(t) && /₹30,000/.test(t), 'card gone; the rent loan is in August loan entries');
  assert(await E(p, 'fixMissingOwedEntries()') === 0 && await E(p, 'investments.length') === 3, 'running it again adds nothing (no duplicates)');
  // Deleting a loan entry made by settling puts its bill back to owed
  await E(p, `openForm('investment', investments.find(function(v){ return v.fromOwed==='exp:s1'; }), '2026-08-31')`); await p.waitForTimeout(150);
  await p.click('#f_delete').catch(async()=>{ await E(p, `document.querySelector('[id$="delete"]').click()`); });
  await p.waitForTimeout(150); await p.click('#dlgBtns .dlgyes').catch(()=>{}); await p.waitForTimeout(200);
  assert(await E(p, `!investments.some(function(v){ return v.fromOwed==='exp:s1'; }) && !expenses.find(function(x){ return x.id==='s1'; }).settled && pendingReimbursements().some(function(g){ return g.id==='exp:s1'; })`), 'deleting that loan entry: the salary bill is owed again (not "counted as loan" with no loan)');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
