/* Dr Nerd — doses
   PWA dose calculator over the verified Dr Nerd drug database.
   Medical text is shown verbatim from the source records; numbers are only
   computed from explicit mg/kg (or similar) values present in the record. */
'use strict';

/* ------------------------------------------------------------------ config */
const SHARD_SIZE = 200;
const PER_PAGE = 24;
const MAX_RESULTS = 40;
const STORE = {
  weight: 'drnerd.weight',
  age: 'drnerd.age',
  ageUnit: 'drnerd.ageunit',
  recents: 'drnerd.recents',
  favs: 'drnerd.favs',
};

/* ------------------------------------------------------------------ helpers */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Latin digits, trimmed to a sane precision
function n(v) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  const d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
  let s = v.toFixed(d);
  if (s.indexOf('.') > -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}
function cnt(v) {
  if (v == null || !isFinite(v)) return '—';
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function range(a, b) {
  return Math.abs(a - b) < 1e-9 ? n(a) : n(a) + '–' + n(b);
}
// numbers are Latin and must never be reordered by the RTL layout
function iso(t) { return '<span class="iso" dir="ltr">' + t + '</span>'; }
function rangeIso(a, b) { return iso(range(a, b)); }
function readStore(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch (e) { return fallback; }
}
function writeStore(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}

const AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(AR_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const AR2LAT = {
  'ا': '', 'أ': '', 'إ': '', 'آ': '', 'ٱ': '', 'ب': 'b', 'ت': 't', 'ث': 't', 'ج': 'j',
  'ح': 'h', 'خ': 'k', 'د': 'd', 'ذ': 'd', 'ر': 'r', 'ز': 's', 'س': 's', 'ش': 's',
  'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': '', 'غ': 'g', 'ف': 'f', 'ق': 'k',
  'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': '', 'ي': '', 'ى': '', 'ة': '',
  'ء': '', 'ؤ': '', 'ئ': '', 'پ': 'b', 'چ': 'j', 'ڤ': 'f', 'ژ': 's', 'گ': 'g',
};
// consonant skeleton in the same shape the shipped name index uses, so an
// Arabic word typed in Latin letters (or a typo) still lands on the drug.
function skel(s) {
  let t = String(s || '').toLowerCase();
  if (/[\u0600-\u06FF]/.test(t)) {
    t = t.replace(AR_DIACRITICS, '').replace(/^ال/, '');
    let o = '';
    for (const ch of t) o += AR2LAT[ch] !== undefined ? AR2LAT[ch] : ch;
    return o.replace(/[^a-z0-9]/g, '').replace(/(.)\1+/g, '$1');
  }
  return t.replace(/[^a-z0-9]/g, '')
    .replace(/ph/g, 'f').replace(/th/g, 't').replace(/kh/g, 'k').replace(/gh/g, 'g')
    .replace(/sh/g, 's').replace(/ch/g, 'k').replace(/ck/g, 'k').replace(/x/g, 'ks')
    .replace(/qu/g, 'k').replace(/q/g, 'k').replace(/p/g, 'b').replace(/v/g, 'f')
    .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
    .replace(/z/g, 's').replace(/[aeiouy]/g, '')
    .replace(/(.)\1+/g, '$1');
}
function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}
function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  let hit = 0;
  for (const [g, c] of A) if (B.has(g)) hit += Math.min(c, B.get(g));
  return (2 * hit) / (a.length - 1 + b.length - 1);
}

/* ------------------------------------------------------------------ state */
const state = {
  cat: null,        // { rows:[{ba,be,g,f,s,sp,c}], bySpecialty:Map }
  idx: null,        // decoded name index
  weight: readStore(STORE.weight, 16),
  ageMonths: readStore(STORE.age, null),   // null = not entered
  ageUnit: readStore(STORE.ageUnit, 'mo'),
  query: '',
  results: [],
  specialty: '',
  shown: PER_PAGE,
  shard: new Map(), // shardId -> rows object
  recents: readStore(STORE.recents, []),
  favs: readStore(STORE.favs, []),
  loading: true,
  error: '',
};

// bump DATA_V whenever data/ is rebuilt so cached shards are refetched
const DATA_V = '10';


/* ------------------------------------------------------------------ data */
async function fetchJSON(url) {
  const res = await fetch(url, { cache: 'default' });
  if (!res.ok) throw new Error(url + ' → ' + res.status);
  return res.json();
}

function decodeCat(cat) {
  const f = cat.f;
  const dicts = f.map((k) => cat.d[k]);
  const w = cat.w, nf = f.length, total = cat.c.length;
  const rows = new Array(total);
  const bySpecialty = new Map();
  const specMerge = cat.sg || {};
  const canonRaw = cat.g || '';
  for (let i = 0; i < total; i++) {
    const base = i * w * nf;
    const vals = new Array(nf);
    for (let k = 0; k < nf; k++) vals[k] = dicts[k][parseInt(cat.r.substr(base + k * w, w), 36)];
    const row = { i, ba: vals[0], be: vals[1], g: vals[2], f: vals[3], s: vals[4], sp: vals[5], c: cat.c[i] === '1' };
    row.nba = norm(row.ba); row.nbe = norm(row.be); row.ng = norm(row.g);
    row.canon = canonRaw ? parseInt(canonRaw.substr(i * 4, 4), 36) : i;
    const merged = specMerge[String(row.canon)];
    row.specs = merged ? merged.map((x) => dicts[5][x]) : [row.sp];
    rows[i] = row;
    if (!bySpecialty.has(row.sp)) bySpecialty.set(row.sp, []);
    bySpecialty.get(row.sp).push(row);
  }
  return { rows, bySpecialty };
}

function decodeNames(o) {
  const names = o.n.split('\u0001');
  const skels = o.k.split('\u0001');
  const types = o.t;
  const poolIds = o.r.split(',').filter(Boolean).map((x) => parseInt(x, 36));
  const pool = o.p.split(';').map((s) => {
    let acc = 0;
    return s.split(',').map((d) => { acc += parseInt(d, 36); return acc; });
  });
  const norms = names.map(norm);
  return { names, skels, types, poolIds, pool, norms };
}

