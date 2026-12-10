# Wide lab (10 Dec 2026): owner got no picks on 8-9 Dec. Questions:
# 1) does scanning Nifty 500 (liquid stocks only) instead of Nifty 100 give picks on more days at the same accuracy?
# 2) what do looser cut-offs, or "always the best 1 stock", do to accuracy and profit?
# Time split as in lab-train.py: train on the OLDER half, choose cut-offs on the NEWER half, report the LOCKED last 126 sessions.
import json, re
import numpy as np
import pandas as pd
import lightgbm as lgb

HOLDOUT = 126
PARAMS = dict(objective='binary', learning_rate=0.03, num_leaves=15, min_data_in_leaf=150, feature_fraction=0.8,
              bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0, verbose=-1, seed=7)
ROUNDS = 300
MIN_TO = 10  # ₹ crore average daily turnover

def load(path):
    rows = [json.loads(l) for l in open(path)]
    names = sorted({k for r in rows for k in r['f']})
    X = pd.DataFrame([[r['f'].get(n) for n in names] for r in rows], columns=[f'f{k}' for k in range(len(names))]).astype(float)
    return rows, X

def score(sel, ndays):
    n = len(sel)
    if not n: return {'picks': 0, 'daysWithPick%': 0}
    return {'picks': int(n), 'daysWithPick%': round(100 * sel.d.nunique() / ndays, 1), 'perDay': round(n / ndays, 2),
            'WIN': round(100 * float((sel.code == 1).mean()), 1), 'netPct': round(float(sel.pnl.mean()), 3)}

def top(df, thr, n):
    s = df[df.p >= thr].sort_values('p', ascending=False)
    return s.groupby('d').head(n)

def run(path, entry, ci, label):
    rows, X = load(path)
    res = [r['out'].get(entry) for r in rows]
    ok = np.array([x is not None and x[ci][0] != -9 for x in res]) & np.array([r.get('side', 'BUY') == 'BUY' for r in rows])
    df = pd.DataFrame({'d': [r['d'] for r in rows], 'n1': [r.get('n1', 1) for r in rows], 'to': [r.get('to') or 0 for r in rows],
                       'code': [x[ci][0] if x else -9 for x in res], 'pnl': [x[ci][1] if x else 0 for x in res]})
    df, X = df[ok].reset_index(drop=True), X[ok].reset_index(drop=True)
    ds = sorted(df.d.unique()); lock = ds[len(ds) - HOLDOUT]; dev = [d for d in ds if d < lock]; mid = dev[len(dev) // 2]
    df['per'] = np.where(df.d < mid, 'older', np.where(df.d < lock, 'newer', 'locked'))
    liquid = df.to >= MIN_TO
    out = {'label': label, 'rows': int(len(df)), 'stocks': int(len({r['sym'] for r in rows})), 'lockFrom': lock, 'res': {}}
    y = (df.code == 1).astype(int)
    for train_on, tmask in [('n100', df.n1 == 1), ('all', liquid)]:
        tr = (tmask & (df.per == 'older')).values
        m = lgb.train(PARAMS, lgb.Dataset(X[tr], y[tr]), ROUNDS)
        df['p'] = m.predict(X)
        for uni, umask in [('n100', df.n1 == 1), ('n500', liquid)]:
            nw, lk = df[umask & (df.per == 'newer')], df[umask & (df.per == 'locked')]
            nd_n, nd_l = nw.d.nunique(), lk.d.nunique()
            r = {'base': score(lk, nd_l)}
            for keep in [0.005, 0.01, 0.02, 0.05, 0.1]:
                thr = float(np.quantile(nw.p, 1 - keep))
                r[f'keep{keep}'] = {'newer': score(top(nw, thr, 3), nd_n), 'locked': score(top(lk, thr, 3), nd_l)}
            r['top1always'] = {'newer': score(top(nw, 0, 1), nd_n), 'locked': score(top(lk, 0, 1), nd_l)}
            r['top3always'] = {'newer': score(top(nw, 0, 3), nd_n), 'locked': score(top(lk, 0, 3), nd_l)}
            out['res'][f'train_{train_on}__scan_{uni}'] = r
            print(label, train_on, uni, json.dumps(r), flush=True)
    return out

meta = json.load(open('lab-meta.json'))
it = [(T, S) for T in meta['I_TARGETS'] for S in meta['I_STOPS']]
st = [(T, S) for T in meta['S_TARGETS'] for S in meta['S_STOPS']]
result = {'meta': meta, 'runs': [
    run('lab-intraday.jsonl', 'orb', it.index((0.75, 1.25)), 'intraday BUY orb T0.75 S1.25'),
    run('lab-intraday.jsonl', 'orb', it.index((1, 1.25)), 'intraday BUY orb T1 S1.25'),
    run('lab-swing.jsonl', 'nextOpen', st.index((5, 8)), 'swing nextOpen T5 S8'),
    run('lab-swing.jsonl', 'nextOpen', st.index((3, 5)), 'swing nextOpen T3 S5'),
]}
json.dump(result, open('ab-result.json', 'w'))
