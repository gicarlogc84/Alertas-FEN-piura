const CACHE='alerta-rio-shell-v2';
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['/','/static/manifest.webmanifest']))));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{ if(e.request.method==='GET' && new URL(e.request.url).origin===location.origin){ e.respondWith(fetch(e.request).catch(()=>caches.match(e.request))); }});