async function boot() {
  try {
    const [cat, names] = await Promise.all([
      fetchJSON('data/cat.json?v=' + DATA_V),
      fetchJSON('data/names.json?v=' + DATA_V),
    ]);
    state.cat = decodeCat(cat);
    state.idx = decodeNames(names);
    state.loading = false;
    $('#app').hidden = false;
    hideSplash();
    render();
  } catch (e) {
    state.loading = false;
    state.error = String(e && e.message || e);
    $('#app').hidden = false;
    hideSplash();
    render();
  }
}

function hideSplash() {
  const sp = $('#splash');
  if (sp) { sp.classList.add('hide'); setTimeout(() => sp.remove(), 400); }
}

async function getRow(id) {
  const sid = Math.floor(id / SHARD_SIZE);
  if (!state.shard.has(sid)) {
    const data = await fetchJSON('data/d/' + sid + '.json?v=' + DATA_V);
    state.shard.set(sid, data);
  }
  const data = state.shard.get(sid);
  const rec = data.rows[id];
  if (!rec) return null;
  const f = data.f, out = { id, f: {} };
  f.forEach((k, i) => { out.f[k] = rec[i]; });
  if (rec.length > f.length) out.calc = rec[f.length];
  return out;
}

/* ------------------------------------------------------------------ search */
function search(query) {
  const q = norm(query);
  if (q.length < 2) return { rows: [], total: 0 };
  const qs = skel(query);
  const { names, skels, types, poolIds, pool, norms } = state.idx;
  const N = names.length;
  const rowScore = new Map();

  for (let i = 0; i < N; i++) {
    const nn = norms[i];
    let sc = 0;
    if (nn === q) sc = 1000;
    else if (nn.startsWith(q)) sc = 900 - Math.min(14, nn.length - q.length);
    else if (nn.indexOf(' ' + q) > -1) sc = 850;
    else if (nn.indexOf(q) > -1) sc = 760 - Math.min(30, nn.length - q.length);
    else if (qs.length >= 3) {
      const ns = skels[i];
      if (ns === qs) sc = 700;
      else if (ns.startsWith(qs)) sc = 660 - Math.min(20, ns.length - qs.length);
      else if (qs.length >= 5 && ns.indexOf(qs) > -1) sc = 620;
    }
    if (!sc && q.length >= 3) {
      // dice only survives if at least one query bigram is present
      const b1 = q.slice(0, 2), b2 = q.slice(-2);
      if (nn.indexOf(b1) > -1 || nn.indexOf(b2) > -1) {
        const d1 = dice(nn, q);
        if (d1 >= 0.72) sc = 480 * d1;
      }
      if (!sc && qs.length >= 3) {
        const c1 = qs.slice(0, 2), c2 = qs.slice(-2);
        const ns = skels[i];
        if (ns.indexOf(c1) > -1 || ns.indexOf(c2) > -1) {
          const d2 = dice(ns, qs);
          if (d2 >= 0.72) sc = 430 * d2;
        }
      }
    }
    if (!sc) continue;
    const t = types[i];
    sc += t === 'a' || t === 'e' ? 8 : t === 'g' ? 4 : 0;
    const ids = pool[poolIds[i]];
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      const prev = rowScore.get(id);
      if (prev === undefined || prev < sc) rowScore.set(id, sc);
    }
  }

  const rows = state.cat.rows;
  const list = [];
  let best = 0;
  for (const [id, sc] of rowScore) {
    const row = rows[id];
    let boost = 0;
    if (row.nba === q || row.nbe === q || row.ng === q) boost = 420;
    else if (row.nba.startsWith(q) || row.nbe.startsWith(q) || row.ng.startsWith(q)) boost = 210;
    else if (row.nba.indexOf(q) > -1 || row.nbe.indexOf(q) > -1 || row.ng.indexOf(q) > -1) boost = 110;
    else if (qs.length >= 4 && (skel(row.nbe) === qs || skel(row.ng) === qs || skel(row.nba) === qs)) boost = 90;
    const final = sc + boost;
    if (sc > best) best = sc;
    list.push([id, final]);
  }
  list.sort((a, b) => b[1] - a[1] || (rows[b[0]].c - rows[a[0]].c) || a[0] - b[0]);
  // one card per merged drug: keep the best-scoring record of each canonical card
  const seen = new Set();
  const cards = [];
  for (const x of list) {
    const canon = rows[x[0]].canon;
    if (seen.has(canon)) continue;
    seen.add(canon);
    cards.push(rows[x[0]]);
    if (cards.length >= MAX_RESULTS) break;
  }
  return {
    rows: cards,
    total: seen.size,
    strong: best >= 700,
  };
}

/* ------------------------------------------------------------------ dose math */
const UNIT_AR = { mg: 'mg', g: 'g', mcg: 'mcg', IU: 'IU', unit: 'units', ml: 'mL', mmol: 'mmol', mgpe: 'mg eq' };
const TO_MG = { mg: 1, g: 1000, mcg: 0.001 };
const PER_MODE = { 'per dose': 'dose', 'per day': 'day', 'per hour': 'hour', 'per minute': 'minute', 'per course': 'course', 'per year': 'year' };
const PER_EN = { 'per dose': '/dose', 'per day': '/day', 'per hour': '/hour', 'per minute': '/min', 'per course': '/course', 'per year': '/year' };
const PER_TAG = { dose: 'per dose', day: 'per day', hour: 'per hour', minute: 'per minute', course: 'per course', year: 'per year' };
const MODE_HEAD = {
  dose: 'Calculated dose',
  day: 'Calculated daily total',
  hour: 'Calculated infusion rate',
  minute: 'Calculated infusion rate',
  course: 'Cumulative course dose',
  year: 'Cumulative yearly dose',
};
// paediatric weight-based doses are not extrapolated past this weight
const WEIGHT_LIMIT_KG = 40;
const unitAr = (u) => UNIT_AR[u] || u;

