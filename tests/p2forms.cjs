// Entry forms: chips set the (kept) selects, the amount comes first with focus, saves show a toast, deletes ask with a
// clear verb and offer Undo, Counter settings use switches, and a counter login sees other people's sales read-only.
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
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForTimeout(2500); return p;
}
const errs = [];
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  const T = await E(O, 'fmtDate(new Date())');
  await put(O, 'staff_v1', [{id:'s1',name:'Ramu',role:'Cook',salary:15000,joinDate:'2026-01-01',status:'Active'}]);
  await put(O, 'sales_v1', [
    {id:'sa', date:T, customer:'Walk-in', desc:'tea', amount:500, gst:0, mode:'Cash'},
    {id:'sb', date:T, customer:'Walk-in', desc:'', amount:240, gst:0, mode:'Cash', order:{ no:7, time:'10:00', items:[{ qty:2, name:'Tea', price:120 }] }}]);
  await O.reload(); await O.waitForTimeout(2500);

  // Expense: amount first and focused; category, mode and people as chips over the kept selects
  await E(O, `showView('records'); openForm('expense', null, '${T}')`); await O.waitForTimeout(200);
  assert(await E(O, 'document.activeElement && document.activeElement.id') === 'f_amount', 'new expense: the amount box has focus');
  assert(await E(O, `document.getElementById('sheet').scrollTop`) === 0, 'new expense opens at the top');
  assert(await O.isVisible('#sheet .p2grid button[data-v="Electricity"]'), 'expense categories show as chips');
  await O.click('#sheet .p2grid button[data-v="Electricity"]');
  assert(await O.inputValue('#f_expcat') === 'Electricity' && !(await O.isVisible('#f_staff')), 'a category chip sets the select and hides "Paid to"');
  await O.click('#sheet .p2pay button[data-v="UPI"]');
  assert(await O.inputValue('#f_mode') === 'UPI' && await O.inputValue('#f_paidby') === 'Cafe UPI/bank', 'mode chip sets the mode (and the payer follows, as before)');
  await O.selectOption('#f_paidby', 'Cafe cash');
  assert(await O.inputValue('#f_mode') === 'Cash' && await O.getAttribute('#sheet .p2pay button[data-v="Cash"]', 'aria-checked') === 'true', 'payer change moves the mode and its chip');
  await O.click('#f_save'); await O.waitForTimeout(100);
  assert(/greater than 0/.test(await O.textContent('#f_err')) && await O.getAttribute('#f_amount', 'aria-invalid') === 'true', 'no amount: the error points at the amount box');
  await O.fill('#f_amount', '800'); await O.click('#f_save'); await O.waitForTimeout(200);
  const toast = await O.textContent('#rjToast');
  assert(/Expense saved/.test(toast) && /₹800/.test(toast) && /Electricity/.test(toast), 'save shows a toast with amount and category: '+toast);
  await E(O, `openForm('expense', null, '${T}')`);
  assert(await O.inputValue('#f_expcat') === 'Electricity' && await O.inputValue('#f_paidby') === 'Cafe cash', 'the next new expense starts on the last category and cafe payer used on this phone');
  await E(O, `closeForm(); openForm('expense', null, '${T}', { category:'Bank charges', paidBy:'Cafe UPI/bank', mode:'Bank Transfer' })`);
  assert(await O.inputValue('#f_expcat') === 'Bank charges' && await O.inputValue('#f_mode') === 'Bank Transfer', 'a prefill still wins over the remembered choice');
  await E(O, 'closeForm()');

  // Sale: the Udhaar chip keeps the value Credit; Delete is out of the pinned bar, asks Keep | Delete sale, then offers Undo
  await E(O, `openForm('sale', null, '${T}')`);
  await O.click('#sheet .p2pay button[data-v="Credit"]');
  assert(await O.inputValue('#f_mode') === 'Credit' && /Udhaar/.test(await O.textContent('#sheet .p2pay button[data-v="Credit"]')), 'sale: the Udhaar chip saves as Credit');
  await E(O, `closeForm(); openForm('sale', sales.find(function(s){ return s.id==='sa'; }))`);
  assert(!(await O.$('#sheet .sheetbtns #f_delete')) && await O.isVisible('#f_delete'), 'Delete sits in its own row, not in the Cancel | Save bar');
  await O.click('#f_delete'); await O.waitForTimeout(150);
  assert(/Keep/.test(await O.textContent('#dlgBtns .dlgno')) && /Delete sale/.test(await O.textContent('#dlgBtns .dlgyes')) && !!(await O.$('#dlgBtns .dlgyes.dlgdanger')), 'delete question: Keep | Delete sale (red)');
  await O.click('#dlgBtns .dlgyes'); await O.waitForTimeout(200);
  assert(await E(O, `sales.some(function(s){ return s.id==='sa'; })`) === false, 'sale deleted');
  await O.click('#rjToast button'); await O.waitForTimeout(200);
  assert(await E(O, `sales.some(function(s){ return s.id==='sa'; })`) === true, 'Undo puts the sale back');

  // Counter settings: each extra business is a switch over its kept select
  await E(O, `showView('counter'); openUpiSettings()`);
  await O.click('#sheet [data-p2sw="up_park"]');
  assert(await O.inputValue('#up_park') === 'on' && await O.getAttribute('#sheet [data-p2sw="up_park"]', 'aria-checked') === 'true', 'the Parking switch turns the select on');
  await O.click('#sheet .p2cards button[data-v="off"]');
  assert(await O.inputValue('#up_waiter') === 'off', 'self service card sets the waiter select');
  await O.click('#up_save'); await O.waitForTimeout(200);
  assert(await E(O, 'settings.parkingOn === true && settings.waiterService === false') === true, 'Save reads the switch and the cards');
  await E(O, `settings.parkingOn = false; settings.waiterService = true; saveSettings(); closeForm(); renderAll();`);
  await O.waitForTimeout(2500);

  // Counter login (sales: own recent entries only): someone else's sale opens read-only, and Today's bills hide Cancel bill
  assert((await call(O, 'POST', '/api/users', { login:'cnt-1', outlet:'rimjhim', name:'Kiran', access:'billing', password:'secret123' })).status===200, 'created a billing login');
  const B = await open(b, 'cnt-1', 'secret123');
  await E(B, `openForm('sale', sales.find(function(s){ return s.id==='sa'; }))`);
  assert(!!(await B.$('#sheet .p2lock')) && !(await B.$('#f_save')) && !(await B.$('#f_delete')) && await E(B, `document.getElementById('f_amount').readOnly`) === true, 'someone else\'s sale: read-only with a lock note, Close only');
  await E(B, `closeForm(); openCounterBills('${T}')`);
  assert((await B.$$('#sheet [data-void]')).length === 0 && (await B.$$('#sheet .entry')).length >= 1, 'Today\'s bills: no Cancel bill on a bill made by someone else');
  await E(B, `closeForm(); openForm('sale', null, '${T}')`);
  await B.fill('#f_amount', '90'); await B.click('#f_save'); await B.waitForTimeout(3500);
  const mine = await E(B, `JSON.stringify(sales.filter(function(s){ return s.amount===90; }).map(function(s){ return { by:s.by, can:canChangeRec(SALES_KEY, s) }; }))`);
  assert(/"can":true/.test(mine), 'the login\'s own new sale stays editable: '+mine);

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await b.close();
})();
