const CACHE='inventaire-bureau-4-5-prix';
const paths=['mobile.html','index.html','xlsx.min.js','manifest.json','bureau.css','bureau.js','./','options.html','icon-192.png','icon-512.png','archives-v1.html','sync.js','gestion.html','options.js','collaboratif.js'].map(p=>new URL(p,self.registration.scope).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(paths.slice(0,7));await Promise.allSettled(paths.slice(7).map(p=>c.add(p)));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);u.search='';
 if(req.method!=='GET'||!paths.includes(u.href)||req.headers.has('Authorization'))return;
 e.respondWith((async()=>{const c=await caches.open(CACHE);
 try{const r=await fetch(req);if(r.ok&&!r.redirected)await c.put(u.href,r.clone());return r}
 catch{ return (await c.match(u.href))||(req.mode==='navigate'&&await c.match(paths[0]))||Response.error() }
 })());
});
