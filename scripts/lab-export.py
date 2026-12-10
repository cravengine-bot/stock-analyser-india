# Big-movers lab, step 3: train the two chosen models on ALL checked history and export them for the app (8 Dec 2026).
# Settings validated on the locked 6 months in lab-train.py (result lab-e4144c7):
#   swing    = nextOpen entry, Target 1 +5%, stop -8%  (keep top 1% by probability, top 3 a day)
#   intraday = BUY, break of the 9:15-9:30 high, Target 1 +0.75%, stop -1.25% (keep top 2%, top 3 a day)
import json, re
import numpy as np
import pandas as pd
import lightgbm as lgb

meta = json.load(open('lab-meta.json'))
PARAMS = dict(objective='binary', learning_rate=0.03, num_leaves=15, min_data_in_leaf=150, feature_fraction=0.8,
              bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0, verbose=-1, seed=7)
ROUNDS = 300
MT = {'None': 0, 'Zero': 1, 'NaN': 2}

def compact(m, names):
    d = m.dump_model()
    trees = []
    for t in d['tree_info']:
        nodes, leaves = [], []
        def walk(n):
            if 'leaf_value' in n:
                leaves.append(round(n['leaf_value'], 6)); return ~(len(leaves) - 1)
            k = len(nodes); nodes.append(None)
            L = walk(n['left_child']); R = walk(n['right_child'])
            nodes[k] = [n['split_feature'], float('%.9g' % float(n['threshold'])), L, R, 1 if n['default_left'] else 0, MT.get(n['missing_type'], 0)]
            return k
        root = walk(t['tree_structure'])
        if root < 0: nodes = []; leaves = leaves  # single-leaf tree
        trees.append({'nodes': nodes, 'leaves': leaves} if root >= 0 else {'nodes': [], 'leaves': leaves, 'single': True})
    return {'features': names, 'trees': trees}

MIN_TO = 10  # ₹ crore average daily turnover (same as the app's liquidity bar)

def build(path, pick_row, ci, keep, label, scan_n100):
    rows = [json.loads(l) for l in open(path)]
    rows = [r for r in rows if pick_row(r) and (r.get('to') or 0) >= MIN_TO and r['out'].get(label['entry']) and r['out'][label['entry']][ci][0] != -9]
    names = sorted(set(k for r in rows for k in r['f'].keys()))
    X = pd.DataFrame([[r['f'].get(n) for n in names] for r in rows], columns=[f'f{k}' for k in range(len(names))]).astype(float)
    y = np.array([1 if r['out'][label['entry']][ci][0] == 1 else 0 for r in rows])
    m = lgb.train(PARAMS, lgb.Dataset(X, y), ROUNDS)
    p = m.predict(X)
    # Cut-off from OUT-OF-SAMPLE scores (fix, 10 Dec 2026): a model scores the days it learned far too high,
    # so a cut-off taken from those scores is never reached on live days. Train on everything before the last
    # 252 sessions, score those sessions, and take the cut-off there.
    dates = np.array([r['d'] for r in rows]); cut = sorted(set(dates))[-252]; recent = dates >= cut
    m_old = lgb.train(PARAMS, lgb.Dataset(X[~recent], y[~recent]), ROUNDS)
    scan = recent & (np.array([r.get('n1', 1) == 1 for r in rows]) if scan_n100 else True)
    po = m_old.predict(X[scan])
    thr = float(np.quantile(po, 1 - keep))
    print(label, 'in-sample cut-off would be', round(float(np.quantile(p[scan], 1 - keep)), 4), 'out-of-sample', round(thr, 4), flush=True)
    model = compact(m, names)
    model.update({**label, 'threshold': round(thr, 5), 'keep': keep, 'trainedRows': len(rows), 'trainedTo': max(dates), 'source': 'wide-lab', 'scan': 'n100' if scan_n100 else 'n500', 'minTurnoverCr': MIN_TO,
                  'samples': [{'f': rows[k]['f'], 'p': round(float(p[k]), 6)} for k in np.random.RandomState(1).choice(len(rows), 8, replace=False)]})
    # raw-tree check of the single-leaf convention
    print(label, 'rows', len(rows), 'base hit', round(100 * y.mean(), 1), 'thr', thr, 'trees', len(model['trees']), flush=True)
    return model

iT, iS = meta['I_TARGETS'], meta['I_STOPS']
sT, sS = meta['S_TARGETS'], meta['S_STOPS']
ci_i = [(T, S) for T in iT for S in iS].index((0.75, 1.25))
ci_s = [(T, S) for T in sT for S in sS].index((5, 8))
out = {
    # wide lab (wide-6b…): train on all liquid Nifty 500 stocks; intraday scans Nifty 100 at 9:30 (top 2%), swing scans Nifty 500 (top 1%)
    'intraday': build('lab-intraday.jsonl', lambda r: r['side'] == 'BUY', ci_i, 0.02, {'entry': 'orb', 'side': 'BUY', 'targetPct': 0.75, 'stopPct': 1.25}, True),
    'swing': build('lab-swing.jsonl', lambda r: True, ci_s, 0.01, {'entry': 'nextOpen', 'side': 'BUY', 'targetPct': 5, 'stopPct': 8}, False),
}
json.dump(out, open('ab-result.json', 'w'), separators=(',', ':'))
