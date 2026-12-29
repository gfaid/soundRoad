"""지역별 보행망과 점자블록 구간을 만들어 data/regions.json 에 저장한다.

간선 종류: s 보도, c 횡단보도, m 차도와 섞인 길, r 큰 도로변(보도 도형이 없어 도로 중심선으로 대신함)
"""
import gzip, json, math
from pathlib import Path
import networkx as nx
from shapely import STRtree
from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union
import blocks, crossings, priority, seoulnet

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
# 실제 횡단보도만 쓰는 시험 구역. 원본 구역 id → (새 id, 이름)
REAL = {"seoul_gwangjin": ("seoul_gwangjin_real", "서울 광진 · 실제 횡단보도만")}
# 보행망을 서울시 도보 네트워크로 바꾼 시험 구역. 횡단은 REAL 과 같이 확인된 곳만 쓴다
NET = {"seoul": ("seoul_net", "서울 종로 · 서울시 보행망"), "seoul_gwanak": ("seoul_gwanak_net", "서울 관악 · 서울시 보행망")}
NET_REACH = 5.0         # 서울시 보행 선은 점자블록이 있는 보도 칸의 중심에서 중앙값 2m, 대부분 5m 안에 있다
CONFIRM_M = 3.0         # 지도의 횡단보도 선이 서울시 횡단보도 도형에서 이 거리 안에 있어야 실제 횡단보도로 본다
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


def real_only(g, pos, data, official):
    """큰 도로는 서울시 자료로 확인된 횡단보도 선으로만 건너게 한다. 추정한 횡단과 도로 중심선 보행은 남기지 않는다."""
    level = lambda t: bool(t.get("bridge") or t.get("tunnel") or t.get("layer"))
    big, lines, over = set(), [], set()
    for e in data:
        t = e.get("tags", {}); h = t.get("highway")
        if e["type"] != "way" or not h: continue
        nds = [n for n in e["nodes"] if n in pos]; pairs = list(zip(nds, nds[1:]))
        if h in MAJOR | {"trunk", "motorway", "busway"}:
            big |= set(nds)
            if not level(t): lines += [LineString([pos[a], pos[b]]) for a, b in pairs]
        elif level(t): over |= {frozenset(p) for p in pairs}        # 육교와 지하보도
    tree, shapes = STRtree(lines), STRtree(official)
    line = lambda a, b: LineString([pos[a], pos[b]])
    cg = nx.Graph([(a, b) for a, b, d in g.edges(data=True) if d["k"] == "c"]); kept = dropped = 0; split, used = [], set()
    for comp in nx.connected_components(cg):
        es = list(cg.subgraph(comp).edges)
        if min(official[shapes.nearest(line(*e))].distance(line(*e)) for e in es) <= CONFIRM_M:
            whole = unary_union([line(*e) for e in es])
            used |= {int(i) for i in shapes.query(whole.buffer(CONFIRM_M), predicate="intersects")}
            hit = [official[i] for i in shapes.query(whole) if official[i].intersection(whole).length > 2]
            kept += max(1, len(hit))
            if len(hit) > 1:        # 횡단보도 두 곳이 한 선으로 이어져 있으면 사이를 보도로 보고 따로 센다
                for a, b in es:
                    if max(h.intersection(line(a, b)).length for h in hit) <= 1: g.edges[a, b]["k"] = "s"; split.append(round(line(a, b).length))
        else: g.remove_edges_from(es); dropped += 1
    bad = [(a, b) for a, b, d in g.edges(data=True) if d["k"] != "c" and (a in big or b in big or frozenset((a, b)) not in over and len(tree.query(line(a, b), predicate="intersects")))]
    g.remove_edges_from(bad)
    # 골목 어귀처럼 보도 선이 그대로 지나는 실제 횡단보도. 찻길 선과 만나는 곳만 세고, 도형과 가장 많이 겹치는 보도 간선에 붙인다
    lanes = [line(a, b) for e in data if e["type"] == "way" and e.get("tags", {}).get("highway") in MIXED for ns in [[n for n in e["nodes"] if n in pos]] for a, b in zip(ns, ns[1:])]
    walks = [(a, b) for a, b, d in g.edges(data=True) if d["k"] == "s" and frozenset((a, b)) not in over]
    wt, lt, along = STRtree([line(*w) for w in walks]), STRtree(lanes), 0
    for i in sorted({int(i) for w in wt.geometries for i in shapes.query(w)} - used):
        p = official[i]
        near = [walks[j] for j in wt.query(p) if len(lt.query(line(*walks[j]).intersection(p.buffer(CONFIRM_M)), predicate="intersects"))]
        best = max(near, key=lambda w: line(*w).intersection(p).length, default=None)
        if best and sum(line(*w).intersection(p).length for w in near) > 2:
            g.edges[best].setdefault("x", []).append(min(best, key=lambda n: Point(pos[n]).distance(p))); along += 1
    print(f"  실제 횡단보도 {kept}곳 사용(사이 보도 {split}m), 보도 선이 지나는 {along}곳 추가, 확인되지 않은 {dropped}곳 제외, 횡단보도 없이 큰 도로에 닿는 간선 {len(bad)}개 제외")
    return lines


