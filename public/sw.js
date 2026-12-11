// Lets the app open without internet. Always tries the network first so a new
// version shows up straight away; the saved copy is only a fallback. Data calls
// (/api/...) are never cached here - the app keeps its own offline copy.
var CACHE = "rimjhim-shell-v2";
// Photos never change once saved (each new photo gets a new address), so a photo opened once is kept on the phone
// and shown at once next time, also offline. The app clears this when someone signs out.
var PHOTOS = "rimjhim-photos-v1", PHOTO_MAX = 800;
var PHOTO_RE = /^\/api\/(photos|cust\/photo)\/[a-f0-9]{32}$/;
var SHELL = ["./", "index.html", "vendor/chart.umd.js", "vendor/qrcode.js", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(SHELL); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k!==CACHE && k!==PHOTOS; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener("fetch", function(e){
  var url = new URL(e.request.url);
  if(e.request.method==="GET" && url.origin===location.origin && PHOTO_RE.test(url.pathname)){
    e.respondWith(caches.open(PHOTOS).then(function(c){
      return c.match(e.request).then(function(hit){
        if(hit) return hit;
        return fetch(e.request).then(function(res){
          if(res.ok){ c.put(e.request, res.clone()).then(function(){ return c.keys(); }).then(function(ks){ if(ks.length > PHOTO_MAX) return Promise.all(ks.slice(0, ks.length - PHOTO_MAX).map(function(k){ return c.delete(k); })); }).catch(function(){}); }
          return res;
        });
      });
    }));
    return;
  }
  if(e.request.method!=="GET" || url.origin!==location.origin || url.pathname.indexOf("/api/")===0) return;
  if(/\/build\.json$/.test(url.pathname)) return;   // version check: always straight from the server, never cached
  e.respondWith(fetch(e.request).then(function(res){
    if(res.ok){ var copy = res.clone(); caches.open(CACHE).then(function(c){ c.put(e.request, copy); }); }
    return res;
  }).catch(function(){
    return caches.match(e.request).then(function(hit){ return hit || caches.match("index.html"); });
  }));
});
