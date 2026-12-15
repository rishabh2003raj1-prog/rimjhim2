// Customers screen: search box, "Reward due" at 10/20 visits, phone check in the customer form,
// remove-with-Undo, the "add phone first" choice, and the /c code field (paste and typing).
// Seeds data in memory only; never taps "Give app access", "New code" or "Remove access" (those write to the server).
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs'), path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const HTML = fs.readFileSync(process.env.HTML || path.join(__dirname, '..', 'public', 'index.html'), 'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function open(b, errs){ const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto(BASE + '/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1500); return p; }
(async () => {
  const b = await chromium.launch(); const errs = []; const p = await open(b, errs);
  await E(p, `(function(){ var T = fmtDate(new Date());
    customers=[{id:'c1',name:'Sharma ji',phone:'+91 98765-43210'},{id:'c2',name:'Gupta',phone:''},{id:'c3',name:'Neha Verma',phone:'9876500011'},{id:'c4',name:'Rohit Singh',phone:'9811122233'},{id:'c5',name:'Anita',phone:''}];
    sales=[]; var k=0;
    function add(name, n, mode, amt, start){ for(var i=0;i<n;i++) sales.push({id:'s'+(k++), date:addDays(T, -(start+i)), customer:name, amount:amt, gst:0, mode:mode}); }
    add('Sharma ji', 2, 'Credit', 150, 3); add('Neha Verma', 10, 'Cash', 120, 1); add('Rohit Singh', 9, 'UPI', 90, 30); add('Anita', 20, 'Cash', 60, 2); add('Gupta', 1, 'Credit', 999, 0);
    creditPayments=[]; custQ=''; renderAll(); showView('records'); switchRecordsSub('customers'); })()`);
  const row = (name) => E(p, `(function(){ var r = Array.prototype.filter.call(document.querySelectorAll('#cust_list [data-cust]'), function(x){ return x.textContent.indexOf(${JSON.stringify(name)}) >= 0; })[0]; return r ? r.textContent + (r.querySelector('.p7rew') ? ' [PILL]' : '') : ''; })()`);

  // Reward due at a multiple of 10 visits (it used to show "10 more visits" exactly when the reward was earned)
  assert(/\[PILL\]/.test(await row('Neha Verma')) && !/more visit/.test(await row('Neha Verma')), '10 visits: "Reward due" pill, no "more visits" line');
  assert(/\[PILL\]/.test(await row('Anita')), '20 visits: "Reward due" pill');
  assert(!/\[PILL\]/.test(await row('Rohit Singh')) && /1 more visit to a free reward/.test(await row('Rohit Singh')), '9 visits: no pill, "1 more visit to a free reward"');
  await E(p, `openCustomerDetail('c3')`); await p.waitForTimeout(300);
  assert(/Reward due/.test(await p.textContent('#sheet h2')) && /give it on their next bill/.test(await p.textContent('#sheet')), 'detail sheet: pill and "give it on their next bill"');
  await E(p, 'closeForm()'); await p.waitForTimeout(300);

  // Search: filters by name or phone, survives renderAll, hides the summary cards while searching
  await p.fill('#cust_q', 'neha');
  assert(await E(p, `document.querySelectorAll('#cust_list [data-cust]').length`) === 1, 'search "neha" leaves one row');
  assert(await E(p, `document.getElementById('cust_sum').style.display`) === 'none', 'summary cards hidden while searching');
  await E(p, 'renderAll()');
  assert(await p.inputValue('#cust_q') === 'neha' && await E(p, `document.querySelectorAll('#cust_list [data-cust]').length`) === 1, 'query and filter survive renderAll');
  await p.fill('#cust_q', '98111');
  assert(/Rohit Singh/.test(await p.textContent('#cust_list')) && await E(p, `document.querySelectorAll('#cust_list [data-cust]').length`) === 1, 'search by phone digits');
  await p.fill('#cust_q', 'Zoya');
  assert(/No customer matches/.test(await p.textContent('#cust_list')), 'no match: says so');
  await p.click('#cust_addq'); await p.waitForTimeout(300);
  assert(await p.inputValue('#cu_name') === 'Zoya', '"Add as new customer" prefills the name');
  await E(p, 'closeForm()'); await p.waitForTimeout(300); await p.fill('#cust_q', '');
  assert(await E(p, `document.querySelectorAll('#cust_list [data-cust]').length`) === 5, 'clearing the search shows everyone again');

  // Phone check in the customer form: inline on blur, Save stops on a bad number, a leading 0 is dropped
  await E(p, `openCustomerForm('c4')`); await p.waitForTimeout(300);
  await p.fill('#cu_phone', '98111'); await p.focus('#cu_notes');
  assert(/10 digits/.test(await p.textContent('#cu_pherr')) && await E(p, `document.activeElement.id`) === 'cu_notes', 'short phone: inline message on blur, focus not pulled back');
  await p.click('#cu_save'); await p.waitForTimeout(200);
  assert(await E(p, `custById('c4').phone`) === '9811122233' && await p.isVisible('#cu_save'), 'Save stops on a short phone');
  await p.fill('#cu_phone', '09811122233'); await E(p, `document.getElementById('cu_phone').dispatchEvent(new Event('change', { bubbles:true }))`);
  assert(await p.inputValue('#cu_phone') === '9811122233', '11 digits with a leading 0 become 10 digits');
  await p.fill('#cu_phone', ''); await p.click('#cu_save'); await p.waitForTimeout(300);
  assert(await E(p, `custById('c4').phone`) === '', 'an empty phone is still allowed');

  // Remove a customer: acts at once, Undo puts them back in the same place
  await E(p, `openCustomerForm('c4')`); await p.waitForTimeout(300); await p.click('#cu_delete'); await p.waitForTimeout(300);
  assert(!(await p.$('#dlgBg.on')) && !(await E(p, `!!custById('c4')`)), 'remove acts at once, no question');
  assert(/Customer removed/.test(await p.textContent('#rjToast')), 'toast offers Undo');
  await p.click('#rjToast button'); await p.waitForTimeout(300);
  assert(await E(p, `customers.map(function(c){ return c.id; }).join()`) === 'c1,c2,c3,c4,c5', 'Undo restores the customer in place');

  // No phone: a choice, not a dead end ("Not now" first, as cust.cjs expects)
  await E(p, `openCustomerDetail('c2')`); await p.waitForSelector('#ca_give'); await p.click('#ca_give');
  assert(/phone number first/.test(await p.textContent('#dlgMsg')) && await p.textContent('#dlgBtns .dlgno') === 'Not now' && await p.textContent('#dlgBtns .dlgyes') === 'Add phone number', 'no phone: "Not now" / "Add phone number"');
  await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(300);
  assert(await E(p, `document.activeElement && document.activeElement.id`) === 'cu_phone', '"Add phone number" opens the form at the phone field');
  await E(p, 'closeForm()');
  await p.screenshot({ path: (process.env.S||'.')+'/custfind.png' });

  // /c code field: a pasted WhatsApp message or "123 456" gives the 6 digits; typing keeps the first 6
  const c = await (await b.newContext({ viewport:{width:375,height:740} })).newPage(); c.on('pageerror', e => errs.push('/c: ' + e.message));
  await c.goto(BASE + '/c'); await c.waitForSelector('#login', { state:'visible' });
  const paste = (t) => c.evaluate((txt) => { const el = document.getElementById('cd'); el.value = ''; el.focus(); const dt = new DataTransfer(); dt.setData('text/plain', txt);
    if (el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles:true, cancelable:true }))) { el.value = txt; el.dispatchEvent(new InputEvent('input', { inputType:'insertFromPaste', bubbles:true })); } return el.value; }, t);
  assert(await paste('Open: https://cafe.example/c?p=9876543210\nPhone: 9876543210\nCode: 654321') === '654321', 'pasting the WhatsApp message gives the code');
  assert(await paste('123 456') === '123456', 'pasting "123 456" gives 123456');
  await c.fill('#cd', ''); await c.click('#cd'); await c.keyboard.type('123 4567');
  assert(await c.inputValue('#cd') === '123456', 'typing keeps digits only, 6 at most');
  assert(await c.getAttribute('#cd', 'maxlength') === null, 'no maxlength cutting a spaced code');
  console.log('ERRORS', JSON.stringify(errs)); assert(!errs.length, 'no page errors'); await b.close();
})();
