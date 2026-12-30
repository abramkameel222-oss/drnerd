const fs=require('fs'), path=require('path');
const app=require('../js/app.js');
const R=path.join(__dirname,'..');
const cat=JSON.parse(fs.readFileSync(R+'/data/cat.json','utf8'));
app.state.cat=app.decodeCat(cat);
// index rows by id from shards
const rows={};
for(const f of fs.readdirSync(R+'/data/d')){
  const j=JSON.parse(fs.readFileSync(R+'/data/d/'+f,'utf8'));
  for(const id in j.rows){ const rec=j.rows[id]; const o={}; j.f.forEach((k,i)=>o[k]=rec[i]); if(rec.length>j.f.length) o.calc=rec[j.f.length]; rows[id]=o; }
}
// per distribution
const dist={}, perById={};
let nreg=0;
for(const id in rows){ const c=rows[id].calc; if(!c||!c.regimens) continue;
  for(const r of c.regimens){ nreg++; const p=r.per||'(missing)'; dist[p]=(dist[p]||0)+1; (perById[p]=perById[p]||[]).push([+id,r]); }
}
console.log('total regimens', nreg);
console.log('per distribution:', JSON.stringify(dist));

const kg=16;
function show(per, k){
  const list=(perById[per]||[]).filter(x=>{
    const r=x[1];
    // prefer clean, well-known examples: single regimen, no cap weirdness
    return rows[x[0]].calc.regimens.length===1 && r.min_per_kg>0;
  }).slice(0,k);
  for(const [id,r] of list){
    const row=rows[id];
    const c=app.computeRegimen(r,kg);
    const conc=app.concentration(row.strength);
    const ml=app.mlFor(c,conc);
    console.log('---', id, row.brand_en||row.brand_ar, '|', row.form, '|', row.strength, '| per=', r.per,
      '| kg:', r.min_per_kg+'–'+r.max_per_kg, r.unit, '| cap:', r.max_absolute_dose?JSON.stringify(r.max_absolute_dose):'-');
    console.log('    BIG:', app.range(c.low,c.high)+' '+c.unit, '| label:', JSON.stringify(app.perAr(r.per)));
    console.log('    CALCLINE:', app.calcLine(r,kg,c));
    console.log('    ML:', ml? JSON.stringify('يعني '+app.range(ml.low,ml.high)+' مل') : 'none');
    console.log('    dose_text:', (row.dose_text||'').slice(0,150));
  }
}
for(const p of ['per day','per hour','per minute','per course','per year','unspecified']) { console.log('\n==== '+p); show(p,3); }
