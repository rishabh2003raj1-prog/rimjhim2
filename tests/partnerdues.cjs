// Between partners: one partner invests (or lends to the cafe) on another's behalf — it counts as the other partner's
// capital, and that partner owes the one who paid. Plus "partner owes partner" and "paid back" entries; none of it
// touches cafe cash, bank or profit.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  const T = await E(p, 'fmtDate(new Date())');
  await E(p, `PARTNERS=['Rishabh','Amit','Dashrath']; savePartners(); investments=[]; partnerDues=[]; sales=[]; purchases=[]; expenses=[]; cashMoves=[];
    saveInvest(); savePartnerDues(); showView('records'); switchRecordsSub('partners'); recPeriod='month'; renderAll();`);
  const bank0 = await E(p, 'JSON.stringify(bankMovements())');
  // Rishabh pays ₹50,000 capital on Amit's behalf
  await p.click('[data-pinv="Amit"]'); await p.waitForTimeout(150);
  assert(await p.isVisible('#f_fund') && await p.inputValue('#f_fund') === '', '"Whose money was it?" shown, default the partner\'s own');
  await p.fill('#f_amount', '50000'); await p.selectOption('#f_fund', 'Rishabh');
  assert(/Amit owes Rishabh ₹50,000/.test(await p.textContent('#f_fundnote')), 'note says Amit owes Rishabh ₹50,000');
  await p.click('#f_save'); await p.waitForTimeout(200);
  let v = await E(p, `JSON.stringify(investments.map(function(x){ return [x.partner, x.fundedBy, x.amount]; }))`);
  assert(v === '[["Amit","Rishabh",50000]]', 'saved as Amit\'s capital, paid by Rishabh: '+v);
  assert(await E(p, `partnerMoney('Amit').capital`) === 50000 && await E(p, `partnerMoney('Rishabh').capital`) === 0, 'capital counts for Amit, not Rishabh');
  assert(await E(p, 'JSON.stringify(partnerBalances())') === '[{"from":"Amit","to":"Rishabh","amount":50000}]', 'Amit owes Rishabh ₹50,000');
  let t = (await p.textContent('#partnersView')).replace(/\s+/g,' ');
  assert(/Between partners/.test(t) && /Amit owes Rishabh ?₹50,000/.test(t), 'Between partners card shows it');
  assert(/Owes Rishabh · between partners ?₹50,000/.test(t) && /Amit owes Rishabh · between partners ?₹50,000/.test(t), 'both partner cards show it');
  // Withdrawal: no "whose money" choice
  await p.click('[data-pinv="Amit"]'); await p.waitForTimeout(100); await p.selectOption('#f_invtype', 'Withdrawal');
  assert(!(await p.isVisible('#f_fund')), 'withdrawal: no on-behalf choice'); await E(p, 'closeForm()');
  // Personal owe entry: Dashrath owes Amit ₹10,000
  await p.click('#p2p_owe'); await p.waitForTimeout(100);
  await p.selectOption('#pd_from', 'Dashrath'); await p.selectOption('#pd_to', 'Amit'); await p.fill('#pd_amt', '10000'); await p.click('#pd_s'); await p.waitForTimeout(150);
  // Same partner both sides refused
  await p.click('#p2p_owe'); await p.selectOption('#pd_from', 'Amit'); await p.selectOption('#pd_to', 'Amit'); await p.fill('#pd_amt', '5'); await p.click('#pd_s');
  assert(/two different partners/.test(await p.textContent('#pd_err')), 'same partner on both sides refused'); await E(p, 'closeForm()');
  // Settle part: Amit pays Rishabh ₹20,000 via the Settle button (prefilled)
  await p.click('[data-p2pset="0"]'); await p.waitForTimeout(100);
  assert(await p.inputValue('#pd_from') === 'Amit' && await p.inputValue('#pd_to') === 'Rishabh' && await p.inputValue('#pd_amt') === '50000', 'Settle prefills who, to whom and the full amount');
  await p.fill('#pd_amt', '20000'); await p.click('#pd_s'); await p.waitForTimeout(150);
  v = await E(p, 'JSON.stringify(partnerBalances())');
  assert(v === '[{"from":"Amit","to":"Rishabh","amount":30000},{"from":"Dashrath","to":"Amit","amount":10000}]', 'after paying ₹20,000: Amit owes Rishabh ₹30,000; Dashrath owes Amit ₹10,000: '+v);
  await E(p, `document.getElementById('p2p_card').scrollIntoView({block:'start'})`); await p.screenshot({ path:(process.env.S||'.')+'/partnerdues.png' });
  // Opposite direction nets off
  await E(p, `partnerDues.push({id:'x9',date:'${T}',kind:'owe',from:'Rishabh',to:'Amit',amount:30000}); savePartnerDues(); renderAll();`);
  assert(!/Amit owes Rishabh|Rishabh owes Amit/.test((await p.textContent('#p2p_card')).replace(/\s+/g,' ').split('History')[0]), 'equal debts both ways cancel out');
  // Not cafe money
  assert(await E(p, 'JSON.stringify(bankMovements())') !== undefined && await E(p, `allTimeProfit()`) === 0, 'cafe profit untouched');
  // History row opens for edit / delete
  await p.click('#p2p_card details summary'); await p.click('[data-p2pedit="x9"]'); await p.waitForTimeout(100);
  await p.click('#pd_del'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150);
  assert(!(await E(p, `partnerDues.some(function(d){ return d.id==='x9'; })`)), 'entry deleted from history');
  // A partner with dues can't be removed; turning the investment back to "own money" clears the debt
  await E(p, `deletePartner('Dashrath')`); await p.waitForTimeout(100);
  assert(await E(p, `PARTNERS.indexOf('Dashrath')>=0`), 'partner with between-partner entries is kept'); await p.click('#dlgBtns button').catch(()=>{});
  await E(p, `investments[0].fundedBy=''; delete investments[0].fundedBy; saveInvest(); renderAll();`);
  assert(await E(p, `partnerBalances().some(function(b){ return b.from==='Rishabh' && b.to==='Amit' && b.amount===20000; })`), 'without the on-behalf entry the ₹20,000 paid back now shows Rishabh owing Amit');
  // Partner statement PDF: the between-partner net and each partner's entries
  await E(p, `investments[0].fundedBy='Rishabh'; saveInvest(); window.__pdf=null; sharePdf=function(doc, f){ window.__pdf={ name:f, txt: doc.output() }; }; renderAll();`);
  await E(p, `exportPartnerStatement(null, null)`); await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  // the PDF's text pieces, joined (brackets are escaped and long lines are split in the file)
  const ptxt = raw => (raw.match(/\((?:[^()\\]|\\.)*\)\s*Tj/g)||[]).map(x => x.replace(/\)\s*Tj$/,'').slice(1).replace(/\\([()\\])/g,'$1')).join(' ');
  let pdf = ptxt(await E(p, 'window.__pdf.txt'));
  assert(/Between partners \(not cafe money\)/.test(pdf) && /Amit owes Rishabh/.test(pdf) && /30,000/.test(pdf), 'all-partner PDF: Between partners table with the net (Amit owes Rishabh 30,000)');
  assert(/Rishabh paid capital for Amit/.test(pdf) && /Amit paid back Rishabh \(UPI\)/.test(pdf) && /paid by Rishabh on Amit's behalf/.test(pdf), 'entries listed: paid on behalf, paid back; capital row says paid by Rishabh');
  await E(p, `window.__pdf=null; exportPartnerStatement('Dashrath', null)`); await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  pdf = ptxt(await E(p, 'window.__pdf.txt'));
  assert(/Dashrath owes Amit/.test(pdf) && !/Amit owes Rishabh/.test(pdf) && /Now: Dashrath owes Amit/.test(pdf), 'one partner\'s PDF: only their own dues, with where it stands now');
  await p.waitForFunction(() => window.__ev(`!cloud.dirty['partnerdues_v1'] && cloud.base['partnerdues_v1']!==undefined`), null, { timeout:20000 }).catch(()=>{});
  assert(await E(p, `JSON.parse(cloud.base['partnerdues_v1']||'[]').length`) === 2, 'between-partner entries saved on the server');
  // On a partner's own phone: My partner money card (matched by login name), pay back, own PDF, More entry
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'store', access:'partner', name:'Amit Kumar', login:'amit', perms:{'*':'rw'} }); p2Mem('my_partner_v1', null); renderAll(); window.scrollTo(0,0);`);
  let mc = (await p.textContent('#mp_card')).replace(/\s+/g,' ');
  assert(/My partner money · Amit/.test(mc) && /My capital in the cafe ?₹50,000/.test(mc), 'partner login "Amit Kumar" sees their own card: capital ₹50,000');
  assert(/I owe Rishabh ?₹30,000/.test(mc) && /Dashrath owes me ?₹10,000/.test(mc), 'what I owe and what is owed to me');
  await p.screenshot({ path:(process.env.S||'.')+'/mypartner.png' });
  await p.click('[data-mppay="Rishabh"]'); await p.waitForTimeout(100);
  assert(await p.inputValue('#pd_from') === 'Amit' && await p.inputValue('#pd_to') === 'Rishabh' && await p.inputValue('#pd_amt') === '30000', 'Pay back prefilled: me → Rishabh ₹30,000');
  await p.click('#pd_s'); await p.waitForTimeout(150);
  mc = (await p.textContent('#mp_card')).replace(/\s+/g,' ');
  assert(!/I owe/.test(mc) && /Dashrath owes me/.test(mc), 'after paying back: nothing owed to Rishabh');
  await E(p, `window.__pdf=null;`); await p.click('#mp_pdf'); await p.waitForFunction(() => window.__ev('!!window.__pdf'), null, { timeout:30000 });
  assert(/Amit/.test(await E(p, 'window.__pdf.name')) && /Dashrath owes Amit/.test(ptxt(await E(p, 'window.__pdf.txt'))), 'My statement PDF is Amit\'s, with the dues');
  await E(p, 'openMoreSheet()'); assert(/My partner money/.test(await p.textContent('#sheet')), 'More has My partner money'); await E(p, 'closeForm()');
  await p.click('#mp_notme'); await p.waitForTimeout(100);
  assert(await p.$('[data-mpme="Dashrath"]'), '"Not Amit?" asks which partner');
  await p.click('[data-mpme="Dashrath"]'); await p.waitForTimeout(100);
  assert(/My partner money · Dashrath/.test(await p.textContent('#mp_card')) && /I owe Amit/.test(await p.textContent('#mp_card')), 'picked Dashrath: his card');
  await E(p, `cloud.who = Object.assign({}, cloud.who, { role:'owner', access:undefined }); renderAll();`);
  assert(!(await p.$('#mp_card')), 'owner screen has no My partner money card');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
