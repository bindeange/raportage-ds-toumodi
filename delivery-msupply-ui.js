(function () {
    'use strict';
    const $=id=>document.getElementById(id);
    const el=s=>$('delivery-msupply-'+s);
    const period=$('livraisons-period'), dialog=el('dialog'), form=el('form');
    let month='', busy=false, resultMonth='';
    function selectedMonth(){
        const [m,y]=period.value.split('/').map(Number);
        return Number.isInteger(m)&&m>=1&&m<=12&&y>=2000&&y<=2099?`${y}-${String(m).padStart(2,'0')}`:'';
    }
    function frenchDate(date){return date.split('-').reverse().join('/');}
    function showResult(data){
        resultMonth=data.month;
        const status=el('status');
        status.textContent=`mSupply (${frenchDate(data.from)} – ${frenchDate(data.to)}) : ${data.invoices} expédition(s), ${data.imported} ligne(s) synchronisée(s), ${data.covered} déjà présente(s), ${data.issueCount} à vérifier.`;
        status.hidden=selectedMonth()!==resultMonth;
        status.style.color=data.issueCount?'#8a5612':'#17664e';
        el('issues').hidden=status.hidden||!data.issueCount;
        el('issue-count').textContent=`${data.issueCount} ligne(s) à vérifier`;
        el('issue-rows').replaceChildren();
        for(const row of data.issues){
            const tr=el('issue-rows').insertRow();
            for(const value of [row.structure,row.structureCode,row.code,row.product,row.invoice,row.date,row.quantity,row.reason])tr.insertCell().textContent=value??'';
        }
    }
    period.addEventListener('change',()=>{
        el('status').hidden=selectedMonth()!==resultMonth;
        el('issues').hidden=el('status').hidden||!el('issue-rows').rows.length;
    });
    el('open').onclick=()=>{
        if(busy)return;
        month=selectedMonth();
        if(!month){alert('Sélectionnez une période valide.');return;}
        const [year,m]=month.split('-').map(Number);
        const last=new Date(Date.UTC(year,m,0)).toISOString().slice(0,10);
        el('range').textContent=`Période : du ${frenchDate(month+'-01')} au ${frenchDate(last)} inclus`;
        el('dialog-status').textContent='';
        el('password').value='';
        dialog.showModal();
    };
    el('close').onclick=()=>{if(!busy)dialog.close();};
    dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
    dialog.addEventListener('close',()=>{el('password').value='';});
    form.onsubmit=async event=>{
        event.preventDefault();
        if(busy||!month)return;
        busy=true;
        const button=el('submit'), status=el('dialog-status'), password=el('password');
        button.disabled=el('close').disabled=el('open').disabled=period.disabled=true;
        status.textContent='Lecture des livraisons sortantes et rapprochement avec le rapportage…';
        try{
            const response=await fetch('/api/deliveries/msupply',{
                method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+window.clinicalToken},
                body:JSON.stringify({month,username:el('username').value,password:password.value})
            });
            const data=await response.json().catch(()=>({}));
            if(response.status===401&&window.sessionExpired)window.sessionExpired();
            if(!response.ok||!data.ok)throw Error(data.error||'Synchronisation impossible. Réessayez.');
            showResult(data);
            dialog.close();
            await loadDistrictLivraisons();
        }catch(error){status.textContent=error.message||'Connexion impossible.';}
        finally{password.value='';busy=false;button.disabled=el('close').disabled=el('open').disabled=period.disabled=false;}
    };
})();