def minor_crossings(g, pos, data):
    """큰 도로(육교·지하 제외)를 건너지 않는 횡단보도 선의 간선. 이어진 횡단보도 선은 한 덩어리로 본다."""
    lines = []
    for e in data:
        t = e.get("tags", {})
        if e["type"] == "way" and t.get("highway") in MAJOR | {"trunk", "motorway", "busway"} and not (t.get("bridge") or t.get("tunnel") or t.get("layer")):
            nds = [n for n in e["nodes"] if n in pos]; lines += [LineString([pos[a], pos[b]]) for a, b in zip(nds, nds[1:])]
    tree, out = STRtree(lines), set()
    cg = nx.Graph([(a, b) for a, b, d in g.edges(data=True) if d["k"] == "c"]); n = 0
    for comp in nx.connected_components(cg):
        es = list(cg.subgraph(comp).edges)
        if not any(len(tree.query(LineString([pos[a], pos[b]]), predicate="intersects")) for a, b in es): out |= {frozenset(e) for e in es}; n += 1
    print(f"  횡단보도 선 {nx.number_connected_components(cg)}곳 중 큰 도로를 건너지 않는 곳 {n}")
    return out


def build(zid, name, source, bb, kind, roadside, shapes, cross, official=None, net=False):
    data = json.loads(gzip.open(ROOT / f"data/osm/{zid}.json.gz").read())["elements"]
    raw, src_id = zid, zid if official else None
    if official: (zid, name), roadside = (NET if net else REAL)[zid], False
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
    if net:
        g = seoulnet.load(raw, data, pos, ll, official, blocks.W.transform, (MAJOR | {"trunk", "motorway", "busway"}, MIXED, SIDE))
        g.remove_nodes_from([n for n in g if not zone.contains(Point(pos[n]))])
    big = STRtree(real_only(g, pos, data, official)) if official else None
    g = g.subgraph(max(nx.connected_components(g), key=len)).copy()
    edges = list(g.edges(data=True))
    pick = lambda ks: [(e, LineString([pos[e[0]], pos[e[1]]])) for e in edges if e[2]["k"] in ks]
    side, road = pick("s"), pick("mr" if roadside else "m" if official else "")
    trees = [(x, STRtree([l for _, l in x]), r) for x, r in ((side, NET_REACH if net else SIDE_REACH), (road, REACH[kind])) if x]
    here = [s for s in shapes if s.intersects(zone)]
    for s in here:
        for p, half in samples(s, kind):
            for items, tree, reach in trees:            # 보도가 가까우면 보도에, 아니면 도로변에 붙인다
                (_, _, d), l = items[tree.nearest(p)]
                # 큰 도로에 더 가까운 점자블록을 골목에 붙이지 않는다
                if l.distance(p) <= reach and not (big and items is road and big.geometries[big.nearest(p)].distance(p) < l.distance(p)):
                    m = l.project(p); d["iv"].append((m - half, m + half)); break
    ids = {n: i for i, n in enumerate(g.nodes)}
    prio, ok, total = priority.match(data, bb)
    if net:         # 보행자우선도로는 지도의 길에 맞춘 것이라, 나란한 서울시 링크로 옮긴다
        lanes = seoulnet.Lines([LineString([pos[n] for n in p]) for p in prio if len(p) == 2 and all(n in pos for n in p)])
        prio = {frozenset((a, b)) for a, b, d in edges if d["k"] == "m" and pos[a] != pos[b] and lanes.beside(pos[a], pos[b], seoulnet.WALK) < seoulnet.WALK}
    small, minor = minor_crossings(g, pos, data), []
    out_edges, first = [], []
    for a, b, d in edges:
        iv = merge(d["iv"], d["len"])
        if d["k"] == "m" and frozenset((a, b)) in prio: first.append(len(out_edges))
        if frozenset((a, b)) in small: minor.append(len(out_edges))
        out_edges.append([ids[a], ids[b], d["k"], round(d["len"], 1), [round(v, 1) for x in iv for v in x]] + ([[ids[n] for n in d["x"]]] if "x" in d else []))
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
            "edges": out_edges, "real": bool(official), **({"of": src_id} if official else {}), **({"net": True} if net else {}), "major": {} if official else {ids[n]: sorted(v) for n, v in major.items() if n in ids}, "base": ways, "prio": first, "minor": minor,
            "xw": [[r["경도"], r["위도"], r["지점종류"], AUDIO.get(r["음향신호기"], 2), r["음향신호기작동방식"], int(r["보행자작동신호기"] == "있음"), r["보행등"]] for r in cross], "blocks": [inv(c.coords) for c in clip]}


from pyproj import Transformer
TO_WGS = Transformer.from_crs(5186, 4326, always_xy=True)

if __name__ == "__main__":
    src = {k: [p for s in getattr(blocks, k)() for p in getattr(s, "geoms", [s]) if not p.is_empty] for k in ("daejeon", "asan", "tongyeong", "seoul")}
    cross = crossings.collect([z[:4] for z in ZONES])
    out = [build(*z, src[z[2]], cross[z[0]]) for z in ZONES]
    official = [g for g, _ in crossings.seoul()]
    out += [build(*z, src[z[2]], cross[z[0]], official) for z in ZONES if z[0] in REAL]
    out += [build(*z, src[z[2]], cross[z[0]], official, True) for z in ZONES if z[0] in NET]
    p = ROOT / "data/regions.json"
    p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(p.stat().st_size // 1024, "KB")
