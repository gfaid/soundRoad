"""A구역 기준 계산. 실행: python reference/prepare_reference.py
data/raw, data/osm 을 읽어 data/processed 와 reference/expected_routes.json 을 만든다."""
import csv, itertools, json, math
import xml.etree.ElementTree as ET
from pathlib import Path
import networkx as nx
from pyproj import Transformer
from shapely.geometry import LineString, Point, box, mapping
from shapely import transform, wkt
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
RAW, OSM, OUT = ROOT/"data/raw", ROOT/"data/osm/area_a.osm", ROOT/"data/processed"
AREA = (231280, 415750, 231545, 415995)          # EPSG:5186 (m)
BUFFER_M, WEIGHT, CROSSING_PENALTY_M, MAX_DETOUR = 3.0, 2.0, 10.0, 1.3
SIDE = {"footway", "path", "pedestrian", "steps", "cycleway"}
ROAD = {"living_street", "service", "residential"}
to_wgs = Transformer.from_crs(5186, 4326, always_xy=True).transform
to_m = Transformer.from_crs(4326, 5186, always_xy=True).transform
csv.field_size_limit(10**9)

def rows(part):
    f = next(p for p in RAW.iterdir() if part in p.name)
    with open(f, encoding="cp949", newline="") as h:
        return list(csv.DictReader(h))

def fc(features):
    return {"type": "FeatureCollection", "features": features}

def feat(g, props):
    return {"type": "Feature", "geometry": mapping(transform(g, to_wgs, interleaved=False)), "properties": props}

def strip_length(g):
    """얇은 띠 도형의 중심선 길이 (원본 길이 열은 동구에서 0이라 도형으로 계산)"""
    p, a = g.length, g.area
    return p/4 + math.sqrt(max(p*p/16 - a, 0))

def load_blocks():
    out = []
    for r in rows("장애인편의시설"):
        g = wkt.loads(r["지리정보(WKT)"]); c = g.centroid
        if AREA[0] <= c.x <= AREA[2] and AREA[1] <= c.y <= AREA[3]:
            out.append((g, {"id": r["관리번호"], "type": r["유도블럭종류"], "position": r["위치구분"],
                            "installed": r["설치일자"], "length_m": round(strip_length(g), 2)}))
    return out

def load_osm():
    root = ET.parse(OSM).getroot()
    tags = lambda e: {t.get("k"): t.get("v") for t in e.findall("tag")}
    nodes = {n.get("id"): (float(n.get("lon")), float(n.get("lat")), tags(n)) for n in root.findall("node")}
    ways = [(w.get("id"), [d.get("ref") for d in w.findall("nd")], tags(w)) for w in root.findall("way")]
    return nodes, ways

def build_graph(nodes, ways, blocks_union):
    buf, g = blocks_union.buffer(BUFFER_M), nx.Graph()
    for wid, nds, t in ways:
        hw = t.get("highway")
        if hw not in SIDE | ROAD or t.get("foot") == "no" or t.get("access") in ("no", "private"): continue
        if hw == "cycleway" and t.get("foot") not in ("yes", "designated"): continue
        kind = "crossing" if t.get("footway") == "crossing" else "road" if hw in ROAD else "sidewalk"
        sig = kind == "crossing" and (t.get("crossing") == "traffic_signals" or
              any(nodes[n][2].get("crossing") == "traffic_signals" for n in nds if n in nodes))
        way_len = sum(math.dist(to_m(*nodes[a][:2]), to_m(*nodes[b][:2]))
                      for a, b in zip(nds, nds[1:]) if a in nodes and b in nodes)
        for a, b in zip(nds, nds[1:]):
            if a not in nodes or b not in nodes: continue
            line = LineString([to_m(*nodes[a][:2]), to_m(*nodes[b][:2])])
            if line.length == 0: continue
            cov = min(1, line.intersection(buf).length/line.length) if kind == "sidewalk" else 0.0
            g.add_edge(a, b, way=wid, kind=kind, signals=sig, length=line.length, way_length=way_len, cov=cov)
    return g

