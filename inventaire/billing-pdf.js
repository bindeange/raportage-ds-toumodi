'use strict';
window.BillingPDF={async convert(files){
 files=Array.from(files||[]);if(!files.length)throw Error('Choisissez un PDF ou photographiez la pièce.');
 if(files.length>20)throw Error('20 pages maximum par pièce.');
 let blob,name;
 if(files.length===1&&files[0].type==='application/pdf'){blob=files[0];name=files[0].name;}
 else{
  if(files.some(f=>!/^image\/(jpeg|png|webp)$/.test(f.type)||f.size>20*1024*1024))throw Error('Choisissez un PDF seul ou des photos JPEG/PNG/WebP de 20 Mo maximum.');
  if(!window.jspdf?.jsPDF)throw Error('Le module PDF doit être chargé une première fois avec Internet.');
  const pdf=new jspdf.jsPDF();let page=0;
  for(const f of files){const bitmap=await createImageBitmap(f);try{const canvas=document.createElement('canvas'),scale=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);if(page++)pdf.addPage();const w=180,h=Math.min(267,w*canvas.height/canvas.width),width=h*canvas.width/canvas.height;pdf.addImage(canvas.toDataURL('image/jpeg',.8),'JPEG',(210-width)/2,15,width,h);canvas.width=canvas.height=0;}finally{bitmap.close()}}
  blob=pdf.output('blob');name='Piece-fournisseur-'+new Date().toISOString().slice(0,10)+'.pdf';
 }
 if(blob.size>8*1024*1024)throw Error('Le PDF dépasse 8 Mo : réduisez le nombre de pages.');
 const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(Error('Pièce illisible.'));r.readAsDataURL(blob)});
 return {id:crypto.randomUUID(),name,data,size:blob.size};
}};
