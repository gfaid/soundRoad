"""지역별 보행망과 점자블록 구간을 만들어 data/regions.json 에 저장한다.

간선 종류: s 보도, c 횡단보도, m 차도와 섞인 길, r 큰 도로변(보도 도형이 없어 도로 중심선으로 대신함)
"""
import gzip, json, math
from pathlib import Path
import networkx as nx
from shapely import STRtree
from shapely.geometry import LineString, Point, box
import blocks, crossings, priority

ROOT = Path(__file__).resolve().parents[1]
SIDE = {"footway", "path", "pedestrian", "steps"}
MIXED = {"living_street", "service", "residential", "unclassified"}
MAJOR = {"primary", "secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"}
# id, 이름, 점자블록 자료, (남, 서, 북, 동), 위치 정밀도, 도로변 구간 사용
ZONES = [("daejeon_doan", "대전 도안·원신흥", "daejeon", (36.311, 127.342, 36.3465, 127.356), "shape", False),
         ("daejeon_dong", "대전 동구", "daejeon", (36.330, 127.428, 36.343, 127.443), "shape", True),
         ("asan", "아산 시내", "asan", (36.776, 127.043, 36.801, 127.070), "shape", True),
         ("tongyeong_n", "통영 북부", "tongyeong", (34.876, 128.411, 34.890, 128.427), "point", True),
         ("tongyeong_s", "통영 남부", "tongyeong", (34.849, 128.418, 34.863, 128.438), "point", True),
         ("seoul", "서울 종로·을지로", "seoul", (37.5585, 126.988, 37.5765, 127.001), "estimate", True),
         ("seoul_gwangjin", "서울 광진 화양·자양", "seoul", (37.539, 127.062, 37.554, 127.080), "estimate", True),
         ("seoul_gwanak", "서울 관악 봉천", "seoul", (37.472, 126.944, 37.488, 126.964), "estimate", True)]
REACH = {"shape": 15.0, "point": 18.0, "estimate": 25.0}   # 도로변 점자블록을 도로 중심선에 붙이는 최대 거리
SIDE_REACH = 3.0
POINT_HALF_M = 3.0      # 통영은 점만 있어 길이를 모른다. 점 앞뒤 3m만 자료가 있는 것으로 본다
JOIN_M = 3.0


def samples(g, kind):
    """(점, 앞뒤로 덮는 길이) 목록"""
    if kind == "point":
        return [(g, POINT_HALF_M)]
    if kind == "estimate":
        x0, y0, x1, y1 = g.bounds
        return [(g.centroid, max(x1 - x0, y1 - y0) / 2)]
    line, n = g.exterior, max(1, math.ceil(g.exterior.length / 1.5))
    return [(line.interpolate(i / n, normalized=True), 0.8) for i in range(n)]


def merge(iv, length):
    out = []
    for a, b in sorted((max(0, a), min(length, b)) for a, b in iv):
        if out and a - out[-1][1] <= JOIN_M:
            out[-1][1] = max(out[-1][1], b)
        elif b > a:
            out.append([a, b])
    if out and out[0][0] <= JOIN_M / 2: out[0][0] = 0
    if out and length - out[-1][1] <= JOIN_M / 2: out[-1][1] = length
    return out


AUDIO = {"있음": 1, "없음": 0, "연결 안 됨": 0}     # 나머지는 2(미확인)


