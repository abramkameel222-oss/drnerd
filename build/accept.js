// acceptance test: 10 drugs across specialties at 70 kg, source text vs what the app shows
const fs=require('fs'), path=require('path');
const app=require('../js/app.js');
const R=path.join(__dirname,'..');
const rows={};
for(const f of fs.readdirSync(R+'/data/d')){
  const j=JSON.parse(fs.readFileSync(R+'/data/d/'+f,'utf8'));
  for(const id in j.rows){ const rec=j.rows[id]; const o={}; j.f.forEach((k,i)=>o[k]=rec[i]); if(rec.length>j.f.length) o.calc=rec[j.f.length]; rows[id]=o; }
}
const KG=70;
const pick = process.argv.slice(2).map(Number);
if(!pick.length){
  // suggest candidates: one computable, non-paediatric row per specialty
  const bySpec={};
  for(const id in rows){
    const r=rows[id], c=r.calc; if(!c||!c.regimens) continue;
    const flags=c.flags||[];
    if(flags.indexOf('paediatric')>-1 || r.specialty_ar==='طب الأطفال') continue;
    const comp=c.regimens.filter(x=>app.PER_MODE[x.per]);
    if(!comp.length || c.regimens.length!==1) continue;
    (bySpec[r.specialty_ar]=bySpec[r.specialty_ar]||[]).push([+id,r.brand_en,c.regimens[0].per]);
  }
  for(const s in bySpec) console.log(s, '→', bySpec[s].slice(0,4).map(x=>x.join(' ')).join(' | '));
  process.exit(0);
}
for(const id of pick){
  const r=rows[id], c=r.calc;
  console.log('\n================ '+id+' '+r.brand_ar+' / '+r.brand_en+' — '+r.specialty_ar+' — '+r.form+' '+r.strength);
  console.log('SOURCE TEXT: '+(r.dose_text||'—'));
  console.log('FREQUENCY: '+(r.frequency||'—')+' | FLAGS: '+((c&&c.flags)||[]).join(','));
  if(!c){ console.log('APP: no calc'); continue; }
  const regsAll=c.regimens, regs=regsAll.filter(x=>app.PER_MODE[x.per]);
  const paed=((c.flags||[]).indexOf('paediatric')>-1)||r.specialty_ar==='طب الأطفال';
  if(paed && KG>app.WEIGHT_LIMIT_KG){ console.log('APP: BLOCKED at '+KG+' kg — paediatric entry over '+app.WEIGHT_LIMIT_KG+' kg'); continue; }
  if(!regs.length){ console.log('APP: no weight dose — period not stated, raw text shown'); continue; }
  for(const reg of regs){
    const comp=app.computeRegimen(reg,KG);
    const conc=app.concentration(r.strength);
    const ml=app.mlFor(comp,conc);
    const fd=app.freqDoses(r.frequency);
    let split='';
    if(comp.mode==='day'&&fd&&fd.lo===fd.hi&&fd.hi>1) split=' | يعني '+app.range(comp.low/fd.hi,comp.high/fd.hi)+' '+app.unitAr(comp.unit)+' لكل جرعة (÷'+fd.hi+')';
    console.log('APP: ['+app.MODE_HEAD[comp.mode]+'] '+app.range(comp.low,comp.high)+' '+app.unitAr(comp.unit)+' '+app.PER_TAG[comp.mode]+' | على وزن '+KG+' كجم'+(ml?' | يعني '+app.range(ml.low,ml.high)+' مل '+app.PER_TAG[comp.mode]:'')+split);
    console.log('     calc line: '+app.calcLine(reg,KG,comp));
    console.log('     regimen: '+reg.min_per_kg+'–'+reg.max_per_kg+' '+reg.unit+'/kg '+reg.per+(reg.max_absolute_dose?' | cap '+reg.max_absolute_dose.value+' '+reg.max_absolute_dose.unit:''));
  }
}
