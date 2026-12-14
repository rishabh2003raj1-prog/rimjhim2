// Profit counts staff pay earned but not yet paid, so the Calendar month, Dashboard and Survival check agree;
// paying it later (for that month) moves it from "due" to expenses without changing the profit.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, deviceScaleFactor:2 })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  // Last month: sales 1,00,000; goods 30,000; rent 20,000 paid; two staff 15,000 + 10,000 = 25,000 earned, only 2,000 paid
  const M = await E(p, `(function(){ var d = new Date(); return fmtDate(new Date(d.getFullYear(), d.getMonth()-1, 1)).slice(0,7); })()`);
  await E(p, `(function(){ var M = '${M}', D = function(n){ return M+'-'+String(n).padStart(2,'0'); };
    settings.cafeOpened = '2026-01-01'; settings.unusedLeaveRule = 'none';
    sales = [{id:'s1',date:D(10),customer:'W',amount:100000,gst:0,mode:'Cash'}];
    purchases = [{id:'p1',date:D(5),item:'Grocery',category:'Grocery',qty:1,unit:'lot',rate:30000,gst:0,paidBy:'Cafe cash',mode:'Cash'}];
    expenses = [{id:'e1',date:D(3),category:'Rent',description:'Rent - '+monthLabel(M),amount:20000,mode:'Cash',forMonth:M},
                {id:'e2',date:D(15),category:'Staff Salary',description:'Ravi - '+monthLabel(M)+' salary advance',amount:2000,mode:'Cash',staffId:'r1',forMonth:M,advance:true}];
    staff = [{id:'r1',name:'Ravi',role:'Cook',salary:15000,status:'Active',joinDate:'2026-01-01'},{id:'s2',name:'Sonu',role:'Waiter',salary:10000,status:'Active',joinDate:'2026-01-01'}];
    attendance = []; payroll = []; cashMoves = []; parking = [];
    saveSales(); savePurch(); saveExpense(); saveStaff(); saveAttend(); saveSettings(); renderAll(); })()`);
  const r = JSON.parse(await E(p, `(function(){ var M = '${M}', sv = survivalFor(M); return JSON.stringify({ due: salaryDueInMonth(M), planned: plannedStaffCost(M), gap: sv.gap, staff: sv.staff }); })()`));
  assert(r.planned===25000 && r.due===23000, 'salaries earned ₹25,000, paid ₹2,000 → ₹23,000 due: '+JSON.stringify(r));
  // Calendar month at a glance
  await E(p, `openCalendarOn('${M}-15');`); await p.waitForTimeout(200);
  const cal = (await p.textContent('#calMonth')).replace(/\s+/g,' ');
  console.log('   '+cal.slice(0,260));
  assert(/Expenses \(paid\)\s*›?\s*₹22,000/.test(cal) && /salaries earned, not paid yet\s*›?\s*₹23,000/.test(cal) && /Profit\s*\+?₹25,000/.test(cal), 'calendar: expenses paid ₹22,000 + salaries due ₹23,000 → profit ₹25,000 (1,00,000 − 30,000 − 22,000 − 23,000)');
  assert(r.gap===25000, 'survival check shows the same ₹25,000 left after essentials');
  await p.screenshot({ path: process.env.S+'/salarydue_cal.png' });
  // Dashboard "last month"
  await E(p, `customFrom = '${M}-01'; customTo = '${M}-'+String(daysInMonthOf('${M}')).padStart(2,'0'); showView('dashboard'); renderAll();`); await p.waitForTimeout(300);
  const kn = await p.textContent('#kpiNet'), ke = await p.textContent('#kpiExp'), kp = await p.textContent('#kpiExpPct');
  assert(/25,000/.test(kn) && /45,000/.test(ke) && /23,000 salaries due/.test(kp), 'dashboard: expenses ₹45,000 incl. ₹23,000 salaries due, net ₹25,000: '+[kn,ke,kp].join(' | '));
  // Pay the rest in this month, marked for last month: profit stays the same, nothing counted twice
  await E(p, `expenses.push({id:'e3',date:fmtDate(new Date()),category:'Staff Salary',description:'Ravi - '+monthLabel('${M}')+' salary',amount:13000,mode:'Cash',staffId:'r1',forMonth:'${M}'},{id:'e4',date:fmtDate(new Date()),category:'Staff Salary',description:'Sonu - '+monthLabel('${M}')+' salary',amount:10000,mode:'Cash',staffId:'s2',forMonth:'${M}'}); saveExpense(); openCalendarOn('${M}-15');`); await p.waitForTimeout(200);
  const cal2 = (await p.textContent('#calMonth')).replace(/\s+/g,' ');
  assert(/Expenses \(paid\)\s*›?\s*₹45,000/.test(cal2) && !/not paid yet/.test(cal2) && /Profit\s*\+?₹25,000/.test(cal2) && await E(p, `salaryDueInMonth('${M}')`)===0, 'after paying: expenses ₹45,000, no salaries due, profit still ₹25,000');
  // A week of the current month carries a week of this month's salary cost
  const wk = await E(p, `(function(){ var T = fmtDate(new Date()), M = T.slice(0,7), due = salaryDueInMonth(M), days = datesBetween(M+'-01', T).slice(0, 7); return JSON.stringify([due, salaryDueFor(days), r2(due*days.length/daysInMonthOf(M))]); })()`);
  const w = JSON.parse(wk); assert(w[1]===w[2] && w[0]>0, 'part of a month: its share of the month\'s salaries (spread by days): '+wk);
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
