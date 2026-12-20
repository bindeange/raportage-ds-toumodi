// Service worker du PWA Inventaire : fichiers de l'application en cache pour le hors-ligne.
// Les réponses de l'API (/api/*) ne sont jamais mises en cache : elles sont authentifiées.
const V='inventaire-v12-acces-direct';
const SHELL=['/inventaire/','/inventaire/index.html','/inventaire/sync.js','/inventaire/options.html','/inventaire/gestion.html','/inventaire/options.js','/inventaire/manifest.webmanifest','/inventaire/icon.svg','/inventaire/icon-192.png','/inventaire/icon-512.png'];
const LIBS=['https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js','https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js','https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js'];
self.addEventListener('install',e=>{e.waitUntil((async()=>{const c=await caches.open(V);await c.addAll(SHELL);await Promise.all(LIBS.map(u=>c.add(new Request(u,{mode:'no-cors'})).catch(()=>{})));self.skipWaiting()})())});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('inventaire-')&&x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=='GET'||r.headers.has('Authorization'))return;
 if(u.origin===self.location.origin&&!u.pathname.startsWith('/inventaire/'))return;
 e.respondWith(caches.match(r,{ignoreSearch:true}).then(hit=>{
  const net=fetch(r).then(n=>{if(n&&(n.ok||n.type==='opaque')){const c=n.clone();caches.open(V).then(x=>x.put(r,c))}return n}).catch(()=>null);
  return hit||net.then(n=>n||(r.mode==='navigate'?caches.match('/inventaire/index.html'):Response.error()));
 }));
});
