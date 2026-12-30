#!/usr/bin/env python3
# Builds the compact web payload for the Dr Nerd app from the verified source files.
import json, os, re, sys

SRC = '/downloads'
OUT = '/workspace/drnerd-app/data'
os.makedirs(OUT + '/d', exist_ok=True)

drugs = json.load(open(f'{SRC}/drugs-632bc9b1.json'))
si = json.load(open(f'{SRC}/search_index-318acaf2.json'))
calc = json.load(open(f'{SRC}/dosage_calc-62848f51.json'))['rows']

assert len(drugs) == 13330
for i, r in enumerate(drugs):
    assert r['id'] == i, (i, r['id'])

# ---------- form / strength split ----------
# Some records carry the strength inside the form field ("شراب 2 مجم/5 مل").
# Split it so the form card shows the form only and the strength card owns the number.
UNIT_RE = re.compile(
    r'(ميكروجرام|ميكروغرام|وحدات|مليون|وحدة|بخة|مجم|مج|جم|مل|units|unit|mcg|mg|ml|mL|ML|IU|ug|µg|g|%)', re.I)
REST_OK = re.compile(r'[\s\d.,/:·\-()×x]*')

def is_strength_tail(t):
    if not re.search(r'[\d\u0660-\u0669]', t):
        return False
    if not UNIT_RE.search(t):
        return False
    rest = UNIT_RE.sub('', t)
    return REST_OK.fullmatch(rest) is not None


# ---------- regimen extraction (deterministic, evidence-backed) ----------
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extract


def _facts(seg, lo, hi):
    per, why_per = extract.per_from_text(seg, lo, hi)
    freq, freq_n = extract.frequency(seg)
    div, why_div = extract.divided(seg, freq_n)
    cap, why_cap = extract.cap(seg)
    age, why_age = extract.age_category(seg)
    route, why_route = extract.route(seg)
    reasons = []
    if why_per:
        reasons.append('period: ' + why_per)
    if freq:
        reasons.append('frequency: ' + freq)
    if why_div:
        reasons.append('divided: ' + why_div)
    if why_cap:
        reasons.append('cap: ' + why_cap)
    if why_age:
        reasons.append('age: ' + why_age)
    if why_route:
        reasons.append('route: ' + why_route)
    return {'per': per, 'frequency': freq, 'divided': div, 'cap': cap,
            'age_category': age, 'route': route, 'reasons': reasons}


def _reg(seg, lo, hi, unit, scenario, base=None):
    f = _facts(seg, lo, hi)
    per = f['per']
    src = 'text' if per else None
    if per is None and base is not None and base.get('per') not in (None, 'unspecified'):
        per, src = base['per'], 'field'
    cap = base.get('max_absolute_dose') if base else None
    if not cap and f['cap']:
        cap = {'value': f['cap']['value'], 'unit': f['cap']['unit'], 'source': 'text'}
    out = {
        'unit': unit,
        'min_per_kg': lo,
        'max_per_kg': hi,
        'per': per if per else 'unspecified',
        'per_source': src,
        'frequency': f['frequency'],
        'divided': f['divided'],
        'max_absolute_dose': cap,
        'age_category': f['age_category'],
        'route': f['route'],
        'scenario': scenario,
        'evidence': seg.strip()[:180],
        'route_hints': (base or {}).get('route_hints') or [],
    }
    return out


def build_regimens(drug, c):
    text = drug.get('dose_text') or ''
    segs = extract.segments(text)
    labels = {l for l, _ in segs if l}
    pairs = [extract.numbers_in(s) for _, s in segs]
    multi = len(labels) >= 2 or any(len(p) >= 2 for p in pairs)
    regs = []
    if multi:
        for (lab, seg) in segs:
            for (lo, hi, unit) in extract.numbers_in(seg):
                regs.append(_reg(seg, lo, hi, unit, lab))
        # de-duplicate identical regimens produced by repeated clauses
        seen, uniq = set(), []
        for r in regs:
            k = (r['min_per_kg'], r['max_per_kg'], r['unit'], r['per'], r['scenario'])
            if k in seen:
                continue
            seen.add(k)
            uniq.append(r)
        regs = uniq
    if not regs:
        for base in c.get('regimens', []):
            seg = (base.get('snippet') or '') + ' | ' + text
            regs.append(_reg(seg, base['min_per_kg'], base['max_per_kg'], base['unit'], None, base))
    return regs


review = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'extraction_review.jsonl'), 'w')
split_rows = 0
regs_before = 0
regs_after = 0
for _id, _c in calc.items():
    _d = drugs[int(_id)]
    _old = _c.get('regimens') or []
    regs_before += len(_old)
    _new = build_regimens(_d, _c)
    if len(_new) != len(_old):
        split_rows += 1
    regs_after += len(_new)
    for _r in _new:
        review.write(json.dumps({'id': int(_id), 'brand': _d.get('brand_en'), 'regimen': _r}, ensure_ascii=False) + '\n')
    _c['regimens'] = _new
    _adult = [d for d in extract.absolute_doses(_d.get('dose_text') or '') if d['scenario'] in (None, 'adult')]
    _c['adult_doses'] = _adult[:4]
    _text = _d.get('dose_text') or ''
    _inds = extract.indication_labels(_text)
    _c['indications'] = _inds[:6]
    _c['indication'] = _inds[0] if _inds else None
    _c['unit_dose'] = extract.practical_units(_d.get('form'), _d.get('strength'), _text)
    for _r in _new:
        _r['indication'] = extract.indication_for(_text, _r.get('evidence') or '')
    if _new:
        _c['unit'] = _new[0]['unit']
        _c['min_per_kg'] = _new[0]['min_per_kg']
        _c['max_per_kg'] = _new[0]['max_per_kg']
        _c['per'] = _new[0]['per']
print('regimens', regs_before, '->', regs_after, '| rows whose regimen list changed', split_rows)

split_count = 0
for r in drugs:
    f = (r['form'] or '').strip()
    if f and not (r.get('strength') or '').strip():
        m = re.match(r'^(.*?[^\s\d\u0660-\u0669])\s+([\d\u0660-\u0669].*)$', f)
        if m and is_strength_tail(m.group(2)):
            r['form'], r['strength'] = m.group(1).strip(), m.group(2).strip()
            split_count += 1
print('form/strength split', split_count)

B36 = '0123456789abcdefghijklmnopqrstuvwxyz'
def b36(n, width=0):
    s = ''
    if n == 0: s = '0'
    while n:
        s = B36[n % 36] + s
        n //= 36
    return s.rjust(width, '0')

# ---------- duplicate cards across specialties ----------
# Same brand (ar+en) + generic + form + strength + route -> one card, unless the
# regimens differ (a different dose is not a duplicate).
FORM_MAP = {'tab': 'tablet', 'tabs': 'tablet', 'tablets': 'tablet', 'cap': 'capsule', 'caps': 'capsule',
            'capsules': 'capsule', 'susp': 'suspension', 'syr': 'syrup', 'syrups': 'syrup', 'amp': 'ampoule',
            'amps': 'ampoule', 'ampoules': 'ampoule', 'inj': 'injection', 'vials': 'vial', 'sachets': 'sachet'}
ROUTE_MAP = {'oral': 'po', 'po': 'po', 'by mouth': 'po', 'intravenous': 'iv', 'iv': 'iv', 'iv infusion': 'iv',
             'intravenous infusion': 'iv', 'im': 'im', 'intramuscular': 'im', 'sc': 'sc', 'subcutaneous': 'sc',
             'rectal': 'pr', 'pr': 'pr', 'topical': 'top', 'inhaled': 'inh', 'inhalation': 'inh',
             'ophthalmic': 'oph', 'eye': 'oph', 'otic': 'otic', 'nasal': 'nas', 'sublingual': 'sl', 'vaginal': 'vag'}


def _base(v):
    v = (v or '').strip().lower()
    v = re.sub(r'\([^)]*\)', ' ', v)
    v = re.sub(r'[^a-z0-9\u0600-\u06ff%./ ]+', ' ', v)
    return re.sub(r'\s+', ' ', v).strip()


def _form(v):
    return ' '.join(FORM_MAP.get(w, w) for w in _base(v).split())


def _strength(v):
    v = _base(v).replace('\u00b5g', 'mcg').replace('ug', 'mcg')
    return re.sub(r'\s*/\s*', '/', v).replace(' ', '')


def _route(v):
    v = _base(v)
    return ROUTE_MAP.get(v, v.replace(' ', ''))


def dose_signature(c):
    if not c:
        return ()
    return tuple(sorted((r['unit'], round(r['min_per_kg'], 4), round(r['max_per_kg'], 4), r['per'])
                        for r in c['regimens']))


_merge_key = {}
_groups = {}
for _r in drugs:
    _c = calc.get(str(_r['id']))
    _k = (_base(_r['brand_ar']), _base(_r['brand_en']), _base(_r['generic']),
          _form(_r['form']), _strength(_r['strength']), _route(_r['route_en']), dose_signature(_c))
    _groups.setdefault(_k, []).append(_r['id'])

canon = [0] * len(drugs)
specs_of = {}
merged_groups = 0
merged_rows = 0
dose_split_groups = 0
_key_only = {}
for _k, _ids in _groups.items():
    _head = _k[:6]
    _key_only.setdefault(_head, []).append(_ids)
    _c = min(_ids)
    for _i in _ids:
        canon[_i] = _c
    if len(_ids) > 1:
        merged_groups += 1
        merged_rows += len(_ids) - 1
        specs_of[_c] = sorted({drugs[_i]['specialty_ar'] for _i in _ids})
dose_split_groups = sum(1 for _v in _key_only.values() if len(_v) > 1)
_strengths = {}
_brands_by_generic = {}
for _r in drugs:
    _strengths.setdefault((_r['brand_ar'], _r['brand_en']), set()).add((_r['strength'] or '').strip().lower())
    _brands_by_generic.setdefault(_r['generic'], set()).add(_r['brand_en'] or _r['brand_ar'])
