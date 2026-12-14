// Menu order: a dish added later goes at the end of its own section (not after the whole menu); "↕ Arrange menu order"
// moves sections and dishes (and sorts a section by price / A–Z); Menu, Counter and the customer menu follow it.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
(async () => {
  const b = await chromium.launch(), errs = [];
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on'); await p.fill('#loginPin','1234'); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForTimeout(1500);
  await E(p, `menuItems=[{id:'t1',name:'Masala Chai',category:'Tea',price:20,veg:'veg',active:true,recipe:[],sop:[]},{id:'t2',name:'Ginger Tea',category:'Tea',price:25,veg:'veg',active:true,recipe:[],sop:[]},
    {id:'l1',name:'Sweet Lassi',category:'Lassi',price:69,veg:'veg',active:true,recipe:[],sop:[]},{id:'r1',name:'Egg Roll',category:'Rolls',price:59,veg:'egg',active:true,recipe:[],sop:[]}];
    saveMenu(); showView('records'); switchRecordsSub('menu'); renderAll();`);
  const menuOrder = () => p.$$eval('#menuView .dishtile', a => a.map(x => x.getAttribute('data-menu')));
  const sections = () => p.$$eval('#menuView .daygroup', a => a.map(x => x.textContent.split('·')[0].trim()));
  // Add a Tea dish later via the dish form
  await E(p, `openMenuForm(null)`); await p.fill('#m_name', 'Lemon Tea'); await p.fill('#m_cat', 'Tea'); await p.fill('#m_price', '30'); await p.click('#m_save'); await p.waitForTimeout(200); await E(p, `closeForm(); renderAll();`);
  assert(JSON.stringify(await menuOrder()) === JSON.stringify(['t1','t2', await E(p, `menuItems.find(function(m){ return m.name==='Lemon Tea'; }).id`),'l1','r1']), 'a Tea dish added later shows with the Tea dishes: '+(await menuOrder()).join());
  // Paste a list: new Lassi dish joins Lassi
  await E(p, `openMenuImport()`); await p.fill('#mi_text', 'Lassi | Mango Lassi | 89 | veg'); await p.click('#mi_go'); await p.waitForTimeout(200); await p.click('#dlgBtns button').catch(()=>{}); await E(p, 'renderAll()');
  const names = await E(p, `menuItems.map(function(m){ return m.name; })`);
  assert(names.indexOf('Mango Lassi') === names.indexOf('Sweet Lassi') + 1, 'a pasted Lassi dish joins the Lassi section: '+names.join(', '));
  // Moving a dish to another section puts it at the end of that section
  await E(p, `openMenuForm('r1')`); await p.fill('#m_cat', 'Tea'); await p.click('#m_save'); await p.waitForTimeout(200); await E(p, `closeForm(); renderAll();`);
  assert(JSON.stringify(await sections()) === JSON.stringify(['Tea','Lassi']), 'moving Egg Roll to Tea: Rolls section gone, Egg Roll with Tea: '+(await sections()).join());
  assert((await E(p, `menuItems.map(function(m){ return m.id; })`)).indexOf('r1') === 3, 'and it sits at the end of Tea');
  // Arrange: Lassi first, Tea sorted by price high→… (A–Z), move one dish
  await p.click('#menu_arrange'); await p.waitForTimeout(100);
  await p.click('[data-sdn="0"]');                                    // Tea down → Lassi first
  await p.click('[data-open="1"]');                                   // open Tea
  await p.click('[data-sort="name"]');                                // A → Z
  await p.click('[data-dup="1"]');                                    // 2nd dish up
  await p.click('#ma_save'); await p.waitForTimeout(200);
  const order = await E(p, `menuItems.map(function(m){ return m.name; })`);
  assert(JSON.stringify(order) === JSON.stringify(['Sweet Lassi','Mango Lassi','Ginger Tea','Egg Roll','Lemon Tea','Masala Chai']), 'arranged: '+order.join(', '));
  assert(JSON.stringify(await sections()) === JSON.stringify(['Lassi','Tea']), 'Menu shows Lassi first');
  await E(p, `showView('counter'); setCounterCat('__all'); renderAll();`); await p.waitForTimeout(100);
  assert(JSON.stringify(await p.$$eval('.ccats button', a => a.map(x => x.getAttribute('data-cat')).filter(c => c[0]!=='_'))) === JSON.stringify(['Lassi','Tea']), 'Counter sections follow the order');
  assert(JSON.stringify(await p.$$eval('.cgrid .ctile', a => a.map(x => x.getAttribute('data-add')))) === JSON.stringify(await E(p, `menuItems.map(function(m){ return m.id; })`)), 'Counter dishes follow the order');
  // Price sort
  await E(p, `showView('records'); switchRecordsSub('menu'); renderAll();`); await p.click('#menu_arrange'); await p.click('[data-open="1"]'); await p.click('[data-sort="price"]'); await p.click('#ma_save'); await p.waitForTimeout(200);
  assert(JSON.stringify(await E(p, `menuItems.filter(function(m){ return m.category==='Tea'; }).map(function(m){ return +m.price; })`)) === '[20,25,30,59]', 'sort a section by price, low to high');
  // Cancel keeps it
  const before = await E(p, `menuItems.map(function(m){ return m.id; }).join()`);
  await p.click('#menu_arrange'); await p.click('[data-sdn="0"]'); await p.click('#ma_cancel');
  assert(await E(p, `menuItems.map(function(m){ return m.id; }).join()`) === before, 'Cancel changes nothing');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
