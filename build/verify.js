const fs = require('fs');
const app = require('/workspace/drnerd-app/js/app.js');
const cat = app.decodeCat(JSON.parse(fs.readFileSync('/workspace/drnerd-app/data/cat.json', 'utf8')));
app.state.cat = cat;
app.state.idx = app.decodeNames(JSON.parse(fs.readFileSync('/workspace/drnerd-app/data/names.json', 'utf8')));

const want = ['بانادول', 'بروفين', 'أوجمنتين', 'بيياموكس', 'أتور', 'فانكومايسين', 'لانتوس', 'لوسيك', 'ديجوكسين', 'سيفاكسون'];
const picked = [];
for (const w of want) {
  const r = app.search(w);
  for (const row of r.rows) {
    if (picked.find((p) => p.id === row.i)) continue;
    picked.push({ id: row.i, ba: row.ba, be: row.be, f: row.f, s: row.s, c: row.c, sp: row.sp });
    break;
  }
}
const out = [];
for (const p of picked) {
  const sid = Math.floor(p.id / 200);
  const shard = JSON.parse(fs.readFileSync('/workspace/drnerd-app/data/d/' + sid + '.json', 'utf8'));
  const rec = shard.rows[p.id];
  const f = {}; shard.f.forEach((k, i) => { f[k] = rec[i]; });
  const calc = rec.length > shard.f.length ? rec[shard.f.length] : null;
  const kg = 16;
  const rows = [];
  if (calc) {
    for (const reg of calc.regimens) {
      const c = app.computeRegimen(reg, kg);
      const conc = app.concentration(f.strength);
      const ml = app.mlFor(c, conc);
      rows.push({
        unit: c.unit, low: c.low, high: c.high, capped: c.capped, cap: c.cap,
        line: app.calcLine(reg, kg, c), ml, reg,
      });
    }
  }
  out.push({
    id: p.id, brand: f.brand_ar, brandEn: f.brand_en, generic: f.generic, form: f.form,
    strength: f.strength, specialty: f.specialty_ar, dose_text: f.dose_text,
    dose_detail: f.dose_detail, frequency: f.frequency, flags: calc ? calc.flags : [],
    regimens: rows, bsa: app.BSA_RE.test(f.dose_text || ''),
    abs: app.absoluteFromDetail(f.dose_detail),
  });
}
fs.writeFileSync('/workspace/drnerd-app/build/verify.json', JSON.stringify(out, null, 1));
for (const o of out) {
  console.log('==', o.id, o.brand, '/', o.brandEn, '|', o.strength, '|', o.form, '|', o.specialty);
  console.log('   dose_text:', o.dose_text.slice(0, 110));
  if (o.regimens.length) {
    for (const r of o.regimens) console.log('   →', r.line, r.ml ? ' | ml ' + r.ml.low.toFixed(2) + '–' + r.ml.high.toFixed(2) : '', '| flags', o.flags.join(','));
  } else {
    console.log('   → NO WEIGHT DOSE | abs', JSON.stringify(o.abs), '| bsa', o.bsa);
  }
}
