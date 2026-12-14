// Staff pay in Records → Expenses: choose whose pay it is, note who took the cash from the counter,
// a manager can record a salary they paid (owner sees it and confirms), the server keeps others' pay locked.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
const Q = '?outlet=rimjhim';
async function data(p){ return (await call(p, 'GET', '/api/data'+Q)).json.items || {}; }
async function put(p, key, value){ const it = (await data(p))[key]; return call(p, 'PUT', '/api/data/'+key+Q, { value, baseRev: it ? it.rev : 0 }); }
async function open(b, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await p.waitForTimeout(2500); return p;
}
const errs = [];
// Wait until everything this phone changed is saved on the server (not a fixed pause: CI machines are slower).
const flushed = (p) => p.waitForFunction(() => window.__ev && window.__ev('!Object.keys(cloud.dirty).length && !cloud.flushing'), null, { timeout:30000 }).then(() => p.waitForTimeout(300));
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  const T = await E(O, 'fmtDate(new Date())');
  await put(O, 'staff_v1', [{id:'s1',name:'Ramu',role:'Cook',salary:15000,joinDate:'2026-01-01',status:'Active'},{id:'s2',name:'Sita',role:'Helper',salary:9000,joinDate:'2026-01-01',status:'Active'}]);
  await O.reload(); await O.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await O.waitForTimeout(2500);
  // Owner: staff category asks whose pay it is
  await E(O, `showView('records'); switchRecordsSub('expenses'); openForm('expense', null, '${T}');`);
  assert(await O.inputValue('#f_expcat')==='Staff Salary' && await O.isVisible('#f_staff'), 'new expense starts on Staff Salary (first in the list): "Paid to" shows without touching the category');
  // from someone's handover cash (Handover screen button)
  await E(O, `closeForm(); openForm('expense', null, '${T}', { paidBy:'Rishabh (cafe cash held)', mode:'Cash' })`);
  assert(await O.isVisible('#f_staff'), 'handover cash expense: "Paid to" shows too');
  await O.selectOption('#f_expcat', 'Rent');
  assert(!(await O.isVisible('#f_staff')), 'no staff picker for other categories');
  await O.selectOption('#f_paidby', 'Cafe cash');
  await O.selectOption('#f_expcat', 'Staff Salary');
  assert(await O.isVisible('#f_staff'), 'Staff Salary shows "Paid to"');
  await O.fill('#f_amount', '5000'); await O.click('#f_save'); await O.waitForTimeout(100);
  assert(/Choose whose salary/.test(await O.textContent('#f_err')), 'must choose the staff member');
  await O.selectOption('#f_staff', 's1');
  assert(await O.isVisible('#f_takenby'), 'Cafe cash: asks who took it from the counter');
  const takers = await O.$$eval('#f_takenby option', a => a.map(x => x.textContent));
  assert(takers.includes('Ramu') && takers.includes('Sita'), 'counter people listed: '+takers.join(','));
  await O.selectOption('#f_takenby', 'Sita');
  await O.click('#f_save'); await O.waitForTimeout(200);
  const ex = await E(O, `expenses.find(x=>x.category==='Staff Salary')`);
  assert(ex && ex.staffId==='s1' && ex.takenBy==='Sita' && /^Ramu - .* salary$/.test(ex.description) && !ex.mgrPaid, 'saved with staffId, who took the cash, description filled in: '+JSON.stringify(ex));
  assert(await E(O, `salaryFor(staff[0], '${ex.forMonth}').paid`)===5000, 'counts as Ramu’s salary paid');
  assert(await E(O, `cashMovement('${T}').outflow`)>=5000, 'comes out of the counter cash');
  await E(O, `setAppDate('${ex.forMonth}-15'); renderAll();`);
  const row = (await O.textContent('#expenseList')).replace(/\s+/g,' ');
  if(!/Ramu/.test(row)) console.log('LIST', row.slice(0,400));
  assert(/Staff Salary · Ramu/.test(row) && /cash taken from counter by Sita/.test(row), 'expense list shows whose pay and who took the cash');
  await E(O, `openForm('expense', expenses.find(x=>x.category==='Staff Salary'))`);
  assert(await O.inputValue('#f_staff')==='s1' && await O.inputValue('#f_takenby')==='Sita', 'edit keeps both');
  await O.selectOption('#f_paidby', 'Cafe UPI/bank');
  assert(await O.isVisible('#f_takenbywrap') && /Sent \(UPI \/ bank\) by/.test(await O.textContent('#f_takenbylbl')), 'UPI / bank: asks who sent it');
  await O.selectOption('#f_paidby', 'Rishabh (personal)');
  assert(!(await O.isVisible('#f_takenbywrap')), 'partner’s own money: the partner is the payer, no question');
  await O.selectOption('#f_paidby', 'Cafe cash'); await O.selectOption('#f_takenby', '');
  await O.click('#f_save'); await O.waitForTimeout(100);
  assert(/Choose who paid it \(who took the cash from the counter\)/.test(await O.textContent('#f_err')), 'staff pay: who paid is required');
  await E(O, 'closeForm()');
  // Salary tab forms ask who paid too
  await E(O, `openAdvanceForm ? openAdvanceForm(staff[0], '${T.slice(0,7)}') : null`).catch(()=>{});
  if(await O.$('#ad_hand')){
    await O.fill('#ad_amt', '500'); await O.selectOption('#ad_hand', ''); await O.click('#ad_go'); await O.waitForTimeout(100);
    assert(/Choose who paid it/.test(await O.textContent('#ad_err')), 'advance: who paid is required');
    await O.selectOption('#ad_by', 'Cafe UPI/bank'); await O.selectOption('#ad_hand', 'Rishabh'); await O.click('#ad_go'); await O.waitForTimeout(200);
    const adv = await E(O, `expenses.find(x=>x.advance)`);
    assert(adv && adv.staffId==='s1' && adv.takenBy==='Rishabh' && adv.paidBy==='Cafe UPI/bank', 'advance saved with who sent it: '+JSON.stringify(adv));
    await E(O, `expenses = expenses.filter(x=>!x.advance); saveExpense(); closeForm(); renderAll();`);
  } else assert(false, 'advance form has the who-paid field');
  await E(O, `setAppDate('${ex.forMonth}-15'); showView('records'); switchRecordsSub('expenses'); renderAll();`);
  assert(/Paid to: Ramu · Paid by: Sita/.test((await O.textContent('#expenseList')).replace(/\s+/g,' ')), 'expense list: Paid to / Paid by');
  await E(O, 'closeForm()');
  await flushed(O);

  // Manager: records a salary paid from counter cash
  await call(O, 'POST', '/api/users', { login:'mgr-1', outlet:'rimjhim', name:'Ravi', access:'manager', password:'secret123' });
  const M = await open(b, 'mgr-1', 'secret123');
  const mv = (await data(M)).expenses_v1.value;
  assert(mv.length===1 && mv[0].redacted && !mv[0].staffId, 'manager sees the owner’s salary entry hidden');
  await E(M, `showView('records'); switchRecordsSub('expenses'); renderAll();`);
  await M.click('#expenseList .entry'); await M.waitForTimeout(100);
  assert(/Only the owner can see/.test(await M.textContent('#sheet')) && !(await M.$('#f_save')), 'tapping it says only the owner can see it');
  await E(M, `closeForm(); openForm('expense', null, '${T}')`);
  await M.selectOption('#f_expcat', 'Staff Salary');
  assert(/owner sees this payment and confirms/.test(await M.textContent('#sheet')), 'manager is told the owner confirms');
  await M.selectOption('#f_staff', 's2'); await M.fill('#f_amount', '3000');
  assert(await M.inputValue('#f_takenby')==='Ravi' || (await M.$$eval('#f_takenby option', a => a.map(x=>x.textContent))).includes('Ravi'), 'manager’s own name offered as the one who took the cash');
  await M.selectOption('#f_takenby', 'Ravi');
  await M.click('#f_save'); await M.waitForTimeout(300); await flushed(M);
  let sv = (await data(O)).expenses_v1.value;
  const mp = sv.find(x => x.staffId==='s2');
  assert(mp && mp.amount===3000 && mp.mgrPaid && mp.by==='mgr-1' && mp.takenBy==='Ravi' && !mp.okBy, 'server keeps the manager’s salary entry, marked for the owner: '+JSON.stringify(mp));
  assert(sv.find(x => x.staffId==='s1').amount===5000, 'owner’s entry untouched');
  const mv2 = (await data(M)).expenses_v1.value;
  assert(mv2.find(x => x.id===mp.id && !x.redacted && x.amount===3000) && mv2.find(x => x.staffId===undefined && x.redacted), 'manager sees their own entry, not the owner’s');
  await E(M, `setAppDate('${mp.forMonth}-15'); renderAll();`); const ml = await M.textContent('#expenseList'); if(!/waiting/.test(ml)) console.log('MLIST', ml.slice(0,300));
  assert(/waiting for owner OK/.test(ml), 'manager sees "waiting for owner OK"');
  // Manager can't change the owner's entry or add pay with the owner's id
  const hack = mv2.map(x => x.redacted ? Object.assign({}, x, { redacted:false, amount:1, category:'Other' }) : x);
  await put(M, 'expenses_v1', hack);
  sv = (await data(O)).expenses_v1.value;
  assert(sv.filter(x => x.id===mv[0].id).length===1 && sv.find(x => x.id===mv[0].id).amount===5000, 'owner’s pay stays locked');
  // Manager fixes their own amount before it is confirmed
  await put(M, 'expenses_v1', (await data(M)).expenses_v1.value.map(x => x.id===mp.id ? Object.assign({}, x, { amount:3200, okBy:'me' }) : x));
  sv = (await data(O)).expenses_v1.value;
  assert(sv.find(x => x.id===mp.id).amount===3200 && !sv.find(x => x.id===mp.id).okBy, 'manager can correct it until confirmed, can’t confirm it');

  // Owner sees it and confirms
  await O.reload(); await O.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await O.waitForTimeout(3000);
  assert(await E(O, 'mgrPayPending().length')===1, 'owner: one payment to confirm');
  assert(/1 staff payment recorded by a manager to confirm \(₹3,200\)/.test(await E(O, 'JSON.stringify(attentionItems())')), 'shows under Needs attention');
  assert(await E(O, `salaryFor(staff[1], '${mp.forMonth}').paid`)===3200, 'counts as Sita’s salary paid already');
  await E(O, `salMonth='${T.slice(0,7)}'; showView('staff'); switchStaffSub('salary'); renderAll();`);
  const sal = (await O.textContent('#salaryView')).replace(/\s+/g,' ');
  assert(/recorded by managers/.test(sal) && /Sita · Staff Salary ₹3,200 · recorded by Ravi · cash taken from the counter by Ravi/.test(sal), 'Salary tab lists it: '+sal.slice(0,300));
  await O.click('[data-mpok]'); await O.waitForTimeout(300); await flushed(O);
  sv = (await data(O)).expenses_v1.value;
  assert(sv.find(x => x.id===mp.id).okBy, 'confirmed and saved');
  assert(await E(O, 'mgrPayPending().length')===0 && !(await O.$('[data-mpok]')), 'nothing left to confirm');
  // After the OK the manager can't change it
  await put(M, 'expenses_v1', (await data(M)).expenses_v1.value.map(x => x.id===mp.id ? Object.assign({}, x, { amount:9999 }) : x));
  assert((await data(O)).expenses_v1.value.find(x => x.id===mp.id).amount===3200, 'confirmed entry locked for the manager');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
