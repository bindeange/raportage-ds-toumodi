(function(root){
'use strict';
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
const tokens=s=>normalize(s).replace(/(\d),(?=\d)/g,'$1.').match(/[a-z]+|\d+(?:\.\d+)?/g)||[];
const signature=s=>tokens(s).join(' ');
const generic=new Set('comprime comprimes gelule gelules capsule capsules solution solutions injectable injectables poudre poudres sirop suspension suspensions flacon flacons ampoule ampoules boite boites sachet sachets unite unites dose doses dosage doses gel gels creme cremes pommade pommades goutte gouttes orale oral per tube tubes retard adulte enfant enfants pour avec sans libération liberation pellicule pellicules dispersible dispersibles'.split(' '));
const words=ts=>new Set(ts.filter(x=>/^[a-z]{3,}$/.test(x)&&!generic.has(x)));
const indexes=new WeakMap();
function index(products){
 if(indexes.has(products))return indexes.get(products);
 const entries=products.map(item=>{
  const ts=tokens(item.name);
  return {item,normalized:normalize(item.name),code:normalize(item.code||item.cip||''),sig:ts.join(' '),words:words(ts),numbers:ts.filter(x=>/^\d/.test(x)).sort().join('|')};
 });
 indexes.set(products,entries);return entries;
}
const label=p=>String(p.name)+(p.cip?' · CIP '+p.cip:'')+(p.unit?' · '+p.unit:'');
function recognizeLocal(name,products){
 const direct=products.filter(p=>normalize(p.name)===normalize(name));
 return {product:direct.length===1?direct[0]:null,ambiguous:direct.length>1};
}
function compare(name,products,limit=8){
 const q=signature(name),qNorm=normalize(name),qTokens=tokens(name),qWords=words(qTokens),qNumbers=qTokens.filter(x=>/^\d/.test(x)).sort().join('|');
 return index(products).map(p=>{
  const sig=p.sig,pWords=p.words;
  const sameNumbers=qNumbers===p.numbers;
  // Les dosages restent significatifs. Seul le libellé intégral ou le code exact
  // est affiché comme exact ; les autres rapprochements exigent confirmation.
  const exact=qNorm===p.normalized||!!p.code&&p.code===qNorm;
  const common=[...qWords].filter(w=>pWords.has(w)).length;
  const related=common>0||qWords.size>0&&pWords.size>0&&q&&sig&&(q.includes(sig)||sig.includes(q))&&Math.min(q.length,sig.length)>=5;
  const score=exact?1000:!related?0:20*common+20*common/Math.max(qWords.size,pWords.size,1)+(sameNumbers?15:0)+(q===sig?25:0);
  return {item:p.item,exact,score,sameNumbers};
 }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||String(a.item.name).localeCompare(String(b.item.name),'fr')).slice(0,limit);
}
const api={normalize,recognizeLocal,compare,label};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CountRecognition=api;
})(typeof globalThis!=='undefined'?globalThis:this);
