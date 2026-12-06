const { url } = require('./pnls-download');

const origin = 'https://fileactive-pnlsci.bluesquare.org';
const login = origin + '/login/?next=/active_list/homepage/';
const maxBytes = 8 * 1024 * 1024;
const remoteError = message => Object.assign(new Error(message), { status:502 });
function reader(fetcher = fetch, env = process.env) {
    const jar = new Map();
    let signedIn;
    async function request(address, init={}) {
        if(new URL(address).origin!==origin)throw remoteError('Adresse PNLS-CI inattendue.');
        const headers = new Headers(init.headers);
        if(jar.size)headers.set('Cookie',[...jar.values()].join('; '));
        const response=await fetcher(address,{...init,headers,redirect:'manual',signal:AbortSignal.timeout(15000)});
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
    return async function download(id,month,year){
        const address=url(id,month,year);
        if(!address)throw remoteError('Structure ou période PNLS-CI inconnue.');
        signedIn??=authenticate();
        await signedIn;
        const response=await request(address);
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
}
module.exports={reader};
