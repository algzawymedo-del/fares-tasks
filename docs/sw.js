/* فارس لا يهاب التجربة — service worker (نسخة الويب 3.0) */
var CACHE = "fares-v3.0.0";
var SHELL = ["./", "./index.html", "./manifest.webmanifest",
             "./icon-192.png", "./icon-512.png",
             "./icon-192-maskable.png", "./icon-512-maskable.png"];

self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){
    return c.addAll(SHELL).catch(function(){ return null; });
  }).then(function(){ return self.skipWaiting(); }));
});

self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.map(function(k){ if(k !== CACHE) return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

self.addEventListener("fetch", function(e){
  var req = e.request;
  if(req.method !== "GET") return;
  var url = new URL(req.url);

  /* الاقتباسات والافادة: الشبكة الأول، ولو مفيش نت نستخدم المخزّن */
  if(/quotes-daily\.json|feed-shared\.json/.test(url.pathname)){
    e.respondWith(
      fetch(req).then(function(r){
        var copy = r.clone();
        caches.open(CACHE).then(function(c){ c.put(req, copy); });
        return r;
      }).catch(function(){
        return caches.match(req).then(function(r){ return r || new Response("{}", { headers: { "Content-Type": "application/json" } }); });
      })
    );
    return;
  }

  /* الصفحة نفسها: الشبكة الأول (عشان التحديثات توصل)، ولو مفيش نت من الكاش */
  if(req.mode === "navigate" || url.pathname === "/fares-tasks/" || /\/index\.html$/.test(url.pathname)){
    e.respondWith(
      fetch(req).then(function(r){
        var copy = r.clone();
        caches.open(CACHE).then(function(c){ c.put("./index.html", copy); });
        return r;
      }).catch(function(){
        return caches.match("./index.html").then(function(r){ return r || caches.match("./"); });
      })
    );
    return;
  }

  /* الباقي (أيقونات، manifest): الكاش الأول */
  e.respondWith(
    caches.match(req).then(function(hit){
      return hit || fetch(req).then(function(r){
        if(r && r.ok && url.origin === location.origin){
          var copy = r.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); });
        }
        return r;
      });
    }).catch(function(){ return caches.match("./index.html"); })
  );
});

self.addEventListener("notificationclick", function(e){
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then(function(list){
    for(var i = 0; i < list.length; i++){ if("focus" in list[i]) return list[i].focus(); }
    if(self.clients.openWindow) return self.clients.openWindow("./");
  }));
});
