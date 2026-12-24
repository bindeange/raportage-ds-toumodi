'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../inventaire'),source=path.join(root,'mobile-src');
const modules=JSON.parse(fs.readFileSync(path.join(source,'modules.json'),'utf8'));
const code=modules.map(name=>'\n/* Module: '+name+' */\n'+fs.readFileSync(path.join(source,name),'utf8')).join('\n');
const html=fs.readFileSync(path.join(source,'shell.html'),'utf8').replace('/* INVENTAIRE_MODULES */',code);
if(process.argv.includes('--check')){if(fs.readFileSync(path.join(root,'mobile.html'),'utf8')!==html){console.error('mobile.html doit être régénéré avec node scripts/build-mobile.cjs');process.exit(1)}}
else fs.writeFileSync(path.join(root,'mobile.html'),html);