def find_route(g, s, t, weight):
    def cost(a, b, d):
        c = d["length"]
        # 횡단보도 하나를 끝까지 건너면 CROSSING_PENALTY_M 이 더해지도록 길이 비율로 나눈다
        if weight and d["kind"] == "crossing": return c + CROSSING_PENALTY_M*c/d["way_length"]
        if weight: c *= 1 + weight*(1 - d["cov"]) + (weight if d["kind"] == "road" else 0)
        return c
    path = nx.dijkstra_path(g, s, t, weight=cost)
    e = [g[a][b] for a, b in zip(path, path[1:])]; L = sum(x["length"] for x in e)
    return {"nodes": path, "length_m": round(L, 1), "covered_m": round(sum(x["length"]*x["cov"] for x in e), 1),
            "coverage": round(sum(x["length"]*x["cov"] for x in e)/L, 3),
            "road_m": round(sum(x["length"] for x in e if x["kind"] == "road"), 1),
            "crossings": sum(k for k, _ in itertools.groupby(e, key=lambda x: x["kind"] == "crossing"))}

def tactile_route(g, s, t):
    """우회 한도를 지키는 가장 큰 가중치를 쓴다. 없으면 최단 경로."""
    base = find_route(g, s, t, 0)
    for w in (WEIGHT, 1.0, 0.5, 0.25):
        r = find_route(g, s, t, w)
        if r["length_m"] <= base["length_m"]*MAX_DETOUR: return base, {**r, "weight": w}
    return base, {**base, "weight": 0}

CASES = [("1. 동쪽 블록 남북 이동", "13342532436", "13503202963"),
         ("2. 원신흥로 건너 서쪽으로", "11944557824", "12250973286"),
         ("3. 북동쪽에서 남서쪽 (차도와 섞인 구간 포함)", "12250973302", "12250973322")]

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    blocks = load_blocks(); nodes, ways = load_osm()
    g = build_graph(nodes, ways, unary_union([b[0] for b in blocks]))
    dump = lambda p, o: p.write_text(json.dumps(o, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    dump(OUT/"blocks_a.geojson", fc([feat(x, p) for x, p in blocks]))
    net = []
    for a, b, d in g.edges(data=True):
        net.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": [nodes[a][:2], nodes[b][:2]]},
                    "properties": {"from": a, "to": b, **d, "length": round(d["length"], 2), "way_length": round(d["way_length"], 2), "cov": round(d["cov"], 3)}})
    dump(OUT/"walk_network_a.geojson", fc(net))
    base = []
    for wid, nds, t in ways:
        c = [nodes[n][:2] for n in nds if n in nodes]
        layer = next((k for k in ("building", "highway", "waterway", "natural", "landuse", "leisure") if k in t), None)
        if not layer or len(c) < 2: continue
        poly = layer != "highway" and layer != "waterway" and nds[0] == nds[-1] and len(c) > 3
        base.append({"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [c]} if poly else
                     {"type": "LineString", "coordinates": c},
                     "properties": {"id": wid, "layer": layer, "value": t[layer], "name": t.get("name")}})
    dump(OUT/"basemap_a.geojson", fc(base))
    exp = []
    for name, s, t in CASES:
        a, b = tactile_route(g, s, t)
        exp.append({"name": name, "start": {"node": s, "lon": nodes[s][0], "lat": nodes[s][1]},
                    "end": {"node": t, "lon": nodes[t][0], "lat": nodes[t][1]}, "shortest": a, "tactile": b})
    (ROOT/"reference/expected_routes.json").write_text(json.dumps(exp, ensure_ascii=False, indent=2), encoding="utf-8")
    zone = box(*AREA)
    inz = lambda r: zone.contains(Point(to_m(float(r["경도"]), float(r["위도"]))))
    side = sum(d["length"] for *_, d in g.edges(data=True) if d["kind"] == "sidewalk")
    print("점자블록", len(blocks), "행 /", round(sum(p["length_m"] for _, p in blocks)), "m")
    print("보행망 간선", len(net), "/ 배경 도형", len(base))
    print("A구역 안 횡단보도 CSV", sum(map(inz, rows("횡단보도"))), "/ 점용시설(점)", sum(map(inz, rows("점용시설점"))),
          "/ 점용시설(면)", sum(wkt.loads(r["지리정보(WKT)"]).intersects(zone) for r in rows("점용시설면")))
    for e in exp: print(e["name"], {k: {x: v for x, v in e[k].items() if x != "nodes"} for k in ("shortest", "tactile")})

if __name__ == "__main__": main()
