/* Paramètres (admin) */
const lst=k=>S[k].map((x,i)=>`<div class=rw>${esc(x)}<button onclick="del('${k}',${i})">🗑</button></div>`).join('')+`<button class=b onclick="add('${k}')">+ Ajouter</button>`;
function setView(){app.innerHTML=hdr('Paramètres',1)+`<div class=ct>${linksDS()}<div class=professional-actions><button class=b onclick="professionalSettings()">Fiabilité, sauvegarde et sécurité</button><button class="b alt" onclick="scannerDiagnostics()">Diagnostic DataMatrix</button></div><h3>Utilisateurs</h3>${S.users.map((u,i)=>`<div class=rw>${esc(u.n)} (${u.r})<span><button onclick=pw(${i})>🔑</button><button onclick=delU(${i})>🗑</button></span></div>`).join('')}<button class=b onclick=addU()>+ Utilisateur</button><h3>Programmes</h3>${lst('progs')}<h3>Unités de comptage</h3>${lst('units')}<h3>Catalogue et prix du District</h3><button class=b onclick=districtCatalogueSync()>Synchroniser avec le District</button><small>La base Neon est accessible via le District. Les écritures comptables locales restent sur l’appareil.</small><h3>Open mSupply</h3><label>Identifiant du magasin (ou collez l'URL du site)</label><input value="${esc(S.oms.store)}" onchange="S.oms.store=(this.value.match(/[0-9A-Fa-f]{32}/)||[this.value.trim()])[0].toUpperCase();save();this.value=S.oms.store"><small>Compte : ${esc(S.oms.user||'non connecté')}</small><button class=b onclick="S.oms.token='';save();alert('Déconnecté')">Déconnecter Open mSupply</button><h3>Serveur local Open mSupply</h3><input value="${esc(S.server)}" placeholder="http://192.168.0.104:8080" onchange="S.server=this.value.trim();save()"><small>Ou scannez le QR affiché par le serveur (▦ sur l'accueil).</small></div>`}
function add(k){const v=prompt('Nom :');if(v){S[k].push(v.trim());save();R()}}
function del(k,i){if(confirm('Supprimer '+S[k][i]+' ?')){S[k].splice(i,1);save();R()}}
function addU(){localUserForm(-1)}
function pw(index){localUserForm(index)}
function localUserForm(index){
 if(U?.r!=='admin')return alert('Réservé à l’administrateur local.');const user=index>=0?S.users[index]:null;if(index>=0&&!user)return;
 stockSheet(sheetHeader(user?'Modifier le mot de passe':'Ajouter un utilisateur','Compte personnel de cet appareil')+`<label for=user-name>Nom d’utilisateur</label><input id=user-name maxlength=120 autocomplete=username value="${esc(user?.n||'')}" ${user?'readonly':''}><label for=user-password>Nouveau mot de passe</label><input id=user-password type=password minlength=8 autocomplete=new-password placeholder="8 caractères minimum"><label for=user-confirm>Confirmer le mot de passe</label><input id=user-confirm type=password autocomplete=new-password>${user?'':`<label for=user-role>Rôle local</label><select id=user-role><option value=agent>Agent</option><option value=admin>Administrateur local</option></select>`}<p id=user-error class=ex role=alert></p><button class=b onclick="saveLocalUser(${index})">Enregistrer l’utilisateur</button><button class="b alt" onclick=closeM()>Retour</button>`);
}
function saveLocalUser(index){
 if(U?.r!=='admin')return;const name=$('#user-name').value.trim(),password=$('#user-password').value;
 if(!name||password.length<8||password!==$('#user-confirm').value){$('#user-error').textContent='Vérifiez le nom et les deux mots de passe (8 caractères minimum).';return;}
 if(index<0&&S.users.some(user=>user.n.toLocaleLowerCase('fr')===name.toLocaleLowerCase('fr'))){$('#user-error').textContent='Ce nom d’utilisateur existe déjà.';return;}
 if(index>=0){if(!S.users[index])return;S.users[index].h=sha(S.users[index].n+':'+password);}else S.users.push({n:name,h:sha(name+':'+password),r:$('#user-role').value==='admin'?'admin':'agent'});
 save();closeM();R();
}
function delU(i){const u=S.users[i];if(u.n==U.n)return alert('Impossible de supprimer votre propre compte');if(confirm('Supprimer '+u.n+' ?')){S.users.splice(i,1);save();R()}}

if(typeof window.addEventListener==='function'){
 window.addEventListener('online',()=>void automaticSync());
 window.addEventListener('focus',()=>void automaticSync());
 setInterval(()=>void automaticSync(),60000);
}
if(!NativeRuntime.recovery()&&recoverCountPrices())save();
restoreDeviceAuth();if(NativeRuntime.enabled&&U&&!NativeRuntime.recovery()){NativeRuntime.applyResults();save()}if(neonSession)void automaticSync();
R();if(!window.InventaireAndroid && 'serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
