"""Deterministic extraction of regimen facts from the record's own text.

Nothing is inferred: a field is filled only when the text states it in the same
segment/sentence as the numbers, otherwise it stays None. Every value carries the
verbatim evidence and a one-line reason.
"""
import re

LABELS = [
    ('loading', r'\bload(?:ing)?\b'),
    ('maintenance', r'\bmaintenance\b'),
    ('prophylaxis', r'\bprophyla'),
    ('treatment', r'\btreatment\b'),
    ('neonatal', r'\bneonat'),
    ('infant', r'\binfant'),
    ('adolescent', r'\badolesc'),
    ('paediatric', r'\bpa?ediatric\b|\bchildren\b|\bchild\b'),
    ('adult', r'\badults?\b'),
]
LABEL_RE = [(name, re.compile(rx, re.I)) for name, rx in LABELS]

AGE_WORDS = [
    ('neonate', re.compile(r'\bneonat', re.I)),
    ('infant', re.compile(r'\binfant|\b< ?1 ?y(?:ea)?r', re.I)),
    ('child', re.compile(r'\bchild|\bpa?ediatric|\bchildren', re.I)),
    ('adolescent', re.compile(r'\badolesc', re.I)),
    ('adult', re.compile(r'\badult', re.I)),
]

FREQ = [
    (r'\bq\s*(\d+)\s*-\s*(\d+)\s*h\b', None),
    (r'\bq\s*(\d+)\s*h\b', None),
    (r'\b(OD|QD|OM|NOCTE)\b', 1),
    (r'\b(BD|BID|BIS)\b', 2),
    (r'\b(TDS|TID)\b', 3),
    (r'\b(QDS|QID)\b', 4),
    (r'\bonce daily\b|\bonce a day\b', 1),
    (r'\btwice daily\b|\btwice a day\b', 2),
    (r'\bthree times daily\b|\bthree times a day\b', 3),
    (r'\bfour times daily\b|\bfour times a day\b', 4),
]

UNIT = r'(?:mg|mcg|\u00b5g|ug|g|ml|units?|iu|mmol)'
RE_NUM = re.compile(r'(?<![\d.])([\d.]+)(?:\s*[-\u2013]\s*([\d.]+))?\s*(' + UNIT + r')\s*/\s*kg\b', re.I)
RE_CAP = re.compile(r'\bmax(?:imum)?\.?\s*([\d.]+)\s*(' + UNIT + r')\b(?!\s*/\s*kg)(?:\s*/\s*(dose|day|d|h|hour|min))?', re.I)
RE_PER = re.compile(r'\s*(' + UNIT + r')?\s*/\s*kg\s*/\s*(day|d|dose|h|hour|min|minute|course|year)\b', re.I)
RE_PER2 = re.compile(r'\s*(' + UNIT + r')?\s*/\s*(day|d|dose|h|hour|min|course|year)\b', re.I)
PER_WORD = {'day': 'per day', 'd': 'per day', 'dose': 'per dose', 'h': 'per hour', 'hour': 'per hour',
            'min': 'per minute', 'minute': 'per minute', 'course': 'per course', 'year': 'per year'}
RE_DIVIDED = re.compile(r'\bdivided\b|\bin \d+\s*(?:-\s*\d+)?\s*doses\b|\bin 1-2 doses\b', re.I)
ROUTES = [
    ('IV', re.compile(r'\bIV\b|\bintravenous\b|\bIV infusion\b', re.I)),
    ('IM', re.compile(r'\bIM\b|\bintramuscular\b', re.I)),
    ('SC', re.compile(r'\bSC\b|\bsubcutaneous\b', re.I)),
    ('PO', re.compile(r'\bPO\b|\boral\b|\bby mouth\b', re.I)),
    ('PR', re.compile(r'\bPR\b|\brectal\b|\bsuppositor', re.I)),
    ('inhaled', re.compile(r'\binhal|\bnebul', re.I)),
    ('topical', re.compile(r'\btopical\b|\bcream\b|\bointment\b', re.I)),
    ('ophthalmic', re.compile(r'\beye\b|\bophthalm', re.I)),
]
SPLIT = re.compile(r'[;|•\n]|\.\s+')


def segments(text):
    """(label|None, segment) pairs; an unlabelled segment inherits the previous label."""
    out, cur = [], None
    for raw in re.split(r'[;|•\n]', text or ''):
        seg = raw.strip()
        if not seg:
            continue
        label, best = None, None
        for name, rx in LABEL_RE:
            m = rx.search(seg)
            if m and (best is None or m.start() < best):
                label, best = name, m.start()
        if label is None:
            label = cur
        else:
            cur = label
        out.append((label, seg))
    return out