multi_conc = ''.join('1' if len(_strengths[(_r['brand_ar'], _r['brand_en'])]) > 1 else '0' for _r in drugs)
for _id, _c in calc.items():
    _r = drugs[int(_id)]
    _c['multi_conc'] = len(_strengths[(_r['brand_ar'], _r['brand_en'])]) > 1
    _c['trade_names'] = sorted(x for x in _brands_by_generic.get(_r['generic'], set()) if x and x != (_r['brand_en'] or _r['brand_ar']))[:8]
print('brands with >1 strength:', multi_conc.count('1'))

print('merge: cards', len(drugs), '->', len(drugs) - merged_rows,
      '| merged groups', merged_groups, '| groups kept apart (dose differs)', dose_split_groups)

# ---------- catalog: display fields, dictionary encoded ----------
fields = ['brand_ar', 'brand_en', 'generic', 'form', 'strength', 'specialty_ar']
dicts, refs = {}, {}
for f in fields:
    seen, order = {}, []
    for r in drugs:
        v = r[f]
        if v not in seen:
            seen[v] = len(order); order.append(v)
    dicts[f] = order
    refs[f] = [seen[r[f]] for r in drugs]

width = max(len(b36(len(dicts[f]) - 1)) for f in fields)
cat_refs = ''.join(''.join(b36(refs[f][i], width) for f in fields) for i in range(len(drugs)))
# a row counts as calculable only when the record states the period a dose applies to
def row_has_calc(i):
    c = calc.get(str(i))
    if not c or not c.get('regimens'):
        return False
    return any(r.get('per') and r['per'] != 'unspecified' for r in c['regimens'])

has_calc = ''.join('1' if row_has_calc(i) else '0' for i in range(len(drugs)))
print('rows with a calculable regimen', has_calc.count('1'))

spec_index = {name: i for i, name in enumerate(dicts['specialty_ar'])}
spec_merge = {str(k): [spec_index[x] for x in v if x in spec_index] for k, v in specs_of.items()}
cat = {'v': 1, 'f': fields, 'w': width, 'd': dicts, 'r': cat_refs, 'c': has_calc,
       'g': ''.join(b36(x, 4) for x in canon), 'sg': spec_merge, 'mc': multi_conc}
json.dump(cat, open(f'{OUT}/cat.json', 'w'), ensure_ascii=False, separators=(',', ':'))

# ---------- search index ----------
names = si['names']
fm = si['field_map']
pool_seen, pool = {}, []
n_name, n_type, n_lat, n_skel, n_pool = [], [], [], [], []
TYPES = {'brand_ar': 'a', 'brand_en': 'e', 'generic': 'g', 'synonym': 's'}
for row in names:
    rec = dict(zip(fm, row))
    key = tuple(rec['rows'])
    if key not in pool_seen:
        pool_seen[key] = len(pool); pool.append(rec['rows'])
    n_name.append(rec['name'])
    n_type.append(TYPES[rec['type']])
    n_lat.append(rec.get('lat') or '')
    n_skel.append(rec.get('skel') or '')
    n_pool.append(pool_seen[key])

SEP = '\u0001'
names_obj = {
    'v': 1,
    'n': SEP.join(n_name),
    't': ''.join(n_type),
    'k': SEP.join(n_skel),
    'r': ''.join(b36(x) + ',' for x in n_pool),
    'p': ';'.join(','.join(b36(b - a) for a, b in zip([0] + lst[:-1], lst)) for lst in pool),
}
json.dump(names_obj, open(f'{OUT}/names.json', 'w'), ensure_ascii=False, separators=(',', ':'))

# ---------- detail shards ----------
DETAIL = ['specialty_ar', 'specialty_en', 'route_ar', 'route_en', 'brand_ar', 'brand_en',
          'generic', 'form', 'strength', 'dose_text', 'note', 'dose_detail', 'frequency',
          'side_effects', 'warnings', 'renal_hepatic_pregnancy', 'source', 'synonyms_ar']
SHARD = 200
shards = {}
for r in drugs:
    sid = r['id'] // SHARD
    rec = [r[f] for f in DETAIL]
    c = calc.get(str(r['id']))
    if c:
        rec.append(c)
    shards.setdefault(sid, {})[r['id']] = rec

for sid, rows in shards.items():
    json.dump({'f': DETAIL, 'rows': rows}, open(f'{OUT}/d/{sid}.json', 'w'),
              ensure_ascii=False, separators=(',', ':'))

def size(p): return os.path.getsize(p)
tot = 0
for fn in sorted(os.listdir(OUT)) + ['d/' + x for x in sorted(os.listdir(OUT + '/d'))]:
    p = f'{OUT}/{fn}'
    s = size(p); tot += s
print('cat.json', size(f'{OUT}/cat.json'))
print('names.json', size(f'{OUT}/names.json'))
print('shards', len(shards), 'avg', tot // len(shards), 'max', max(size(f'{OUT}/d/{s}.json') for s in shards))
print('initial (cat+names)', size(f'{OUT}/cat.json') + size(f'{OUT}/names.json'))
print('total', tot)
print('calculable', len(calc), 'pool', len(pool), 'names', len(n_name))
