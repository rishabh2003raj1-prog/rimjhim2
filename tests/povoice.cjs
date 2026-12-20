// Purchase order: find an item by typing or voice (Hindi / sound-alike), tap to add; "2 kilo paneer" adds 2 kg.
// Purchase price finder: voice too. Vendors row in the purchase analysis no longer overlaps its label.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const ctx = await b.newContext({ viewport:{width:400,height:850}, timezoneId:'Asia/Kolkata' });
  await ctx.addInitScript(() => {
    window.webkitSpeechRecognition = function(){ var r = this; r.start = function(){ setTimeout(function(){ var alts = (window.__heard||[]).map(function(t){ return { transcript:t }; }); r.onresult && r.onresult({ results:[alts] }); r.onend && r.onend(); }, 50); }; r.abort = function(){}; };
    window.SpeechRecognition = window.webkitSpeechRecognition;
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  await E(p, `var T = fmtDate(new Date());
    ingredients=[{id:'pn',name:'Paneer',localName:'पनीर',type:'Raw material',unit:'kg',vendor:'Amul Dairy'},{id:'mk',name:'Milk',type:'Raw material',unit:'litre'},{id:'ol',name:'Refined oil',type:'Raw material',unit:'litre'}];
    purchases=[{id:'a',billId:'a',date:addDays(T,-5),vendor:'Amul Dairy',item:'Paneer',category:'Dairy',qty:5,unit:'kg',rate:320,gst:0,mode:'Cash'},
      {id:'b',billId:'b',date:addDays(T,-9),vendor:'Rubi devi and a very long vendor name',item:'Paneer',category:'Dairy',qty:4,unit:'kg',rate:300,gst:0,mode:'Cash'},
      {id:'c',billId:'c',date:addDays(T,-3),vendor:'Indane',item:'Gas cylinder',category:'Gas (LPG)',qty:1,unit:'pcs',rate:1100,gst:0,mode:'Cash'}];
    saveIngredients(); savePurch(); openPoForm(null);`);
  await p.waitForTimeout(200);
  assert(await p.$('#po_find') && await p.$('#po_mic'), 'PO form: find-item box with 🎤');
  await p.fill('#po_find', 'pan'); await p.waitForTimeout(80);
  assert(/Paneer/.test(await p.textContent('#po_found')) && /last ₹320/.test(await p.textContent('#po_found')), 'typing "pan" → Paneer (last ₹320)');
  await p.click('#po_found [data-pof="0"]'); await p.waitForTimeout(120);
  let lines = await E(p, `Array.prototype.map.call(document.querySelectorAll('.poline'), function(r){ return [r.querySelector('[data-f="item"]').value, r.querySelector('[data-f="qty"]').value, r.querySelector('[data-f="unit"]').value, r.querySelector('[data-f="rate"]').value].join('|'); })`);
  assert(lines[0]==='Paneer||kg|320' && await p.inputValue('#po_vendor')==='Amul Dairy', 'tap → line Paneer · kg · ₹320, vendor filled: '+lines[0]);
  await p.evaluate(() => { window.__heard = ['2 लीटर दूध', '2 litre doodh']; }); await p.click('#po_mic'); await p.waitForTimeout(300);
  lines = await E(p, `Array.prototype.map.call(document.querySelectorAll('.poline'), function(r){ return [r.querySelector('[data-f="item"]').value, r.querySelector('[data-f="qty"]').value, r.querySelector('[data-f="unit"]').value].join('|'); })`);
  assert(lines.indexOf('Milk|2|litre')>=0, 'voice "2 लीटर दूध" → Milk 2 litre added: '+JSON.stringify(lines));
  await p.evaluate(() => { window.__heard = ['do kilo paneer']; }); await p.click('#po_mic'); await p.waitForTimeout(300);
  lines = await E(p, `Array.prototype.map.call(document.querySelectorAll('.poline'), function(r){ return [r.querySelector('[data-f="item"]').value, r.querySelector('[data-f="qty"]').value, r.querySelector('[data-f="unit"]').value].join('|'); })`);
  assert(lines.indexOf('Paneer|2|kg')>=0 && lines.filter(x => /^Paneer/.test(x)).length===1, 'voice "do kilo paneer" → the Paneer line gets 2 kg (no second line): '+JSON.stringify(lines));
  await p.evaluate(() => { window.__heard = ['रिफाइंड ऑयल']; }); await p.click('#po_mic'); await p.waitForTimeout(300);
  assert(/Refined oil/.test(await p.textContent('#po_found')), 'voice "रिफाइंड ऑयल" (no number) → shows Refined oil to tap');
  await E(p, 'closeForm()');
  // Purchase price finder: voice
  await E(p, `openPriceSearch('')`); await p.waitForTimeout(100);
  assert(await p.$('#ps_mic'), 'price finder: 🎤 in the search box');
  await p.evaluate(() => { window.__heard = ['सिलेंडर']; }); await p.click('#ps_mic'); await p.waitForTimeout(300);
  assert(/Gas cylinder/.test(await p.textContent('#ps_res')) && (await p.$$('#ps_res [data-psg]')).length===1, 'voice "सिलेंडर" → Gas cylinder');
  await p.evaluate(() => { window.__heard = ['पनीर']; }); await p.click('#ps_mic'); await p.waitForTimeout(300);
  assert(/Paneer/.test(await p.textContent('#ps_res')), 'voice "पनीर" → Paneer');
  // Vendors row does not overlap
  await p.click('#ps_res [data-psg="0"]'); await p.waitForTimeout(150);
  const ov = await p.evaluate(() => { var r = Array.prototype.find.call(document.querySelectorAll('.psrow.pswrap'), function(x){ return /Vendors/.test(x.textContent); }); if(!r) return 'none';
    var a = r.children[0].getBoundingClientRect(), c = r.children[1].getBoundingClientRect(); return a.right <= c.left + 1 ? 'ok' : 'overlap '+a.right+' > '+c.left; });
  assert(ov==='ok', 'Vendors label and names do not overlap ('+ov+')');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