// The record's own period decides how a number is presented, and a regimen whose
// period the record does not state (per = unspecified) is never computed.
function computeRegimen(reg, kg) {
  const unit = reg.unit;
  const mode = PER_MODE[reg.per] || 'none';
  const out = {
    mode, unit, low: null, high: null, cap: null, capped: false,
    per: reg.per, route_hints: reg.route_hints || [], snippet: reg.snippet || '',
  };
  if (mode === 'none') return out;
  let low = reg.min_per_kg * kg;
  let high = reg.max_per_kg * kg;
  const ma = reg.max_absolute_dose;
  if (ma && ma.value) {
    let capv = ma.value;
    if (ma.unit !== unit) {
      const a = TO_MG[ma.unit], b = TO_MG[unit];
      capv = a && b ? (ma.value * a) / b : null;
    }
    if (capv != null && isFinite(capv) && capv > 0) {
      out.cap = capv;
      if (high > capv) { high = capv; out.capped = true; }
      if (low > capv) { low = capv; out.capped = true; }
    }
  }
  out.low = low;
  out.high = high;
  return out;
}

// concentration from the record's own strength string, e.g. "250 mg/5 mL" → 50 mg per mL
function concentration(strength) {
  if (!strength) return null;
  const s = String(strength);
  let m = s.match(/([\d.]+)\s*(mg|mcg|g|IU|units?|unit)\s*\/\s*(?:([\d.]+)\s*)?(?:ml|mL|ML|l|L)\b/);
  if (!m) return null;
  const amount = parseFloat(m[1]);
  const unit = m[2].toLowerCase().replace(/s$/, '');
  const vol = m[3] ? parseFloat(m[3]) : 1;
  if (!isFinite(amount) || !isFinite(vol) || vol <= 0) return null;
  return { per: amount / vol, unit, amount, vol };
}

function mlFor(computed, conc) {
  if (!conc || computed.low == null) return null;
  const toMg = (v, u) => (TO_MG[u] != null ? v * TO_MG[u] : null);
  let low, high, per;
  if (computed.unit === conc.unit) {
    low = computed.low; high = computed.high; per = conc.per;
  } else {
    low = toMg(computed.low, computed.unit);
    high = toMg(computed.high, computed.unit);
    per = toMg(conc.per, conc.unit);
  }
  if (low == null || high == null || per == null || !(per > 0)) return null;
  return { low: low / per, high: high / per };
}

// volumes below 0.01 mL are not drawable with a normal syringe — do not print them
function showMl(ml) { return ml && ml.high >= 0.01 ? ml : null; }

function calcLine(reg, kg, computed) {
  const u = computed.unit;
  const per = PER_EN[reg.per] || '';
  const kgMin = n(reg.min_per_kg);
  const kgMax = n(reg.max_per_kg);
  const kgPart = kgMin === kgMax ? kgMin : kgMin + '–' + kgMax;
  let line = kgPart + ' ' + u + '/kg' + per + ' × ' + n(kg) + ' kg = ' + range(computed.low, computed.high) + ' ' + u;
  if (computed.capped) line += ' (max ' + n(computed.cap) + ' ' + u + ')';
  return line;
}

// how many doses a day the record's frequency string describes, when it is unambiguous
function freqDoses(freq) {
  const s = String(freq || '').toLowerCase();
  const hits = [];
  if (/(^|[^a-z])(qds|qid)([^a-z]|$)|four times|4 times|q6h|every 6 ?h/.test(s)) hits.push(4);
  if (/(^|[^a-z])(tds|tid)([^a-z]|$)|three times|3 times|q8h|every 8 ?h/.test(s)) hits.push(3);
  if (/(^|[^a-z])(bd|bid|bis)([^a-z]|$)|twice|2 times|q12h|every 12 ?h/.test(s)) hits.push(2);
  if (/(^|[^a-z])(od|qd|om|nocte)([^a-z]|$)|once daily|once a day|q24h|every 24 ?h/.test(s)) hits.push(1);
  if (!hits.length) return null;
  return { lo: Math.min.apply(null, hits), hi: Math.max.apply(null, hits) };
}

function weightChip(kg) {
  return `<span class="dose-kg">on ${n(kg)} kg</span>`;
}

const BSA_RE = /(\bmg\s*\/\s*m2\b|\bmg\s*\/\s*m²\b|\bBSA\b|\bAUC\b|\bm2\b|\bm²\b)/i;

