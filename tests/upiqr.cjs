// Counter settings → Upload the shop's UPI QR photo: the UPI ID (and name) are read from the QR so the Counter shows
// a QR with the bill amount; the photo is kept and shown at payment when there is no UPI ID; billing logins see it.
const { chromium } = require(process.env.PW_MODULE || 'playwright');
const fs = require('fs');
const HTML = fs.readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'),'utf8').replace('\n})();\n</script>', '\nwindow.__ev=function(c){return eval(c);};\n})();\n</script>');
const E = (p, c) => p.evaluate(x => window.__ev(x), c);
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
async function open(b, id, pw){
  const p = await (await b.newContext({ viewport:{width:400,height:850} })).newPage();
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => u.pathname === '/', r => r.fulfill({ status:200, contentType:'text/html', body: HTML }));
  await p.goto('http://127.0.0.1:8787/'); await p.waitForSelector('#loginBg.on');
  if(id) await p.fill('#loginId', id); await p.fill('#loginPin', pw); await p.click('#loginGo'); await p.waitForFunction(() => (!document.querySelector('#loginBg.on') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')) || (document.getElementById('loginErr')||{}).textContent, null, { timeout:60000 }).catch(() => console.log('NOTE: sign-in not finished after 60 s')); await p.evaluate(() => (document.getElementById('loginErr')||{}).textContent || '').then((m) => { if(m) console.log('NOTE: sign-in says: '+m); }).catch(()=>{}); await p.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await p.waitForTimeout(2500); return p;
}
// A QR (PNG, white border) for some text, made in the page with the app's own QR library.
async function qrPng(p, text){
  const d = await E(p, `ensureQrLib().then(function(){ var q = qrcode(0, "M"); q.addData(${JSON.stringify(text)}); q.make();
    var n = q.getModuleCount(), cs = 10, m = 4, c = document.createElement("canvas"); c.width = c.height = (n + m*2) * cs; var x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.fillStyle = "#000";
    for(var r=0;r<n;r++) for(var k=0;k<n;k++) if(q.isDark(r,k)) x.fillRect((k+m)*cs, (r+m)*cs, cs, cs);
    return c.toDataURL("image/png"); })`);
  return Buffer.from(d.split(',')[1], 'base64');
}
async function upload(p, buf, camera){
  await p.click('#up_qrpick'); await p.waitForTimeout(100);
  const fc = p.waitForEvent('filechooser');
  await p.click('#dlgBtns button:nth-child('+(camera?1:2)+')');
  await (await fc).setFiles({ name:'qr.png', mimeType:'image/png', buffer:buf });
  await p.waitForFunction(() => !window.__ev || (!window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing') && /Synced|Saved/.test((document.getElementById('saveStatus')||{}).textContent||'')), null, { timeout:30000 }).catch(()=>{}); await p.waitForTimeout(2500);
}
(async () => {
  const b = await chromium.launch();
  const O = await open(b, '', '1234');
  // Text parsing: upi:// links and Bharat QR (EMV)
  const emvPa = 'rimjhim.cafe@okhdfc', emv26 = '0010A000000524' + '01' + String(emvPa.length).padStart(2,'0') + emvPa;
  const emv = '000201010211' + '26' + String(emv26.length).padStart(2,'0') + emv26 + '5204581253033565802IN' + '5912Rimjhim Cafe' + '6005Noida6304ABCD';
  assert(JSON.stringify(await E(O, `readUpiFromQrText('upi://pay?pa=rimjhimcafe@okaxis&pn=Rimjhim%20Cafe&mc=5812&cu=INR')`))==='{"id":"rimjhimcafe@okaxis","name":"Rimjhim Cafe"}', 'reads pa / pn from a upi:// QR');
  assert(JSON.stringify(await E(O, `readUpiFromQrText(${JSON.stringify(emv)})`))==='{"id":"rimjhim.cafe@okhdfc","name":"Rimjhim Cafe"}', 'reads the UPI ID from a Bharat QR');
  assert(await E(O, `readUpiFromQrText('https://example.com')`)===null, 'a non-UPI QR gives nothing');
  // Upload a real QR photo in Counter settings
  await E(O, `settings.upiId=''; settings.upiName=''; settings.upiQrPhoto=''; saveSettings(); showView('counter'); renderAll(); openUpiSettings();`);
  assert(/upload a photo of the shop’s UPI QR/.test(await O.textContent('#sheet')), 'settings explain the QR upload');
  await upload(O, await qrPng(O, 'upi://pay?pa=rimjhimcafe@okaxis&pn=Rimjhim%20Cafe&cu=INR'), false);
  assert(await O.inputValue('#up_id')==='rimjhimcafe@okaxis' && await O.inputValue('#up_name')==='Rimjhim Cafe', 'UPI ID and name filled in from the QR photo');
  assert(/UPI ID read from the QR: rimjhimcafe@okaxis/.test(await O.textContent('#sheet')) && await O.$('#sheet img[alt="Shop QR"]'), 'says what it read and shows the photo');
  await O.click('#up_save'); await O.waitForTimeout(300);
  assert(await E(O, 'settings.upiId')==='rimjhimcafe@okaxis' && /^\/api\/photos\//.test(await E(O, 'settings.upiQrPhoto')), 'saved: UPI ID and the QR photo');
  // Bill → UPI shows a QR with the amount
  await E(O, `menuItems=[{id:'chai',name:'Chai',category:'Tea',price:20,veg:'veg',active:true}]; saveMenu(); renderAll();`);
  await O.click('.ctile[data-add="chai"]'); await O.click('#ct_go'); await O.click('[data-pay="upi"]'); await O.waitForTimeout(600);
  assert(await O.$('#pp_qr svg') && /rimjhimcafe@okaxis/.test(await O.textContent('#sheet')), 'pay by UPI: QR with the bill amount');
  await O.click('#pp_back'); await E(O, 'closeForm()');
  // A QR that can't be read (plain picture): photo kept, shown at payment when there's no UPI ID
  await E(O, `settings.upiId=''; saveSettings(); openUpiSettings();`); await O.fill('#up_id', '');
  const plain = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await upload(O, plain, true);
  assert(/Couldn’t read the QR in this photo/.test(await O.textContent('#sheet')) && await O.inputValue('#up_id')==='', 'unreadable photo: says so, UPI ID left empty');
  await O.click('#up_save'); await O.waitForTimeout(300);
  const qp = await E(O, 'settings.upiQrPhoto');
  await O.click('#ct_go'); await O.click('[data-pay="upi"]'); await O.waitForTimeout(400);
  assert(await O.$('#sheet img[alt="Shop UPI QR"]') && /Customer scans and types ₹20/.test(await O.textContent('#sheet')), 'no UPI ID: the shop QR photo is shown with the amount to type');
  await O.click('#pp_back'); await E(O, 'closeForm()');
  // Wait until the owner's settings are saved on the server (not a fixed pause: CI machines are slower).
  await O.waitForFunction(() => window.__ev && !window.__ev('Object.keys(cloud.dirty).length') && !window.__ev('cloud.flushing'), null, { timeout:30000 }); await O.waitForTimeout(300);
  // A billing login gets the photo too
  await O.evaluate(async () => fetch('/api/users', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ login:'desk-1', outlet:'rimjhim', name:'Desk', access:'billing', password:'desk12345' }) }));
  const D = await open(b, 'desk-1', 'desk12345');
  assert(await E(D, 'settings.upiQrPhoto')===qp && await D.evaluate(async u => (await fetch(u)).status, qp)===200, 'billing login sees and can open the shop QR photo');
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
