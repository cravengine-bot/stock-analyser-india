# Big-movers lab, step 2: LightGBM "will it reach entry and then Target 1?" models (7 Dec 2026).
# Time-split, no shuffling: train on the OLDER development half, choose the cut-off on the NEWER half,
# then report the LOCKED last 126 sessions, which never influenced any choice.
# Each day only the top 3 stocks by probability (above the cut-off) count as picks.
import json, re, sys
import numpy as np
import pandas as pd
import lightgbm as lgb

meta = json.load(open('lab-meta.json'))
HOLDOUT, TOPN = 126, 3
PARAMS = dict(objective='binary', learning_rate=0.03, num_leaves=15, min_data_in_leaf=150, feature_fraction=0.8,
              bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0, verbose=-1, seed=7)
ROUNDS = 300

def load(path):
    rows = [json.loads(l) for l in open(path)]
    f = pd.DataFrame([r['f'] for r in rows]).astype(float)
    f.columns = [re.sub(r'[^A-Za-z0-9_]', '_', c) for c in f.columns]
    f = f.loc[:, ~f.columns.duplicated()]
    return rows, f

def splits(dates):
    ds = sorted(set(dates))
    lock = ds[max(0, len(ds) - HOLDOUT)]
    dev = [d for d in ds if d < lock]
    mid = dev[len(dev) // 2]
    return mid, lock

def per(d, mid, lock):
    return 'older' if d < mid else ('newer' if d < lock else 'locked')

def pick(df, thr):
    s = df[df.p >= thr].sort_values('p', ascending=False)
    return s.groupby('d').head(TOPN)

def score(sel):
    n = len(sel)
    if not n: return {'picks': 0}
    return {'picks': int(n), 'days': int(sel.d.nunique()), 'WIN': round(100 * float((sel.code == 1).mean()), 1),
            'entered': round(100 * float((sel.code >= 0).mean()), 1), 'netPct': round(float(sel.pnl.mean()), 3),
            'avgWinPct': round(float(sel[sel.code == 1].pnl.mean()), 2) if (sel.code == 1).any() else None}

def run(name, rows, F, groups, configs):
    out = []
    dates = np.array([r['d'] for r in rows])
    mid, lock = splits(dates)
    P = np.array([per(d, mid, lock) for d in dates])
    for gkey, gmask in groups:
        for entry, ci, label in configs:
            res = [r['out'].get(entry, [None] * (ci + 1))[ci] if r['out'].get(entry) else None for r in rows]
            ok = gmask & np.array([x is not None for x in res])
            if ok.sum() < 2000: continue
            code = np.array([x[0] if x else -9 for x in res]); pnl = np.array([x[1] if x else 0 for x in res])
            df = pd.DataFrame({'d': dates, 'per': P, 'code': code, 'pnl': pnl})[ok]
            X = F[ok]; y = (df.code == 1).astype(int)
            tr = (df.per == 'older').values
            if y[tr].sum() < 30: continue
            m = lgb.train(PARAMS, lgb.Dataset(X[tr], y[tr]), ROUNDS)
            df['p'] = m.predict(X)
            nw, lk = df[df.per == 'newer'], df[df.per == 'locked']
            best = None
            for keep in [0.01, 0.02, 0.05, 0.1, 0.2, 0.4]:
                thr = float(np.quantile(nw.p, 1 - keep))
                s = score(pick(nw, thr))
                if s['picks'] < 40 or s['netPct'] < 0: continue
                if best is None or s['WIN'] > best[2]['WIN']: best = (keep, thr, s)
            base = {'newer': score(nw), 'locked': score(lk)}
            rec = {'set': name, 'group': gkey, 'entry': entry, **label, 'base': base}
            if best:
                rec.update({'keep': best[0], 'thr': round(best[1], 4), 'newer': best[2], 'locked': score(pick(lk, best[1])),
                            'lockedNoCut': score(pick(lk, 0))})
            out.append(rec)
            print(name, gkey, entry, label, 'newer', rec.get('newer'), 'LOCK', rec.get('locked'), flush=True)
    return out, mid, lock

result = {'meta': meta}
# ---------------- intraday
rows, F = load('lab-intraday.jsonl')
side = np.array([r['side'] for r in rows])
cfg = [(e, k, {'targetPct': T, 'stop': S}) for e in ['orb', 'open930'] for k, (T, S) in enumerate([(T, S) for T in meta['I_TARGETS'] for S in meta['I_STOPS']])]
result['intraday'], result['iMid'], result['iLock'] = run('intraday', rows, F, [('BUY', side == 'BUY'), ('SELL', side == 'SELL')], cfg)
# ---------------- swing
rows, F = load('lab-swing.jsonl')
cfg = [(e, k, {'targetPct': T, 'stopPct': S}) for e in ['nextOpen', 'breakout'] for k, (T, S) in enumerate([(T, S) for T in meta['S_TARGETS'] for S in meta['S_STOPS']])]
result['swing'], result['sMid'], result['sLock'] = run('swing', rows, F, [('BUY', np.ones(len(rows), bool))], cfg)

# summary: for each target size, the best set-up (highest WIN on the newer half with profit after costs) and its locked check
summ = []
for setname, key in [('intraday', 'intraday'), ('swing', 'swing')]:
    recs = [r for r in result[key] if r.get('newer')]
    for T in sorted(set(r['targetPct'] for r in recs)):
        c = sorted([r for r in recs if r['targetPct'] == T], key=lambda r: -r['newer']['WIN'])
        if c: summ.append({k: c[0].get(k) for k in ['set', 'group', 'entry', 'targetPct', 'stop', 'stopPct', 'keep', 'newer', 'locked', 'base']})
result['summary'] = summ
json.dump(result, open('ab-result.json', 'w'))
print(json.dumps(summ, indent=1))
