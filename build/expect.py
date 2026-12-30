import json, re, sys

drugs = {r['id']: r for r in json.load(open('/downloads/drugs-632bc9b1.json'))}
calc = json.load(open('/downloads/dosage_calc-62848f51.json'))['rows']
KG = 16


def n(v):
    a = abs(v)
    d = 0 if a >= 100 else 1 if a >= 10 else 2 if a >= 1 else 3
    s = f'{v:.{d}f}'
    if '.' in s:
        s = s.rstrip('0').rstrip('.')
    return s


def rng(a, b):
    return n(a) if abs(a - b) < 1e-9 else f'{n(a)}–{n(b)}'


TO_MG = {'mg': 1, 'g': 1000, 'mcg': 0.001}
PER = {'per dose': '/dose', 'per day': '/day', 'per hour': '/hour', 'per minute': '/min', 'per course': '/course', 'per year': '/year'}


def conc(strength):
    m = re.search(r'([\d.]+)\s*(mg|mcg|g|IU|units?|unit)\s*/\s*(?:([\d.]+)\s*)?(?:ml|mL|ML|l|L)\b', strength or '')
    if not m:
        return None
    amount = float(m.group(1))
    unit = m.group(2).lower().rstrip('s')
    vol = float(m.group(3)) if m.group(3) else 1.0
    return amount / vol, unit


IDS = [11843, 499, 3113, 10817, 10377, 9814]
out = []
for i in IDS:
    d = drugs[i]
    c = calc.get(str(i))
    rec = {'id': i, 'brand_ar': d['brand_ar'], 'brand_en': d['brand_en'], 'form': d['form'],
           'strength': d['strength'], 'specialty': d['specialty_ar'], 'dose_text': d['dose_text'],
           'dose_detail': d['dose_detail'], 'frequency': d['frequency'], 'expect': [], 'regimens': []}
    if c:
        cn = conc(d['strength'])
        for reg in c['regimens']:
            low = reg['min_per_kg'] * KG
            high = reg['max_per_kg'] * KG
            ma = reg.get('max_absolute_dose')
            if ma and ma.get('value'):
                capv = ma['value']
                if ma['unit'] != reg['unit']:
                    capv = ma['value'] * TO_MG[ma['unit']] / TO_MG[reg['unit']]
                high = min(high, capv)
                low = min(low, capv)
            kgmin, kgmax = n(reg['min_per_kg']), n(reg['max_per_kg'])
            line = f"{kgmin if kgmin == kgmax else kgmin + '–' + kgmax} {reg['unit']}/kg{PER.get(reg['per'], '')} × {n(KG)} kg = {rng(low, high)} {reg['unit']}"
            ml = None
            if cn and cn[1] == reg['unit']:
                ml = (low / cn[0], high / cn[0])
            rec['regimens'].append({'range': rng(low, high), 'unit': reg['unit'], 'line': line,
                                    'ml': rng(*ml) if ml else None, 'per': reg['per']})
            rec['expect'].append(rng(low, high))
            rec['expect'].append(line)
            if ml:
                rec['expect'].append(rng(*ml))
    out.append(rec)

json.dump(out, open('/workspace/drnerd-app/build/expected.json', 'w'), ensure_ascii=False, indent=1)
for r in out:
    print('==', r['id'], r['brand_ar'], '|', r['strength'], '|', r['form'], '|', r['specialty'])
    for reg in r['regimens']:
        print('   ', reg['range'], reg['unit'], '|', reg['line'], '| ml', reg['ml'])
    if not r['regimens']:
        print('    NO WEIGHT DOSE — fixed:', r['dose_detail'])
