"""A구역 보행망과 경로 계산.

계산식은 reference/prepare_reference.py 를 기준으로 옮겼다. reference 폴더는 불러오지 않는다.
모든 거리는 EPSG:5186 좌표에서 미터로 계산한다.
"""
import itertools
import json
import math
from pathlib import Path

import networkx as nx
from pyproj import Transformer
from shapely import transform
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union

DATA = Path(__file__).resolve().parents[1] / "data" / "processed"
AREA = (231280, 415750, 231545, 415995)  # EPSG:5186 (m)
BUFFER_M = 3.0
WEIGHTS = (2.0, 1.0, 0.5, 0.25)
CROSSING_PENALTY_M = 10.0
MAX_DETOUR = 1.3
SNAP_LIMIT_M = 30.0
MIN_GAP_M = 2.0          # 이보다 짧은 빈틈은 도형 오차로 보고 목록에서 뺀다
NODE_SNAP_M = 0.05
# 보행망에 넣지 않는 큰 도로. 차도와 섞인 길이 이 도로와 만나면 횡단보도 자료 없이 도로를 지나는 곳이다.
MAJOR_ROADS = {"primary", "secondary", "tertiary", "trunk", "busway"}

_to_m = Transformer.from_crs(4326, 5186, always_xy=True).transform
_to_wgs = Transformer.from_crs(5186, 4326, always_xy=True).transform