// absolute daily dose written in the record, for a comparison-only mg/kg figure
function absoluteFromDetail(detail) {
  if (!detail) return null;
  const m = String(detail).match(/^\s*([\d.]+)\s*(mg|g|mcg)\s*(?:\/|per\s*)(day|dose|d)\s*$/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  if (!isFinite(v)) return null;
  const unit = m[2].toLowerCase();
  return { value: v, unit, per: m[3].toLowerCase() === 'day' || m[3].toLowerCase() === 'd' ? 'day' : 'dose' };
}

/* ------------------------------------------------------------------ views */
const SPEC_EN = {
  'التخدير': 'Anaesthesia',
  'القلب والباطنة': 'Cardiology & Internal Medicine',
  'مسكنات ومحاليل وفيتامينات شائعة': 'Analgesics, Fluids & Vitamins',
  'الأسنان والفم': 'Dentistry & Oral',
  'الجلدية': 'Dermatology',
  'الأنف والأذن والحنجرة': 'ENT',
  'الجراحة': 'Surgery',
  'الطوارئ والعناية المركزة': 'Emergency & Critical Care',
  'الغدد والسكر': 'Endocrine & Diabetes',
  'النسا والتوليد': 'Obstetrics & Gynaecology',
  'الروماتيزم والمناعة': 'Rheumatology & Immunology',
  'الجهاز الهضمي والكبد': 'Gastroenterology & Hepatology',
  'الدم والأورام': 'Haematology & Oncology',
  'الأمراض المعدية والمضادات الميكروبية': 'Infectious Diseases & Antimicrobials',
  'العيون': 'Ophthalmology',
  'الكلى': 'Nephrology',
  'الأعصاب': 'Neurology',
  'العظام': 'Orthopaedics',
  'طب الأطفال': 'Paediatrics',
  'النفسية': 'Psychiatry',
  'الصدر والجهاز التنفسي': 'Pulmonology',
  'المسالك البولية': 'Urology',
};
function specEn(s) {
  return String(s || '').split(' + ').map((part) => SPEC_EN[part] || part).join(' + ');
}
const SPECIALTIES_COMMON = ['طب الأطفال', 'الأمراض المعدية والمضادات الميكروبية', 'الجهاز الهضمي والكبد', 'القلب والباطنة', 'الجلدية', 'العظام'];

function setTopbar(html) { $('#topbar').innerHTML = html; }

function topbarBrand() {
  setTopbar(`
    <a class="brand" href="#/home">
      <img src="img/logo-128.png" alt="">
      <div><div class="bn">Dr Nerd</div><div class="bs">Weight-based dosing reference</div></div>
    </a>
  `);
}

function topbarPage(title, opts = {}) {
  setTopbar(`
    <button class="icon-btn" id="backBtn" aria-label="Back">
      <svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>
    </button>
    <h1 class="page-title">${esc(title)}</h1>
    ${opts.right || '<span style="width:40px"></span>'}
  `);
  const b = $('#backBtn');
  if (b) b.onclick = () => { history.length > 1 ? history.back() : (location.hash = '#/home'); };
}

function patientLine() {
  const parts = [`${n(state.weight)} kg`];
  if (state.ageMonths != null) parts.push(ageText(state.ageMonths));
  return parts.join(' · ');
}

function ageText(m) {
  if (m == null) return '';
  if (m < 24) return `${n(m)} mo`;
  return `${n(Math.round((m / 12) * 10) / 10)} y`;
}

function viewHome() {
  topbarBrand();
  const total = state.cat ? state.cat.rows.length : 13330;
  const cards = state.cat ? new Set(state.cat.rows.map((r) => r.canon)).size : 13101;
  const recents = state.recents.map((id) => state.cat && state.cat.rows[id]).filter(Boolean).slice(0, 4);
  const common = commonSpecialties();
  return `
    <section class="hero">
      <div class="hero-top">
        <div class="hero-ico"><svg viewBox="0 0 24 24"><rect x="4" y="2.5" width="16" height="19" rx="3"/><path d="M8 6.5h8M8 11h2M12 11h2M16 11h0M8 14.5h2M12 14.5h2M16 14.5h0M8 18h2M12 18h2M16 18h0"/></svg></div>
        <div class="hero-badge">Step one</div>
      </div>
      <h1>Calculate a dose</h1>
      <p>Enter the drug name, the weight and (for children) the age.</p>
      <button class="hero-btn" id="startBtn">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        Start
      </button>
    </section>
    <div class="stats">
      <div class="stat"><b>${cnt(cards)}</b><span>drug cards</span></div>
      <div class="stat"><b>${cnt(state.cat ? state.cat.bySpecialty.size : 29)}</b><span>specialties</span></div>
    </div>
    <div class="sec-head"><h2>Common specialties</h2><a class="more" href="#/search">All</a></div>
    <div class="chips">
      ${common.map((s) => `<button class="chip" data-spec="${esc(s)}">${esc(specEn(s))}</button>`).join('')}
    </div>
    ${recents.length ? `
      <div class="sec-head"><h2>Recently opened</h2></div>
      <div class="cards">
        ${recents.map(rowCard).join('')}
      </div>` : ''}
    <p class="disclaimer">Reference aid only — the treating physician makes the final decision.</p>
  `;
}

function commonSpecialties() {
  if (!state.cat) return [];
  const all = [...state.cat.bySpecialty.keys()].filter((s) => s.indexOf(' + ') === -1);
  const out = [];
  for (const want of SPECIALTIES_COMMON) {
    const hit = all.find((s) => s.indexOf(want) > -1 || want.indexOf(s) > -1);
    if (hit && out.indexOf(hit) === -1) out.push(hit);
  }
  return out.slice(0, 6);
}

function rowCard(row) {
  const extra = row.specs && row.specs.length > 1 ? ` +${row.specs.length - 1}` : '';
  return `
    <a class="card" href="#/d/${row.canon}">
      <div class="cr">
        <div class="t1">${esc(row.be || row.ba)}</div>
        <div class="t2">${esc(row.g)}${row.ba && norm(row.ba) !== norm(row.be) ? ' · ' + esc(row.ba) : ''}</div>
        <div class="t3">${esc(row.f)} · ${esc(row.s)} · ${esc(specEn(row.sp))}${extra}</div>
      </div>
      <svg class="arrow" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>
    </a>`;
}

function viewSearch() {
  topbarPage('Calculate a dose');
  return `
    <div class="searchbar">
      <div class="wfield">
        <label for="wInput">Weight</label>
        <div class="wrow"><input id="wInput" type="number" inputmode="decimal" min="0.3" max="250" step="0.1" value="${n(state.weight)}"><span class="kg">kg</span></div>
      </div>
      <div class="wfield">
        <label for="aInput">Age <span style="font-weight:600;opacity:.7">(optional)</span></label>
        <div class="wrow">
          <input id="aInput" type="number" inputmode="decimal" min="0" max="120" step="1" value="${state.ageMonths == null ? '' : n(state.ageMonths)}">
          <select id="aUnit"><option value="mo"${state.ageUnit === 'y' ? '' : ' selected'}>mo</option><option value="y"${state.ageUnit === 'y' ? ' selected' : ''}>y</option></select>
        </div>
      </div>
    </div>
    <div class="searchbar" style="margin-top:8px">
      <div class="sfield">
        <input id="qInput" type="search" autocomplete="off" placeholder="Drug name — Arabic or English" value="${esc(state.query)}" enterkeyhint="search">
        <button class="clr" id="qClear" aria-label="Clear" ${state.query ? '' : 'hidden'}>
          <svg viewBox="0 0 24 24"><path d="m7 7 10 10M17 7 7 17"/></svg>
        </button>
        <svg class="mag" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
      </div>
    </div>
    <div class="hint">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/></svg>
      Search accepts Arabic or English — spelling does not have to be exact
    </div>
    <div id="results"></div>
  `;
}

function renderResults() {
  const box = $('#results');
  if (!box) return;
  const q = state.query.trim();
  if (q.length < 2) {
    box.innerHTML = `<div class="empty">Type at least two letters of the drug name<br><span style="font-size:12.5px">e.g. amox, ventolin, بنادول</span></div>`;
    return;
  }
  const res = search(q);
  state.results = res.rows;
  if (!res.rows.length) {
    box.innerHTML = `<div class="empty">No drug with that name in the database.<br><span style="font-size:12.5px">Try part of the name or the generic name.</span></div>`;
    return;
  }
  const shown = res.rows.slice(0, state.shown);
  box.innerHTML = `
    ${res.strong ? '' : `<div class="note-strip">${ICON.info}<div>No exact match for that name — these are the closest results. Check the name before relying on the dose.</div></div>`}
    <div class="res-head"><span>${cnt(res.total)} result${res.total === 1 ? '' : 's'}</span><span>Dose for ${esc(patientLine())}</span></div>
    <div class="cards">${shown.map(rowCard).join('')}</div>
    ${res.rows.length > shown.length ? `<button class="more-btn" id="moreBtn">Show more results</button>` : ''}
    <div class="hint" style="justify-content:center;margin-top:14px">
      <svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/><path d="m9 12 2 2 4-4"/></svg>
      Every number comes from the record's own dose text — not a guess
    </div>`;
  const more = $('#moreBtn');
  if (more) more.onclick = () => { state.shown += PER_PAGE; renderResults(); };
}

function viewBrowse() {
  topbarPage(specEn(state.specialty) || 'All');
  const rows = state.cat ? (state.cat.bySpecialty.get(state.specialty) || []) : [];
  const list = rows.slice(0, state.shown);
  return `
    <div class="res-head"><span>${cnt(rows.length)} drugs</span><span>${esc(specEn(state.specialty))}</span></div>
    <div class="cards">${list.map(rowCard).join('')}</div>
    ${rows.length > list.length ? `<button class="more-btn" id="moreBtn">Show more</button>` : ''}
    <p class="disclaimer">Reference aid only — the treating physician makes the final decision.</p>
  `;
}

const ICON = {
  form: '<svg viewBox="0 0 24 24"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/></svg>',
  conc: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
  route: '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/></svg>',
  freq: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 4 2.8 20h18.4z"/><path d="M12 10v4M12 17h0"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/></svg>',
  source: '<svg viewBox="0 0 24 24"><path d="M6 4h9l4 4v12H6z"/><path d="M15 4v4h4M9 13h7M9 16.5h5"/></svg>',
  kidney: '<svg viewBox="0 0 24 24"><path d="M9 4c-3 0-5 2.6-5 6s1.6 6 4 6c2 0 3-1.4 3-3.4V7.4C11 5.3 10.3 4 9 4z"/><path d="M15 4c3 0 5 2.6 5 6s-1.6 6-4 6c-2 0-3-1.4-3-3.4V7.4C13 5.3 13.7 4 15 4z"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5z"/><path d="M8 9h8M8 13h8M8 17h4"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3.5 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 10l6.1-.9z"/></svg>',
};

function viewResultShell(id) {
  topbarPage('Result', {
    right: `<button class="icon-btn" id="favBtn" aria-label="Save">${ICON.star}</button>`,
  });
  return `<div id="resultBody">
    <div class="skel" style="height:34px;width:55%;margin:10px 0 12px"></div>
    <div class="skel" style="height:120px;margin-bottom:12px"></div>
    <div class="skel" style="height:64px;margin-bottom:12px"></div>
    <div class="skel" style="height:64px"></div>
  </div>`;
}

const PAED_CATS = ['neonate', 'infant', 'child', 'adolescent'];
const AGE_LABEL = { neonate: 'neonate', infant: 'infant', child: 'child', adolescent: 'adolescent', adult: 'adult' };

function patientCategory() {
  if (state.ageMonths != null) {
    if (state.ageMonths < 1) return 'neonate';
    if (state.ageMonths < 12) return 'infant';
    if (state.ageMonths <= 144) return 'child';
    if (state.ageMonths <= 216) return 'adolescent';
    return 'adult';
  }
  return state.weight > WEIGHT_LIMIT_KG ? 'adult' : 'child';
}

function regimenFits(reg, cat) {
  const a = reg.age_category;
  if (!a) return true;
  if (PAED_CATS.indexOf(a) > -1) return PAED_CATS.indexOf(cat) > -1;
  return true;
}

function doseCard(c, reg, kg) {
  const tag = PER_TAG[c.mode];
  return `
      <div class="dose-card">
        <div class="dl">${esc(MODE_HEAD[c.mode])}</div>
        <div class="dose-big">${rangeIso(c.low, c.high)} <small>${esc(unitAr(c.unit))}</small>${weightChip(kg)}</div>
        <div class="dose-freq">${esc(tag)}</div>
        <div class="calc-line">${esc(calcLine(reg, kg, c))}</div>
      </div>`;
}

async function renderResult(id) {
  const body = $('#resultBody');
  let rec;
  try {
    rec = await getRow(id);
  } catch (e) {
    body.innerHTML = `<div class="err">Could not load this drug. Check the connection and try again.</div>`;
    return;
  }
  if (!rec) { body.innerHTML = `<div class="err">No record with that id.</div>`; return; }
  const f = rec.f;
  const calc = rec.calc;
  const kg = state.weight;
  const isFav = state.favs.indexOf(id) > -1;
  const favBtn = $('#favBtn');
  if (favBtn) {
    favBtn.style.color = isFav ? 'var(--accent)' : '';
    favBtn.onclick = () => {
      const i = state.favs.indexOf(id);
      if (i > -1) state.favs.splice(i, 1); else state.favs.push(id);
      writeStore(STORE.favs, state.favs);
      renderResult(id);
    };
  }

  const row = state.cat && state.cat.rows[id];
  const specs = (row && row.specs && row.specs.length) ? row.specs : [f.specialty_ar];
  const regsAll = calc && Array.isArray(calc.regimens) ? calc.regimens : [];
  const cat = patientCategory();
  const adultMode = cat === 'adult';
  const fits = regsAll.filter((r) => PER_MODE[r.per] && regimenFits(r, cat));
  const skippedAge = regsAll.filter((r) => PER_MODE[r.per] && !regimenFits(r, cat)).length;
  const noPeriod = regsAll.filter((r) => !PER_MODE[r.per]).length;
  const adultDoses = (calc && calc.adult_doses) || [];
  const flags = (calc && calc.flags) || [];
  const conc = concentration(f.strength);
  const bsaish = BSA_RE.test(f.dose_text || '');
  const shown = [];

  const mlLine = (c, ml) => (ml
    ? `<div class="dose-sep"></div><div class="ml-line">= ${rangeIso(ml.low, ml.high)} mL ${esc(PER_TAG[c.mode])} · record concentration <span class="ltr">${esc(f.strength)}</span></div>`
    : '');
  const splitLine = (c) => {
    if (c.mode !== 'day') return '';
    const fd = freqDoses(f.frequency);
    if (!fd) return '';
    if (fd.lo === fd.hi && fd.hi > 1) {
      return `<div class="ml-line">= ${rangeIso(c.low / fd.hi, c.high / fd.hi)} ${esc(unitAr(c.unit))} per dose — divided into ${n(fd.hi)} doses/day</div>`;
    }
    if (fd.lo !== fd.hi) return `<div class="ml-line">Daily total — the record says divided doses; see frequency</div>`;
    return '';
  };

  let doseHtml = '';
  if (fits.length === 1) {
    const c = computeRegimen(fits[0], kg);
    const ml = showMl(mlFor(c, conc));
    doseHtml = `
      <div class="dose-card">
        <div class="dl">${esc(MODE_HEAD[c.mode])}${adultMode ? ' · adult' : ''}</div>
        <div class="dose-big">${rangeIso(c.low, c.high)} <small>${esc(unitAr(c.unit))}</small>${weightChip(kg)}</div>
        <div class="dose-freq">${esc(PER_TAG[c.mode])}</div>
        ${splitLine(c)}
        ${ml ? mlLine(c, ml) : ''}
        <div class="calc-line">${esc(calcLine(fits[0], kg, c))}</div>
      </div>`;
  } else if (fits.length > 1) {
    const first = computeRegimen(fits[0], kg);
    const rest = fits.slice(1).map((reg, i) => {
      const c = computeRegimen(reg, kg);
      const ml = showMl(mlFor(c, conc));
      return `<div class="reg-block">
        <div class="rn">Regimen ${n(i + 2)}${reg.scenario ? ' · ' + esc(reg.scenario) : ''}${reg.route ? ' · ' + esc(reg.route) : ''}</div>
        <div class="rv">${rangeIso(c.low, c.high)} <small>${esc(unitAr(c.unit))}</small> <small style="font-weight:700;color:var(--brown-2)">${esc(PER_TAG[c.mode])}</small></div>
        ${splitLine(c)}
        ${ml ? mlLine(c, ml) : ''}
        <div class="calc-line">${esc(calcLine(reg, kg, c))}</div>
      </div>`;
    }).join('');
    doseHtml = `
      <div class="dose-card">
        <div class="dl">First regimen${adultMode ? ' · adult' : ''} — ${esc(MODE_HEAD[first.mode])}</div>
        <div class="dose-big">${rangeIso(first.low, first.high)} <small>${esc(unitAr(first.unit))}</small>${weightChip(kg)}</div>
        <div class="dose-freq">${esc(PER_TAG[first.mode])}</div>
        ${splitLine(first)}
        ${first && showMl(mlFor(first, conc)) ? mlLine(first, showMl(mlFor(first, conc))) : ''}
        <div class="calc-line">${esc(calcLine(fits[0], kg, first))}</div>
      </div>
      <button class="more-btn" id="allRegs">Other regimens (${cnt(fits.length - 1)})</button>
      <div id="regsList" hidden style="margin-top:11px">${rest}</div>`;
  }

  const adultEvidence = [...new Set(adultDoses.map((d) => d.evidence).filter(Boolean))].slice(0, 2);
  const adultCard = (adultDoses.length && (adultMode || !fits.length))
    ? `<div class="lbox"><div class="lh">${ICON.info}<span>Adult dose — from source</span></div>
        ${adultDoses.map((d) => `<div class="lb ltr" style="font-weight:800">${esc(d.text)}</div>`).join('')}
        ${adultEvidence.map((e) => `<div class="lb" style="font-size:12px;color:var(--brown-3)">${esc(e)}</div>`).join('')}
        <div class="lb" style="font-size:12px;color:var(--brown-3)">Verbatim from the record — not weight-based.</div></div>`
    : '';

  const noDoseLine = !fits.length && !adultDoses.length
    ? `<div class="lbox warn"><div class="lh">${ICON.warn}<span>${adultMode ? 'No adult dose in this record.' : 'No weight-based dose in this record.'}</span></div></div>`
    : '';

  const notes = [];
  if (adultMode && regsAll.some((r) => PER_MODE[r.per] && !regimenFits(r, cat))) {
    notes.push(`Adult dosing — paediatric weight-based calculation not applied.`);
  }
  if (skippedAge && fits.length) notes.push(`${cnt(skippedAge)} paediatric regimen(s) here are not used for this input.`);
  if (noPeriod) notes.push('A regimen has no stated period — not calculated.');
  const rateReg = fits.find((r) => PER_MODE[r.per] === 'hour' || PER_MODE[r.per] === 'minute');
  if (rateReg) notes.push('Infusion rate — not a bolus dose.');
  const courseReg = fits.find((r) => PER_MODE[r.per] === 'course' || PER_MODE[r.per] === 'year');
  if (courseReg) notes.push('Cumulative course total — not a single dose.');
  if (bsaish && fits.length) notes.push('Record mentions BSA/AUC — numbers use the weight-based part only.');
  if (flags.indexOf('combination_product') > -1 && fits.length) notes.push('Combination product — the number is for the component named in the source.');
  const noteHtml = notes.length
    ? `<div class="note-strip">${ICON.info}<div>${notes.map(esc).join('<br>')}</div></div>` : '';

  const boxes = [];
  boxes.push(`<div class="ibox"><div class="il">${ICON.form}<span>Form</span></div><div class="iv" dir="auto">${esc(f.form)}</div></div>`);
  boxes.push(`<div class="ibox"><div class="il">${ICON.conc}<span>Strength</span></div><div class="iv ltr">${esc(f.strength || '—')}</div>${conc ? `<div class="is ltr">${n(conc.per)} ${esc(conc.unit)}/mL</div>` : ''}</div>`);
  boxes.push(`<div class="ibox"><div class="il">${ICON.route}<span>Route</span></div><div class="iv">${esc(f.route_en || '—')}</div></div>`);
  boxes.push(`<div class="ibox"><div class="il">${ICON.freq}<span>Frequency</span></div><div class="iv ltr">${esc(f.frequency || 'Not stated in source')}</div>${fits[0] && fits[0].frequency ? `<div class="is ltr">${esc(fits[0].frequency)}</div>` : ''}</div>`);

  body.innerHTML = `
    <div class="rhead">
      <div class="rb">${esc(f.brand_en || f.brand_ar)}</div>
      <div class="re" dir="auto">${esc(f.brand_ar)} · ${esc(f.generic)}</div>
      <div class="rg">${specs.map(specEn).map(esc).join(' · ')}</div>
    </div>
    <div class="tags">
      <span class="tag">${esc(f.form)}</span>
      <span class="tag ltr">${esc(f.strength || '—')}</span>
      <span class="tag">${esc(f.route_en || '')}</span>
      <button class="tag w" id="patientTag" style="border:0;cursor:pointer">${esc(patientLine())}</button>
    </div>
    ${noteHtml}
    ${doseHtml}
    ${adultCard}
    ${noDoseLine}
    <div class="grid2">${boxes.join('')}</div>
    ${f.side_effects ? `<div class="lbox"><div class="lh">${ICON.warn}<span>Side effects</span></div><div class="lb">${esc(f.side_effects)}</div></div>` : ''}
    ${f.warnings ? `<div class="lbox"><div class="lh">${ICON.shield}<span>Cautions</span></div><div class="lb">${esc(f.warnings)}</div></div>` : ''}
    ${f.renal_hepatic_pregnancy ? `<div class="lbox"><div class="lh">${ICON.kidney}<span>Renal / hepatic / pregnancy</span></div><div class="lb">${esc(f.renal_hepatic_pregnancy)}</div></div>` : ''}
    ${f.note ? `<div class="lbox"><div class="lh">${ICON.note}<span>Note from source</span></div><div class="lb">${esc(f.note)}</div></div>` : ''}
    ${f.dose_text ? `<div class="lbox raw"><div class="lh">${ICON.source}<span>Source dose text</span></div><div class="lb">${esc(f.dose_text)}</div></div>` : ''}
    ${f.source ? `<div class="lbox"><div class="lh">${ICON.source}<span>Source</span></div><div class="lb" style="font-size:12.5px">${esc(f.source)}</div></div>` : ''}
    <p class="disclaimer">Reference aid only — the treating physician makes the final decision.</p>
  `;

  const pTag = $('#patientTag');
  if (pTag) pTag.onclick = () => openPatientSheet(() => renderResult(id));

  const allBtn = $('#allRegs');
  if (allBtn) allBtn.onclick = () => {
    const list = $('#regsList');
    if (!list) return;
    list.hidden = !list.hidden;
    allBtn.textContent = list.hidden ? `Other regimens (${cnt(fits.length - 1)})` : 'Hide other regimens';
  };
}

function openPatientSheet(onOk) {
  const sheet = $('#sheet');
  if (!sheet) return;
  const w = $('#sheetW'), a = $('#sheetA'), au = $('#sheetAU');
  w.value = n(state.weight);
  au.value = state.ageUnit || 'mo';
  const showAge = () => {
    a.value = state.ageMonths == null ? '' : (au.value === 'y' ? n(Math.round((state.ageMonths / 12) * 10) / 10) : n(state.ageMonths));
  };
  showAge();
  sheet.hidden = false;
  setTimeout(() => { w.focus(); w.select(); }, 60);
  const close = () => { sheet.hidden = true; };
  const ok = () => {
    const wv = parseFloat(String(w.value).replace(',', '.'));
    if (!isFinite(wv) || wv <= 0 || wv > 300) { w.focus(); return; }
    const av = parseFloat(String(a.value).replace(',', '.'));
    const months = isFinite(av) && av > 0 ? (au.value === 'y' ? Math.round(av * 12) : Math.round(av)) : null;
    state.weight = wv;
    state.ageMonths = months;
    state.ageUnit = au.value;
    writeStore(STORE.weight, wv);
    writeStore(STORE.age, months);
    writeStore(STORE.ageUnit, au.value);
    close();
    if (onOk) onOk();
  };
  au.onchange = () => { state.ageMonths = state.ageMonths; showAge(); };
  $('#sheetCancel').onclick = close;
  $('#sheetOk').onclick = ok;
  w.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  a.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  sheet.onclick = (e) => { if (e.target === sheet) close(); };
}

function perAr(per) {
  const m = PER_MODE[per];
  return m ? PER_TAG[m] : '';
}
function concText(conc, strength) {
  if (!conc) return '';
  if (conc.vol === 1) return n(conc.amount) + ' ' + conc.unit + ' per mL';
  return n(conc.amount) + ' ' + conc.unit + ' per ' + n(conc.vol) + ' mL';
}

function viewFav() {
  topbarPage('Saved');
  const rows = state.favs.map((id) => state.cat && state.cat.rows[id]).filter(Boolean);
  if (!rows.length) {
    return `<div class="empty">Nothing saved yet.<br><span style="font-size:12.5px">Open a drug and tap the star.</span></div>`;
  }
  return `<div class="cards">${rows.map(rowCard).join('')}</div>`;
}

function viewMe() {
  topbarPage('Profile');
  const total = state.cat ? state.cat.rows.length : 0;
  const cards = state.cat ? new Set(state.cat.rows.map((r) => r.canon)).size : 0;
  const calcCount = state.cat ? state.cat.rows.filter((r) => r.c).length : 0;
  return `
    <div class="lbox" style="text-align:center;padding:22px 14px">
      <img src="img/logo-128.png" alt="" style="width:82px;height:82px">
      <div style="font-size:20px;font-weight:800;margin-top:6px">Dr Nerd</div>
      <div style="font-size:13px;color:var(--brown-3)">Weight-based dosing reference</div>
    </div>
    <div class="lbox">
      <div class="kv"><span>Default weight</span><b id="defWeight">${n(state.weight)} kg</b></div>
      <div class="kv"><span>Age</span><b>${state.ageMonths == null ? 'not set' : esc(ageText(state.ageMonths))}</b></div>
      <div class="kv"><span>Drug cards</span><b>${cnt(cards)}</b></div>
      <div class="kv"><span>Records</span><b>${cnt(total)}</b></div>
      <div class="kv"><span>With a weight-based dose</span><b>${cnt(calcCount)}</b></div>
      <div class="kv"><span>Saved</span><b>${cnt(state.favs.length)}</b></div>
    </div>
    <div class="lbox"><div class="lh">${ICON.shield}<span>Important</span></div>
      <div class="lb">Medical text is shown verbatim from the Dr Nerd drug database. Calculated numbers use only the weight-based doses the record states. The treating physician makes the final decision.</div></div>
    <button class="more-btn" id="clearBtn">Clear saved items and history</button>
    <p class="disclaimer">Reference aid only — the treating physician makes the final decision.</p>
  `;
}

/* ------------------------------------------------------------------ router */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/').filter(Boolean);
  return { name: parts[0] || 'home', arg: parts[1] || '' };
}

