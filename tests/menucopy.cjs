// Records → Menu → Copy menu from another outlet: replaces this outlet's menu with the other's, photos copied into
// this outlet (its staff can open them), recipes re-linked by ingredient name, same-name dishes keep their id,
// old dishes switched off (or deleted), Undo puts the old menu back. Only the owner / a partner can do it.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
async function call(p, method, path, body){ return p.evaluate(async ([m, u, bd]) => { const r = await fetch(u, { method:m, headers:{'Content-Type':'application/json'}, body: bd ? JSON.stringify(bd) : undefined }); return { status:r.status, json: await r.json().catch(()=>null) }; }, [method, path, body]); }
async function data(p, o){ return (await call(p, 'GET', '/api/data?outlet='+o)).json.items || {}; }
async function put(p, o, key, value){ const it = (await data(p, o))[key]; return call(p, 'PUT', '/api/data/'+key+'?outlet='+o, { value, baseRev: it ? it.rev : 0 }); }
const errs = [];
async function open(b, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await p.waitForTimeout(2500); return p;
}
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await put(O, '_global', 'outlets_v1', [{id:'rimjhim',name:'Rimjhim Cafe'},{id:'vin',name:'Rimjhim Cafe Vinayak'}]);
  const ph = (await call(O, 'POST', '/api/photos?outlet=vin', { dataUrl: png })).json.url;
  const ph2 = (await call(O, 'POST', '/api/photos?outlet=vin', { dataUrl: png })).json.url;
  await put(O, 'vin', 'ingredients_v1', [{id:'vi1',name:'Milk',unit:'L',openingStock:40},{id:'vi2',name:'Paneer',unit:'kg',openingStock:5}]);
  await put(O, 'vin', 'menu_v1', [
    {id:'v1',name:'Masala Chai',localName:'मसाला चाय',category:'Tea',price:25,veg:'veg',active:true,photo:ph,recipe:[{ingredientId:'vi1',qty:0.1}],sop:[{text:'Boil',photo:ph2}]},
    {id:'v2',name:'Paneer Paratha',category:'Paratha',price:90,veg:'veg',active:true,photo:null,recipe:[{ingredientId:'vi2',qty:0.08}],soldOut:'2026-01-01'},
    {id:'v3',name:'Cold Coffee',category:'Coolers',price:80,veg:'veg',active:true}]);
  await put(O, 'rimjhim', 'ingredients_v1', [{id:'ri1',name:'milk',unit:'L',openingStock:10}]);
  await put(O, 'rimjhim', 'menu_v1', [{id:'r1',name:'masala chai',category:'Tea',price:20,veg:'veg',active:true},{id:'r2',name:'Old Sandwich',category:'Snacks',price:50,veg:'veg',active:true}]);
  await O.reload(); await O.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await O.waitForTimeout(3000);
  await E(O, `showView('records'); switchRecordsSub('menu'); renderAll();`); await O.waitForTimeout(150);
  assert(await O.isVisible('#menu_copy'), 'owner sees "Copy menu from another outlet"');
  await O.click('#menu_copy');
  assert((await O.$$eval('#mc_from option', a => a.map(x => x.textContent))).join()==='Rimjhim Cafe Vinayak', 'lists the other outlet only');
  await O.click('#mc_go'); await O.waitForTimeout(100);
  assert(/Replace the whole menu of Rimjhim Cafe with Rimjhim Cafe Vinayak/.test(await O.textContent('#dlgMsg').catch(()=>'')) || /Replace the whole menu/.test(await O.textContent('body')), 'asks to confirm');
  await O.click('#dlgBtns button:last-child'); await O.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await O.waitForTimeout(4000);
  const msg = await O.textContent('body');
  assert(/Copied 3 dishes from Rimjhim Cafe Vinayak with 1 photos/.test(msg) && /1 kept their sales history/.test(msg) && /1 stock items added/.test(msg) && /1 old dishes switched off/.test(msg), 'summary shown');
  const m = (await data(O, 'rimjhim')).menu_v1.value;
  const chai = m.find(x => x.name==='Masala Chai'), par = m.find(x => x.name==='Paneer Paratha'), old = m.find(x => x.name==='Old Sandwich');
  assert(m.length===4 && chai.id==='r1' && chai.price===25 && chai.localName==='मसाला चाय', 'same-name dish keeps its id, gets the new details');
  assert(old && old.active===false, 'old dish switched off, not deleted');
  assert(old.offBy==='Owner' && old.offAt>0 && /not on Rimjhim Cafe Vinayak’s menu/.test(old.offWhy), 'old dish notes it was switched off by the menu copy: '+old.offWhy);
  assert(par.soldOut===undefined && par.id!=='v2', 'new dishes get their own id; sold-out mark not copied');
  assert(chai.photo && chai.photo!==ph && chai.sop[0].photo && chai.sop[0].photo!==ph2, 'photos copied as new photos for this outlet');
  const ing = (await data(O, 'rimjhim')).ingredients_v1.value;
  assert(chai.recipe[0].ingredientId==='ri1', 'recipe matched to this outlet’s Milk by name');
  const pan = ing.find(x => x.name==='Paneer');
  assert(pan && par.recipe[0].ingredientId===pan.id && pan.openingStock===0 && ing.length===2, 'missing Paneer added with no stock and linked');
  assert(await E(O, `menuItems.length`)===4 && await E(O, `menuItems.some(function(x){ return x.name==='Cold Coffee'; })`), 'the app shows the new menu');
  // A Rimjhim Cafe login can open the copied photo
  await call(O, 'POST', '/api/users', { login:'rj-desk', outlet:'rimjhim', name:'Desk', access:'billing', password:'desk12345' });
  const D = await open(b, 'rj-desk', 'desk12345');
  assert(await D.evaluate(async u => (await fetch(u)).status, chai.photo)===200, 'Rimjhim Cafe’s counter login sees the copied photo');
  assert(await D.evaluate(async u => (await fetch(u)).status, ph)===404, '…but not the Vinayak original');
  assert((await call(D, 'POST', '/api/menucopy?outlet=rimjhim', { from:'vin' })).status===403, 'a counter login cannot copy menus');
  // Undo
  await O.click('#dlgBtns button').catch(()=>{}); await O.waitForTimeout(150);
  await E(O, `openMenuCopy()`); await O.click('#mc_undo'); await O.waitForTimeout(100); await O.click('#dlgBtns button:last-child'); await O.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await O.waitForTimeout(4000);
  const back = (await data(O, 'rimjhim')).menu_v1.value;
  assert(back.length===2 && back[0].name==='masala chai' && back[0].price===20 && back[1].active===true, 'Undo puts the old menu back: '+JSON.stringify(back.map(x=>x.name)));
  assert(/Menu put back \(2 dishes\)/.test(await O.textContent('body')), 'says it was put back');
  assert((await call(O, 'POST', '/api/menucopy?outlet=rimjhim', { undo:true })).status===400, 'nothing more to undo');
  // Delete option
  assert((await call(O, 'POST', '/api/menucopy?outlet=rimjhim', { from:'vin', old:'delete' })).json.oldDeleted===1, 'delete option removes dishes not on the other menu');
  assert((await data(O, 'rimjhim')).menu_v1.value.length===3, 'menu now has exactly the 3 Vinayak dishes');
  assert((await call(O, 'POST', '/api/menucopy?outlet=rimjhim', { from:'rimjhim' })).status===400, 'cannot copy from itself');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
