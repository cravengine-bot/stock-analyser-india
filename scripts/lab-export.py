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

def build(path, pick_row, ci, keep, label):
    rows = [json.loads(l) for l in open(path)]
    rows = [r for r in rows if pick_row(r) and r['out'].get(label['entry']) and r['out'][label['entry']][ci][0] != -9]
    names = sorted(set(k for r in rows for k in r['f'].keys()))
    X = pd.DataFrame([[r['f'].get(n) for n in names] for r in rows], columns=[f'f{k}' for k in range(len(names))]).astype(float)
    y = np.array([1 if r['out'][label['entry']][ci][0] == 1 else 0 for r in rows])
    m = lgb.train(PARAMS, lgb.Dataset(X, y), ROUNDS)
    p = m.predict(X)
    dates = np.array([r['d'] for r in rows]); recent = dates >= sorted(set(dates))[-252]
    thr = float(np.quantile(p[recent], 1 - keep))
    model = compact(m, names)
    model.update({**label, 'threshold': round(thr, 5), 'keep': keep, 'trainedRows': len(rows), 'trainedTo': max(dates), 'source': 'lab-e4144c7',
                  'samples': [{'f': rows[k]['f'], 'p': round(float(p[k]), 6)} for k in np.random.RandomState(1).choice(len(rows), 8, replace=False)]})
    # raw-tree check of the single-leaf convention
    print(label, 'rows', len(rows), 'base hit', round(100 * y.mean(), 1), 'thr', thr, 'trees', len(model['trees']), flush=True)
    return model

iT, iS = meta['I_TARGETS'], meta['I_STOPS']
sT, sS = meta['S_TARGETS'], meta['S_STOPS']
ci_i = [(T, S) for T in iT for S in iS].index((0.75, 1.25))
ci_s = [(T, S) for T in sT for S in sS].index((5, 8))
out = {
    'intraday': build('lab-intraday.jsonl', lambda r: r['side'] == 'BUY', ci_i, 0.02, {'entry': 'orb', 'side': 'BUY', 'targetPct': 0.75, 'stopPct': 1.25}),
    'swing': build('lab-swing.jsonl', lambda r: True, ci_s, 0.01, {'entry': 'nextOpen', 'side': 'BUY', 'targetPct': 5, 'stopPct': 8}),
}
json.dump(out, open('ab-result.json', 'w'), separators=(',', ':'))
