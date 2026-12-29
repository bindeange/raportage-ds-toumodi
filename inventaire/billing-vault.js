/* Financial offline store: encrypted data, local unlock, compare-and-swap writes. */
'use strict';
window.createBillingVault=(DB)=>{
 const enc=new TextEncoder(),dec=new TextDecoder();let db,key,owner,revision=0;
 const open=()=>new Promise((resolve,reject)=>{if(db)return resolve(db);const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('vault');r.onsuccess=()=>{db=r.result;resolve(db)};r.onerror=()=>reject(Error('Stockage local indisponible.'))});
 const read=async()=>{await open();return new Promise((resolve,reject)=>{const r=db.transaction('vault').objectStore('vault').get('main');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(Error('Lecture locale impossible.'))})};
 const derive=async(pass,salt)=>crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']),{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 async function unlock(pass,initial){
  if(!crypto.subtle)throw Error('Ouvrez cette application en HTTPS.');
  const row=await read();
  if(!row){if(!initial)throw Error('Connectez-vous une première fois avec Internet.');if(pass.length<8)throw Error('Choisissez un code local de 8 caractères au moins.');const salt=crypto.getRandomValues(new Uint8Array(16));owner=String(initial.context.user.id);key=await derive(pass,salt);revision=0;await write(initial,salt);return initial}
  const candidate=await derive(pass,row.salt);let data;try{data=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:enc.encode('ds-billing-v1:'+row.owner)},candidate,row.bytes)))}catch{throw Error('Code local incorrect ou copie locale illisible. Aucune donnée effacée.')}
  if(initial&&String(initial.context.user.id)!==row.owner)throw Error('Cette copie locale appartient à un autre compte District.');
  key=candidate;owner=row.owner;revision=row.revision;if(initial){data.auth=initial.auth;data.context=initial.context;await write(data)}return data;
 }
 async function write(data,firstSalt){
  if(!key||String(data.context.user.id)!==owner)throw Error('Déverrouillez la copie locale de ce compte.');
  const activeKey=key,activeOwner=owner,expected=revision,current=await read(),salt=firstSalt||current?.salt,iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('ds-billing-v1:'+activeOwner)},activeKey,enc.encode(JSON.stringify(data)));
  await new Promise((resolve,reject)=>{const tx=db.transaction('vault','readwrite'),store=tx.objectStore('vault'),r=store.get('main');let conflict=false;
   r.onsuccess=()=>{if((r.result?.revision||0)!==expected){conflict=true;tx.abort();return}store.put({owner:activeOwner,salt,iv,bytes,revision:expected+1},'main')};tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(Error(conflict?'Une autre fenêtre a enregistré des données. Verrouillez puis rouvrez cette page.':'Enregistrement local impossible. Gardez cette page ouverte et exportez vos documents.'));
  });if(key===activeKey&&owner===activeOwner)revision=expected+1;
 }
 return {exists:async()=>!!await read(),unlock,write,lock:()=>{key=null;owner=null;revision=0}};
};
window.BillingVault=window.createBillingVault('ds-billing-v1');
