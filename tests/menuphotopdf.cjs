// Menu PDF with food pictures: the whole photo shows (no top / bottom cut off).
// Square photos get square picture boxes; a wide photo is fitted whole, not cropped.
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
  // Square photos: magenta band at the very top, cyan band at the very bottom, grey middle.
  const res = await p.evaluate(() => new Promise((done) => {
    function mk(w, h){ var c = document.createElement('canvas'); c.width = w; c.height = h; var x = c.getContext('2d');
      x.fillStyle = '#888888'; x.fillRect(0,0,w,h); x.fillStyle = '#FF00FF'; x.fillRect(0,0,w,Math.round(h*0.06)); x.fillStyle = '#00FFFF'; x.fillRect(0,h-Math.round(h*0.06),w,Math.round(h*0.06));
      var im = new Image(); im.src = c.toDataURL(); return im; }
    var sq = mk(400, 400), wide = mk(800, 400);
    window.__ev(`menuItems=[{id:'a',name:'Square dish',category:'Tea',price:20,active:true,photo:'/api/photos/a'},{id:'b',name:'Wide dish',category:'Tea',price:30,active:true,photo:'/api/photos/b'},{id:'c',name:'Third',category:'Tea',price:30,active:true,photo:'/api/photos/c'}];`);
    setTimeout(() => { try{
      var o = { layout:'photos', theme:'royal', size:'A4', hindi:false, note:'', skip:[] };
      var pages = window.__ev('drawMenuPages')(o, null, { '/api/photos/a':sq, '/api/photos/b':wide, '/api/photos/c':sq });
      var c = (pages.pages || pages)[0], ctx = c.getContext('2d'), d = ctx.getImageData(0, 0, c.width, c.height).data;
      function count(r,g,bb){ var n = 0; for(var i=0;i<d.length;i+=4){ if(Math.abs(d[i]-r)<12 && Math.abs(d[i+1]-g)<12 && Math.abs(d[i+2]-bb)<12) n++; } return n; }
      done({ magenta:count(255,0,255), cyan:count(0,255,255), w:c.width });
    }catch(e){ done({ err:String(e && e.stack || e) }); } }, 300);
  }));
  console.log('   pixels', JSON.stringify(res));
  // 3 photos; each band is 6% of the photo height. If the photo were cropped top / bottom, the bands would vanish.
  assert(res.magenta > 10000 && res.cyan > 10000, 'top and bottom of every photo are on the page (not cropped): magenta '+res.magenta+', cyan '+res.cyan);
  assert(Math.abs(res.magenta - res.cyan) / res.magenta < 0.15, 'top and bottom bands equally visible');
  // A dish without its own photo borrows the photo of the same dish in another style.
  const bor = await E(p, `(function(){ menuItems=[{id:'u1',name:'Onion Uttapam (oil)',category:'Uttapam',price:119,active:true,photo:'/api/photos/u1'},
      {id:'u2',name:'Onion Uttapam (Butter)',category:'Uttapam',price:139,active:true},{id:'u3',name:'Onion Uttapam (Desi ghee)',category:'Uttapam',price:149,active:true},
      {id:'r1',name:'Rava Masala Dosa (oil)',category:'Rava',price:129,active:true}];
    var rows = menuPdfSections({ skip:[] }).reduce(function(a,s){ return a.concat(s.rows); }, []);
    return rows.map(function(r){ return r.name+'='+(r.photo||'-')+(r.borrowed?'*':''); }); })()`);
  assert(JSON.stringify(bor)==='["Onion Uttapam (oil)=/api/photos/u1","Onion Uttapam (Butter)=/api/photos/u1*","Onion Uttapam (Desi ghee)=/api/photos/u1*","Rava Masala Dosa (oil)=-"]', 'Butter / Desi ghee borrow the (oil) photo; a dish with no relative stays without: '+JSON.stringify(bor));
  // 120 photos all load (a few at a time), with progress.
  const ld = await p.evaluate(() => new Promise((done) => {
    var c = document.createElement('canvas'); c.width = 40; c.height = 40; c.getContext('2d').fillRect(0,0,40,40);
    var items = []; for(var i=0;i<120;i++) items.push({ id:'d'+i, name:'Dish '+i, category:'All', price:10, active:true, photo:c.toDataURL()+'#'+i });
    window.__ev('menuItems = '+JSON.stringify(items));
    var prog = 0; window.__ev('loadMenuPhotos')({ skip:[] }, function(d, n){ prog = n; }).then(function(out){ done({ n:Object.keys(out).length, ok:Object.keys(out).filter(function(k){ return out[k]; }).length, prog:prog }); });
  }));
  assert(ld.n===120 && ld.ok===120 && ld.prog===120, '120 photos: every one loaded, progress counted: '+JSON.stringify(ld));
  console.log('ERRORS', JSON.stringify(errs)); await b.close();
})();
