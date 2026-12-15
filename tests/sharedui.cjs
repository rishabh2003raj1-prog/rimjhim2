// Shared UI pieces: the non-blocking toast (with Undo), red "danger" confirms, and field errors that point at the field.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message));
  await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1500);

  // Toast: role=status, never blocks taps, sits above the bottom nav and clear of the + button, Undo runs once
  await E(p, `showView('dashboard'); window.__undone = 0; rjToast('Expense saved', { sub:'₹500 · Electricity', undo:function(){ window.__undone++; } })`);
  await p.waitForTimeout(300);
  const t = await p.evaluate(() => { const el = document.getElementById('rjToast'); const r = el.getBoundingClientRect(); const n = document.querySelector('nav.tabs').getBoundingClientRect();
    const f = document.getElementById('fabAdd'); const fr = f.getBoundingClientRect();
    return { role: el.getAttribute('role'), live: el.getAttribute('aria-live'), on: el.classList.contains('on'), text: el.textContent, pe: getComputedStyle(el).pointerEvents,
      bottom: r.bottom, navTop: n.top, right: r.right, fabLeft: getComputedStyle(f).display === 'none' ? 9999 : fr.left, isDialog: !!el.closest('#dlgBg'), err: el.classList.contains('err') }; });
  assert(t.role === 'status' && t.live === 'polite' && t.on, 'toast is shown as a polite status message');
  assert(/Expense saved/.test(t.text) && /₹500/.test(t.text), 'toast shows the message and the amount');
  assert(t.pe === 'none' && !t.isDialog && !t.err, 'toast does not catch taps and is not a dialog or an error');
  assert(t.bottom <= t.navTop && t.right <= t.fabLeft, 'toast sits above the bottom nav and clear of the + button');
  await p.click('#rjToast button'); await p.waitForTimeout(250);
  assert(await E(p, 'window.__undone') === 1 && !(await p.evaluate(() => document.getElementById('rjToast').classList.contains('on'))), 'Undo runs once and hides the toast');

  // Danger confirm: same order and classes as before, red yes button with a real verb
  await E(p, `window.__yes = 0; askConfirm('Delete this expense?', function(){ window.__yes++; }, { yes:'Delete', danger:true })`);
  await p.waitForTimeout(150);
  const d = await p.evaluate(() => [...document.querySelectorAll('#dlgBtns button')].map(x => [x.textContent, x.className]));
  assert(d.length === 2 && d[0][1] === 'dlgno' && /dlgyes/.test(d[1][1]) && /dlgdanger/.test(d[1][1]) && d[1][0] === 'Delete', 'danger confirm: Cancel then a red "Delete"');
  await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150);
  assert(await E(p, 'window.__yes') === 1, 'danger confirm runs the action');
  await E(p, `askConfirm('Go on?', function(){})`); await p.waitForTimeout(150);
  const d2 = await p.evaluate(() => [...document.querySelectorAll('#dlgBtns button')].map(x => [x.textContent, x.className]));
  assert(d2[0][0] === 'Cancel' && d2[1][0] === 'Yes, continue' && d2[1][1] === 'dlgyes', 'plain confirm unchanged');
  await p.click('#dlgBtns .dlgno'); await p.waitForTimeout(150);

  // Field error: under the field, marked for screen readers, cleared once fixed
  await E(p, `openForm('expense', null, fmtDate(new Date())); showFieldErr('f_err', 'Enter an amount greater than 0.', 'f_amount')`);
  await p.waitForTimeout(200);
  const f = await p.evaluate(() => { const a = document.getElementById('f_amount'), e = document.getElementById('f_err');
    return { inv: a.getAttribute('aria-invalid'), by: a.getAttribute('aria-describedby'), next: a.closest('.field').nextElementSibling === e, shown: getComputedStyle(e).display !== 'none' }; });
  assert(f.inv === 'true' && f.by === 'f_err' && f.next && f.shown, 'error shows right under the amount and is linked to it');
  await p.fill('#f_amount', '250'); await p.waitForTimeout(100);
  const f2 = await p.evaluate(() => ({ inv: document.getElementById('f_amount').getAttribute('aria-invalid'), shown: getComputedStyle(document.getElementById('f_err')).display !== 'none' }));
  assert(f2.inv === null && !f2.shown, 'error clears as soon as the amount is fixed');
  await E(p, 'closeForm()');

  assert(await E(p, 'payKey("UPI")+payKey("Credit")+payKey("udhaar")+payKey("Cash")') === 'upicreditcreditcash' && await E(p, 'PAY_UI.upi.c') === '#3B5BA9', 'one colour map for payment modes');
  assert(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close();
})();
