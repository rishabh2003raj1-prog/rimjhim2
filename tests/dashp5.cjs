// Dashboard and Calendar (P5): Chart.js loads only when the Dashboard is shown, empty ranges show text instead of empty charts,
// Insights show 3 lines with "Show all", the summary button turns quiet once sent, alerts are not listed twice,
// the Today card never shows raw markup, and steppers / day cells have spoken names.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const RAW = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8');
const HTML = RAW.replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function open(b, errs, id, pw, reqs){ const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); if (reqs) p.on('request', r => reqs.push(r.url()));
  await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if (id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForTimeout(1800); return p; }
// In-memory data only (nothing is saved): 20 days of sales, purchases and one expense a day.
const SEED = `(function(){ var t = fmtDate(new Date()); sales = []; purchases = []; expenses = [];
  for(var i=0;i<20;i++){ var d = addDays(t, -i);
    sales.push({ id:'p5s'+i, date:d, amount:1000+i*50, mode: i%3===0 ? 'UPI' : (i%3===1 ? 'Cash' : 'Credit'), item:'chai' });
    purchases.push({ id:'p5p'+i, date:d, item:'x', qty:1, rate:700, gst:0, category: i%2 ? 'Dairy' : 'Vegetables', vendor:'Shop', mode:'Cash' });
    expenses.push({ id:'p5e'+i, date:d, amount:150, category:'Gas' }); }
  renderAll(); })();`;
