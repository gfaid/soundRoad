"""보행자우선도로의 시작점과 끝점을 지도의 길에 맞춘다. 원본에는 길 모양이 없다.

끝점이 길에서 30m 넘게 떨어졌거나, 맞춘 길이가 자료의 연장과 30% 넘게 다르거나, 노상주차가 허용된 곳은 뺀다.
"""
import csv, math, re
from pathlib import Path
import networkx as nx
import blocks

RAW = Path(__file__).resolve().parents[2] / "raw/보행자우선도로/전국보행자우선도로표준데이터.csv"
SKIP = {"footway", "steps", "motorway", "trunk", "cycleway", "path"}


def match(data, bb):
    """(간선 집합 {frozenset(노드 두 개)}, 맞춘 도로 수, 구역 안 도로 수)"""
    pos = {e["id"]: blocks.W.transform(e["lon"], e["lat"]) for e in data if e["type"] == "node"}
    g, out, ok, total = nx.Graph(), set(), 0, 0
    for e in data:
        t = e.get("tags", {})
        if e["type"] != "way" or "highway" not in t or t["highway"] in SKIP: continue
        for a, b in zip(e["nodes"], e["nodes"][1:]):
            if a in pos and b in pos: g.add_edge(a, b, w=math.dist(pos[a], pos[b]), n=t.get("name", ""))
    for r in csv.DictReader(open(RAW, encoding="cp949", newline="")):
        p = [(float(r[f"보행자우선도로{k}점위도"]), float(r[f"보행자우선도로{k}점경도"])) for k in ("시작", "종료")]
        if not all(bb[0] <= y <= bb[2] and bb[1] <= x <= bb[3] for y, x in p): continue
        total += 1
        if r["노상주차허용여부"] == "Y": continue
        name = re.sub(r"^\S+구?\s+(?=\S+[로길])", "", r["보행자우선도로명"]).split("~")[0].strip()
        ends = [min((math.dist(pos[n], blocks.W.transform(x, y)), n) for n in g) for y, x in p]
        try: path = nx.shortest_path(g, ends[0][1], ends[1][1], lambda a, b, d: d["w"] * (1 if d["n"] == name else 3))
        except nx.NetworkXNoPath: continue
        got = sum(g[a][b]["w"] for a, b in zip(path, path[1:]))
        if len(path) > 1 and max(ends)[0] <= 30 and .7 <= got / float(r["연장거리"]) <= 1.3:
            ok += 1; out |= {frozenset(x) for x in zip(path, path[1:])}
    return out, ok, total
