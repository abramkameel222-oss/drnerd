import json, sys
v = json.load(open('/workspace/drnerd-app/build/verify.json'))
bad = 0
for o in v:
    for r in o['regimens']:
        reg = r['reg']
        kg = 16
        low = reg['min_per_kg'] * kg
        high = reg['max_per_kg'] * kg
        ma = reg.get('max_absolute_dose')
        if ma and ma.get('value'):
            capv = ma['value']
            if ma['unit'] != reg['unit']:
                to_mg = {'mg': 1, 'g': 1000, 'mcg': 0.001}
                a, b = to_mg.get(ma['unit']), to_mg.get(reg['unit'])
                capv = ma['value'] * a / b if a and b else None
            if capv:
                high = min(high, capv)
                low = min(low, capv)
        if abs(low - r['low']) > 1e-9 or abs(high - r['high']) > 1e-9:
            bad += 1
            print('MISMATCH', o['brand'], reg['min_per_kg'], reg['max_per_kg'], low, r['low'], high, r['high'])
print('regimens checked:', sum(len(o['regimens']) for o in v), 'mismatches:', bad)
