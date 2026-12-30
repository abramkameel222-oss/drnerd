// mandatory pre-publish audit: every regimen at 4 weights x 3 ages
const fs=require('fs'), path=require('path');
const app=require('../js/app.js');
const R=path.join(__dirname,'..');
const WEIGHTS=[8,16,30,70];
const AGES=[null,60,360];              // months: not entered, 5 years, 30 years
const PAED=['neonate','infant','child','adolescent'];
function category(kg, ageMonths){
  if(ageMonths!=null){
    if(ageMonths<1) return 'neonate';
    if(ageMonths<12) return 'infant';
    if(ageMonths<=144) return 'child';
    if(ageMonths<=216) return 'adolescent';
    return 'adult';
  }
  return kg>app.WEIGHT_LIMIT_KG ? 'adult':'child';
}
function fits(reg,cat){
  const a=reg.age_category;
  if(!a) return true;
  if(PAED.indexOf(a)>-1) return PAED.indexOf(cat)>-1;
  return true;
}
const rows={};
for(const f of fs.readdirSync(R+'/data/d')){
  const j=JSON.parse(fs.readFileSync(R+'/data/d/'+f,'utf8'));
  for(const id in j.rows){ const rec=j.rows[id]; const o={}; j.f.forEach((k,i)=>o[k]=rec[i]); if(rec.length>j.f.length)o.calc=rec[j.f.length]; rows[id]=o; }
}
let rowsTotal=0, regsTotal=0, computed=0, adultNoDose=0;
const fail={unspecComputed:[],overCap:[],nonPositive:[],notFinite:[],mlBad:[],mlHuge:[]};
for(const id in rows){
  const row=rows[id], c=row.calc;
  if(!c||!c.regimens) continue;
  rowsTotal++;
  const adultDoses=c.adult_doses||[];
  for(const kg of WEIGHTS){
    for(const age of AGES){
      const cat=category(kg,age);
      const applicable=c.regimens.filter(r=>app.PER_MODE[r.per]&&fits(r,cat));
      if(cat==='adult' && !applicable.length && !adultDoses.length) adultNoDose++;
      for(const r of c.regimens){
        regsTotal++;
        const mode=app.PER_MODE[r.per]||'none';
        const comp=app.computeRegimen(r,kg);
        if(mode==='none'){ if(comp.low!=null||comp.high!=null) fail.unspecComputed.push([id,kg,age]); continue; }
        if(!fits(r,cat)) continue;            // not shown for this patient
        computed++;
        if(!isFinite(comp.low)||!isFinite(comp.high)) fail.notFinite.push([id,kg,age]);
        if(comp.low<=0||comp.high<=0) fail.nonPositive.push([id,kg,age,comp.low,comp.high]);
        if(comp.cap!=null&&(comp.low>comp.cap+1e-9||comp.high>comp.cap+1e-9)) fail.overCap.push([id,kg,age,comp.low,comp.high,comp.cap]);
        const conc=app.concentration(row.strength);
        const ml=app.mlFor(comp,conc);
        if(ml){
          const u={mg:1,g:1000,mcg:0.001}[comp.unit]||null, cu={mg:1,g:1000,mcg:0.001}[conc.unit]||null;
          if(u&&cu){
            const want=comp.high*u, got=ml.high*conc.per*cu;
            if(Math.abs(want-got)>1e-6*Math.max(1,Math.abs(want))) fail.mlBad.push([id,kg,age,comp.high,comp.unit,conc.per,conc.unit,ml.high]);
          }
          if(!isFinite(ml.low)||ml.low<=0||ml.high>20000) fail.mlHuge.push([id,kg,age,ml.low,ml.high]);
        }
      }
    }
  }
}
console.log('rows',rowsTotal,'| regimen-evaluations',regsTotal,'| shown evaluations',computed);
console.log('weights',WEIGHTS.join('/'),'x ages',AGES.map(a=>a==null?'none':a+'mo').join('/'));
console.log('FAIL unspecified computed:',fail.unspecComputed.length);
console.log('FAIL above cap:',fail.overCap.length,fail.overCap.slice(0,5));
console.log('FAIL zero/negative:',fail.nonPositive.length,fail.nonPositive.slice(0,5));
console.log('FAIL not finite:',fail.notFinite.length);
console.log('FAIL mL inconsistent:',fail.mlBad.length,fail.mlBad.slice(0,5));
console.log('FAIL mL implausible:',fail.mlHuge.length,fail.mlHuge.slice(0,5));
console.log('adult inputs with neither an adult regimen nor an adult dose:',adultNoDose);
const bad=Object.values(fail).reduce((a,b)=>a+b.length,0);
console.log(bad===0?'AUDIT: PASS':'AUDIT: FAIL ('+bad+')');