function setTab(name) {
  document.querySelectorAll('#tabs a').forEach((a) => {
    a.classList.toggle('on', a.dataset.tab === name);
  });
}

function render() {
  const view = $('#view');
  if (state.error) {
    topbarBrand();
    view.innerHTML = `<div class="err">Could not load the drug database.<br><span style="font-weight:600">${esc(state.error)}</span><br><br>Check the connection and reload.</div>`;
    return;
  }
  if (state.loading) {
    topbarBrand();
    view.innerHTML = `<div class="skel" style="height:220px;margin-bottom:14px"></div><div class="skel" style="height:80px"></div>`;
    return;
  }
  const r = parseHash();
  if (r.name === 'd' && r.arg) {
    setTab('');
    view.innerHTML = viewResultShell(+r.arg);
    renderResult(+r.arg);
    addRecent(+r.arg);
    return;
  }
  if (r.name === 'search') {
    setTab('search');
    view.innerHTML = viewSearch();
    const q = $('#qInput'), w = $('#wInput');
    q.addEventListener('input', () => {
      state.query = q.value;
      state.shown = PER_PAGE;
      const c = $('#qClear');
      if (c) c.hidden = !q.value;
      renderResults();
    });
    const qc = $('#qClear');
    if (qc) qc.onclick = () => {
      q.value = ''; state.query = ''; state.shown = PER_PAGE;
      qc.hidden = true; q.focus(); renderResults();
    };
    w.addEventListener('input', () => {
      const v = parseFloat(w.value.replace(',', '.'));
      if (isFinite(v) && v > 0 && v <= 300) { state.weight = v; writeStore(STORE.weight, v); renderResults(); }
    });
    w.addEventListener('blur', () => { if (!(state.weight > 0)) { state.weight = 16; w.value = '16'; } });
    const a = $('#aInput'), au = $('#aUnit');
    const applyAge = () => {
      const raw = parseFloat(String(a.value).replace(',', '.'));
      if (!isFinite(raw) || raw <= 0) { state.ageMonths = null; writeStore(STORE.age, null); renderResults(); return; }
      const months = au.value === 'y' ? Math.round(raw * 12) : Math.round(raw);
      state.ageMonths = months > 0 && months <= 1440 ? months : null;
      writeStore(STORE.age, state.ageMonths);
      renderResults();
    };
    a.addEventListener('input', applyAge);
    au.addEventListener('change', applyAge);
    renderResults();
    if (!q.value) setTimeout(() => q.focus(), 60);
    return;
  }
  if (r.name === 'fav') { setTab('fav'); view.innerHTML = viewFav(); return; }
  if (r.name === 'me') { setTab('me'); view.innerHTML = viewMe(); wireMe(); return; }
  if (r.name === 'spec' && r.arg) {
    setTab('home');
    state.specialty = decodeURIComponent(r.arg);
    state.shown = PER_PAGE;
    view.innerHTML = viewBrowse();
    const more = $('#moreBtn');
    if (more) more.onclick = () => { state.shown += PER_PAGE; render(); };
    return;
  }
  setTab('home');
  view.innerHTML = viewHome();
  wireHome();
}

function wireHome() {
  const start = $('#startBtn');
  if (start) start.onclick = () => { location.hash = '#/search'; };
  document.querySelectorAll('[data-spec]').forEach((el) => {
    el.onclick = () => { location.hash = '#/spec/' + encodeURIComponent(el.dataset.spec); };
  });
}

function wireMe() {
  const b = $('#clearBtn');
  if (b) b.onclick = () => {
    state.favs = []; state.recents = [];
    writeStore(STORE.favs, []); writeStore(STORE.recents, []);
    render();
  };
}

function addRecent(id) {
  const i = state.recents.indexOf(id);
  if (i > -1) state.recents.splice(i, 1);
  state.recents.unshift(id);
  state.recents = state.recents.slice(0, 8);
  writeStore(STORE.recents, state.recents);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    state, search, decodeCat, decodeNames, computeRegimen, calcLine, concentration,
    mlFor, skel, norm, absoluteFromDetail, n, range, perAr, concText, BSA_RE,
    PER_MODE, PER_TAG, MODE_HEAD, WEIGHT_LIMIT_KG, freqDoses, unitAr, renderResult, boot,
  };
} else {
  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });
  window.addEventListener('load', () => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  });
  boot();
}
