// Stock, redesigned like shopping: items sit on shelves (Groceries, Vegetables, Dairy & cheese, Breads & buns,
// Meat & eggs, Frozen, Sauces, Water & cold drinks, Ice creams, Cooked & half-cooked, Packaging, Gas & water jars).
// Shelf picked on the item, else guessed from type and name; search with sound-alike matching; less-used tools folded away.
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
  // The owner's own list of things, by name (type left at raw unless it is cooked / packaging / cafe use / drink)
  const items = [
    ['Aata','raw','groc'],['Basmati rice','raw','groc'],['Refined oil','raw','groc'],['Aloo','raw','veg'],['Pyaaj','raw','veg'],['Carrot','raw','veg'],['Shimla mirch','raw','veg'],
    ['Milk','raw','dairy'],['Paneer','raw','dairy'],['Mozzarella cheese','raw','dairy'],['Bread','raw','bread'],['Burger bun','raw','bread'],['Chicken','raw','meat'],['Eggs','raw','meat'],
    ['French fries','raw','frozen'],['Veg burger tikki','raw','frozen'],['Mayonnaise','raw','sauce'],['Tomato ketchup','raw','sauce'],
    ['Water bottle 1L','drink','drinks'],['Soda bottle','drink','drinks'],['Vanilla ice cream tub','raw','ice'],
    ['Gas cylinder','cafe','cons'],['Water jar 20 litre','cafe','cons'],['Tissue','pack','pack'],['Spoon','raw','pack'],['Kulhad','raw','pack'],['Pizza box','raw','pack'],
    ['Green chutney','cooked','prep'],['Momo chutney','raw','prep'],['Dosa batter','cooked','prep'],['Roll roti','cooked','prep'],['Chilli potato half fried','cooked','prep'],
    ['Manchurian','cooked','prep'],['Aloo masala for dosa','cooked','prep'],['Frozen momos','cooked','prep'],['Aloo patties','cooked','prep']];
  const TY = { raw:'Raw material', drink:DRINK_TYPE_PLACEHOLDER(), cooked:'Cooked / prepared', pack:'Packaging', cafe:'Cafe use (not sold)' };
  function DRINK_TYPE_PLACEHOLDER(){ return '__DRINK__'; }
  await E(p, `ingredients = ${JSON.stringify(items.map((x, i) => ({ id:'i'+i, name:x[0], unit:'g', type:TY[x[1]], openingStock:1000, openingDate:T, minStock: x[0]==='Paneer' ? 5000 : 0 })))}.map(function(g){ if(g.type==='__DRINK__') g.type = DRINK_TYPE; return g; });
    purchases=[]; wastage=[]; stockAudits=[]; cafeUse=[]; dishLog=[]; prepBatches=[]; saveIngredients(); savePurch();
    showView('records'); switchRecordsSub('stock'); stockSub='all'; stockQ=''; renderAll();`);
  await p.waitForTimeout(200);
  const got = await E(p, `ingredients.map(function(g){ return [g.name, ingShelf(g)]; })`);
  const wrong = got.filter((g, i) => g[1] !== items[i][2]);
  assert(!wrong.length, 'each item lands on the right shelf from its name and type: '+JSON.stringify(wrong));
  // Home screen: search, shelf tiles with counts and low marks, shelves listed in order
  const tiles = await p.$$eval('.shelftile[data-shelf]', ts => ts.map(t => t.innerText.replace(/\s+/g,' ').trim()));
  assert(tiles.length === 12 && /Groceries 3 items/.test(tiles[0]) && /Dairy & cheese 3 items 1 low/.test(tiles[2]) && /Cooked & half-cooked 9 items/.test(tiles[9]), '12 shelf tiles with item counts and low marks: '+tiles.slice(0,3).join(' | '));
  assert(await p.$('#stk_q') && await p.$('#ing_add'), 'search box and + Add stock item on top');
  const heads = await p.$$eval('#stk_body .shelfhead', h => h.map(x => x.textContent.replace(/\s+/g,' ').trim()));
  assert(heads.length === 12 && /^🛒 Groceries/.test(heads[0]) && /Gas & water jars/.test(heads[11]), 'all items listed shelf by shelf: '+heads.slice(0,2).join(' | '));
  const paneer = await p.$eval('.entry[data-ing="i8"]', e => e.textContent.replace(/\s+/g,' '));
  assert(/Paneer\s*Low/.test(paneer) && /1 kg$/.test(paneer.trim()), 'row: name, Low mark, stock in kg (not 1,000 g): '+paneer);
  assert(!/min \d/.test(await p.textContent('#stockView')), 'no "min 0 g · ₹0.04/g" clutter on rows');
  assert(!(await p.isVisible('#audit_add')) && await p.$('.stktools'), 'count / wastage / minimums folded under More');
  // Search: typed, then sound-alike, while the box keeps focus
  await p.fill('#stk_q', 'pyaz'); await p.waitForTimeout(350);
  let found = await p.$$eval('#stk_body .entry', es => es.map(e => e.getAttribute('data-ing')));
  assert(found[0] === 'i4' && await E(p, `document.activeElement && document.activeElement.id==='stk_q'`), '"pyaz" finds Pyaaj first; the search box keeps the keyboard: '+found);
  await p.fill('#stk_q', 'chutney'); await p.waitForTimeout(350);
  found = await p.$$eval('#stk_body .entry', es => es.map(e => e.getAttribute('data-ing')));
  assert(found.length === 2 && !(await p.$('.shelfgrid')), 'chutney → both chutneys, shelf tiles hidden while searching');
  await p.fill('#stk_q', ''); await p.waitForTimeout(350);
  assert(await p.$('.shelfgrid'), 'clearing search brings the shelves back');
  // Open a shelf
  await p.click('.shelftile[data-shelf="prep"]'); await p.waitForTimeout(150);
  let sv = (await p.textContent('#stockView')).replace(/\s+/g,' ');
  assert(/Cooked & half-cooked/.test(sv) && /dosa batter/.test(sv) && (await p.$$('#stk_body .entry')).length === 9 && await p.isVisible('#prep_add'), 'Cooked shelf: its 9 items, what goes here, Log cooking batch up front');
  // + Add on this shelf: category and type preset
  await p.click('#ing_add'); await p.waitForTimeout(100);
  assert(await E(p, `document.getElementById('i_shelf').value==='prep' && document.getElementById('i_type').value==='Cooked / prepared'`), 'adding from the Cooked shelf: category and type preset');
  await p.fill('#i_name', 'Coconut chutney'); await p.click('#i_save'); await p.waitForTimeout(150);
  assert(await E(p, `(function(){ var g = ingredients.find(function(x){ return x.name==='Coconut chutney'; }); return g && g.shelf==='prep' && g.type==='Cooked / prepared'; })()`), 'saved with shelf and type');
  await p.click('#stk_back'); await p.waitForTimeout(100);
  // New item from home: name suggests the category; changing category changes the type
  await p.click('#ing_add'); await p.waitForTimeout(100);
  await p.fill('#i_name', 'Amul cheese slice');
  assert(await E(p, `document.getElementById('i_shelf').value`) === 'dairy', 'typing "Amul cheese slice" picks Dairy & cheese');
  await p.selectOption('#i_shelf', 'pack');
  assert(await E(p, `document.getElementById('i_type').value`) === 'Packaging', 'choosing Packaging sets type Packaging');
  await p.selectOption('#i_shelf', 'dairy'); await p.click('#i_save'); await p.waitForTimeout(150);
  // Moving an item to another shelf
  await p.click('.entry[data-ing="i14"]'); await p.waitForTimeout(100);
  assert(await E(p, `document.getElementById('i_shelf').value`) === 'frozen', 'French fries opens on Frozen');
  await p.selectOption('#i_shelf', 'groc'); await p.click('#i_save'); await p.waitForTimeout(150);
  assert(await E(p, `ingShelf(ingById('i14'))`) === 'groc', 'moved to Groceries and stays there');
  // Old tab names still open
  await E(p, `stockSub='Cooked / prepared'; renderAll();`); assert(await E(p, `stockSub`) === 'prep', 'old "Cooked" tab opens the Cooked shelf');
  await E(p, `stockSub='waste'; renderAll();`); assert(/Leakage this month/.test(await p.textContent('#stockView')) && await p.$('#stk_back'), 'wastage report with a way back');
  await E(p, `stockSub='all'; renderAll();`);
  await E(p, `window.scrollTo(0,0); document.getElementById('stockView').scrollIntoView({block:'start'})`); await p.waitForTimeout(150);
  await p.screenshot({ path:(process.env.S||'.')+'/stockshelf.png', fullPage:false });
  await p.click('.shelftile[data-shelf="veg"]'); await p.waitForTimeout(150); await E(p, `document.getElementById('stockView').scrollIntoView({block:'start'})`);
  await p.screenshot({ path:(process.env.S||'.')+'/stockshelf2.png', fullPage:false }); await E(p, `stockSub='all'; renderAll();`);
  // Own categories
  await E(p, `settings.stockShelfList = null; saveSettings(); stockSub='all'; renderAll();`); await p.waitForTimeout(100);
  assert(!(await p.$('.shelfgrid .empty')) && !(await p.$('.shelftile .ecta')), 'empty tiles are not styled as empty pages (no stray + / Add buttons inside)');
  await p.click('#shelf_new'); await p.waitForTimeout(100);
  await p.fill('#sh_name', 'Chinese items'); await p.click('[data-emo="🍜"]'); await p.fill('#sh_desc', 'noodles, soya sauce'); await p.click('#sh_save'); await p.waitForTimeout(150);
  let k = await E(p, `stockShelves().find(function(s){ return s.n==='Chinese items'; }).k`);
  assert(/^u_/.test(k) && await E(p, 'stockSub') === k && /🍜 Chinese items/.test(await p.textContent('#stockView')), 'new category made and opened: '+k);
  await p.click('#ing_add'); await p.waitForTimeout(100);
  assert(await E(p, `document.getElementById('i_shelf').value`) === k, 'adding from it: category preset');
  await p.fill('#i_name', 'Hakka noodles'); await p.click('#i_save'); await p.waitForTimeout(150);
  assert((await p.$$('#stk_body .entry')).length === 1, 'item shows in the new category');
  await p.click('#shelf_edit'); await p.fill('#sh_name', 'Chinese'); await p.click('#sh_save'); await p.waitForTimeout(150);
  assert(await E(p, `shelfInfo('${k}').n`) === 'Chinese', 'renamed');
  await p.click('#stk_back'); await p.waitForTimeout(100);
  const last = await p.$$eval('.shelftile[data-shelf]', ts => ts[ts.length-1].innerText.replace(/\s+/g,' '));
  assert(/Chinese 1 item/.test(last), 'its tile at the end with the count: '+last);
  // Manage: move up, hide an empty built-in, dup name refused
  await p.click('#shelf_manage'); await p.waitForTimeout(100);
  await p.screenshot({ path:(process.env.S||'.')+'/stockshelf3.png' });
  const n0 = await E(p, 'stockShelves().length');
  await p.click('[data-up="'+(n0-1)+'"]'); await p.waitForTimeout(100);
  assert(await E(p, `stockShelves()[${n0-2}].k`) === k, 'moved up one place');
  await p.click('[data-ed="ice"]'); await p.waitForTimeout(100);
  await p.check('#sh_hide'); await p.fill('#sh_name', 'Groceries'); await p.click('#sh_save');
  assert(/already a category/.test(await p.textContent('#sh_err')), 'two categories with one name refused');
  await p.fill('#sh_name', 'Ice creams'); await p.click('#sh_save'); await p.waitForTimeout(150);
  assert(await p.$('.shelftile[data-shelf="ice"]'), 'hidden category still shows while it has an item');
  await E(p, `ingredients = ingredients.filter(function(g){ return ingShelf(g)!=='ice'; }); saveIngredients(); renderAll();`);
  assert(!(await p.$('.shelftile[data-shelf="ice"]')), 'hidden + empty: tile gone');
  await E(p, `ingredients = ingredients.filter(function(g){ return ingShelf(g)!=='meat'; }); renderAll(); document.querySelector('.shelfgrid').scrollIntoView()`); await p.screenshot({ path:(process.env.S||'.')+'/stockshelf4.png' });
  // Delete own category: its items go back to their usual one
  await E(p, `stockSub='${k}'; renderAll();`); await p.click('#shelf_edit'); await p.click('#sh_del'); await p.click('#dlgBtns .dlgyes'); await p.waitForTimeout(150);
  assert(!(await E(p, `shelfInfo('${k}')`)) && await E(p, `ingShelf(ingredients.find(function(g){ return g.name==='Hakka noodles'; }))`) === 'groc' && await E(p, 'stockSub') === 'all', 'deleted; Hakka noodles back in Groceries');
  assert(await E(p, `Array.isArray(settings.stockShelfList) && settings.stockShelfList.some(function(s){ return s.k==='ice' && s.hide; })`), 'list saved in outlet settings');
  // Counter staff view: grouped by shelf too, no prices
  await E(p, `window.__seesCosts = seesCosts; seesCosts = function(){ return false; }; var __cw = canEditKey; canEditKey = function(k){ return k===ING_KEY ? false : __cw(k); }; renderAll();`);
  sv = (await p.textContent('#stockView')).replace(/\s+/g,' ');
  assert(/🧀 Dairy & cheese/.test(sv) && /🍲 Cooked & half-cooked/.test(sv) && !/₹/.test(sv), 'staff view grouped by shelf, no prices');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
