// Saved forms (review fixes F1, F2): a form open when the day locks is closed and kept as a draft, never left
// under the sign-in screen; after signing in again the "Continue where you left off?" card offers it with
// Continue / Discard / Not now, and Back, Esc and Enter all mean Not now (the draft is kept).
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
// The Android app's Back script, read from the app source when it is there.
let BACK_JS = null;
try {
  const j = fs.readFileSync(path.join(__dirname, '..', 'android', 'src', 'com', 'rimjhim', 'cafe', 'MainActivity.java'), 'utf8');
  const m = /BACK_JS =\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+);/.exec(j);
  if (m) BACK_JS = (m[1].match(/"((?:[^"\\]|\\.)*)"/g) || []).map(s => s.slice(1, -1)).join('');
} catch (e) {}

(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:375,height:740} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  const signIn = async () => { await p.fill('#loginPin','1234'); await p.click('#loginGo'); };
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await signIn(); await p.waitForTimeout(1500);
  await E(p, `draftDrop()`);

  // ---- the day locks while a typed expense is open ----
  await E(p, `openForm("expense")`); await p.waitForTimeout(300);
  await p.click('#f_amount'); await p.keyboard.type('250');
  assert(await E(p, `sheetDirty()`), 'a typed expense counts as unsaved');
  const url0 = p.url();
  await E(p, `lockApp()`); await p.waitForSelector('#loginBg.on'); await p.waitForTimeout(300);
  assert(!(await E(p, `ovIsOn("sheetBg")`)), 'the form is not left open under the sign-in screen');
  const kept = await E(p, `JSON.parse(localStorage.getItem(draftKey())||"null")`);
  assert(kept && kept.kind==='expense' && kept.vals && kept.vals.f_amount==='250', 'what was typed is kept as a draft');
  if (BACK_JS) assert((await p.evaluate(BACK_JS))===0, 'Android Back at the sign-in screen has nothing hidden to act on');
  else console.log('note: android source not found, Android Back checks skipped');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  assert(await E(p, `ovIsOn("loginBg")`) && p.url()===url0, 'Esc at the sign-in screen changes nothing');

  // ---- signed in again: the card ----
  await signIn(); await p.waitForFunction(() => window.__ev && window.__ev('ovIsOn("dlgBg")'), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(300);
  const card = await E(p, `({ card: ovIsOn("dlgBg") && document.getElementById("dlgMsg").classList.contains("dlgcard"),
    btns: Array.prototype.map.call(document.querySelectorAll("#dlgBtns button"), function(x){ return x.textContent+"|"+x.className; }),
    focus: (document.activeElement||{}).textContent })`);
  assert(card.card, 'the draft is offered after signing in again');
  assert(JSON.stringify(card.btns)===JSON.stringify(['Continue|dlgyes','Discard|dlgyes dlgdanger','Not now|dlgno']), 'buttons: Continue, Discard (red), Not now: '+JSON.stringify(card.btns));
  assert(card.focus==='Not now', 'focus starts on Not now');
  await p.keyboard.press('Enter'); await p.waitForTimeout(250);
  assert(!(await E(p, `ovIsOn("dlgBg") || ovIsOn("sheetBg")`)) && !!(await E(p, `localStorage.getItem(draftKey())`)), 'Enter = Not now: the card closes, the draft is kept');
  await E(p, `draftOffer()`); await p.waitForTimeout(250);
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  assert(!(await E(p, `ovIsOn("dlgBg") || ovIsOn("sheetBg")`)) && !!(await E(p, `localStorage.getItem(draftKey())`)), 'Esc = Not now');
  if (BACK_JS) {
    await E(p, `draftOffer()`); await p.waitForTimeout(250);
    assert((await p.evaluate(BACK_JS))===1, 'Android Back on the card is handled');
    await p.waitForTimeout(250);
    assert(!(await E(p, `ovIsOn("dlgBg") || ovIsOn("sheetBg")`)) && !!(await E(p, `localStorage.getItem(draftKey())`)), 'Android Back = Not now: no form opens, the draft is kept');
  }
  await E(p, `draftOffer()`); await p.waitForTimeout(250);
  await p.click('#dlgBtns button.dlgdanger'); await p.waitForTimeout(250);
  assert(!(await E(p, `localStorage.getItem(draftKey())`)) && !(await E(p, `ovIsOn("sheetBg")`)), 'Discard removes the draft');

  // ---- Continue brings the typed amount back ----
  await E(p, `localStorage.setItem(draftKey(), JSON.stringify({ kind:"expense", h2:"Add expense", at:Date.now(), vals:{ f_amount:"90" } })); draftOffer();`); await p.waitForTimeout(250);
  await p.click('#dlgBtns button:first-child'); await p.waitForTimeout(400);
  assert(await E(p, `ovIsOn("sheetBg") && document.getElementById("f_amount").value==="90"`), 'Continue reopens the expense with the amount');
  assert(!(await E(p, `localStorage.getItem(draftKey())`)), 'the draft is used up once restored');
  console.log('ERRORS', JSON.stringify(errs)); assert(!errs.length, 'no page errors'); await b.close();
})();
