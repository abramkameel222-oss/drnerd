import json, re, random, statistics
D='/downloads'
drugs={r['id']:r for r in json.load(open(D+'/drugs-632bc9b1.json'))}
calc=json.load(open(D+'/dosage_calc-62848f51.json'))['rows']
ids=sorted(int(k) for k in calc)
random.seed(20261230)
sample=sorted(random.sample(ids,50))

def num(x):
    return ('%g'%x)

def text_has_pair(t, a, b):
    """does the text contain a-b (or a – b / a to b) followed by mg/kg-ish"""
    t=t.replace('–','-').replace('—','-').replace(' ','')
    a2=num(a).replace(' ',''); b2=num(b).replace(' ','')
    pats=[a2+'-'+b2, b2+'-'+a2]
    if a==b: pats=[a2]
    for p in pats:
        if p in t: return True
    return False

PER_PAT=[('per day', r'/kg\s*/\s*(?:day|d)\b|/kg/day|per\s*day'),
         ('per dose', r'/kg\s*/\s*dose\b|/kg/dose|per\s*dose'),
         ('per hour', r'/kg\s*/\s*(?:hour|h)\b|/kg/h\b|per\s*hour'),
         ('per minute', r'/kg\s*/\s*(?:min|minute)\b|per\s*minute'),
         ('per course', r'/kg\s*/\s*course|per\s*course'),
         ('per year', r'/kg\s*/\s*year|per\s*year')]

def text_per(t):
    tl=t.lower()
    for name,pat in PER_PAT:
        if re.search(pat, tl): return name
    return 'unspecified'

rows=[]
for i in sample:
    d=drugs[i]; c=calc[str(i)]
    for r in c['regimens']:
        t=(d.get('dose_text') or '')+' | '+(r.get('snippet') or '')
        tp=text_per(t)
        has=text_has_pair(t, r['min_per_kg'], r['max_per_kg'])
        rows.append(dict(id=i,brand=d.get('brand_en'),per=r['per'],text_per=tp,
                         kgmin=r['min_per_kg'],kgmax=r['max_per_kg'],unit=r['unit'],
                         has_pair=has, text=(d.get('dose_text') or '')[:140]))
from collections import Counter
c=Counter((x['per'], x['text_per'], x['has_pair']) for x in rows)
print('sample rows:',len(sample),'regimens:',len(rows))
print('per distribution in sample:', Counter(x['per'] for x in rows))
print('text-period distribution:', Counter(x['text_per'] for x in rows))
# classification
def cls(x):
    if x['has_pair'] and (x['text_per']==x['per'] or x['text_per']=='unspecified' and x['per']=='unspecified'):
        return 'A number+period agree'
    if x['has_pair'] and x['text_per']!=x['per']:
        return 'D period mismatch'
    if x['has_pair']:
        return 'B number found, period only from structured field'
    return 'C number not literally in text'
print(Counter(cls(x) for x in rows))
for k in ['D period mismatch','C number not literally in text','B number found, period only from structured field']:
    ex=[x for x in rows if cls(x)==k][:6]
    for x in ex: print(' ',k,'|',x['id'],x['brand'],'| per',x['per'],'| text_per',x['text_per'],'|',x['kgmin'],'-',x['kgmax'],x['unit'],'|',x['text'][:110])
json.dump(rows, open('/tmp/sample_rows.json','w'), ensure_ascii=False)
