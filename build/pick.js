const fs = require('fs');
const app = require('/workspace/drnerd-app/js/app.js');
const cat = app.decodeCat(JSON.parse(fs.readFileSync('/workspace/drnerd-app/data/cat.json', 'utf8')));
app.state.cat = cat;
const calc = JSON.parse(fs.readFileSync('/downloads/dosage_calc-62848f51.json', 'utf8')).rows;

// rows with exactly one regimen, liquid, per-dose — good headline examples
const out = [];
for (const row of cat.rows) {
  const c = calc[String(row.i)];
  if (!c || c.regimens.length !== 1) continue;
  const reg = c.regimens[0];
  if (reg.per !== 'per dose') continue;
  if (!/suspension|syrup|drops/i.test(row.f)) continue;
  if (!/\d+\s*mg\s*\/\s*\d*\s*ml/i.test(row.s)) continue;
  out.push([row.i, row.ba, row.be, row.f, row.s, row.sp, reg.min_per_kg, reg.max_per_kg, reg.unit]);
  if (out.length > 14) break;
}
out.forEach((o) => console.log(o.join(' | ')));
