"""구역별 횡단보도·보행등·음향신호기 자료를 모아 data/crosswalks.csv 에 저장한다. 원본은 읽기만 한다.

음향신호기: 있음 / 없음(자료에 없다고 적힘) / 연결 안 됨(서울: 10m 안에 등록된 기기가 없음) / 미확인(자료에 항목이 없음)
"""
import csv, glob, io, zipfile
from pathlib import Path
import openpyxl, shapefile
from shapely import STRtree, make_valid
from shapely.geometry import Point, Polygon, box
import blocks

shapefile.VERBOSE = False
ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT.parent / "raw"; D = RAW / "횡단보도-음향신호기"
FIELDS = ["구역", "지점종류", "자료번호", "위도", "경도", "횡단보도종류", "보행등", "음향신호기", "음향신호기작동방식", "음향신호기대수", "보행자작동신호기", "위치정밀도", "출처", "기준일"]
MATCH_M = 10.0      # 서울 음향신호기를 가장 가까운 횡단보도에 연결하는 최대 거리
SIGNAL_M = 15.0     # 대전 보행등을 가장 가까운 횡단보도에 연결하는 최대 거리
KIND = {"001": "일단(화살표있음)", "002": "이단(화살표있음)", "003": "일단(화살표없음)", "004": "이단(화살표없음)", "005": "삼단(화살표있음)"}
pt = lambda lat, lon: Point(*blocks.W.transform(float(lon), float(lat)))
YN = {"Y": "있음", "N": "없음"}


def table(path, enc):
    return list(csv.DictReader(open(path, encoding=enc, newline="")))


def shp(path):
    z = zipfile.ZipFile(path); n = {f.rsplit(".", 1)[-1].lower(): f for f in z.namelist()}
    g = lambda e: io.BytesIO(z.read(n[e]))
    return shapefile.Reader(shp=g("shp"), dbf=g("dbf"), shx=g("shx"), encoding="utf-8", encodingErrors="replace").iterShapeRecords()


def seoul():
    book = openpyxl.load_workbook(io.BytesIO((D / "서울_교차로_및_횡단보도_시설위치정보_20260824.xlsx").read_bytes()), read_only=True).worksheets[0]
    listed = {r[2]: r for r in book.iter_rows(min_row=2, values_only=True)}
    out = []
    for s in shp(D / "서울_A004_A_횡단보도.zip"):
        r, p = s.record.as_dict(), s.shape.points
        if len(p) < 3 or r["FRM_CDE"] == "003": continue        # 003: 제거
        g = make_valid(Polygon(p[: (list(s.shape.parts) + [len(p)])[1]])); x = listed.pop(r["MGRNU"], None)
        out.append((g, dict(지점종류="횡단보도", 자료번호=r["MGRNU"], 횡단보도종류=KIND.get(r["A004_KND_C"], ""), 보행등={"유": "있음", "무": "없음"}.get(x and x[5], "미확인"),
                            위치정밀도="횡단보도 도형의 중심", 출처="서울 T-GIS A004_A", 기준일="미확인")))
    for k, r in listed.items():     # 도형 자료에 없는 횡단보도
        if r[7] and r[8]:
            out.append((Point(r[7], r[8]), dict(지점종류="횡단보도", 자료번호=k, 횡단보도종류=r[4], 보행등={"유": "있음", "무": "없음"}.get(r[5], "미확인"), 위치정밀도="점", 출처="서울 횡단보도 시설·위치정보", 기준일="2026-08-24")))
    tree, n = STRtree([g for g, _ in out]), {}
    for s in shp(D / "서울_A073_P_음향신호기_현황.zip"):
        if not s.shape.points: continue
        p = Point(s.shape.points[0]); i = int(tree.nearest(p))
        if out[i][0].distance(p) <= MATCH_M: n[i] = n.get(i, 0) + 1
    for i, (_, r) in enumerate(out):    # 자료의 종류 코드는 001(버튼식) 하나뿐이다
        r.update(음향신호기="있음" if i in n else "연결 안 됨", 음향신호기작동방식="버튼식" if i in n else "", 음향신호기대수=n.get(i, ""), 보행자작동신호기="미확인")
    return out


