// renders the result screen for chosen ids through the real code path, with a minimal DOM shim
const fs=require('fs');
const store={};
global.localStorage={getItem:(k)=>store[k]||null,setItem:(k,v)=>{store[k]=v},removeItem:(k)=>{delete store[k]}};
const els={};
const mk=()=>({innerHTML:'',textContent:'',style:{},classList:{toggle(){},add(){},remove(){},contains:()=>false},onclick:null,hidden:false,dataset:{}});
global.document={querySelector:(s)=>{els[s]=els[s]||mk();return els[s]},querySelectorAll:()=>[],addEventListener(){},createElement:()=>mk(),body:mk()};
global.window={scrollTo(){},addEventListener(){},location:{hash:''}};
global.location={hash:'',replace(){}};
global.history={length:1,back(){}};
global.navigator={};
global.fetch=(u)=>{const p=String(u).split('?')[0];
  return Promise.resolve({ok:true,json:()=>Promise.resolve(JSON.parse(fs.readFileSync(p,'utf8')))});};
const app=require('../js/app.js');
const ids=process.argv.slice(2).map(Number);
const kg=Number(process.env.KG||16);
(async()=>{
  app.state.weight=kg; app.state.ageMonths=(process.env.AGE? Number(process.env.AGE):null); app.state.favs=[]; app.state.recents=[]; app.state.shard=new Map();
  for(const id of ids){
    await app.renderResult(id);
    const html=els['#resultBody'].innerHTML;
    const text=html.replace(/<[^>]+>/g,'\n').replace(/&nbsp;/g,' ').split('\n').map(s=>s.trim()).filter(Boolean);
    console.log('\n########## '+id+' @ '+kg+' kg');
    console.log(text.slice(0,40).join(' | '));
    if(/undefined|NaN|\[object/.test(html)) console.log('!!! RENDER PROBLEM');
  }
})();
