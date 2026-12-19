// UPI statement check: a PhonePe-style statement (PDF made here with jsPDF, and CSV) is matched with the day's UPI
// bills — "Bill N" notes go to that bill, the rest by amount and nearest time; payments left over have no bill.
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
  const D = '2026-12-18';
  await E(p, `function bill(no, t, amt, mode){ sales.push({id:'s'+no,date:'${D}',customer:'Counter',amount:amt,gst:0,mode:mode,order:{no:no,time:t,items:[{name:'Item',qty:1,price:amt}]}}); }
    sales=[]; creditPayments=[]; customers=[{id:'c1',name:'Sharma'}]; changeBook=[];
    bill(8,'15:15',198,'UPI'); bill(9,'15:20',99,'UPI'); bill(10,'15:26',20,'UPI'); bill(11,'16:00',150,'Cash'); bill(12,'17:30',198,'UPI'); bill(13,'19:00',55,'UPI');
    creditPayments.push({id:'cp1',customerId:'c1',date:'${D}',amount:100,mode:'UPI'});
    saveSales(); saveCreditPayments(); saveCustomers();`);
  // PhonePe-style lines (reference carries the full time; the time column is cut short like the real PDF)
  const lines = [
    'M22A FORWARD_TRANSACTION PCR261218 T261218151601 445 198 2026-12-18 15:1 COMPLETED 198 MS260 MST26 Rimjhim Cafe Terminal 6 UPI Bill 8',
    'M22A FORWARD_TRANSACTION PCR261218 T261218152109 635 99 2026-12-18 15:2 COMPLETED 99 MS260 MST26 Rimjhim Cafe Terminal 6 UPI UPI',
    'M22A FORWARD_TRANSACTION PCR261218 T261218152751 635 20 2026-12-18 15:2 COMPLETED 20 MS260 MST26 Rimjhim Cafe Terminal 6 UPI Bill 10',
    'M22A FORWARD_TRANSACTION PCR261218 T261218155111 294 100 2026-12-18 15:5 COMPLETED 100 MS260 MST26 Rimjhim Cafe Terminal 6 UPI UPI',
    'M22A FORWARD_TRANSACTION PCR261218 T261218170528 321 200 2026-12-18 17:0 ERRORED 200 MS260 MST26 Rimjhim Cafe Terminal 5 UPI Sent using Paytm UPI',
    'M22A FORWARD_TRANSACTION PCR261218 T261218173337 482 198 2026-12-18 17:3 COMPLETED 198 MS260 MST26 Rimjhim Cafe Terminal 6 UPI',
    'M22A FORWARD_TRANSACTION PCR261218 T261218184824 635 20 2026-12-18 18:4 COMPLETED 20 MS260 MST26 Rimjhim Cafe Terminal 6 UPI Sent using Paytm UPI',
    'M22A FORWARD_TRANSACTION PCR261218 T261218220000 635 80 2026-12-18 22:0 COMPLETED 80 MS260 MST26 Rimjhim Cafe Terminal 3 UPI'];
  // Make a real PDF with these rows and read it back with the app's PDF reader.
  const r = await p.evaluate(async (lines) => {
    await window.__ev('ensurePdfLib')();
    const doc = new window.jspdf.jsPDF({ unit:'pt', format:[1400, 600] }); doc.setFontSize(7);
    lines.forEach((l, i) => doc.text(l, 10, 30 + i*14));
    const buf = new Uint8Array(doc.output('arraybuffer'));
    const text = await window.__ev('pdfToText')(buf);
    const rows = window.__ev('parseUpiStatement')(text);
    const m = window.__ev('matchUpi')(rows.filter(x => x.terminal!=='Terminal 3'), window.__ev('appUpiOn')('2026-12-18'));
    return { rows: rows.map(x => x.time+'|'+x.amount+'|'+(x.ok?'ok':x.status)+'|'+x.terminal+'|'+x.note),
      missing: m.res.filter(x => x.r.ok && !x.m).map(x => x.r.time+' '+x.r.amount), matched: m.res.filter(x => x.m).map(x => x.r.amount+'→'+x.m.label.split(' · ')[0]+':'+x.how), left: m.appLeft.map(y => y.label.split(' · ')[0]) };
  }, lines);
  console.log('   '+JSON.stringify(r));
  assert(r.rows.length===8 && r.rows[0]==='15:16|198|ok|Terminal 6|Bill 8' && r.rows[4]==='17:05|200|ERRORED|Terminal 5|Sent using Paytm UPI', 'PDF read: 8 rows; full time from the reference; note "Bill 8"; failed row kept as ERRORED');
  assert(r.matched.indexOf('198→Bill 8:bill')>=0 && r.matched.indexOf('20→Bill 10:bill')>=0, '"Bill 8" / "Bill 10" notes go to those bills');
  assert(r.matched.indexOf('99→Bill 9:amount')>=0 && r.matched.indexOf('198→Bill 12:amount')>=0 && r.matched.indexOf('100→Udhaar paid back:notime')>=0, 'others matched by amount and nearest time (bill 9, bill 12, udhaar paid back by UPI)');
  assert(JSON.stringify(r.missing)==='["18:48 20"]', 'payment with no bill: 18:48 ₹20');
  assert(JSON.stringify(r.left)==='["Bill 13"]', 'UPI bill 13 (₹55) not in the statement');
  // CSV + the screen
  await E(p, `openCounterBills('${D}')`); await p.waitForTimeout(150);
  assert(await p.$('#cb_upi'), "Today's bills: Check UPI statement button (owner)");
  await p.click('#cb_upi'); await p.waitForTimeout(100);
  const csv = 'Transaction Date,Transaction Status,Total Transaction Amount,Terminal Name,Transaction Note\n'+
    '2026-12-18 15:16:01,COMPLETED,198,Terminal 6,Bill 8\n2026-12-18 18:48:24,COMPLETED,20,Terminal 6,Sent using Paytm UPI\n2026-12-18 22:00:00,COMPLETED,80,Terminal 3,\n';
  await p.fill('#uc_text', csv); await p.click('#uc_go'); await p.waitForTimeout(200);
  let t = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Payments with no bill in the app\s*2 · ₹100/.test(t), 'CSV: 2 payments with no bill (₹20 + ₹80): '+(t.match(/Payments with no bill[^₹]*₹[\d,]+/)||[''])[0]);
  await p.click('[data-uct="Terminal 3"]'); await p.waitForTimeout(100);
  t = (await p.textContent('#sheet')).replace(/\s+/g,' ');
  assert(/Payments with no bill in the app\s*1 · ₹20/.test(t), 'untick Terminal 3 (another outlet): 1 left, ₹20');
  await p.click('[data-ucadd]'); await p.waitForTimeout(200);
  assert(await p.inputValue('#f_amount')==='20' && await p.inputValue('#f_mode')==='UPI' && /no bill made/.test(await p.inputValue('#f_desc')), '+ Add sale opens a UPI sale of ₹20 for that day');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
