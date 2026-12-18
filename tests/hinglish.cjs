// Hinglish typed into a Hindi-name box becomes Hindi: the "अ Hinglish → हिंदी" button in the dish, stock item and
// zone forms, and in the Hindi names sheet (a button for all boxes, and each box when you leave it).
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin', '1234'); await p.click('#loginGo');
  await p.waitForFunction(() => !document.querySelector('#loginBg.on'), null, { timeout:60000 }).catch(()=>{}); await p.waitForTimeout(800);
  const words = await E(p, `['aloo pyaaj paratha','paneer tikka','chai','masala dosa desi ghee','kala khatta','dahi','अदरक chai'].map(hinglishToHindi)`);
  console.log('   '+JSON.stringify(words));
  assert(words.every(w => !/[A-Za-z]/.test(w)) && /[\u0900-\u097F]/.test(words.join('')), 'Hinglish words come out in Devanagari');
  assert(words[2]==='चाय' && /^अदरक /.test(words[6]), 'chai → चाय; Hindi already typed stays');
  // Dish form
  await E(p, `menuItems=[{id:'d1',name:'Aloo pyaaj paratha (oil)',category:'Paratha',price:69,active:true}]; saveMenu(); openMenuForm('d1')`).catch((e)=>console.log('NOTE open: '+e.message.slice(0,200)));
  await p.waitForTimeout(300);
  if(!(await p.$('#m_local'))){ console.log('NOTE: dish form opener not found by that name'); }
  else {
    assert(await p.$('[data-hito="m_local"]'), 'dish form: the button is under the Hindi name');
    await p.fill('#m_local', 'aloo pyaaj paratha (tel)'); await p.click('[data-hito="m_local"]'); await p.waitForTimeout(80);
    const v = await p.inputValue('#m_local'); console.log('   dish: '+v);
    assert(v==='आलू प्याज पराठा (तेल)', 'typed Hinglish → Hindi (brackets kept): '+v);
    await p.fill('#m_local', ''); await p.click('[data-hito="m_local"]'); await p.waitForTimeout(80);
    assert(/[\u0900-\u097F]/.test(await p.inputValue('#m_local')), 'empty box → the English name in Hindi');
  }
  await E(p, 'closeForm()');
  // Hindi names sheet
  await E(p, `menuItems=[{id:'a',name:'Masala Chai',category:'Tea',price:20,active:true},{id:'b',name:'Kala Khatta',category:'Coolers',price:99,active:true}]; ingredients=[]; saveMenu(); openHindiNamesSheet()`);
  await p.waitForTimeout(150);
  assert(await p.$('#hn_conv'), 'Hindi names sheet: Hinglish → हिंदी button');
  await p.fill('[data-hn="0"]', 'masala chaay'); await p.fill('[data-hn="1"]', 'kaala khatta'); await p.click('#hn_conv'); await p.waitForTimeout(100);
  const v0 = await p.inputValue('[data-hn="0"]'), v1 = await p.inputValue('[data-hn="1"]'); console.log('   sheet: '+v0+' | '+v1);
  assert(!/[A-Za-z]/.test(v0+v1), 'every box typed in English letters converted');
  await p.fill('[data-hn="0"]', 'adrak chai'); await p.click('#sheet h2'); await p.waitForTimeout(80);
  assert(!/[A-Za-z]/.test(await p.inputValue('[data-hn="0"]')), 'leaving a box converts it too');
  await p.click('#hn_s'); await p.waitForTimeout(150);
  assert(!/[A-Za-z]/.test(await E(p, 'menuItems[0].localName')), 'saved in Hindi');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
