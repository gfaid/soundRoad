"""서울시 자치구별 도보 네트워크(OA-21208)를 보행망 간선으로 바꾼다. 자료는 data/seoul_net 에 구역만큼 잘라 둔 것이다.

링크 유형 코드로는 보도를 가릴 수 없어 지도의 찻길과 견줘 종류를 정한다.
  c 횡단보도: "건물내" 칸이 1인 링크(원본의 칸 이름이 어긋나 있다)나 횡단보도 도형과 절반 넘게 겹치는 링크.
              큰 도로를 건너면 건너는 자리가 서울시 횡단보도 도형에서 3m 안이어야 한다.
  s 보도: 큰 도로 중심선에서 4~25m 옆에 나란한 링크, 또는 지도의 보도 선과 6m 안에서 나란한 링크. 골목 중심선 위의 것은 뺀다.
  m 보도 없는 길: 나머지. 보도가 있는지 확인할 수 없는 곳도 여기에 넣는다.
"""
import csv, gzip, io, math, re
from pathlib import Path
import networkx as nx
from shapely import STRtree
from shapely.geometry import LineString, Point

DIR = Path(__file__).resolve().parents[1] / "data/seoul_net"
ON_LANE, BESIDE, WALK, CONFIRM_M, SHORT = 4.0, 25.0, 6.0, 3.0, 20.0
turn = lambda a, b: abs((a - b + math.pi / 2) % math.pi - math.pi / 2)     # 두 직선이 이루는 각
head = lambda a, b: math.atan2(b[1] - a[1], b[0] - a[0])


class Lines:
    def __init__(self, items): self.items, self.tree = items, STRtree(items)

    def beside(self, a, b, reach):
        """선분 a-b 와 나란한(25도 안) 선까지의 거리. 가운데에서 잰다"""
        p, t = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), head(a, b)
        return min((self.items[i].distance(p) for i in self.tree.query(p.buffer(reach)) if turn(head(*self.items[i].coords), t) < math.radians(25)), default=math.inf)


def load(zid, data, pos, ll, official, to_m, kinds):
    """보행망 그래프를 돌려주고, 새 지점을 pos(m)와 ll(경위도)에 더한다. kinds: (큰 도로, 골목, 보도) highway 값"""
    seg = {"M": [], "L": [], "F": []}; level = []
    for e in data:
        t = e.get("tags", {}); h = t.get("highway")
        if e["type"] != "way" or not h: continue
        n = [pos[i] for i in e["nodes"] if i in pos]; part = [LineString(x) for x in zip(n, n[1:]) if x[0] != x[1]]
        if h in kinds[0]:
            seg["M"] += part
            if not (t.get("bridge") or t.get("tunnel") or t.get("layer")): level += part
        elif h in kinds[1]: seg["L"] += part
        elif h in kinds[2] and t.get("footway") != "crossing": seg["F"] += part
    M, L, F = (Lines(seg[k]) for k in "MLF"); ground, shapes = STRtree(level), STRtree(official)
    links = []
    for r in csv.DictReader(io.StringIO(gzip.open(DIR / f"{zid}.csv.gz").read().decode())):
        w = [tuple(map(float, q.split())) for q in re.findall(r"[\d.]+ [\d.]+", r["링크 WKT"])]
        p = [to_m(*q) for q in w]; g = LineString(p)
        if not g.length: continue
        cuts = [level[i].intersection(g) for i in ground.query(g, predicate="intersects")]
        over = sum(official[i].intersection(g).length for i in shapes.query(g)) / g.length
        c = (r["건물내"] == "1" or over > .5) and all(official[shapes.nearest(x)].distance(x) <= CONFIRM_M for x in cuts)
        links.append((int(r["링크 ID"]), -int(r["시작노드 ID"]), -int(r["종료노드 ID"]), w, p, c))
    # 모퉁이에서 만나는 횡단보도 두 곳이 한 곳으로 세어지지 않게 끝점을 나눈다. 교통섬에서 곧게 이어지는 것은 한 곳으로 둔다
    ends = {}
    for i, a, b, w, p, c in links:
        if c: ends.setdefault(a, []).append((i, head(p[0], p[1]))); ends.setdefault(b, []).append((i, head(p[-1], p[-2])))
    apart = {n for n, v in ends.items() if len(v) > 1 and not (len(v) == 2 and turn(v[0][1], v[1][1]) < math.radians(30))}
    g, new, count = nx.Graph(), -10 ** 9, {"s": 0, "m": 0, "c": 0}
    def put(n, w, p): pos[n], ll[n] = p, w
    unsure = []
    for i, a, b, w, p, c in links:
        ids = [a]
        for _ in w[1:-1]: new -= 1; ids.append(new)
        ids.append(b)
        for n, q, v in zip(ids, w, p): put(n, q, v)
        for j in (0, -1):
            if c and ids[j] in apart:
                new -= 1; put(new, w[j], p[j]); g.add_edge(ids[j], new, k="s", len=.1, iv=[]); ids[j] = new
        for x, y in zip(ids, ids[1:]):
            u, v = pos[x], pos[y]; d = math.dist(u, v)
            if not d: g.add_edge(x, y, k="s", len=.1, iv=[]); continue
            lane, big = L.beside(u, v, ON_LANE), M.beside(u, v, BESIDE)
            k = "c" if c else "m" if lane < ON_LANE else "s" if ON_LANE <= big <= BESIDE or F.beside(u, v, WALK) < WALK else "m"
            if k == "m" and lane >= ON_LANE and big > BESIDE: unsure.append((x, y))
            g.add_edge(x, y, k=k, len=d, iv=[])
    # 큰 도로 가까이에서 보도나 횡단보도에 이어진 짧은 조각(모퉁이)은 보도로 본다
    walk = {n for a, b, d in g.edges(data=True) if d["k"] in "sc" for n in (a, b)}
    for x, y in unsure:
        q = Point(pos[x])
        if g.edges[x, y]["len"] <= SHORT and x in walk and y in walk and len(M.tree.query(q.buffer(BESIDE), predicate="intersects")): g.edges[x, y]["k"] = "s"
    for _, _, d in g.edges(data=True): count[d["k"]] += d["len"] / 1000
    print(f"  서울시 링크 {len(links)}개, 횡단보도 링크 {sum(l[5] for l in links)}개, " + ", ".join(f"{k} {v:.1f}km" for k, v in count.items()))
    return g