def build(zid, name, source, bb, kind, roadside, shapes, cross):
    data = json.loads(gzip.open(ROOT / f"data/osm/{zid}.json.gz").read())["elements"]
    zone = box(*blocks.W.transform(bb[1], bb[0]), *blocks.W.transform(bb[3], bb[2]))
    ll = {e["id"]: (e["lon"], e["lat"]) for e in data if e["type"] == "node"}
    pos = {i: blocks.W.transform(*p) for i, p in ll.items()}
    inside = {i for i, p in pos.items() if zone.contains(Point(p))}
    g, base, major = nx.Graph(), [], {}
    for e in data:
        t = e.get("tags", {})
        if e["type"] != "way": continue
        nds, h = [n for n in e["nodes"] if n in pos], t.get("highway")
        if t.get("natural") == "water" or t.get("waterway") in ("river", "stream"):
            base.append(["w", [n for n in nds]])
        if not h: continue
        if h in MAJOR | MIXED | {"trunk", "motorway", "busway"}: base.append(["R" if h not in MIXED else "r", nds])
        if h in MAJOR | {"trunk", "busway"}:             # 큰 도로가 지나는 방향. 가로지르는 곳을 추정할 때 쓴다
            for a, b in zip(nds, nds[1:]):
                for p, q in ((a, b), (b, a)):
                    major.setdefault(p, set()).add(round(math.degrees(math.atan2(pos[q][1] - pos[p][1], pos[q][0] - pos[p][0]))) % 360)
        if t.get("foot") == "no" or t.get("access") in ("no", "private") or t.get("tunnel") == "yes" and h not in SIDE: continue
        if h in SIDE or h == "cycleway" and t.get("foot") in ("yes", "designated"):
            k = "c" if "crossing" in (t.get("footway"), t.get("path"), t.get("cycleway")) else "s"
        elif h in MIXED: k = "m"
        elif h in MAJOR and roadside and t.get("sidewalk") not in ("no", "separate"): k = "r"
        else: continue
        for a, b in zip(nds, nds[1:]):
            if a in inside and b in inside and pos[a] != pos[b]:
                g.add_edge(a, b, k=k, len=math.dist(pos[a], pos[b]), iv=[])
    g = g.subgraph(max(nx.connected_components(g), key=len)).copy()
    edges = list(g.edges(data=True))
    pick = lambda ks: [(e, LineString([pos[e[0]], pos[e[1]]])) for e in edges if e[2]["k"] in ks]
    side, road = pick("s"), pick("mr" if roadside else "")
    trees = [(x, STRtree([l for _, l in x]), r) for x, r in ((side, SIDE_REACH), (road, REACH[kind])) if x]
    here = [s for s in shapes if s.intersects(zone)]
    for s in here:
        for p, half in samples(s, kind):
            for items, tree, reach in trees:            # 보도가 가까우면 보도에, 아니면 도로변에 붙인다
                (_, _, d), l = items[tree.nearest(p)]
                if l.distance(p) <= reach:
                    m = l.project(p); d["iv"].append((m - half, m + half)); break
    ids = {n: i for i, n in enumerate(g.nodes)}
    prio, ok, total = priority.match(data, bb)
    out_edges, first = [], []
    for a, b, d in edges:
        iv = merge(d["iv"], d["len"])
        if d["k"] == "m" and frozenset((a, b)) in prio: first.append(len(out_edges))
        out_edges.append([ids[a], ids[b], d["k"], round(d["len"], 1), [round(v, 1) for x in iv for v in x]])
    r5 = lambda p: [round(p[0], 6), round(p[1], 6)]
    inv = lambda c: [r5(TO_WGS.transform(*p)) for p in c]
    ways = []
    for c, nds in base:
        run = []
        for n in nds + [None]:
            if n in inside: run.append(r5(ll[n]))
            else:
                if len(run) > 1: ways.append([c, run])
                run = []
    clip = [s if s.geom_type == "Point" else s.exterior for s in here]
    cov = sum(sum(b - a for a, b in zip(e[4][::2], e[4][1::2])) for e in out_edges)
    print(f"{name}: 점자블록 {len(here)}, 간선 {len(out_edges)}, 총 {sum(e[3] for e in out_edges)/1000:.1f}km, 점자블록 자료 구간 {cov/1000:.1f}km, 우선도로 {ok}/{total}곳 {sum(out_edges[i][3] for i in first):.0f}m, 횡단 자료 {len(cross)}")
    return {"id": zid, "name": name, "precision": kind, "bbox": bb, "count": len(here), "nodes": [r5(ll[n]) for n in g.nodes],
            "edges": out_edges, "major": {ids[n]: sorted(v) for n, v in major.items() if n in ids}, "base": ways, "prio": first,
            "xw": [[r["경도"], r["위도"], r["지점종류"], AUDIO.get(r["음향신호기"], 2), r["음향신호기작동방식"], int(r["보행자작동신호기"] == "있음"), r["보행등"]] for r in cross], "blocks": [inv(c.coords) for c in clip]}


from pyproj import Transformer
TO_WGS = Transformer.from_crs(5186, 4326, always_xy=True)

if __name__ == "__main__":
    src = {k: [p for s in getattr(blocks, k)() for p in getattr(s, "geoms", [s]) if not p.is_empty] for k in ("daejeon", "asan", "tongyeong", "seoul")}
    cross = crossings.collect([z[:4] for z in ZONES])
    out = [build(*z, src[z[2]], cross[z[0]]) for z in ZONES]
    p = ROOT / "data/regions.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(p.stat().st_size // 1024, "KB")
