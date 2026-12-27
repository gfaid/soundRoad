"""soundRoad A구역 데모 서버. 실행: uvicorn server.main:app --reload"""
import mimetypes
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import guidance, routing

# 일부 Windows에서는 .js 가 text/plain 으로 등록되어 모듈이 실행되지 않는다
mimetypes.add_type("text/javascript", ".js")

WEB = Path(__file__).resolve().parents[1] / "web"
EXAMPLES = [("동쪽 블록 남북 이동", "13342532436", "13503202963"),
            ("원신흥로 건너 서쪽으로", "11944557824", "12250973286"),
            ("북동쪽에서 남서쪽 (차도와 섞인 구간 포함)", "12250973302", "12250973322")]

app = FastAPI(title="soundRoad A구역 데모")
network = routing.Network.load()


class Coordinate(BaseModel):
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)


class RouteRequest(BaseModel):
    start: Coordinate
    end: Coordinate


def error(status, code, message):
    return JSONResponse({"code": code, "message": message}, status_code=status)


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    return error(422, "invalid_coordinates", "좌표 형식이 잘못되었습니다. 출발과 도착의 경도와 위도를 숫자로 보내 주세요.")


@app.exception_handler(routing.RouteError)
async def route_failed(request, exc):
    return error(exc.status, exc.code, exc.message)


def _area():
    x0, y0, x1, y1 = routing.AREA
    return [routing._lonlat(p) for p in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]


def _load_layers():
    coord = {}
    walk = routing._read("walk_network_a.geojson")
    for f in walk["features"]:
        p, (a, b) = f["properties"], f["geometry"]["coordinates"]
        coord[p["from"]], coord[p["to"]] = a, b
    point = lambda n: {"lon": coord[n][0], "lat": coord[n][1]}
    return {"blocks": routing._read("blocks_a.geojson"), "network": walk, "basemap": routing._read("basemap_a.geojson"),
            "area": _area(), "disclaimer": guidance.DISCLAIMER,
            "examples": [{"id": i, "name": n, "start": point(s), "end": point(t)}
                         for i, (n, s, t) in enumerate(EXAMPLES, 1)]}


layers = _load_layers()


@app.get("/api/layers")
def get_layers():
    return layers


@app.post("/api/route")
def post_route(req: RouteRequest):
    shortest, tactile, snap = network.plan((req.start.lon, req.start.lat), (req.end.lon, req.end.lat))
    out = {"snap": snap}
    for key, r in (("shortest", shortest), ("tactile", tactile)):
        public = {k: v for k, v in r.items() if k != "points_m"}
        out[key] = {**public, "guidance": guidance.build(r, snap)}
    return out


app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