def sentence_of(text, pos):
    start, end = 0, len(text)
    for m in SPLIT.finditer(text):
        if m.end() <= pos:
            start = m.end()
        elif m.start() >= pos:
            end = m.start()
            break
    return text[start:end].strip()


def number_hits(text, value):
    s = '%g' % value
    return list(re.finditer(r'(?<![-\d.])' + re.escape(s) + r'(?![\d.])', text))


def per_from_text(text, mn, mx):
    """period stated in the same sentence as the numbers; None when not stated or conflicting"""
    found, why = [], None
    for m in RE_NUM.finditer(text):
        lo = float(m.group(1))
        hi = float(m.group(2)) if m.group(2) else lo
        if {round(lo, 6), round(hi, 6)} != {round(mn, 6), round(mx, 6)}:
            continue
        sent = sentence_of(text, m.start())
        pos = sent.find(m.group(0))
        tail = sent[pos + len(m.group(0)):]
        a = RE_PER.match(tail)
        if a:
            found.append(PER_WORD[a.group(2).lower()]); why = "'" + a.group(0).strip() + "'"
            continue
        b = RE_PER2.match(tail)
        if b:
            found.append(PER_WORD[b.group(2).lower()]); why = "'" + b.group(0).strip() + "'"
            continue
        window = re.split(r'\bthen\b', tail, maxsplit=1)[0]
        if re.search(r'\bq\s*\d+\s*(?:-\s*\d+\s*)?h\b', window, re.I) or re.search(r'\b(OD|BD|TDS|QDS|BID|TID|QID)\b', window):
            found.append('per dose'); why = 'repeat interval / frequency stated with this dose'
    if not found or len(set(found)) != 1:
        return None, None
    return found[0], why


def frequency(text):
    for rx, n in FREQ:
        m = re.search(rx, text, re.I)
        if m:
            return m.group(0).strip().upper(), n if n else None
    return None, None


def divided(text, freq_n):
    if RE_DIVIDED.search(text):
        return True, "the text says the dose is divided"
    if freq_n and freq_n > 1:
        return True, "given more than once a day"
    if freq_n == 1:
        return False, "once a day"
    return None, None


def cap(text):
    for m in RE_CAP.finditer(text):
        return {'value': float(m.group(1)), 'unit': m.group(2).lower()}, "'" + m.group(0).strip() + "'"
    return None, None


def age_category(text):
    best, best_pos = None, None
    for name, rx in AGE_WORDS:
        m = rx.search(text)
        if m and (best_pos is None or m.start() < best_pos):
            best, best_pos = (name, m.group(0)), m.start()
    if not best:
        return None, None
    return best[0], "'" + best[1] + "'"


def route(text):
    for name, rx in ROUTES:
        if rx.search(text):
            return name, "'" + rx.search(text).group(0) + "'"
    return None, None


def numbers_in(segment):
    out = []
    for m in RE_NUM.finditer(segment):
        lo = float(m.group(1))
        hi = float(m.group(2)) if m.group(2) else lo
        out.append((lo, hi, m.group(3).lower().replace('µg', 'mcg').replace('ug', 'mcg')))
    return out


RE_ABS = re.compile(r'(?<![\d.])([\d.]+)(?:\s*[-\u2013]\s*([\d.]+))?\s*(' + UNIT + r')\b(?!\s*/\s*kg)', re.I)
RE_ABS_FREQ = re.compile(r'[^.;|]{0,14}?(OD|BD|TDS|QDS|BID|TID|QID|q\s*\d+\s*(?:-\s*\d+)?\s*h|once daily|twice daily|three times daily|four times daily)', re.I)


def absolute_doses(text):
    """absolute (non weight-based) doses stated in the text, verbatim"""
    out = []
    for seg_label, seg in segments(text):
        for m in RE_ABS.finditer(seg):
            before = seg[max(0, m.start() - 10):m.start()].lower()
            if 'max' in before:
                continue
            after = seg[m.end():m.end() + 26]
            f = RE_ABS_FREQ.match(after)
            phrase = m.group(0) + (f.group(0) if f else '')
            try:
                _v = float(m.group(1))
                _vh = float(m.group(2)) if m.group(2) else _v
            except ValueError:
                continue
            out.append({
                'text': phrase.strip(),
                'value': _v,
                'value_high': _vh,
                'unit': m.group(3).lower().replace('\u00b5g', 'mcg').replace('ug', 'mcg'),
                'frequency': f.group(1).upper() if f else None,
                'scenario': seg_label,
                'evidence': seg.strip()[:200],
            })
    # de-duplicate identical phrases
    seen, uniq = set(), []
    for d in out:
        k = (d['text'], d['scenario'])
        if k in seen:
            continue
        seen.add(k)
        uniq.append(d)
    return uniq


