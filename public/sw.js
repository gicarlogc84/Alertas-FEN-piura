// Cache only the app shell. API, sessions, submissions and readings always use the network.
const CACHE='alerta-rio-shell-cf-v3';
const SHELL=['/','/manifest.webmanifest','/static/icon-192.png','/static/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('alerta-rio-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api')||u.pathname==='/share'||u.pathname==='/health')return;
  if(e.request.mode==='navigate'&&u.pathname==='/'){
    e.respondWith(fetch(e.request).catch(async()=>await caches.match('/')||Response.error()));
  }else if(SHELL.includes(u.pathname)){
    e.respondWith(fetch(e.request).catch(async()=>await caches.match(u.pathname)||Response.error()));
  }
});
