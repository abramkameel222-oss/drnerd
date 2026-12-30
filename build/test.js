const fs = require('fs');
const path = require('path');
const app = require('../js/app.js');
const R = path.join(__dirname, '..');

const cat = JSON.parse(fs.readFileSync(R + '/data/cat.json', 'utf8'));
const names = JSON.parse(fs.readFileSync(R + '/data/names.json', 'utf8'));
app.state.cat = app.decodeCat(cat);
app.state.idx = app.decodeNames(names);

// 1) skeleton parity with the shipped index
let ok = 0, bad = 0, badEx = [];
for (let i = 0; i < app.state.idx.names.length; i++) {
  const mine = app.skel(app.state.idx.names[i]);
  const theirs = app.state.idx.skels[i];
  if (mine === theirs) ok++; else { bad++; if (badEx.length < 12) badEx.push([app.state.idx.names[i], mine, theirs]); }
}
console.log('skel parity: ok=' + ok + ' bad=' + bad);
console.log(badEx.map((x) => x.join(' | ')).join('\n'));

// 2) search quality
const queries = ['اموكس', 'اموكسيسيلين', 'amox', 'amoxicilin', 'باراسيتامول', 'panadol', 'بروفين', 'brufen',
  'اوجمنتين', 'augmentn', 'فولتارين', 'voltarne', 'زنتاك', 'zantac', 'انسولين', 'insulin', 'وارفارين',
  'warfarn', 'اوتور', 'ator', 'كونجستال', 'congestal', 'فنتولين', 'ventolin', 'زيثروماكس', 'zithromax',
  'barasetamol', 'mksln', 'سيفوتاكس', 'ceftriaxone'];
for (const q of queries) {
  const t0 = Date.now();
  const res = app.search(q);
  const dt = Date.now() - t0;
  const top = res.rows.slice(0, 3).map((r) => r.ba + '/' + r.be + (r.c ? '*' : ''));
  console.log(`${q.padEnd(16)} ${String(res.total).padStart(4)} rows ${String(dt).padStart(3)}ms  ${top.join(' , ')}`);
}
