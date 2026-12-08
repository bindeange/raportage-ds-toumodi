const { url } = require('./pnls-download');

const origin = 'https://fileactive-pnlsci.bluesquare.org';
const login = origin + '/login/?next=/active_list/homepage/';
const maxBytes = 8 * 1024 * 1024;
const remoteError = message => Object.assign(new Error(message), { status:502 });
function reader(fetcher = fetch, env = process.env) {
    const jar = new Map();
    let signedIn;
    async function request(address, init={}, timeout=15000) {
        if(new URL(address).origin!==origin)throw remoteError('Adresse PNLS-CI inattendue.');
        const headers = new Headers(init.headers);
        if(jar.size)headers.set('Cookie',[...jar.values()].join('; '));
        const response=await fetcher(address,{...init,headers,redirect:'manual',signal:AbortSignal.timeout(timeout)});
        const raw=response.headers.getSetCookie?.() || response.headers.get('set-cookie')?.split(/,(?=\s*[^=;,\s]+=)/) || [];
        for(const cookie of raw){
            const pair=cookie.split(';')[0].trim();
            const key=pair.split('=')[0];
            if(key)jar.set(key,pair);
        }
        return response;
    }
    async function authenticate(){
        if(env.PNLS_SESSION_COOKIE){
            for(const pair of env.PNLS_SESSION_COOKIE.split(';').map(s=>s.trim())){
                if(pair.includes('='))jar.set(pair.split('=')[0],pair);
            }
            return;
        }
        if(!env.PNLS_USERNAME||!env.PNLS_PASSWORD)throw Object.assign(
            new Error('Configurez les accès PNLS-CI du serveur avant de synchroniser.'),{status:503});
        const page=await request(login);
        if(!page.ok)throw remoteError('Le formulaire de connexion PNLS-CI est indisponible.');
        const tag=(await page.text()).match(/<input\b[^>]*\bname=["']csrfmiddlewaretoken["'][^>]*>/i)?.[0];
        const token=tag?.match(/\bvalue=["']([a-z0-9]+)["']/i)?.[1];
        if(!token)throw remoteError('Le formulaire PNLS-CI a changé ou demande une connexion interactive.');
        const body=new URLSearchParams({username:env.PNLS_USERNAME,password:env.PNLS_PASSWORD,
            csrfmiddlewaretoken:token,next:'/active_list/homepage/'});
        const response=await request(login,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',
            Origin:origin,Referer:login},body});
        const location=response.headers.get('location');
        if(!location||![302,303].includes(response.status)){
            throw remoteError('Connexion PNLS-CI refusée ou authentification interactive requise.');
        }
        const next=new URL(location,origin);
        if(next.origin!==origin||next.pathname!=='/active_list/homepage/'){
            throw remoteError('Le serveur PNLS-CI demande une étape de connexion supplémentaire.');
        }
    }
    async function download(id,month,year){
        const address=url(id,month,year);
        if(!address)throw remoteError('Structure ou période PNLS-CI inconnue.');
        signedIn??=authenticate();
        await signedIn;
        const response=await request(address,{},90000);
        if(!response.ok||!response.headers.get('content-disposition')?.toLowerCase().includes('.xlsx')){
            throw remoteError('PNLS-CI n’a pas fourni de classeur Excel. Vérifiez la connexion et les droits.');
        }
        const chunks=[];
        let bytes=0;
        for await(const chunk of response.body){
            bytes+=chunk.length;
            if(bytes>maxBytes)throw remoteError('Le classeur PNLS-CI dépasse 8 Mo.');
            chunks.push(chunk);
        }
        const buffer=Buffer.concat(chunks);
        if(buffer[0]!==0x50||buffer[1]!==0x4b)throw remoteError('Le fichier PNLS-CI reçu est illisible.');
        return buffer;
    };
    async function transfer(id, month, year, workbook, filename){
        if(!url(id,month,year))throw remoteError('Structure ou période Bluesquare inconnue.');
        signedIn??=authenticate();
        await signedIn;
        const period=year+'-'+String(month).padStart(2,'0');
        const uploadPage=origin+'/active_list/upload/';
        const validationPage=origin+'/active_list/validation/';
        async function json(address,init){
            const response=await request(address,init);
            if(!response.ok||!response.headers.get('content-type')?.includes('application/json')){
                throw remoteError('Bluesquare a refusé la demande. Vérifiez les droits du compte.');
            }
            return response.json();
        }
        async function readReport(){
            const data=await json(origin+'/active_list/validation_detail_api/'+id+'/'+period+'/');
            if(String(data?.org_unit?.id)!==id||data.month!==period||!data.row||!Array.isArray(data.imports)){
                throw remoteError('Bluesquare n’a pas confirmé la structure et la période.');
            }
            return data;
        }
        const previous=await readReport();
        if(previous.imports.length||!['missing','never'].includes(previous.row.status)){
            throw Object.assign(new Error('Un rapport existe déjà sur Bluesquare pour cette période. Consultez-le dans Validation District.'),{status:409,remoteExists:true});
        }
        const page=await request(uploadPage);
        const csrf=page.ok&&(await page.text()).match(/<input\b[^>]*\bname=["']csrfmiddlewaretoken["'][^>]*>/i)?.[0]
            ?.match(/\bvalue=["']([a-z0-9]+)["']/i)?.[1];
        if(!csrf)throw remoteError('Le compte Bluesquare du serveur doit avoir accès au formulaire de dépôt.');
        const form=new FormData();
        form.set('csrfmiddlewaretoken',csrf);
        form.set('org_unit_id',id);
        form.set('period',period);
        form.set('bypass','');
        form.set('file',new Blob([workbook],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),filename);
        try{
            const uploaded=await json(uploadPage,{method:'POST',body:form,headers:{Origin:origin,Referer:uploadPage,'X-Requested-With':'XMLHttpRequest'}});
            if(typeof uploaded?.message!=='string'||!uploaded.message.trim())throw remoteError('Dépôt non confirmé.');
        }catch{
            throw remoteError('Dépôt non confirmé par Bluesquare. Vérifiez l’historique avant de réessayer.');
        }
        try{
            const received=await readReport();
            if(received.imports.length!==1||received.imports[0].source!=='Excel')return {status:'check_remote'};
            if(received.row.status==='validated')return {status:'validated'};
            const csrfCookie=jar.get('csrftoken')?.slice('csrftoken='.length);
            if(received.can_validate!==true||!csrfCookie||!['pending','new_data'].includes(received.row.status)){
                return {status:'submitted'};
            }
            const approval=await request(origin+'/active_list/validation_submit_api/',{
                method:'POST',
                headers:{'Content-Type':'application/json','X-CSRFToken':csrfCookie,Origin:origin,Referer:validationPage},
                body:JSON.stringify({org_unit_id:Number(id),level:'DISTRICT',month:period,status:'OK',comment:''})
            });
            if(!approval.ok)return {status:'submitted'};
            const verified=await readReport();
            return {status:verified.row.status==='validated'?'validated':'submitted'};
        }catch{
            return {status:'check_remote'};
        }
    }
    download.transfer=transfer;
    return download;
}
module.exports={reader};
