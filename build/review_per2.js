const fs=require('fs'), path=require('path');
const R=path.join(__dirname,'..');
const rows={};
for(const f of fs.readdirSync(R+'/data/d')){
  const j=JSON.parse(fs.readFileSync(R+'/data/d/'+f,'utf8'));
  for(const id in j.rows){ const rec=j.rows[id]; const o={}; j.f.forEach((k,i)=>o[k]=rec[i]); if(rec.length>j.f.length) o.calc=rec[j.f.length]; rows[id]=o; }
}
// 1) per course / per year
for(const id in rows){ const c=rows[id].calc; if(!c||!c.regimens) continue;
  c.regimens.forEach((r,i)=>{ if(r.per==='per course'||r.per==='per year')
    console.log('SPECIAL', id, rows[id].brand_en, '| per=',r.per,'|',r.min_per_kg+'-'+r.max_per_kg, r.unit, '| nreg', c.regimens.length, '| text:', (rows[id].dose_text||'').slice(0,120));
  });
}
// 2) unspecified but the text states a period
const DAY=/\/\s*kg\s*\/\s*(day|d)\b|mg\/kg\/day|per\s*day/i, DOSE=/\/\s*kg\s*\/\s*dose|mg\/kg\/dose|per\s*dose/i;
let unsDay=0, unsDose=0, unsOther=0, exDay=[], exDose=[];
let dayButDose=0, doseButDay=0, exDayButDose=[], exDoseButDay=[];
for(const id in rows){ const c=rows[id].calc; if(!c||!c.regimens) continue;
  for(const r of c.regimens){
    const t=(rows[id].dose_text||'')+' '+(r.snippet||'');
    if(r.per==='unspecified'){
      if(DAY.test(t)){unsDay++; if(exDay.length<4) exDay.push([id,rows[id].brand_en,r.min_per_kg+'-'+r.max_per_kg+' '+r.unit, t.slice(0,110)]);}
      else if(DOSE.test(t)){unsDose++; if(exDose.length<4) exDose.push([id,rows[id].brand_en,r.min_per_kg+'-'+r.max_per_kg+' '+r.unit, t.slice(0,110)]);}
      else unsOther++;
    } else if(r.per==='per day' && DOSE.test(t) && !DAY.test(t)){ dayButDose++; if(exDayButDose.length<3) exDayButDose.push([id,rows[id].brand_en,t.slice(0,110)]); }
    else if(r.per==='per dose' && DAY.test(t) && !DOSE.test(t)){ doseButDay++; if(exDoseButDay.length<3) exDoseButDay.push([id,rows[id].brand_en,t.slice(0,110)]); }
  }
}
console.log('\nunspecified with /day in text:',unsDay,'| with /dose:',unsDose,'| neither:',unsOther);
exDay.forEach(x=>console.log('  UNSPEC-DAY', ...x));
exDose.forEach(x=>console.log('  UNSPEC-DOSE', ...x));
console.log('\nper day but text only /dose:',dayButDose); exDayButDose.forEach(x=>console.log('  ',...x));
console.log('per dose but text only /day:',doseButDay); exDoseButDay.forEach(x=>console.log('  ',...x));
