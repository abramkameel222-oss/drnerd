const fs = require('fs');
const app = require('/workspace/drnerd-app/js/app.js');
app.state.cat = app.decodeCat(JSON.parse(fs.readFileSync('/workspace/drnerd-app/data/cat.json', 'utf8')));
app.state.idx = app.decodeNames(JSON.parse(fs.readFileSync('/workspace/drnerd-app/data/names.json', 'utf8')));
const qs = ['ranitidine', 'رانيتيدين', 'vancomycin', 'فانكومايسين', 'omeprazole', 'اوميبرازول',
  'insulin glargine', 'لانتوس', 'ventolin', 'سالبوتامول', 'warfarin', 'digoxin', 'ديجوكسين',
  'paracetamol', 'prednisolone', 'بريدنيزولون', 'ceftriaxone', 'سيفترياكسون', 'amoxicillin',
  'azithromycin', 'زيثروماكس', 'هيدروكلوروثيازيد', 'furosemide', 'فوروسيميد', 'metformin',
  'ميتفورمين', 'aspirin', 'اسبرين', 'zantac', 'زنتاك', 'سيبروفلوكساسين', 'ciprofloxacin'];
for (const q of qs) {
  const r = app.search(q);
  console.log(q.padEnd(20), String(r.total).padStart(4), r.rows.slice(0, 2).map((x) => x.ba + '/' + x.be + (x.c ? '*' : '')).join(' , '));
}
