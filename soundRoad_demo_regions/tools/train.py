"""점자블록 가중치를 모의 이동으로 정하고, 따로 떼어 둔 이동으로 확인한다.

실제 보행 기록이 아니라 무작위 출발·도착 쌍을 쓴다. 고르는 기준(제안):
훈련용 이동의 평균 우회가 10% 이하인 값 중에서, 점자블록 자료가 없는 거리와 차도 혼합 거리의 합이 가장 작은 값.
개별 경로가 최단 거리의 1.3배를 넘으면 가중치를 절반씩 낮추고, 끝내 넘으면 최단 경로를 쓴다.
"""
import itertools, json, random
from pathlib import Path
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

ROOT = Path(__file__).resolve().parents[1]
GAP, ROAD, CROSS = (0.25, 0.5, 1, 2, 3, 5, 8), (0, 1, 2, 4), (0, 10, 20)
OLD = (2, 2, 10)                 # A구역 데모의 값
SCALES, MAX_DETOUR, MEAN_DETOUR = (1, 0.5, 0.25, 0.125), 1.3, 0.10
PER_ZONE, SEED = 80, 20261227


def features(z):
    a, b, L, c, m, x = [], [], [], [], [], []
    for i, j, k, l, iv in z["edges"]:
        cov = min(1, sum(q - p for p, q in zip(iv[::2], iv[1::2])) / l) if l else 0
        a.append(i); b.append(j); L.append(max(l, .05)); c.append(cov); m.append(k == "m"); x.append(k == "c")
    return [np.array(v) for v in (a, b, L, c, m, x)]


def costs(f, w):
    """JS(app.js)의 cost 와 같은 식이어야 한다."""
    _, _, L, cov, mixed, cross = f
    return np.where(cross, L * (1 + w[2] / 20), L * (1 + (w[0] + w[1] * mixed) * (1 - cov)))


def run(z, f, trips, w):
    n, (a, b, L, cov, mixed, cross) = len(z["nodes"]), f
    g = csr_matrix((costs(f, w), (a, b)), shape=(n, n))
    src = sorted({s for s, _ in trips}); at = {s: i for i, s in enumerate(src)}
    _, pre = dijkstra(g, directed=False, indices=src, return_predecessors=True)
    idx = z.setdefault("_idx", {k: i for i, (p, q) in enumerate(zip(a, b)) for k in ((p, q), (q, p))})
    out = []
    for s, t in trips:
        e, cur = [], t
        while cur != s:
            p = pre[at[s], cur]; e.append(idx[p, cur]); cur = p
        e = np.array(e); l = L[e]
        out.append((l.sum(), (l * (1 - cov[e])).sum(), (l * mixed[e] * (1 - cov[e])).sum()))
    return np.array(out)


def trips(z, f, rng):
    """점자블록 자료 가까이(보행망으로 이어진 곳)에서 출발·도착하고 직선 300~1200m 떨어진 쌍"""
    near = sorted({int(n) for a, b, c in zip(f[0], f[1], f[3]) if c > .5 for n in (a, b)})
    P = np.array(z["nodes"]); out = []
    while len(out) < PER_ZONE:
        s, t = rng.sample(near, 2)
        d = np.hypot((P[s, 0] - P[t, 0]) * 89500, (P[s, 1] - P[t, 1]) * 111000)
        if 300 <= d <= 1200: out.append((s, t))
    return out


def main():
    zones = json.loads((ROOT / "data/regions.json").read_text(encoding="utf-8")); rng = random.Random(SEED)
    grid = list(itertools.product(GAP, ROAD, CROSS)); res = []
    for z in zones:
        f = features(z); tr = trips(z, f, rng); base = run(z, f, tr, (0, 0, 0)); cache = {}
        def scaled(w, s):
            k = tuple(round(v * s, 5) for v in w)
            if k not in cache: cache[k] = run(z, f, tr, k)
            return cache[k]
        R = {}
        for w in grid:
            best = base.copy(); done = np.zeros(len(tr), bool)
            for s in SCALES:
                if done.all(): break
                r = scaled(w, s); ok = ~done & (r[:, 0] <= base[:, 0] * MAX_DETOUR + 1e-6)
                best[ok] = r[ok]; done |= ok
            R[w] = best
        res.append((z["name"], base, R))
    cut = int(PER_ZONE * .7); tra, val = slice(0, cut), slice(cut, None)
    det = lambda w, s: np.mean([np.mean(R[w][s, 0] / b[s, 0] - 1) for _, b, R in res])
    bad = lambda w, s: np.mean([np.mean((R[w][s, 1] + R[w][s, 2]) / b[s, 0]) for _, b, R in res])
    ok = [w for w in grid if det(w, tra) <= MEAN_DETOUR]; w = min(ok, key=lambda w: bad(w, tra))
    pct = lambda v: round(float(v) * 100, 1)
    share = lambda x, s: 1 - x[s, 1].sum() / x[s, 0].sum()
    rep = {"weights": {"gap": w[0], "road": w[1], "cross": w[2]}, "old": OLD, "tried": len(grid), "allowed": len(ok),
           "train_trips": cut * len(res), "test_trips": (PER_ZONE - cut) * len(res), "max_detour": MAX_DETOUR, "mean_detour_limit": MEAN_DETOUR,
           "objective": {n: pct(bad(v, val)) for n, v in (("new", w), ("old", OLD))},
           "detour": {n: pct(det(v, val)) for n, v in (("new", w), ("old", OLD))}, "zones": []}
    for name, b, R in res:
        rep["zones"].append({"name": name, "shortest": pct(share(b, val)), "old": pct(share(R[OLD], val)), "new": pct(share(R[w], val)),
                             "detour": pct(np.mean(R[w][val, 0] / b[val, 0] - 1))})
    (ROOT / "data/training.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(rep, ensure_ascii=False, indent=1))


if __name__ == "__main__": main()
