"""대전광역시 공공데이터 CSV(CP949) 읽기.

A구역에는 점용시설 자료가 0건이라 데모 화면에서는 쓰지 않는다. 다른 구역으로 넓힐 때 쓴다.
bounds 는 EPSG:5186 (x최소, y최소, x최대, y최대). 원본 파일은 읽기만 한다.
"""
import csv
from pathlib import Path

from pyproj import Transformer
from shapely import wkt
from shapely.geometry import Point, box

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
_to_m = Transformer.from_crs(4326, 5186, always_xy=True).transform
csv.field_size_limit(10**9)


def _rows(part):
    path = next(p for p in RAW.iterdir() if part in p.name)
    with open(path, encoding="cp949", newline="") as f:
        return list(csv.DictReader(f))


def _points(part, bounds):
    zone = box(*bounds)
    out = []
    for r in _rows(part):
        lon, lat = float(r["경도"]), float(r["위도"])
        if zone.contains(Point(_to_m(lon, lat))):
            out.append({"lon": lon, "lat": lat, "properties": r})
    return out


def read_crosswalks(bounds):
    return _points("횡단보도_위치현황", bounds)


def read_occupancy_points(bounds):
    """소화전, 우체통 등 점 형태의 점용시설."""
    return _points("점용시설점", bounds)


def read_occupancy_areas(bounds):
    """주유소, 주차장 등 면 형태의 점용시설. geometry 는 EPSG:5186 도형이다."""
    zone, out = box(*bounds), []
    for r in _rows("점용시설면"):
        g = wkt.loads(r["지리정보(WKT)"])
        if g.intersects(zone):
            out.append({"geometry": g, "properties": {k: v for k, v in r.items() if k != "지리정보(WKT)"}})
    return out
