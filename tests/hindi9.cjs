// P9: Hindi mode reads in Hindi where staff work (forms, errors, placeholders, live orders, the sync line),
// dropdown values stay English, and English mode keeps its words (bilingual step labels, short offline line).
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function open(b, errs, lang){ const ctx = await b.newContext({ viewport:{width:375,height:740} });
  if(lang) await ctx.addInitScript(l => { try{ localStorage.setItem('app_lang_v1', l); }catch(e){} }, lang);
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForTimeout(1500); return p; }
const TICKETS = `(function(){ menuItems=[{id:'d1',name:'Masala Chai',category:'Tea',price:20,veg:'veg',active:true}]; saveMenu(); liveOrders=[]; saveLive();
  var it = [{menuId:'d1', name:'Masala Chai', qty:1, price:20}];
  createTicket({type:'take', cname:'Amit', items:it, amount:20});
  var d = createTicket({type:'delivery', cod:true, cname:'Ravi', phone:'9999999999', address:'Ward 3', charge:20, items:it, amount:40}); d.status='packed';
  renderAll(); openLiveOrders(false); return 1; })()`;
// Offline with 2 changes waiting; uploads are held off (no timer, flushing) so a retry cannot change the line while we read it.
const OFFLINE = `if(cloud.timer){ clearTimeout(cloud.timer); cloud.timer=null; } cloud.flushing=true; cloud.state='offline'; cloud.lastErr=null; cloud.dirty={p9a:1,p9b:1}; updateSaveIndicator(); document.getElementById('saveStatus').textContent`;
const BACK = `cloud.dirty={}; cloud.state='ok'; cloud.lastErr=null; cloud.flushing=false; updateSaveIndicator(); 1`;
(async () => {
  const b = await chromium.launch(), errs = [];
  let p = await open(b, errs, 'hi');
  // Expense form: the error says what to fix, in Hindi
  await E(p, `openForm('expense')`); await p.waitForTimeout(300);
  await p.click('#f_save'); await p.waitForTimeout(200);
  const fe = (await p.textContent('#f_err')).trim();
  assert(/[\u0900-\u097F]/.test(fe) && !/[A-Za-z]{3,}/.test(fe), 'expense error in Hindi: '+fe);
  await E(p, 'closeForm()');
  // Purchase bill: Hindi words, English values, Hindi example text
  await E(p, `openForm('purchase')`); await p.waitForTimeout(400);
  assert(/ख़रीद का बिल जोड़ें/.test(await p.textContent('#sheet h2')), 'purchase bill title in Hindi');
  const opt = await p.$$eval('select.bi[data-f="category"] option', a => a.slice(0,1).map(x => [x.value, x.textContent])[0]);
  assert(opt && opt[0]==='Dairy' && /डेयरी/.test(opt[1]), 'category option: value stays Dairy, text Hindi: '+JSON.stringify(opt));
  assert(/^जैसे /.test(await p.getAttribute('#b_vendor', 'placeholder') || ''), 'vendor example text in Hindi');
  await E(p, 'closeForm()');
  // Live orders: meta line, cash line, step button and paid state in Hindi only
  await E(p, TICKETS); await p.waitForTimeout(400);
  const live = (await p.textContent('#sheet')).replace(/\s+/g, ' ');
  assert(/ऑर्डर \d+ · \d{1,2}:\d{2} ·/.test(live), 'order meta in Hindi');
  assert(/डिलीवरी पर कैश ₹40/.test(live), 'cash on delivery in Hindi');
  assert(/डिलीवरी पर निकला/.test(live) && !/Out for delivery/.test(live), 'step button in Hindi only');
  assert(/पैसे बाकी/.test(live) && !/not paid/.test(live), 'not paid in Hindi');
  await E(p, 'closeForm()');
  // Sync line: a button, short Hindi offline line, the change is read out once
  const st = await p.$eval('#saveStatus', e => [e.getAttribute('role'), e.getAttribute('aria-live'), e.getAttribute('tabindex')]);
  assert(st[0]==='button' && st[1]===null && st[2]==='0', 'sync line is a button (no live region of its own): '+JSON.stringify(st));
  await p.waitForFunction(() => !window.__ev('cloud.flushing'), null, { timeout: 10000 }).catch(()=>{});
  await E(p, BACK); await p.waitForTimeout(150);
  await E(p, OFFLINE); await p.waitForTimeout(250);
  const off = (await p.textContent('#saveStatus')).trim();
  assert(off==='ऑफ़लाइन · 2 भेजना बाकी', 'offline line in Hindi: '+off);
  assert(/2 बदलाव सेव नहीं हुए — ऑफ़लाइन/.test(await p.textContent('#srStatus')), 'going offline is announced in Hindi');
  await E(p, BACK); await p.waitForTimeout(250);
  assert(/सब बदलाव सेव हो गए/.test(await p.textContent('#srStatus')), 'back to saved is announced');
  await p.context().close();
  // English: words unchanged, bilingual step label, short offline line, tap opens Backup for the owner
  p = await open(b, errs, 'en');
  await E(p, TICKETS); await p.waitForTimeout(400);
  assert(/Out for delivery · डिलीवरी पर निकला/.test(await p.textContent('#sheet')), 'English step label keeps English first');
  await E(p, 'closeForm()');
  await p.waitForFunction(() => !window.__ev('cloud.flushing'), null, { timeout: 10000 }).catch(()=>{});
  const offEn = await E(p, OFFLINE);
  assert(offEn==='Offline · 2 to upload', 'short English offline line: '+offEn);
  await E(p, BACK); await p.waitForTimeout(150);
  await p.click('#saveStatus'); await p.waitForTimeout(300);
  assert(/Backup & restore/.test(await p.textContent('#sheet h2')), 'owner tap opens Backup & restore');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
