
function sha(a){function rr(v,x){return(v>>>x)|(v<<(32-x))}a=unescape(encodeURIComponent(a));var mp=Math.pow,mw=mp(2,32),r='',w=[],abl=a.length*8,h=[],k=[],pc=0,ic={};
for(var c=2;pc<64;c++)if(!ic[c]){for(var i=0;i<313;i+=c)ic[i]=c;h[pc]=(mp(c,.5)*mw)|0;k[pc++]=(mp(c,1/3)*mw)|0}
a+='\x80';while(a.length%64-56)a+='\x00';for(i=0;i<a.length;i++)w[i>>2]|=a.charCodeAt(i)<<((3-i)%4)*8;w[w.length]=(abl/mw)|0;w[w.length]=abl;
for(var j=0;j<w.length;){var x=w.slice(j,j+=16),o=h;h=h.slice(0,8);for(i=0;i<64;i++){var w15=x[i-15],w2=x[i-2],A=h[0],e=h[4];
var t1=h[7]+(rr(e,6)^rr(e,11)^rr(e,25))+((e&h[5])^(~e&h[6]))+k[i]+(x[i]=i<16?x[i]:(x[i-16]+(rr(w15,7)^rr(w15,18)^(w15>>>3))+x[i-7]+(rr(w2,17)^rr(w2,19)^(w2>>>10)))|0);
var t2=(rr(A,2)^rr(A,13)^rr(A,22))+((A&h[1])^(A&h[2])^(h[1]&h[2]));h=[(t1+t2)|0].concat(h);h[4]=(h[4]+t1)|0}
for(i=0;i<8;i++)h[i]=(h[i]+o[i])|0}
for(i=0;i<8;i++)for(j=3;j+1;j--){var b=(h[i]>>(j*8))&255;r+=(b<16?0:'')+b.toString(16)}return r}

