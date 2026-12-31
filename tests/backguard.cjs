// Android Back / back swipe / Esc take one step at a time (P1A: DLG-1, DLG-2, DLG-6, OPS-13, NAV-2):
// a typed form asks before it is thrown away, a question closes first, screens step back to the start screen,
// and the address keeps the screen across a reload.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
let fails = 0;
function assert(c, m){ if(!c) fails++; console.log((c?'ok: ':'FAIL: ')+m); }
// The owner reaches Calendar and Kitchen through More (P1B's bar); staff logins still have them on the bar.
async function tapTab(p, v){
  if (await p.isVisible(`nav.tabs button[data-v="${v}"]`).catch(() => false)) { await p.click(`nav.tabs button[data-v="${v}"]`); return; }
  await p.click('#navMore'); await p.waitForTimeout(300);
  await p.click(`#sheet [data-morev="${v}"]`); await p.waitForTimeout(150);
}
(async () => {
  const b = await chromium.launch(); const errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message));
  // SLOW=6: run as on a slow machine (CPU 6× slower) to check nothing depends on fixed pauses.
  if (process.env.SLOW) await (await p.context().newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate:+process.env.SLOW });
  await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  async function signIn(){ await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1800); }
  await p.goto('http://127.0.0.1:8787/'); await signIn();
  const st = () => E(p, `({ rj: !!(history.state && history.state.rj), sheet: document.getElementById('sheetBg').classList.contains('on'), dlg: document.getElementById('dlgBg').classList.contains('on'), view: document.querySelector('.view.active').id })`);
  await E(p, `showView('dashboard')`);
  const len0 = await p.evaluate(() => history.length);

  // A typed expense: Back asks first, Keep editing keeps it, Discard closes it
  await E(p, 'openAddChooser()'); await p.waitForTimeout(250);
  await p.click('.chooseopt[data-t="expense"]'); await p.waitForTimeout(250);
  assert(await p.getAttribute('#sheet', 'role') === 'dialog' && await p.getAttribute('#sheet', 'aria-modal') === 'true', 'the sheet is a modal dialog for screen readers');
  await p.fill('#f_amount', '480');
  let s = await st();
  assert(s.rj && s.sheet && await p.evaluate(() => history.length) === len0 + 1, 'an open sheet adds one history entry');
  await p.goBack(); await p.waitForTimeout(400);
  s = await st();
  assert(await p.$('#app') && s.sheet && s.dlg && /Discard what you typed/.test(await p.textContent('#dlgMsg')), 'Back with a typed form stays in the app and asks first');
  assert(await p.textContent('#dlgBtns .dlgno') === 'Keep editing' && await p.$('#dlgBtns .dlgyes.dlgdanger'), 'Keep editing is the safe choice, Discard is red');
  assert(await E(p, `document.activeElement === document.querySelector('#dlgBtns .dlgno')`), 'focus moves to the safe choice');
  await p.click('#dlgBtns .dlgno'); await p.waitForTimeout(250);
  s = await st();
  assert(s.sheet && !s.dlg && await p.inputValue('#f_amount') === '480', 'Keep editing keeps the form and the amount');
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  assert((await st()).dlg, 'Esc on a typed form asks too');
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  s = await st();
  assert(s.sheet && !s.dlg, 'Esc on the question closes only the question');
  await p.goBack(); await p.waitForTimeout(400);
  await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(500);
  s = await st();
  assert(!s.sheet && !s.dlg && !s.rj, 'Discard closes the form; on the start screen the extra history entry is gone');

  // A clean form closes at once on Back
  await E(p, 'openAddChooser()'); await p.waitForTimeout(250);
  await p.goBack(); await p.waitForTimeout(400);
  s = await st();
  assert(!s.sheet && !s.dlg && s.view === 'view-dashboard', 'Back closes a sheet with nothing typed');

  // Screens: Back from a tab returns to the start screen, not out of the app
  await tapTab(p, 'calendar'); await p.waitForTimeout(250);
  assert((await st()).rj, 'away from the start screen there is somewhere to go back to');
  await p.goBack(); await p.waitForTimeout(400);
  s = await st();
  assert(s.view === 'view-dashboard' && !s.rj && await p.$('#app'), 'Back from Calendar goes to the Dashboard');

  // Kitchen sub-screen steps back to Kitchen home (Kitchen tab, then a big tile)
  await tapTab(p, 'kitchen'); await p.waitForTimeout(250);
  const kv = await E(p, `(function(){ var b = document.querySelector('#kitchenView [data-kv]'); return b ? b.getAttribute('data-kv') : ''; })()`);
  if (kv) {
    await p.click('#kitchenView [data-kv="'+kv+'"]'); await p.waitForTimeout(250);
    await p.goBack(); await p.waitForTimeout(400);
    assert(await E(p, `kView`) === 'home' && (await st()).view === 'view-kitchen', 'Back from a Kitchen sub-screen goes to Kitchen home');
    await p.click('#kitchenView [data-kv="'+kv+'"]'); await p.waitForTimeout(250);
    await tapTab(p, 'kitchen'); await p.waitForTimeout(250);
    assert(await E(p, `kView`) === 'home', 'tapping Kitchen again (tab or More tile) goes to Kitchen home');
  }
  await E(p, `showView('dashboard')`); await p.waitForTimeout(250);

  // The same question twice (double tap / second Enter) shows once
  await E(p, `askConfirm('Clear this order?', function(){}); askConfirm('Clear this order?', function(){});`); await p.waitForTimeout(150);
  assert(await E(p, `__dlgQueue.length`) === 0, 'a repeated question is not queued again');
  await p.click('#dlgBtns .dlgno'); await p.waitForTimeout(200);
  assert(!(await st()).dlg, 'no second copy pops up after answering');

  // The address keeps the screen across a reload
  await E(p, `showView('records'); switchRecordsSub('purchases');`); await p.waitForTimeout(200);
  assert(await p.evaluate(() => location.hash) === '#/records/purchases', 'the address shows Records > Purchases');
  await p.reload(); await p.waitForTimeout(400);
  if (await p.isVisible('#loginBg.on')) await signIn();
  // Wait for the app to finish opening (slow machines take longer) instead of a fixed pause.
  await p.waitForFunction(() => { try { return window.__ev(`(document.querySelector('.view.active')||{}).id==='view-records' && recSub==='purchases'`); } catch(e){ return false; } }, null, { timeout:15000 }).catch(()=>{});
  assert((await st()).view === 'view-records' && await E(p, `recSub`) === 'purchases', 'after a reload the same screen opens again');

  assert(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close();
  console.log(fails ? fails+' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
