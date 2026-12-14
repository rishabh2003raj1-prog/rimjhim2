// Dish photos: a small copy (~240 px) is saved with each new photo and used on Counter tiles and the menu list;
// older photos get one in the background; a new photo never shows an old small copy; photos opened once are kept on
// the phone (service worker) and cleared on sign-out.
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
  // A busy 900 px photo, as the app saves them
  await E(p, `window.__big = function(seed){ var c = document.createElement('canvas'); c.width = 900; c.height = 675; var x = c.getContext('2d');
    for(var i=0;i<4000;i++){ x.fillStyle = 'hsl('+((i*37+seed*91)%360)+',70%,'+(30+(i*13)%50)+'%)'; x.fillRect((i*53+seed*7)%900, (i*29)%675, 18+(i%30), 14+(i%25)); }
    return c.toDataURL('image/jpeg', 0.5); };`);
  await E(p, `menuItems = [{id:'m1',name:'Paneer Paratha',category:'Paratha',price:90,veg:'veg',active:true,photo:__big(1),recipe:[],sop:[]}]; saveMenu(); scheduleFlush(0);`);
  await p.waitForFunction(() => window.__ev('Object.keys(cloud.dirty).length===0 && !cloud.flushing'), null, { timeout:20000 }); await p.waitForTimeout(300);
  const m1 = await E(p, `menuItems[0]`);
  assert(/^\/api\/photos\//.test(m1.photo) && /^\/api\/photos\//.test(m1.thumb) && m1.thumbFor===m1.photo && m1.thumb!==m1.photo, 'new dish photo saved with a small copy');
  const sz = async u => p.evaluate(async u => (await (await fetch(u)).arrayBuffer()).byteLength, u);
  const big = await sz(m1.photo), small = await sz(m1.thumb);
  assert(small < big / 3, 'small copy is much lighter: '+small+' bytes vs '+big);
  const dims = await p.evaluate(u => new Promise(r => { const i = new Image(); i.onload = () => r([i.width, i.height]); i.src = u; }), m1.thumb);
  assert(Math.max(...dims) === 240, 'small copy is 240 px: '+dims);
  await E(p, `showView('counter'); renderAll();`); await p.waitForTimeout(100);
  assert(await p.$eval('.ctile[data-add="m1"] img', i => i.getAttribute('src')) === m1.thumb, 'Counter tile uses the small copy');
  await E(p, `showView('records'); switchRecordsSub('menu'); renderAll();`); await p.waitForTimeout(100);
  assert(await p.$eval('#menuView .dishimg img', i => i.getAttribute('src')) === m1.thumb, 'menu list uses the small copy');
  // A new photo: never the old small copy, and a fresh small copy is made
  await E(p, `menuItems[0].photo = __big(2); saveMenu();`);
  assert(await E(p, `photoSmall(menuItems[0])`) === await E(p, `menuItems[0].photo`), 'until its small copy exists, the new photo itself is shown');
  await E(p, `scheduleFlush(0)`); await p.waitForFunction(() => window.__ev('Object.keys(cloud.dirty).length===0 && !cloud.flushing'), null, { timeout:20000 }); await p.waitForTimeout(300);
  const m1b = await E(p, `menuItems[0]`);
  assert(m1b.photo!==m1.photo && m1b.thumbFor===m1b.photo && m1b.thumb!==m1.thumb, 'new photo gets its own small copy');
  // Older photo without a small copy: filled in the background
  const old = (await p.evaluate(async d => (await (await fetch('/api/photos?outlet=rimjhim', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ dataUrl:d }) })).json()).url, await E(p, '__big(3)')));
  await E(p, `menuItems.push({id:'m2',name:'Aloo Paratha',category:'Paratha',price:70,veg:'veg',active:true,photo:${JSON.stringify(old)},recipe:[],sop:[]}); saveMenu(); thumbFillRan = false; renderAll();`);
  await p.waitForFunction(() => window.__ev(`(function(){ var m = menuItems.find(function(x){ return x.id==='m2'; }); return m && m.thumbFor===m.photo; })()`), null, { timeout:20000 });
  assert(/^\/api\/photos\//.test(await E(p, `menuItems.find(function(x){ return x.id==='m2'; }).thumb`)), 'older photo got its small copy in the background');
  await p.waitForFunction(() => window.__ev('Object.keys(cloud.dirty).length===0 && !cloud.flushing'), null, { timeout:20000 }); await p.waitForTimeout(500);
  const srv = (await p.evaluate(async () => (await (await fetch('/api/data?outlet=rimjhim')).json()).items.menu_v1.value));
  assert(srv.every(m => m.thumb && m.thumbFor===m.photo), 'small copies saved to the server');
  // Kept on the phone: the service worker serves a photo from its own store the second time
  await p.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; });
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout:10000 });
  const th = m1b.thumb;
  await p.evaluate(async u => { await fetch(u); }, th); await p.waitForTimeout(400);
  assert(await p.evaluate(async u => !!(await (await caches.open('rimjhim-photos-v1')).match(u)), th), 'photo kept on the phone after the first view');
  assert(await p.evaluate(async () => !(await (await caches.open('rimjhim-photos-v1')).match('/api/data?outlet=rimjhim'))), 'data is never kept there');
  await E(p, 'purgeOutletCaches(null)'); await p.waitForTimeout(300);
  assert(!(await p.evaluate(async () => (await caches.keys()).includes('rimjhim-photos-v1'))), 'kept photos cleared when the phone is cleared (sign-out / other login)');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