def daejeon():
    out = [(pt(r["위도"], r["경도"]), dict(지점종류="횡단보도", 자료번호="", 횡단보도종류="", 보행등="연결 안 됨", 음향신호기="미확인", 보행자작동신호기="미확인", 위치정밀도="점", 출처="대전광역시 횡단보도 위치현황", 기준일="2020-12-31"))
           for r in table(next((ROOT.parent / "soundRoad_demo_A/data/raw").glob("*횡단보도*")), "cp949") if r["위도"] and r["경도"]]
    tree = STRtree([g for g, _ in out])
    for r in table(D / "대전광역시_신호등_설치_현황_20210303.csv", "cp949"):
        if r["신호등 종류"] == "보행등" and r["위도"] and r["경도"]:
            p = pt(r["위도"], r["경도"]); i = int(tree.nearest(p))
            if out[i][0].distance(p) <= SIGNAL_M: out[i][1]["보행등"] = "있음"
    return out


def standard_signals(city, only_walk):
    out = []
    for r in table(D / "전국신호등표준데이터_앞5만건_2026-12-27.csv", "utf-8-sig"):
        if r["시군구명"] != city or not r["위도"] or only_walk and r["신호등구분"] != "2": continue
        out.append((pt(r["위도"], r["경도"]), dict(지점종류="보행등" if only_walk else "신호등", 자료번호=r["신호등관리번호"], 보행등="있음" if only_walk else "미확인", 음향신호기=YN.get(r["시각장애인용음향신호기유무"], "미확인"),
                    보행자작동신호기=YN.get(r["보행자작동신호기유무"], "미확인"), 위치정밀도="점" if only_walk else "주소 수준", 출처="전국신호등표준데이터", 기준일=r["데이터기준일자"])))
    return out


def asan():
    return standard_signals("아산시", True)     # 횡단보도 위치 자료가 없어 보행등 위치로 대신한다. 구분 2 는 신호가 녹색+적색뿐이라 보행등으로 본다


def tongyeong():
    out = [(pt(r["위도"], r["경도"]), dict(지점종류="횡단보도", 자료번호=r["횡단보도관리번호"], 보행등=YN.get(r["보행자신호등유무"].strip(), "미확인"), 음향신호기=YN.get(r["음향신호기설치여부"].strip(), "미확인"),
                보행자작동신호기=YN.get(r["보행자작동신호기유무"].strip(), "미확인"), 위치정밀도="주소 수준", 출처="전국횡단보도표준데이터", 기준일=r["데이터기준일자"]))
           for r in table(glob.glob(str(RAW / "점자블록-전국/전국표준/전국횡단보도*"))[0], "utf-8-sig") if r["시군구명"] == "통영시" and r["위도"]]
    return out + standard_signals("통영시", False)


def collect(zones):
    """{구역 id: [행]}. 행의 위도·경도는 WGS84."""
    src, res = {}, {}
    for zid, name, source, bb in zones:
        rows = src.setdefault(source, globals()[source]())
        zone = box(*blocks.W.transform(bb[1], bb[0]), *blocks.W.transform(bb[3], bb[2])); res[zid] = []
        for g, r in rows:
            c = g.centroid
            if zone.contains(c):
                lon, lat = blocks.W.transform(c.x, c.y, direction="INVERSE")
                res[zid].append({**dict.fromkeys(FIELDS, ""), **r, "구역": name, "위도": round(lat, 6), "경도": round(lon, 6)})
    with open(ROOT / "data/crosswalks.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, FIELDS); w.writeheader(); w.writerows(r for v in res.values() for r in v)
    return res