const app=document.getElementById('app'),$=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let S=NativeRuntime.load(localStorage.getItem('inv'))||{users:[],progs:['PNLP','PEV','PNLS','PNSME','PNSR'],units:['Boîte','Plaquette','Comprimé','Flacon'],prods:{},sess:[],server:''};
let auditReady=false;
let auditBaseline=JSON.stringify({cat:S.cat||{},bc:S.bc||{},sess:S.sess||[]});
const save=()=>{
 const oldAuditLength=(S.audit||[]).length;
 const next=JSON.stringify({cat:S.cat||{},bc:S.bc||{},sess:S.sess||[]});
 if(auditReady&&U&&next!==auditBaseline){
  S.audit=S.audit||[];const before=JSON.parse(auditBaseline),after=JSON.parse(next);
  for(const section of ['cat','bc','sess']){
   const old=section==='sess'?Object.fromEntries(before[section].map(x=>[x.id,x])):before[section];
   const now=section==='sess'?Object.fromEntries(after[section].map(x=>[x.id,x])):after[section];
   const record=(section,key,before,after)=>{if(JSON.stringify(before)!==JSON.stringify(after))S.audit.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2),at:new Date().toISOString(),by:U.n,section,key,action:after==null?'delete':before==null?'create':'update',before:before??null,after:after??null})};
   for(const key of new Set([...Object.keys(old),...Object.keys(now)])){
    if(section!=='sess'){record(section,key,old[key],now[key]);continue}
    const before=old[key],after=now[key];
    const {lines:oldLines=[],...oldMeta}=before||{}, {lines:newLines=[],...newMeta}=after||{};
    record(section,key,before?oldMeta:null,after?newMeta:null);
    const left=Object.fromEntries(oldLines.map(l=>[l.id,l])),right=Object.fromEntries(newLines.map(l=>[l.id,l]));
    for(const id of new Set([...Object.keys(left),...Object.keys(right)]))record('line',key+':'+id,left[id],right[id]);
   }
  }
 }
 try{NativeRuntime.persist(S)}catch(error){if(S.audit)S.audit.splice(oldAuditLength);storageWriteFailure(error.message);throw error;}if(auditReady)invalidateCatalogCache();auditBaseline=next;
};
S.oms=S.oms||{store:'51D5E6E0858F994EAC2EA2BA9CF50574',user:'',token:''};S.items=S.items||{};S.cat=S.cat||{};S.bc=S.bc||{};S.str=S.str||[];S.cpt=S.cpt||[];if('neon' in S){delete S.neon;if(!NativeRuntime.recovery())save()}S.pendingArticles=S.pendingArticles||{};S.neonInventories=S.neonInventories||[];S.codeDetails=S.codeDetails||{};S.pendingCodes=S.pendingCodes||{};S.pendingLots=S.pendingLots||{};
let neonSession=null,neonBusy=false;
S.deviceAuth=S.deviceAuth||{};
let U=S.users.find(u=>u.n==(sessionStorage.getItem('u')||localStorage.getItem('inv-active-user'))),view='h',cur=null;
auditReady=true;
const arg=v=>esc(JSON.stringify(String(v??'')));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,5);
function modal(h){smartClose();const m=document.createElement('div');m.className='md';m.innerHTML='<div class=bx role=dialog aria-modal=true>'+h+'</div>';document.body.appendChild(m);fitModalViewport()}
function fitModalViewport(){
 const viewport=window.visualViewport;if(!viewport)return;
 document.querySelectorAll('.md').forEach(m=>{m.style.top=viewport.offsetTop+'px';m.style.height=viewport.height+'px'});
}
if(window.visualViewport){window.visualViewport.addEventListener('resize',fitModalViewport);window.visualViewport.addEventListener('scroll',fitModalViewport)}
function stockSheet(h){closeM();modal(h);$('.md .bx').classList.add('stock-sheet')}
const sheetHeader=(title,subtitle='',back='closeM()')=>`<div class=sheet-title><div><h3>${esc(title)}</h3>${subtitle?'<p>'+esc(subtitle)+'</p>':''}</div><button type=button aria-label=Fermer onclick="${back}">×</button></div>`;
const closeM=()=>document.querySelectorAll('.md').forEach(e=>e.remove());
const opts=(a,v)=>a.map(x=>`<option ${x==v?'selected':''}>${esc(x)}</option>`).join('');
const fab=a=>smartDock(a.map(([label,action,icon])=>dockButton(icon||'add',label,action)).join(''),true);
const hdr=(t,back)=>`<header>${back?'<button onclick="go(\'h\')">←</button>':'<span></span>'}<b>${esc(t)}</b><span><button onclick="logout()">⏻</button></span></header>`;
function go(v,id){view=v;if(id)cur=id;R()}
function logout(){pcScanner=null;pcPending=null;closeM();window.InvCollab?.clear();sessionStorage.removeItem('u');localStorage.removeItem('inv-active-user');U=null;neonSession=null;R()}
function R(){if(NativeRuntime.recovery())return storageRecoveryScreen();if(!U)return login();if(view==='collab'&&window.InvCollab)return InvCollab.render();({s:sessView,set:setView,p:prodView,st:strView,c:cptView}[view]||home)();if(view!='s')app.insertAdjacentHTML('beforeend',nav());if(view==='h'&&typeof pcScannerFromLink==='function')pcScannerFromLink()}

/* Connexion */
function linksDS(){return window.InventaireAndroid?'':'<a href="/">Rapportage</a>'}
function login(){if(!S.users.length){app.innerHTML='<div class=lg><h1>Inventaire DS</h1><p>Créez votre compte personnel sur cet appareil.</p><input id=initName maxlength=120 placeholder="Votre nom" autocomplete=name><input id=init1 type=password placeholder="8 caractères minimum"><input id=init2 type=password placeholder="Confirmer le mot de passe"><button class=b id=initGo>Créer mon compte</button>'+linksDS()+'</div>';$('#initGo').onclick=()=>{const name=$('#initName').value.trim(),pass=$('#init1').value;if(!name||pass.length<8||pass!==$('#init2').value)return alert('Vérifiez les deux mots de passe (8 caractères minimum).');S.users.push({n:name,h:sha(name+':'+pass),r:'admin'});save();login();$('#ln').value=name};return;}app.innerHTML=`<div class=lg><h1>Inventaire DS</h1><input id=ln placeholder="Utilisateur" autocapitalize=off><input id=lp type=password placeholder="Mot de passe"><button class=b onclick=doLogin()>Connexion</button><small>Compte local de cet appareil. Le compte du district sert à la synchronisation.</small>${linksDS()}</div>`}
function doLogin(){const n=$('#ln').value.trim(),u=S.users.find(x=>x.n==n&&x.h==sha(n+':'+$('#lp').value));if(!u)return alert('Identifiants incorrects');U=u;sessionStorage.setItem('u',n);localStorage.setItem('inv-active-user',n);view='h';restoreDeviceAuth();R();void resumeOms();if(neonSession)void automaticSync();else if(navigator.onLine)void districtCatalogueSync()}
