// Month close: one exact profit / loss per month (investments and loans kept out), a checklist of what is unfinished,
// close / reopen (owner only), profit share per partner, and all outlets together for the month.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const txt = async (p, s) => ((await p.textContent(s)) || '').replace(/\s+/g, ' ');
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  const M = await E(p, `mcShift(fmtDate(new Date()).slice(0,7), -1)`), D = M + '-05', D2 = M + '-06';
  const CUR = await E(p, `fmtDate(new Date()).slice(0,7)`);
  await E(p, `PARTNERS=['Rishabh','Amit']; savePartners(); delete settings.partnerShares; saveSettings();
    sales=[{id:'s1',date:'${D}',amount:10000,mode:'Cash'}]; cashDays=[]; saveCashDays(); monthCloses=[]; saveMonthCloses(); corrections=[]; saveCorrections();
    purchases=[{id:'p1',date:'${D}',vendor:'Kirana',item:'Milk',qty:10,unit:'L',rate:300,gst:0,mode:'Cash',paidBy:'Cafe cash',category:'Dairy'},
               {id:'p2',date:'${D2}',vendor:'Carpenter',item:'Tables',qty:1,unit:'pc',rate:5000,gst:0,mode:'Cash',paidBy:'Cafe cash',category:'Furniture & assets'}];
    expenses=[{id:'e1',date:'${D}',category:'Gas',amount:1500,mode:'Cash',paidBy:'Amit (personal)'},{id:'e2',date:'${D2}',category:'',amount:500,mode:'Cash',paidBy:'Cafe cash'}];
    investments=[{id:'i1',date:'${D}',partner:'Rishabh',invType:'Investment',purpose:'Other capital',amount:60000,mode:'Cash'},
                 {id:'i2',date:'${D}',partner:'Amit',invType:'Investment',purpose:'Other capital',amount:40000,mode:'Cash'},
                 {id:'i3',date:'${D}',partner:'Amit',invType:'Loan',purpose:'Working capital',amount:25000,mode:'Cash'}];
    payroll=[]; staff=[]; cashMoves=[]; loans=[];
    savePurch(); saveSales(); saveExpense(); saveInvest(); savePayroll(); saveStaff(); saveCashMoves(); saveLoans(); p2Mem('rp_manual_v1', {}); renderAll();`);
  // Exact profit: 10,000 − 3,000 − 2,000 = 5,000; the ₹5,000 tables are setup, left out; capital and loan never count.
  await E(p, `openMonthClose('${M}')`);
  let t = await txt(p, '#sheet');
  assert(/Month close/.test(t) && /Not closed yet/.test(t), 'month close opens on the month, not closed yet');
  assert(await p.textContent('#mc_net') === '₹5,000' && /PROFIT/.test(t), 'profit ₹5,000 (sales 10,000 − purchases 3,000 − expenses 2,000): '+await p.textContent('#mc_net'));
  assert(/Left out \(setup \/ unticked\) ?₹5,000/.test(t), 'setup tables ₹5,000 left out');
  assert(!/60,000|25,000|1,25,000/.test(t.split('Profit share')[0]), 'capital and loan not in the profit / loss');
  // Checklist
  assert(/₹1,500 of bills were paid from a partner’s own money and are not settled/.test(t), 'checklist: unsettled partner bill');
  assert(/1 expense\(s\) have no category/.test(t), 'checklist: expense without category');
  assert(/1 day\(s\) with sales have no cash count/.test(t), 'checklist: day without cash count');
  // Profit share by capital 60 / 40 (the loan does not count)
  assert(/Rishabh · 60% ?\+?₹3,000/.test(t) && /Amit · 40% ?\+?₹2,000/.test(t), 'profit share by capital: Rishabh 60% ₹3,000, Amit 40% ₹2,000');
  await p.screenshot({ path:(process.env.S||'.')+'/monthclose.png' });
  // This month can't be closed yet
  await E(p, `openMonthClose('${CUR}')`);
  assert(await p.isDisabled('#mc_close') && /not over yet/.test(await txt(p, '#sheet')), 'current month: Close disabled, "not over yet"');
  // Set profit shares 70 / 30 (must add to 100)
  await E(p, `openMonthClose('${M}')`); await p.click('#mc_shares');
  await p.fill('[data-psh="0"]', '70'); await p.fill('[data-psh="1"]', '20'); await p.click('#psh_save');
  assert(/add up to 90%/.test(await txt(p, '#psh_err')), 'shares not adding to 100 refused');
  await p.fill('[data-psh="1"]', '30'); await p.click('#psh_save'); await p.waitForTimeout(100);
  t = await txt(p, '#sheet');
  assert(/Shares you set/.test(t) && /Rishabh · 70% ?\+?₹3,500/.test(t) && /Amit · 30% ?\+?₹1,500/.test(t), 'set shares used: 70% ₹3,500, 30% ₹1,500');
  // Close
  await p.click('#mc_close'); await p.waitForTimeout(100);
  assert(/Close .* with a profit of ₹5,000\? 3 item\(s\) above are still unfinished/.test(await txt(p, '#dlgMsg')), 'confirm says the profit and how many items are unfinished: '+await txt(p, '#dlgMsg'));
  await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150);
  t = await txt(p, '#sheet');
  assert(/🔒 closed/.test(t) && await p.textContent('#mc_net') === '₹5,000' && !(await p.$('#mc_close')), 'month closed with ₹5,000 profit');
  assert(/Who paid the costs/.test(t) && /Amit’s own money ?₹1,500/.test(t), 'closed month keeps who paid (Amit own money ₹1,500)');
  assert(/Closed months/.test(t) && await p.$(`[data-mcgo="${M}"]`), 'closed months list');
  const snap = JSON.parse(await E(p, `JSON.stringify(monthClosed('${M}'))`));
  assert(snap.net === 5000 && snap.leftTotal === 5000 && snap.shares.length === 2 && snap.shares[0].pct === 70, 'snapshot saved: net, left out, shares');
  // A change after closing: the closed figure stays, the difference is shown
  await E(p, `sales.push({id:'s2',date:'${D2}',amount:2000,mode:'Cash'}); saveSales(); openMonthClose('${M}');`);
  t = await txt(p, '#sheet');
  assert(await p.textContent('#mc_net') === '₹5,000' && /Records changed after closing/.test(t) && /profit ₹7,000 \(\+₹2,000\)/.test(t), 'later sale: closed ₹5,000 kept, live ₹7,000 (+₹2,000) shown');
  // Saved on the server
  await p.waitForFunction(() => window.__ev(`!cloud.dirty['monthclose_v1'] && cloud.base['monthclose_v1']!==undefined`), null, { timeout:20000 }).catch(()=>{});
  assert(await E(p, `JSON.parse(cloud.base['monthclose_v1']||'[]').length`) === 1, 'month close saved on the server');
  // All outlets together: this outlet (closed) + a second outlet (live, from the server)
  await E(p, `window.__o2 = { items: {
      sales_v1:{ value:[{id:'x1',date:'${D}',amount:20000,mode:'Cash'}] },
      purchases_v1:{ value:[{id:'x2',date:'${D}',vendor:'V',item:'Rice',qty:1,unit:'kg',rate:12000,gst:0,mode:'Cash'}] },
      expenses_v1:{ value:[{id:'x3',date:'${D}',category:'Gas',amount:2000,mode:'Cash'}] },
      investments_v1:{ value:[{id:'x4',date:'${D}',partner:'Amit',invType:'Investment',purpose:'Other capital',amount:10000}] },
      settings_v1:{ value:{} }, partners_v1:{ value:['Amit'] } } };
    outletList=[{id:OUTLET.id,name:'Cafe'},{id:'o2',name:'Dhaba'}]; canSwitchStores=function(){ return true; };
    var api0 = api; api = function(m, u){ if(/outlet=o2/.test(u)) return Promise.resolve({ ok:true, data: window.__o2 }); return api0.apply(null, arguments); };
    openMonthClose('${M}');`);
  await p.click('#mc_all'); await p.waitForFunction(() => !!document.getElementById('mc_allnet'), null, { timeout:10000 }).catch(()=>{});
  t = await txt(p, '#sheet');
  assert(/Cafe 🔒/.test(t) && /Dhaba live/.test(t), 'each outlet listed: closed / live');
  assert(await p.textContent('#mc_allnet') === '₹11,000', 'all outlets: ₹5,000 + ₹6,000 = ₹11,000: '+await p.textContent('#mc_allnet').catch(()=>''));
  assert(await p.textContent('[data-pshare="Amit"]') === '+₹7,500' && await p.textContent('[data-pshare="Rishabh"]') === '+₹3,500', 'partner shares across outlets: Amit 1,500 + 6,000 = 7,500; Rishabh 3,500');
  await p.screenshot({ path:(process.env.S||'.')+'/alloutlets.png' });
  // Reopen
  await E(p, `openMonthClose('${M}')`); await p.click('#mc_reopen'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150);
  assert(!(await E(p, `!!monthClosed('${M}')`)) && await p.$('#mc_close'), 'reopened: snapshot removed, Close is back');
  // Reports and More lead here
  await E(p, `openReportsSheet()`); assert(await p.$('#rpMonthClose'), 'Reports has Month close');
  await E(p, `openMoreSheet()`); assert(/Month close & profit share/.test(await txt(p, '#sheet')), 'More has Month close');
  // A partner (view only) sees it but can't close, reopen or set shares
  await E(p, `closeForm(); cloud.who = Object.assign({}, cloud.who, { role:'store', access:'partner', name:'Amit', login:'amit', perms:{'*':'r'} }); openMonthClose('${M}');`);
  assert(!(await p.$('#mc_close')) && !(await p.$('#mc_shares')) && /PROFIT/.test(await txt(p, '#sheet')), 'partner: sees the month, no Close / shares buttons');
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'owner', access:undefined, perms:undefined }); closeForm();`);
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
