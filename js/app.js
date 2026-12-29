/* Dr Nerd — الجرعات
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
const DATA_V = '9';

const SPECIALTIES_COMMON = ['طب الأطفال', 'المضادات', 'الجهاز الهضمي والكبد', 'القلب والباطنة', 'الجلدية', 'العظام'];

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
  for (let i = 0; i < total; i++) {
    const base = i * w * nf;
    const vals = new Array(nf);
    for (let k = 0; k < nf; k++) vals[k] = dicts[k][parseInt(cat.r.substr(base + k * w, w), 36)];
    const row = { i, ba: vals[0], be: vals[1], g: vals[2], f: vals[3], s: vals[4], sp: vals[5], c: cat.c[i] === '1' };
    row.nba = norm(row.ba); row.nbe = norm(row.be); row.ng = norm(row.g);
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
  return {
    rows: list.slice(0, MAX_RESULTS).map((x) => rows[x[0]]),
    total: list.length,
    strong: best >= 700,
  };
}

/* ------------------------------------------------------------------ dose math */
const UNIT_AR = { mg: 'مجم', g: 'جم', mcg: 'ميكروجرام', IU: 'وحدة دولية', unit: 'وحدة', ml: 'مل', mmol: 'مليمول', mgpe: 'مجم مكافئ' };
const TO_MG = { mg: 1, g: 1000, mcg: 0.001 };
const PER_MODE = { 'per dose': 'dose', 'per day': 'day', 'per hour': 'hour', 'per minute': 'minute', 'per course': 'course', 'per year': 'year' };
const PER_EN = { 'per dose': '/dose', 'per day': '/day', 'per hour': '/hour', 'per minute': '/min', 'per course': '/course', 'per year': '/year' };
const PER_TAG = { dose: 'لكل جرعة', day: 'في اليوم', hour: 'في الساعة', minute: 'في الدقيقة', course: 'على الكورس', year: 'في السنة' };
const MODE_HEAD = {
  dose: 'الجرعة المحسوبة على الوزن',
  day: 'مجموع الجرعة اليومية على الوزن',
  hour: 'معدل التسريب على الوزن',
  minute: 'معدل التسريب على الوزن',
  course: 'الجرعة التراكمية للكورس على الوزن',
  year: 'الجرعة التراكمية للسنة على الوزن',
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
  return `<span class="dose-kg">على وزن ${n(kg)} كجم</span>`;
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
function setTopbar(html) { $('#topbar').innerHTML = html; }

function topbarBrand() {
  setTopbar(`
    <a class="brand" href="#/home">
      <img src="img/logo-128.png" alt="">
      <div><div class="bn">Dr Nerd</div><div class="bs">الجرعات — مرجع سريع للطبيب</div></div>
    </a>
  `);
}

function topbarPage(title, opts = {}) {
  setTopbar(`
    <button class="icon-btn" id="backBtn" aria-label="رجوع">
      <svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>
    </button>
    <h1 class="page-title">${esc(title)}</h1>
    ${opts.right || '<span style="width:40px"></span>'}
  `);
  const b = $('#backBtn');
  if (b) b.onclick = () => { history.length > 1 ? history.back() : (location.hash = '#/home'); };
}

function viewHome() {
  topbarBrand();
  const total = state.cat ? state.cat.rows.length : 13330;
  const specs = state.cat ? state.cat.bySpecialty.size : 29;
  const recents = state.recents.map((id) => state.cat && state.cat.rows[id]).filter(Boolean).slice(0, 4);
  const common = commonSpecialties();
  return `
    <section class="hero">
      <div class="hero-top">
        <div class="hero-ico"><svg viewBox="0 0 24 24"><rect x="4" y="2.5" width="16" height="19" rx="3"/><path d="M8 6.5h8M8 11h2M12 11h2M16 11h0M8 14.5h2M12 14.5h2M16 14.5h0M8 18h2M12 18h2M16 18h0"/></svg></div>
        <div class="hero-badge">الخطوة الأولى</div>
      </div>
      <h1>احسب الجرعة</h1>
      <p>اكتب اسم الدوا والوزن، والجرعة تطلع لك على طول</p>
      <button class="hero-btn" id="startBtn">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        ابدأ الحساب
      </button>
    </section>
    <div class="stats">
      <div class="stat"><b>${cnt(total)}</b><span>دوا في القاعدة</span></div>
      <div class="stat"><b>${cnt(specs)}</b><span>تخصص</span></div>
    </div>
    <div class="sec-head"><h2>تخصصات شائعة</h2><a class="more" href="#/search">الكل</a></div>
    <div class="chips">
      ${common.map((s) => `<button class="chip" data-spec="${esc(s)}">${esc(shortSpec(s))}</button>`).join('')}
    </div>
    ${recents.length ? `
      <div class="sec-head"><h2>آخر ما فتحته</h2></div>
      <div class="cards">
        ${recents.map(rowCard).join('')}
      </div>` : ''}
    <p class="disclaimer">مرجع مساعد للطبيب — القرار النهائي للطبيب المعالج</p>
  `;
}

function commonSpecialties() {
  if (!state.cat) return [];
  const all = [...state.cat.bySpecialty.keys()].filter((s) => s.indexOf('+') === -1);
  const out = [];
  for (const want of SPECIALTIES_COMMON) {
    const hit = all.find((s) => s.indexOf(want) > -1 || want.indexOf(s) > -1);
    if (hit && out.indexOf(hit) === -1) out.push(hit);
  }
  return out.slice(0, 6);
}
const SPEC_SHORT = {
  'الأمراض المعدية والمضادات الميكروبية': 'المضادات',
  'الجهاز الهضمي والكبد': 'الجهاز الهضمي',
  'القلب والباطنة': 'القلب والباطنة',
  'طب الأطفال': 'طب الأطفال',
  'الجلدية': 'الجلدية',
  'العظام': 'العظام',
  'الدم والأورام': 'الدم والأورام',
  'الروماتيزم والمناعة': 'الروماتيزم',
  'مسكنات ومحاليل وفيتامينات شائعة': 'مسكنات وفيتامينات',
};
function shortSpec(s) {
  if (SPEC_SHORT[s]) return SPEC_SHORT[s];
  const cut = s.split(' + ')[0];
  return SPEC_SHORT[cut] || cut;
}

function rowCard(row) {
  return `
    <a class="card" href="#/d/${row.i}">
      <div class="cr">
        <div class="t1">${esc(row.ba)}</div>
        <div class="t2 ltr" style="text-align:right">${esc(row.g)}${row.be && norm(row.be) !== norm(row.g) ? ' · ' + esc(row.be) : ''}</div>
        <div class="t3">${esc(row.f)} · ${esc(row.s)}</div>
      </div>
      <svg class="arrow" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>
    </a>`;
}

function viewSearch() {
  topbarPage('احسب الجرعة');
  return `
    <div class="searchbar">
      <div class="wfield">
        <label for="wInput">الوزن</label>
        <div class="wrow"><input id="wInput" type="number" inputmode="decimal" min="0.3" max="250" step="0.1" value="${n(state.weight)}"><span class="kg">كجم</span></div>
      </div>
      <div class="sfield">
        <input id="qInput" type="search" autocomplete="off" placeholder="اسم الدوا عربي أو إنجليزي" value="${esc(state.query)}" enterkeyhint="search">
        <button class="clr" id="qClear" aria-label="مسح" ${state.query ? '' : 'hidden'}>
          <svg viewBox="0 0 24 24"><path d="m7 7 10 10M17 7 7 17"/></svg>
        </button>
        <svg class="mag" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
      </div>
    </div>
    <div class="hint">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/></svg>
      بتكتب عربي أو إنجليزي — مش لازم الاسم مظبوط
    </div>
    <div id="results"></div>
  `;
}

function renderResults() {
  const box = $('#results');
  if (!box) return;
  const q = state.query.trim();
  if (q.length < 2) {
    box.innerHTML = `<div class="empty">اكتب أول حرفين من اسم الدوا<br><span style="font-size:12.5px">مثال: اموكس، بروفين، Panadol</span></div>`;
    return;
  }
  const res = search(q);
  state.results = res.rows;
  if (!res.rows.length) {
    box.innerHTML = `<div class="empty">مفيش دوا بالاسم دا في القاعدة.<br><span style="font-size:12.5px">جرّب تكتب جزء من الاسم أو الاسم العلمي.</span></div>`;
    return;
  }
  const shown = res.rows.slice(0, state.shown);
  box.innerHTML = `
    ${res.strong ? '' : `<div class="note-strip">${ICON.info}<div>مفيش دوا مطابق تمامًا للاسم دا — دي أقرب النتايج. اتأكد من الاسم قبل ما تعتمد الجرعة.</div></div>`}
    <div class="res-head"><span>${cnt(res.total)} نتيجة</span><span>الجرعة على ${n(state.weight)} كجم</span></div>
    <div class="cards">${shown.map(rowCard).join('')}</div>
    ${res.rows.length > shown.length ? `<button class="more-btn" id="moreBtn">عرض نتايج أكتر</button>` : ''}
    <div class="hint" style="justify-content:center;margin-top:14px">
      <svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z"/><path d="m9 12 2 2 4-4"/></svg>
      النتيجة مبنية على نص الجرعة في المرجع — مش تخمين
    </div>`;
  const more = $('#moreBtn');
  if (more) more.onclick = () => { state.shown += PER_PAGE; renderResults(); };
}

function viewBrowse() {
  topbarPage(shortSpec(state.specialty) || 'الكل');
  const rows = state.cat ? (state.cat.bySpecialty.get(state.specialty) || []) : [];
  const list = rows.slice(0, state.shown);
  return `
    <div class="res-head"><span>${cnt(rows.length)} دوا</span><span>${esc(state.specialty)}</span></div>
    <div class="cards">${list.map(rowCard).join('')}</div>
    ${rows.length > list.length ? `<button class="more-btn" id="moreBtn">عرض أكتر</button>` : ''}
    <p class="disclaimer">مرجع مساعد للطبيب — القرار النهائي للطبيب المعالج</p>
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
  topbarPage('النتيجة', {
    right: `<button class="icon-btn" id="favBtn" aria-label="المفضلة">${ICON.star}</button>`,
  });
  return `<div id="resultBody">
    <div class="skel" style="height:34px;width:55%;margin:10px 0 12px"></div>
    <div class="skel" style="height:120px;margin-bottom:12px"></div>
    <div class="skel" style="height:64px;margin-bottom:12px"></div>
    <div class="skel" style="height:64px"></div>
  </div>`;
}

async function renderResult(id) {
  const body = $('#resultBody');
  let rec;
  try {
    rec = await getRow(id);
  } catch (e) {
    body.innerHTML = `<div class="err">مش قادر أجيب تفاصيل الدوا — اتأكد إن النت شغال وجرّب تاني.</div>`;
    return;
  }
  if (!rec) { body.innerHTML = `<div class="err">مفيش سجل بالرقم دا.</div>`; return; }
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

  const regsAll = calc && Array.isArray(calc.regimens) ? calc.regimens : [];
  const regs = regsAll.filter((r) => PER_MODE[r.per]);
  const skipped = regsAll.length - regs.length;
  const flags = (calc && calc.flags) || [];
  const conc = concentration(f.strength);
  const bsaish = BSA_RE.test(f.dose_text || '');
  const paed = flags.indexOf('paediatric') > -1 || (f.specialty_ar || '') === 'طب الأطفال';
  const tooHeavy = paed && kg > WEIGHT_LIMIT_KG;

  const rateNote = (c) => (c.mode === 'hour' || c.mode === 'minute')
    ? `<div class="note-strip">${ICON.warn}<div>ده <b>معدل تسريب</b> وريد مستمر ${esc(PER_TAG[c.mode])} — مش جرعة bolus واحدة.</div></div>` : '';
  const courseNote = (c) => (c.mode === 'course' || c.mode === 'year')
    ? `<div class="note-strip">${ICON.info}<div>دي جرعة تراكمية على ${c.mode === 'course' ? 'الكورس كله' : 'السنة'} — مش جرعة واحدة تتاخد مرة واحدة.</div></div>` : '';
  const perFromText = (reg, c) => (reg.per_source === 'text'
    ? `<div class="is" style="text-align:center;margin-top:2px">الفترة (${esc(PER_TAG[c.mode])}) مستخرجة من نص المرجع نفسه</div>`
    : '');
  const mlLine = (c, ml, extra) => (ml
    ? `<div class="ml-line"${extra || ''}>يعني ${rangeIso(ml.low, ml.high)} مل ${esc(PER_TAG[c.mode])} — التركيز في السجل: <span class="ltr">${esc(f.strength)}</span></div>`
    : '');
  const splitLine = (c) => {
    if (c.mode !== 'day') return '';
    const fd = freqDoses(f.frequency);
    if (!fd) return '';
    if (fd.lo === fd.hi && fd.hi > 1) {
      return `<div class="ml-line">يعني ${rangeIso(c.low / fd.hi, c.high / fd.hi)} ${esc(unitAr(c.unit))} لكل جرعة — مقسمة على ${n(fd.hi)} جرعات في اليوم</div>`;
    }
    if (fd.lo !== fd.hi) {
      return `<div class="ml-line">المرجع بيقول الجرعة اليومية مقسمة على جرعات — راجع التكرار</div>`;
    }
    return '';
  };

  let doseHtml = '';
  if (tooHeavy) {
    doseHtml = `<div class="lbox warn"><div class="lh">${ICON.warn}<span>الحساب متوقف — الوزن فوق حد جرعات الأطفال</span></div>
        <div class="lb">الجرعة المرتبطة بالوزن في السجل ده جرعة أطفال، والوزن المدخل <b>${n(kg)} كجم</b> فوق حد ${n(WEIGHT_LIMIT_KG)} كجم. الحساب بالكيلو على الوزن ده بيطلع أرقام أكبر من جرعة البالغين، فمش بنعرض رقم.</div>
        <div class="lb">راجع جرعة البالغين في نص المرجع تحت.</div></div>`;
  } else if (regs.length === 1) {
    const c = computeRegimen(regs[0], kg);
    const ml = showMl(mlFor(c, conc));
    doseHtml = `
      <div class="dose-card">
        <div class="dl">${esc(MODE_HEAD[c.mode])}</div>
        <div class="dose-big">${rangeIso(c.low, c.high)} <small>${esc(unitAr(c.unit))}</small>${weightChip(kg)}</div>
        <div class="dose-freq">${esc(PER_TAG[c.mode])}</div>${perFromText(regs[0], c)}
        ${splitLine(c)}
        ${ml ? `<div class="dose-sep"></div>` + mlLine(c, ml) : ''}
        <div class="calc-line">${esc(calcLine(regs[0], kg, c))}${f.frequency ? ' · ' + esc(f.frequency) : ''}</div>
      </div>${rateNote(c)}${courseNote(c)}`;
  } else if (regs.length > 1) {
    const first = computeRegimen(regs[0], kg);
    const firstMl = showMl(mlFor(first, conc));
    const rest = regs.slice(1).map((reg, i) => {
      const c = computeRegimen(reg, kg);
      const ml = showMl(mlFor(c, conc));
      return `<div class="reg-block">
        <div class="rn">نظام ${n(i + 2)}${reg.route_hints && reg.route_hints.length ? ' · ' + esc(reg.route_hints.join('/')) : ''}</div>
        <div class="rv">${rangeIso(c.low, c.high)} <small>${esc(unitAr(c.unit))}</small> <small style="font-weight:700;color:var(--brown-2)">${esc(PER_TAG[c.mode])}</small>${weightChip(kg)}</div>${perFromText(reg, c)}
        ${splitLine(c)}
        ${ml ? mlLine(c, ml, ' style="margin-top:4px"') : ''}
        <div class="calc-line">${esc(calcLine(reg, kg, c))}</div>
        ${reg.snippet ? `<div class="snippet">${esc(reg.snippet)}</div>` : ''}
      </div>`;
    }).join('');
    doseHtml = `
      <div class="note-strip">${ICON.info}<div>المرجع فيه أكتر من نظام جرعة للدوا دا (${cnt(regs.length)} أنظمة). كل نظام محسوب لوحده على ${n(kg)} كجم — اختار النظام المناسب للحالة.</div></div>
      <div class="dose-card">
        <div class="dl">أول نظام في المرجع — ${esc(MODE_HEAD[first.mode])}</div>
        <div class="dose-big">${rangeIso(first.low, first.high)} <small>${esc(unitAr(first.unit))}</small>${weightChip(kg)}</div>
        <div class="dose-freq">${esc(PER_TAG[first.mode])}</div>${perFromText(regs[0], first)}
        ${splitLine(first)}
        ${firstMl ? `<div class="dose-sep"></div>` + mlLine(first, firstMl) : ''}
        <div class="calc-line">${esc(calcLine(regs[0], kg, first))}</div>
        ${regs[0].snippet ? `<div class="calc-line" style="direction:ltr;text-align:left;margin-top:6px;color:var(--brown-2)">${esc(regs[0].snippet)}</div>` : ''}
      </div>${rateNote(first)}${courseNote(first)}
      <button class="more-btn" id="allRegs">عرض الأنظمة التانية (${cnt(regs.length - 1)})</button>
      <div id="regsList" hidden style="margin-top:11px">${rest}</div>`;
  }

  let noWeightHtml = '';
  if (!regs.length && !tooHeavy) {
    const abs = absoluteFromDetail(f.dose_detail);
    let cmp = '';
    if (abs && kg > 0) {
      let mg = abs.value;
      if (abs.unit === 'g') mg *= 1000;
      if (abs.unit === 'mcg') mg /= 1000;
      const perKg = mg / kg;
      cmp = `<div class="lbox"><div class="lh">${ICON.info}<span>للمقارنة فقط — المكافئ ${esc(abs.per === 'day' ? 'اليومي' : 'للجرعة')} على الوزن</span></div>
        <div class="lb ltr" style="text-align:right">${n(abs.value)} ${esc(abs.unit)}${abs.per === 'day' ? '/day' : ''} ÷ ${n(kg)} kg = <b>${n(perKg)} mg/kg</b>${abs.per === 'day' ? '/day' : ''}</div>
        <div class="lb" style="font-size:12px;color:var(--brown-3)">ده رقم حسابي للمقارنة بس — الجرعة الموصى بها فوق مش بتتغير.</div></div>`;
    }
    const why = regsAll.length
      ? 'المرجع مش محدد الفترة اللي الجرعة بتتطبق عليها (لكل جرعة / في اليوم / معدل تسريب)، فمش بنحسبها بالوزن — بنعرض النص زي ما هو.'
      : 'المرجع مافيهوش جرعة مرتبطة بالوزن للحالة دي، فنعرض نص الجرعة زي ما هو من غير أي حساب.';
    noWeightHtml = `
      <div class="lbox warn"><div class="lh">${ICON.warn}<span>${regsAll.length ? 'المرجع مش محدد — مفيش حساب بالوزن' : 'مفيش جرعة محسوبة بالوزن'}</span></div>
        <div class="lb">${why}</div>
        <div class="lb ltr" style="text-align:left;font-size:12px;font-weight:700;margin-top:6px">${regsAll.length ? 'Period not stated in the record — not calculated' : 'Fixed dose — not weight-based'}</div></div>
      <div class="lbox raw"><div class="lh">${ICON.source}<span>نص الجرعة من المرجع</span></div>
        <div class="lb">${esc(f.dose_text || '—')}</div></div>
      ${cmp}`;
  }

  const comboNote = (flags.indexOf('combination_product') > -1 && regs.length && !tooHeavy)
    ? `<div class="note-strip">${ICON.warn}<div>منتج مركّب: الرقم فوق محسوب على المكوّن المذكور في نص المرجع (شوف النص تحت)، مش على مجموع المكوّنين.</div></div>`
    : '';

  const skippedNote = (skipped && regs.length && !tooHeavy)
    ? `<div class="note-strip">${ICON.warn}<div>فيه ${cnt(skipped)} نظام في المرجع مش محدد الفترة بتاعته (لكل جرعة / في اليوم / معدل تسريب) — مش محسوب ومتعرض في نص المرجع تحت.</div></div>`
    : '';

  const bsaNote = bsaish && regs.length
    ? `<div class="note-strip">${ICON.warn}<div>نص الجرعة في المرجع بيذكر مساحة سطح الجسم (BSA) أو الـAUC أو بروتوكول خاص. الأرقام فوق محسوبة من الجزء المكتوب بالوزن بس — راجع النص الأصلي قبل الاعتماد.</div></div>`
    : '';

  const flagLabels = {
    combination_product: 'منتج مركّب', paediatric: 'أطفال', specialist_only: 'للمتخصصين',
    multiple_schedules: 'أكتر من نظام', mixed_units: 'وحدات مختلطة', structured_source: 'حقل مهيكل',
    conversion_line_skipped: 'سطر تحويل', verify_note: 'يحتاج مراجعة', course_total_present: 'إجمالي كورس',
  };
  const flagHtml = flags.length ? `<div class="flags">${flags.filter((x) => flagLabels[x]).map((x) => `<span class="flag">${esc(flagLabels[x])}</span>`).join('')}</div>` : '';

  const boxes = [];
  boxes.push(`<div class="ibox"><div class="il">${ICON.form}<span>الشكل</span></div><div class="iv" dir="auto" style="text-align:right;font-size:14px">${esc(f.form)}</div></div>`);
  boxes.push(`<div class="ibox"><div class="il">${ICON.conc}<span>التركيز</span></div><div class="iv ltr" style="text-align:right">${esc(f.strength || '—')}</div>${conc ? `<div class="is ltr" style="text-align:right">${n(conc.per)} ${esc(conc.unit)}/mL</div>` : ''}</div>`);
  boxes.push(`<div class="ibox"><div class="il">${ICON.route}<span>طريقة الإعطاء</span></div><div class="iv">${esc(f.route_ar || '—')}</div><div class="is ltr" style="text-align:right">${esc(f.route_en || '')}</div></div>`);
  boxes.push(`<div class="ibox"><div class="il">${ICON.freq}<span>التكرار</span></div><div class="iv ltr" style="text-align:right">${esc(f.frequency || '—')}</div>${regs[0] ? `<div class="is">${esc(PER_TAG[PER_MODE[regs[0].per]])}</div>` : ''}</div>`);

  body.innerHTML = `
    <div class="rhead">
      <div class="rb">${esc(f.brand_ar)}</div>
      <div class="re ltr" style="text-align:right">${esc(f.brand_en)}</div>
      <div class="rg">${esc(f.generic)}${f.specialty_ar ? ' · ' + esc(f.specialty_ar) : ''}</div>
    </div>
    <div class="tags">
      <span class="tag">${esc(f.form)}</span>
      <span class="tag ltr">${esc(f.strength || '—')}</span>
      <span class="tag">${esc(f.route_ar || '')}</span>
      <span class="tag w" id="weightTag">${n(kg)} كجم</span>
    </div>
    ${flagHtml}
    ${doseHtml}
    ${comboNote}
    ${skippedNote}
    ${bsaNote}
    ${noWeightHtml}
    <div class="grid2">
      ${boxes.join('')}
    </div>
    ${f.side_effects ? `<div class="lbox"><div class="lh">${ICON.warn}<span>الأعراض الجانبية</span></div><div class="lb">${esc(f.side_effects)}</div></div>` : ''}
    ${f.warnings ? `<div class="lbox"><div class="lh">${ICON.shield}<span>التحذيرات</span></div><div class="lb">${esc(f.warnings)}</div></div>` : ''}
    ${f.renal_hepatic_pregnancy ? `<div class="lbox"><div class="lh">${ICON.kidney}<span>الكلى / الكبد / الحمل</span></div><div class="lb">${esc(f.renal_hepatic_pregnancy)}</div></div>` : ''}
    ${f.note ? `<div class="lbox"><div class="lh">${ICON.note}<span>ملاحظة من المرجع</span></div><div class="lb">${esc(f.note)}</div></div>` : ''}
    ${regs.length ? `<div class="lbox raw"><div class="lh">${ICON.source}<span>نص الجرعة الأصلي من المرجع</span></div><div class="lb">${esc(f.dose_text || '—')}</div></div>` : ''}
    ${f.source ? `<div class="lbox"><div class="lh">${ICON.source}<span>المصدر</span></div><div class="lb ltr" style="text-align:right">${esc(f.source)}</div></div>` : ''}
    <p class="disclaimer">مرجع مساعد للطبيب — القرار النهائي للطبيب المعالج</p>
  `;

  const allBtn = $('#allRegs');
  if (allBtn) allBtn.onclick = () => {
    const list = $('#regsList');
    const open = list.hidden;
    list.hidden = !open;
    allBtn.textContent = open ? 'إخفاء الأنظمة التانية' : 'عرض الأنظمة التانية (' + (regs.length - 1) + ')';
  };
  const wt = $('#weightTag');
  if (wt) wt.onclick = () => {
    openWeightSheet(kg, (num) => {
      state.weight = num;
      writeStore(STORE.weight, num);
      renderResult(id);
    });
  };
}

function openWeightSheet(current, onOk) {
  const sheet = $('#sheet'), input = $('#sheetInput');
  if (!sheet || !input) return;
  input.value = n(current);
  sheet.hidden = false;
  setTimeout(() => { input.focus(); input.select(); }, 60);
  const close = () => { sheet.hidden = true; };
  const ok = () => {
    const num = parseFloat(String(input.value).replace(',', '.'));
    if (!isFinite(num) || num <= 0 || num > 300) { input.focus(); return; }
    close();
    onOk(num);
  };
  $('#sheetCancel').onclick = close;
  $('#sheetOk').onclick = ok;
  input.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  sheet.onclick = (e) => { if (e.target === sheet) close(); };
}

function perAr(per) {
  const m = PER_MODE[per];
  return m ? PER_TAG[m] : '';
}
function concText(conc, strength) {
  if (!conc) return '';
  if (conc.vol === 1) return 'التركيز ' + n(conc.amount) + ' ' + conc.unit + ' في كل مل';
  return 'التركيز ' + n(conc.amount) + ' ' + conc.unit + ' في ' + n(conc.vol) + ' مل';
}

function viewFav() {
  topbarPage('المفضلة');
  const rows = state.favs.map((id) => state.cat && state.cat.rows[id]).filter(Boolean);
  if (!rows.length) {
    return `<div class="empty">لسه مفيش أدوية في المفضلة.<br><span style="font-size:12.5px">افتح أي دوا ودوس النجمة فوق.</span></div>`;
  }
  return `<div class="cards">${rows.map(rowCard).join('')}</div>`;
}

function viewMe() {
  topbarPage('حسابي');
  const total = state.cat ? state.cat.rows.length : 0;
  const calcCount = state.cat ? state.cat.rows.filter((r) => r.c).length : 0;
  return `
    <div class="lbox" style="text-align:center;padding:22px 14px">
      <img src="img/logo-128.png" alt="" style="width:82px;height:82px">
      <div style="font-size:20px;font-weight:800;margin-top:6px">Dr Nerd</div>
      <div style="font-size:13px;color:var(--brown-3)">الجرعات — مرجع سريع للطبيب</div>
    </div>
    <div class="lbox">
      <div class="kv"><span>الوزن الافتراضي</span><b id="defWeight">${n(state.weight)} كجم</b></div>
      <div class="kv"><span>أدوية في القاعدة</span><b>${cnt(total)}</b></div>
      <div class="kv"><span>فيها جرعة بالوزن</span><b>${cnt(calcCount)}</b></div>
      <div class="kv"><span>التخصصات</span><b>${cnt(state.cat ? state.cat.bySpecialty.size : 0)}</b></div>
      <div class="kv"><span>في المفضلة</span><b>${cnt(state.favs.length)}</b></div>
    </div>
    <div class="lbox"><div class="lh">${ICON.shield}<span>تنبيه مهم</span></div>
      <div class="lb">التطبيق مرجع مساعد للطبيب. كل النصوص الطبية معروضة زي ما هي من قاعدة أدوية Dr Nerd من غير ترجمة أو تعديل، والأرقام المحسوبة مبنية على الجرعات المكتوبة صراحةً بالوزن في المرجع. القرار النهائي دايماً للطبيب المعالج.</div></div>
    <div class="lbox"><div class="lh">${ICON.info}<span>حساب الجرعة</span></div>
      <div class="lb">الجرعة = الجرعة/كجم × الوزن. لو المرجع فيه أقصى جرعة مطلقة، الحساب بيتحدد بيها. الجرعات الثابتة بتتعرض زي ما هي مع المكافئ mg/kg للمقارنة فقط.</div></div>
    <button class="more-btn" id="clearBtn">مسح المفضلة وآخر ما فتحته</button>
    <p class="disclaimer">مرجع مساعد للطبيب — القرار النهائي للطبيب المعالج</p>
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
    view.innerHTML = `<div class="err">مش قادر أحمّل قاعدة الأدوية.<br><span style="font-weight:600">${esc(state.error)}</span><br><br>اتأكد من الاتصال وجرّب تحديث الصفحة.</div>`;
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
