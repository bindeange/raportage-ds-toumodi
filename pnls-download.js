(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.PnlsDownloads=api;
})(typeof globalThis==='object'?globalThis:this,function(){
    const directory=[
        ['9202','CABINET D’OPTICIEN-LUNETIER REVOLUTION OPTICALE'],
        ['9205','CENTRE MEDICAL TABITHA'],
        ['9220','CLINIQUE MEDICALE ESPERANCE de TOUMODI'],
        ['9216','CLINIQUE MEDICALE TABITHA'],
        ['9203','CLINIQUE MEDICAL TABITHA'],
        ['9207','CSR-DM PUBLIC de ABOUAKAKRO 2'],
        ['2109',"CSR-DM PUBLIC de AKAKRO N'ZIPLI"],
        ['2107','CSR-DM PUBLIC de ASSAKRA'],
        ['2101','CSR-DM PUBLIC de ASSINZE'],
        ['2106','CSR-DM PUBLIC de DJANGOMENOU'],
        ['2117','CSR-DM PUBLIC de KONAN-KOKOREKRO'],
        ['2100','CSR-DM PUBLIC de LOMO NORD (dist. Toumodi)'],
        ['2088','CSR-DM PUBLIC de MORONOU'],
        ['2111','CSR-DM PUBLIC de ZAHAKRO'],
        ['2115',"CSR-D PUBLIC d' AKOUEKOUADIOKRO"],
        ['9217','CSR-D PUBLIC de ADAOU'],
        ['2094','CSR-D PUBLIC de BENDRESSOU'],
        ['9221','CSR-D PUBLIC de BERIABOUKRO'],
        ['2091','CSR-D PUBLIC de BONIKRO'],
        ['2108','CSR-D PUBLIC de BRINGAKRO'],
        ['2104','CSR-D PUBLIC de DIDABLE'],
        ['2114','CSR-D PUBLIC de GBOHUA'],
        ['2089','CSR-D PUBLIC de GBONTI-SEREME'],
        ['2118','CSR-D PUBLIC de KAHANKRO (dist. TOUMODI)'],
        ['2102','CSR-D PUBLIC de KETEKRE BONIKRO'],
        ['9210','CSR-D PUBLIC de LAHOUREBO'],
        ['2096','CSR-D PUBLIC de LOUKOU-YAOKRO'],
        ['2087',"CSR-D PUBLIC de N'DOUKAHAKRO"],
        ['2098',"CSR-D PUBLIC de N'GUESSANBAKRO"],
        ['2095',"CSR-D PUBLIC de N'GUESSANKRO (dist. TOUMODI)"],
        ['2105','CSR-D PUBLIC de OUAOUAKRO'],
        ['2090','CSR-D PUBLIC de SAKASSOU (dist. Toumodi)'],
        ['9213','CSR-D PUBLIC de TONTONOUKOFFIKRO'],
        ['2099','CSR-D PUBLIC de YOBOUEBO'],
        ['2097','CSR-D PUBLIC de YOBOUEKRO (dist. TOUMODI)'],
        ['2103','CSR-I PUBLIC de ABLI'],
        ['2093','CSR-I PUBLIC de ASSOUNVOUE'],
        ['2092','CSU-DM PUBLIC de ANGODA'],
        ['2086','CSU-DM PUBLIC de KOKOUMBO'],
        ['2112','CSU-DM PUBLIC de KPOUEBO'],
        ['2113','CSU-D PUBLIC Binawa de TOUMODI'],
        ['9204','CSUS-PMI PUBLIC de TOUMODI'],
        ['9209','CSUS-SSSU PUBLIC de TOUMODI'],
        ['2110','HG PUBLIC de DJEKANOU'],
        ['2116','HG PUBLIC de TOUMODI'],
        ['9222','INF-LC PUBLIC Collège Moderne de TOUMODI'],
        ['9218','INF-LC PUBLIC Lycée Moderne BAD de TOUMODI'],
        ['9214','INF-P PUBLIC Prison Civil MAC de TOUMODI'],
        ['9215','INF-PV PRIVE Bouabré de TOUMODI'],
        ['9212','INF-PV PRIVE de NIAMKEKONANKRO'],
        ['9219','INF-PV PRIVE Le BON BERGER de TOUMODI'],
        ['9208','INF-PV PRIVE Sanitas de TOUMODI'],
        ['9206','INF-PV PRIVE Tiacoh de TOUMODI'],
        ['9211','MATERNITE PRIVE BETTHEL']
    ];
    const normalize=name=>String(name||'').normalize('NFD').replace(/\p{Mark}/gu,'')
        .toUpperCase().replace(/[^A-Z0-9]/g,'');
    const noise=new Set(['ESPC','CSR','CSU','CSUS','CSRD','CSRDM','CSUD','CSUDM','CSRI','DM','D','I','PUBLIC','PRIVE',
        'PRIV','PV','DE','DU','DES','LA','LE','LES','DIST','DISTRICT','CS','CSURB','CSRUR']);
    const plain=name=>String(name||'').normalize('NFD').replace(/\p{Mark}/gu,'').toUpperCase();
    // Cœur du nom : sans type de structure, statut ni parenthèse « (dist. TOUMODI) ».
    const core=name=>plain(name).replace(/\([^)]*\)/g,' ').split(/[^A-Z0-9]+/)
        .filter(t=>t&&!noise.has(t)).join('');
    const family=name=>(plain(name).match(/\b(CSUS|CSU|CSR|HG|INF|CLINIQUE|CENTRE|MATERNITE|CABINET|ESPC)\b/)||[])[1]||'';
    function match(name){
        const exact=directory.filter(([,label])=>normalize(label)===normalize(name));
        if(exact.length===1)return exact[0][0];
        const key=core(name);
        if(key.length<3)return '';
        const same=directory.filter(([,label])=>core(label)===key);
        if(same.length===1)return same[0][0];
        if(same.length>1){
            const kind=family(name);
            const byKind=kind?same.filter(([,label])=>family(label)===kind):[];
            return byKind.length===1?byKind[0][0]:'';
        }
        if(key.length<5)return '';
        const near=directory.filter(([,label])=>{const c=core(label);return c.includes(key)||key.includes(c)&&c.length>=5;});
        return near.length===1?near[0][0]:'';
    }
    function url(id,month,year){
        if(!directory.some(([key])=>key===id)||!Number.isInteger(month)||month<1||month>12||
            !Number.isInteger(year)||year<2020||year>2100)return '';
        const period=year+'-'+String(month).padStart(2,'0');
        return 'https://fileactive-pnlsci.bluesquare.org/active_list/patient_list_upload_format/'
            +id+'/'+period+'/?mode=last_import&format=xls';
    }
    return {directory,match,url};
});
