const CACHE='inventaire-bureau-catalogue-complet-unites-2';
const paths=['facturation.html','facturation.js','facturation.css','billing-vault.js','billing-barcode.js','index.html','mobile.html','xlsx.min.js','manifest.json','bureau.webmanifest','bureau.css','bureau.js','comptabilite.html','compta.css','compta.js','./','options.html','icon-192.png','icon-512.png','archives-v1.html','sync.js','gestion.html','options.js','collaboratif.js','apk-installation.svg','finance.js','compta.webmanifest','count-recognition.js'].map(p=>new URL(p,self.registration.scope).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(paths.slice(0,16));await Promise.allSettled(paths.slice(16).map(p=>c.add(p)));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE&&key.startsWith('inventaire-bureau-'))await caches.delete(key);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);u.search='';u.hash='';
 if(req.method!=='GET'||!paths.includes(u.href)||req.headers.has('Authorization'))return;
 e.respondWith((async()=>{const c=await caches.open(CACHE);
 try{const r=await fetch(req);if(r.ok&&!r.redirected)await c.put(u.href,r.clone());return r}
 catch{return (await c.match(u.href))||Response.error()}
 })());
});