(async () => {
  const b = await chromium.launch(); const errs = [], reqs = [];
  assert(!/<script src="vendor\/chart\.umd\.js"><\/script>/.test(RAW), 'no blocking Chart.js <script> in the page head');
  const p = await open(b, errs, '', '1234', reqs);
  await E(p, `showView('dashboard'); ${SEED}`);
  await p.waitForFunction(() => typeof Chart !== 'undefined', null, { timeout:8000 }).catch(()=>{});
  await p.waitForTimeout(300);
  assert(await E(p, `typeof Chart!=='undefined' && chartLib==='ok'`), 'owner: Chart.js loaded in the background');
  assert(await E(p, `!!chartTrend && !!chartDow && !!chartMode && !!chartCat`), 'all four charts drawn');
  assert(await E(p, `Chart.defaults.font.size===11 && /Inter/.test(Chart.defaults.font.family)`), 'charts use the app font at 11px');
  assert(/Sales ₹/.test(await p.getAttribute('#chartTrend', 'aria-label')), 'trend canvas has a spoken summary: '+await p.getAttribute('#chartTrend', 'aria-label'));
  assert(/strongest day/.test(await p.textContent('#dowNote')), 'best weekday written under the Day-of-week chart');
  // Same range drawn again: the chart object is kept (no regrow on every save or sync)
  assert(await E(p, `var c = chartTrend; renderDashboard(); c===chartTrend`), 'redraw keeps the same chart object');
  // Insights: 3 lines, then "Show all N" opens the rest in place
  const vis = () => p.$$eval('#insightsList .insight', a => a.filter(x => getComputedStyle(x).display!=='none').length);
  const total = await p.$$eval('#insightsList .insight', a => a.length);
  assert(total > 3 && await vis()===3 && /Show all \d+/.test(await p.textContent('#ins_all')), 'Insights show 3 of '+total+' with Show all');
  await p.click('#ins_all'); await p.waitForTimeout(100);
  assert(await vis()===total && /Show fewer/.test(await p.textContent('#ins_all')), 'Show all lists every insight');
  // Empty range: text, not an empty grid
  await E(p, `customFrom='2031-01-05'; customTo='2031-01-05'; renderDashboard();`); await p.waitForTimeout(150);
  assert(await p.isVisible('#trendNone') && /No sales or spending on these days/.test(await p.textContent('#trendNone')) && !(await p.isVisible('#chartTrend')), 'empty range: trend says so in words');
  assert(await p.isVisible('#catNone') && !(await p.isVisible('#chartMode')) && await E(p, `chartTrend===null && chartCat===null && chartMode===null`), 'empty range: no category or payment chart drawn');
  await E(p, `customFrom=addDays(fmtDate(new Date()),-1); customTo=fmtDate(new Date()); renderDashboard();`); await p.waitForTimeout(150);
  assert(await p.$$eval('#trendNone .psrow', a => a.length)===2 && /Purchases \+ expenses/.test(await p.textContent('#trendNone')), '2-day range: two rows instead of a chart');
  await E(p, `customFrom=null; customTo=null; renderDashboard();`); await p.waitForTimeout(400);
  assert(await E(p, `!!chartTrend`), 'chart comes back when the range has data');
  // Today card: words and amounts, never raw markup
  assert(!/<span|<b/.test(await p.textContent('#todayBox')), 'Today card shows no raw markup');
  // Daily summary: main button until sent from this phone today, then quiet
  assert(/btn-big/.test(await p.getAttribute('#mg_sum', 'class')), 'summary button is the main action before sending');
  await E(p, `localStorage.setItem('summary_sent_v1', fmtDate(new Date())); renderAll();`); await p.waitForTimeout(150);
  assert(/Daily summary sent today/.test(await p.textContent('#mg_sum')) && /btn-additem/.test(await p.getAttribute('#mg_sum', 'class')), 'summary button turns quiet once sent');
  // Pattern alerts: listed in Needs attention, one pointer line in the management card
  await E(p, `patternAlerts = function(){ return [{ t:'Cash short ₹500 (test)', go:'cash' }, { t:'Paneer price up 18% (test)', go:'purchases' }]; }; renderAll();`); await p.waitForTimeout(150);
  assert(/Cash short ₹500 \(test\)/.test(await p.textContent('#attnBox')), 'alerts listed in Needs attention');
  const mg = await p.textContent('#mgmtBox');
  assert(/Watch out: 2 warnings/.test(mg) && !/Cash short ₹500 \(test\)/.test(mg), 'management card points to them instead of repeating them');
  await p.evaluate(() => window.scrollTo(0, 1500)); await p.click('#mgmtBox [data-attnjump]'); await p.waitForTimeout(900);
  const at = await p.$eval('#attnBox', e => e.getBoundingClientRect().top);
  assert(at >= 0 && at < 200, 'pointer scrolls to Needs attention: '+Math.round(at));
  // New cafe: a welcome with one next step instead of a big ₹0
  await E(p, `sales = []; renderAll();`); await p.waitForTimeout(150);
  assert(await p.$('#todayBox #hero_go') && /Welcome/.test(await p.textContent('#todayBox')), 'no sales yet: welcome card with a next step');
  // Calendar: real buttons with names; month arrows named
  await E(p, `${SEED} showView('calendar'); renderAll();`); await p.waitForTimeout(200);
  // (any day with entries: the first of the month may have none, depending on today's date)
  const cell = await p.$$eval('#calGrid .daycell[data-date]', es => { const c = es.find(e => /: /.test(e.getAttribute('aria-label')||'')) || es[0]; return c.tagName+' '+c.getAttribute('aria-label'); });
  assert(/^BUTTON .+: /.test(cell), 'day cells are buttons with a spoken summary: '+cell);
  assert(await p.getAttribute('#calPrev', 'aria-label')==='Previous month' && (await p.$$('#calLegend span')).length > 0, 'month arrows named; legend shown');
  // Day stepper (Attendance): named arrows, 44px
  await E(p, `showView('staff'); switchStaffSub('attendance'); attMode='day'; renderAttendView();`); await p.waitForTimeout(150);
  const st = await p.$eval('#attPrev', e => e.getAttribute('aria-label')+' '+Math.round(e.getBoundingClientRect().height));
  assert(st==='Previous day 44', 'day stepper arrow is named and 44px: '+st);
  // A billing login never downloads Chart.js
  const made = await p.evaluate(async () => (await fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'p5bill', outlet:'rimjhim', name:'P5 Bill', access:'billing', password:'secret123' }) })).status);
  if (made === 200) {
    // Waits past the 4s background prefetch that logins with a Dashboard get.
    const sreqs = []; const s = await open(b, errs, 'p5bill', 'secret123', sreqs); await s.waitForTimeout(5000);
    assert(!sreqs.some(u => /chart\.umd\.js/.test(u)) && await E(s, `typeof Chart==='undefined'`), 'billing login: no Chart.js download');
    await p.evaluate(async () => { await fetch('/api/users/p5bill', { method:'DELETE' }); });   // leave no test login behind
  } else console.log('   (skipped billing-login check: could not create the login, status '+made+')');
  console.log('ERRORS', JSON.stringify(errs)); assert(errs.length===0, 'no page errors'); await b.close();
})();