class RouteError(Exception):
    """사용자에게 그대로 보여 줄 한국어 메시지와 HTTP 상태 코드."""

    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _read(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def _lonlat(p):
    lon, lat = _to_wgs(*p)
    return [round(lon, 7), round(lat, 7)]


class Network:
    def __init__(self, walk, blocks, basemap):
        self.pos, self.graph = {}, nx.Graph()
        for f in walk["features"]:
            p, (a, b) = f["properties"], f["geometry"]["coordinates"]
            self.pos[p["from"]], self.pos[p["to"]] = _to_m(*a), _to_m(*b)
            length = math.dist(self.pos[p["from"]], self.pos[p["to"]])
            self.graph.add_edge(p["from"], p["to"], way=p["way"], kind=p["kind"], signals=p["signals"],
                                length=length, way_length=p["way_length"], cov=p["cov"])
        shapes = [transform(shape(f["geometry"]), _to_m, interleaved=False) for f in blocks["features"]]
        self.buffer = unary_union(shapes).buffer(BUFFER_M)
        self.major_roads = [
            (f["properties"]["name"], transform(shape(f["geometry"]), _to_m, interleaved=False))
            for f in basemap["features"]
            if f["properties"]["layer"] == "highway" and f["properties"]["value"] in MAJOR_ROADS]

    @classmethod
    def load(cls):
        return cls(_read("walk_network_a.geojson"), _read("blocks_a.geojson"), _read("basemap_a.geojson"))

    # ---- 지점 연결 -------------------------------------------------------
    def _snap(self, g, pos, lon, lat, label):
        """가장 가까운 보도 위의 지점에 연결한다. 간선 중간이면 그 자리에서 간선을 나눈다."""
        x, y = _to_m(lon, lat)
        if not (math.isfinite(x) and AREA[0] <= x <= AREA[2] and AREA[1] <= y <= AREA[3]):
            raise RouteError(400, "outside_area", f"{label} 지점이 안내 구역(대전 원신흥로 일대) 밖에 있습니다. 구역 안의 지점을 골라 주세요.")
        pt, best = Point(x, y), None
        for a, b, d in g.edges(data=True):
            if d["kind"] != "sidewalk":
                continue
            line = LineString([pos[a], pos[b]])
            dist = line.distance(pt)
            if best is None or dist < best[0]:
                best = (dist, a, b, line)
        if best is None or best[0] > SNAP_LIMIT_M:
            raise RouteError(404, "no_sidewalk", f"{label} 지점에서 30미터 안에 보도 자료가 없습니다. 보도에 더 가까운 지점을 골라 주세요.")
        dist, a, b, line = best
        at = line.project(pt)
        if at <= NODE_SNAP_M:
            return a, dist
        if at >= line.length - NODE_SNAP_M:
            return b, dist
        node, d = f"snap:{label}", g[a][b]
        pos[node] = line.interpolate(at).coords[0]
        g.remove_edge(a, b)
        for n in (a, b):
            part = LineString([pos[n], pos[node]])
            g.add_edge(n, node, **{**d, "length": part.length,
                                   "cov": min(1, part.intersection(self.buffer).length / part.length)})
        return node, dist

    # ---- 경로 ------------------------------------------------------------
    @staticmethod
    def _path(g, s, t, weight):
        def cost(a, b, d):
            c = d["length"]
            if weight and d["kind"] == "crossing":
                # 횡단보도 하나를 끝까지 지나면 10m가 더해지도록 길이 비율로 나눈다
                return c + CROSSING_PENALTY_M * c / d["way_length"]
            if weight:
                c *= 1 + weight * (1 - d["cov"]) + (weight if d["kind"] == "road" else 0)
            return c
        return nx.dijkstra_path(g, s, t, weight=cost)

    def plan(self, start, end):
        """(최단 경로, 점자블록 우선 경로, 연결 정보). start, end 는 (lon, lat)."""
        g, pos = self.graph.copy(), dict(self.pos)
        s, s_dist = self._snap(g, pos, *start, "출발")
        t, t_dist = self._snap(g, pos, *end, "도착")
        if s == t or math.dist(pos[s], pos[t]) < 1:
            raise RouteError(400, "same_point", "출발 지점과 도착 지점이 같습니다. 서로 다른 지점을 골라 주세요.")
        if not nx.has_path(g, s, t):
            raise RouteError(404, "not_connected", "두 지점을 잇는 보행 경로가 자료에 없습니다. 다른 지점을 골라 주세요.")
        shortest = self._describe(g, pos, self._path(g, s, t, 0), 0)
        tactile = {**shortest}
        for w in WEIGHTS:
            r = self._describe(g, pos, self._path(g, s, t, w), w)
            if r["length_m"] <= shortest["length_m"] * MAX_DETOUR:
                tactile = r
                break
        snap = {"start": {"point": _lonlat(pos[s]), "distance_m": round(s_dist, 1)},
                "end": {"point": _lonlat(pos[t]), "distance_m": round(t_dist, 1)}}
        return shortest, tactile, snap

    def _describe(self, g, pos, path, weight):
        edges, at = [], 0.0
        for a, b in zip(path, path[1:]):
            d = g[a][b]
            edges.append({**d, "a": a, "b": b, "start": at, "end": at + d["length"]})
            at += d["length"]
        total = at
        covered = sum(e["length"] * e["cov"] for e in edges)
        cum = [0.0] + [e["end"] for e in edges]
        crossings, roads = [], []
        for kind, run in itertools.groupby(edges, key=lambda e: e["kind"]):
            run = list(run)
            item = {"start_m": round(run[0]["start"], 1), "end_m": round(run[-1]["end"], 1),
                    "length_m": round(run[-1]["end"] - run[0]["start"], 1),
                    "geometry": {"type": "LineString",
                                 "coordinates": [_lonlat(pos[n]) for n in [run[0]["a"]] + [e["b"] for e in run]]}}
            if kind == "crossing":
                crossings.append({**item, "point": _lonlat(pos[run[0]["a"]]),
                                  # OSM에 신호등 표시가 없으면 '없음'이 아니라 '미확인'이다
                                  "traffic_signals": True if any(e["signals"] for e in run) else None,
                                  # 데이터가 생기면 {"button": bool, "location": 설명} 을 넣는다
                                  "acoustic_signal": None})
            elif kind == "road":
                line = LineString([pos[run[0]["a"]]] + [pos[e["b"]] for e in run])
                names = {n or "이름 미확인 도로" for n, road in self.major_roads if road.intersects(line)}
                roads.append({**item, "unmarked_roads": sorted(names)})
        return {"nodes": path, "length_m": round(total, 1), "covered_m": round(covered, 1),
                "coverage": round(covered / total, 3), "weight": weight,
                "road_m": round(sum(e["length"] for e in edges if e["kind"] == "road"), 1),
                "crossing_count": len(crossings), "crossings": crossings, "roads": roads,
                "gaps": self._gaps(edges, pos, total),
                "geometry": {"type": "LineString", "coordinates": [_lonlat(pos[n]) for n in path]},
                "cumulative_m": [round(c, 2) for c in cum],
                "points_m": [pos[n] for n in path]}

    def _gaps(self, edges, pos, total):
        """점자블록 자료가 없는 구간. 횡단보도와 차도는 계산 기준대로 모두 자료 없음으로 본다."""
        cov = []
        for e in edges:
            if e["kind"] != "sidewalk":
                continue
            line = LineString([pos[e["a"]], pos[e["b"]]])
            inter = line.intersection(self.buffer)
            for part in getattr(inter, "geoms", [inter]):
                if part.length > 0:
                    d = sorted(line.project(Point(c)) for c in part.coords)
                    cov.append((e["start"] + d[0], e["start"] + d[-1]))
        gaps, at = [], 0.0
        for a, b in sorted(cov) + [(total, total)]:
            if a - at >= MIN_GAP_M:
                gaps.append({"start_m": round(at, 1), "end_m": round(a, 1), "length_m": round(a - at, 1)})
            at = max(at, b)
        return gaps