# ---------- indication chips ----------
IND_RE = re.compile(r'(?:^|[;|.])\s*([A-Z][A-Za-z0-9 /+&\'\-()]{2,44}?)\s*:')
NOT_IND = re.compile(r'^(paediatric|pediatric|adult|neonate|neonatal|infant|child|children|note|max|maximum|renal|hepatic|'
                     r'dose|volume|protocol|specialist|verify|contraindicated|caution|warning|alternative|if|for|use|avoid|'
                     r'reduce|adjust|start|titrate|then|total|per|see|duration|monitor)', re.I)
PHASE_LABEL = re.compile(r'^(induction|maintenance|loading|arrest|reversal|prophylaxis|treatment|therapy|infusion|bolus|'
                         r'acute|chronic|initial|repeat)\b', re.I)
FORM_LABEL = re.compile(r'\b(mg|mcg|g|ml|iu|units?|%|suspension|syrup|drops|tablet|capsule|suppositor|ampoule|vial|'
                        r'inhaler|cream|ointment|concentration|strength)\b', re.I)


def indication_labels(text):
    """condition labels written as 'Label: dose' — phases and formulations excluded"""
    out = []
    for m in IND_RE.finditer(text or ''):
        lab = m.group(1).strip()
        if not re.search(r'[a-z]', lab) or NOT_IND.match(lab):
            continue
        if FORM_LABEL.search(lab) or PHASE_LABEL.match(lab):
            continue
        out.append(lab)
    return out


def indication_for(text, evidence):
    """the chip that belongs to a regimen: the label of the clause its evidence sits in"""
    labels = indication_labels(text)
    if not labels:
        return None
    for lab in labels:
        idx = (text or '').find(lab + ':')
        if idx > -1 and evidence and evidence[:40] in (text or '')[idx:idx + 400]:
            return lab
    return labels[0]


# ---------- practical units (tablets / capsules / suppositories) ----------
COUNT_NOUN = {'tablet': ('tablet', 'tablets'), 'film-coated tablet': ('tablet', 'tablets'),
              'capsule': ('capsule', 'capsules'), 'suppository': ('suppository', 'suppositories'),
              'sachet': ('sachet', 'sachets'), 'ampoule': ('ampoule', 'ampoules'),
              'prefilled syringe': ('syringe', 'syringes'), 'vial': ('vial', 'vials')}
RE_UNIT_STRENGTH = re.compile(r'^\s*([\d.]+)\s*(mg|mcg|g)\s*$', re.I)
RE_ABS_DOSE = re.compile(r'(?<![\d.])([\d.]+)(?:\s*[-\u2013]\s*([\d.]+))?\s*(mg|mcg|g)\b(?!\s*/\s*kg)', re.I)


def practical_units(form, strength, text):
    """'500 mg TDS' + '500 mg' tablet -> 1 tablet; only when both numbers are explicit"""
    f = (form or '').strip().lower()
    noun = None
    for k, v in COUNT_NOUN.items():
        if f == k or f.startswith(k):
            noun = v
            break
    if not noun:
        return None
    m = RE_UNIT_STRENGTH.match(strength or '')
    if not m:
        return None
    per = float(m.group(1))
    unit = m.group(2).lower()
    if per <= 0:
        return None
    to_mg = {'mg': 1, 'g': 1000, 'mcg': 0.001}
    for d in RE_ABS_DOSE.finditer(text or ''):
        before = (text or '')[max(0, d.start() - 10):d.start()].lower()
        if 'max' in before:
            continue
        lo = float(d.group(1)); hi = float(d.group(2)) if d.group(2) else lo
        if d.group(3).lower() != unit:
            continue
        ulo, uhi = lo / per, hi / per
        if ulo < 0.25 or uhi > 40:
            continue
        return {
            'units_low': round(ulo, 2), 'units_high': round(uhi, 2),
            'noun': noun[0] if uhi == 1 else noun[1],
            'dose_low': lo, 'dose_high': hi, 'dose_unit': unit,
            'per_unit': per, 'per_unit_unit': unit,
            'evidence': d.group(0),
        }
    return None
