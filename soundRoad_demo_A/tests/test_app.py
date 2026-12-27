import json
import random
import re
from pathlib import Path

import networkx as nx
import pytest
from fastapi.testclient import TestClient

from server import guidance, main, public_data, routing

ROOT = Path(__file__).resolve().parents[1]
EXPECTED = json.loads((ROOT / "reference/expected_routes.json").read_text(encoding="utf-8"))
client = TestClient(main.app)


def post(start, end):
    return client.post("/api/route", json={"start": dict(zip(("lon", "lat"), start)), "end": dict(zip(("lon", "lat"), end))})


def ends(case):
    return [(case[k]["lon"], case[k]["lat"]) for k in ("start", "end")]


@pytest.fixture(scope="module")
def random_routes():
    """구역 안의 임의 지점 쌍으로 만든 경로들."""
    rng, out = random.Random(7), []
    x0, y0, x1, y1 = routing.AREA
    while len(out) < 80:
        r = post(*[routing._to_wgs(rng.uniform(x0, x1), rng.uniform(y0, y1)) for _ in range(2)])
        assert r.status_code in (200, 400, 404), r.text
        if r.status_code == 200:
            out.append(r.json())
    return out


@pytest.mark.parametrize("case", EXPECTED, ids=[c["name"][0] for c in EXPECTED])
@pytest.mark.parametrize("key", ["shortest", "tactile"])
def test_examples_match_reference(case, key):
    got, want = post(*ends(case)).json()[key], case[key]
    assert got["nodes"] == want["nodes"]
    assert got["length_m"] == pytest.approx(want["length_m"], abs=1)
    assert got["coverage"] == pytest.approx(want["coverage"], abs=0.01)
    assert got["road_m"] == pytest.approx(want["road_m"], abs=1)
    assert got["crossing_count"] == len(got["crossings"]) == want["crossings"]


def test_layers_and_examples():
    d = client.get("/api/layers").json()
    assert (len(d["blocks"]["features"]), len(d["network"]["features"]), len(d["basemap"]["features"])) == (83, 723, 160)
    assert [(e["start"]["lon"], e["end"]["lat"]) for e in d["examples"]] == \
           [(c["start"]["lon"], c["end"]["lat"]) for c in EXPECTED]


def test_outside_area():
    r = post((127.3845, 36.3504), ends(EXPECTED[0])[1])
    assert r.status_code == 400 and r.json()["code"] == "outside_area" and "구역" in r.json()["message"]


def test_same_point():
    p = ends(EXPECTED[0])[0]
    assert post(p, p).json()["code"] == "same_point"


def test_same_point_between_nodes():
    a, b = ends(EXPECTED[0])[1], (127.3507, 36.33999)
    assert post(b, b).json()["code"] == "same_point"
    assert post(a, b).status_code == 200


def test_not_connected(monkeypatch):
    """A구역 안에서 닿는 보도는 모두 이어져 있어, 보행망을 일부러 끊어 확인한다."""
    n = routing.Network.load()
    start, end = EXPECTED[0]["start"]["node"], EXPECTED[0]["end"]["node"]
    n.graph.remove_edges_from(nx.minimum_edge_cut(n.graph, start, end))
    monkeypatch.setattr(main, "network", n)
    r = post(*ends(EXPECTED[0]))
    assert r.status_code == 404 and r.json()["code"] == "not_connected"


def test_no_sidewalk_within_30m():
    r = post((127.3486973, 36.3410602), ends(EXPECTED[0])[0])
    assert r.status_code == 404 and r.json()["code"] == "no_sidewalk" and "30미터" in r.json()["message"]


@pytest.mark.parametrize("body", [b"{}", b'{"start":{"lon":"x","lat":1},"end":{"lon":1,"lat":1}}',
                                  b'{"start":{"lon":NaN,"lat":36},"end":{"lon":127,"lat":36}}',
                                  b'{"start":{"lon":999,"lat":36},"end":{"lon":127,"lat":36}}'])
def test_bad_coordinates(body):
    r = client.post("/api/route", content=body, headers={"content-type": "application/json"})
    assert r.status_code == 422 and "좌표" in r.json()["message"]


def test_route_properties(random_routes):
    for r in random_routes:
        s, t = r["shortest"], r["tactile"]
        assert t["length_m"] <= s["length_m"] * routing.MAX_DETOUR + 0.1
        for x in (s, t):
            assert len(x["cumulative_m"]) == len(x["geometry"]["coordinates"])
            uncovered = sum(g["length_m"] for g in x["gaps"])
            assert uncovered == pytest.approx(x["length_m"] - x["covered_m"], abs=3)


def all_texts(routes):
    return [e["text"] for r in routes for k in ("shortest", "tactile") for e in r[k]["guidance"]]


def test_guidance_has_no_forbidden_words(random_routes):
    routes = random_routes + [post(*ends(c)).json() for c in EXPECTED]
    for text in all_texts(routes):
        guidance.check_text(text)


@pytest.mark.parametrize("bad", ["지금 건너세요", "안전합니다", "지금 초록불입니다", "점자블록이 없습니다", "건너도 됩니다"])
def test_forbidden_words_are_caught(bad):
    with pytest.raises(ValueError):
        guidance.check_text(bad)


def test_web_files_have_no_forbidden_words():
    for name in ("index.html", "app.js", "speech.js", "commands.js", "walk.js"):
        guidance.check_text((ROOT / "web" / name).read_text(encoding="utf-8"))


def test_guidance_covers_route(random_routes):
    for r in random_routes + [post(*ends(c)).json() for c in EXPECTED]:
        for k in ("shortest", "tactile"):
            route, g = r[k], r[k]["guidance"]
            by = lambda t: [e for e in g if e["type"] == t]
            assert g[0]["type"] == "summary" and g[-1]["type"] == "arrive"
            assert len(by("crossing")) == len(route["crossings"]) and len(by("road")) == len(route["roads"])
            assert all(e["trigger_m"] == pytest.approx(max(0, e["target_m"] - 10), abs=0.11) for e in by("crossing") + by("road"))
            assert all("확인되지 않았습니다" in e["text"] and "직접 확인" in e["text"] for e in by("crossing"))
            assert all("차도와 섞인 구간입니다" in e["text"] and e["priority"] == 1 for e in by("road"))
            assert all(e["trigger_m"] <= e["target_m"] <= route["length_m"] + 0.1 for e in g)


def test_summary_wording():
    g = post(*ends(EXPECTED[0])).json()["tactile"]["guidance"]
    assert g[0]["text"] == "출발 전 안내입니다. 전체 132미터이고, 점자블록 자료가 있는 구간은 82퍼센트입니다. 횡단보도는 2곳입니다."


def test_example_3_unmarked_road_is_a_hazard():
    r = post(*ends(EXPECTED[2])).json()["tactile"]
    assert r["roads"][0]["unmarked_roads"] == ["원신흥로"]
    text = next(e["text"] for e in r["guidance"] if e["type"] == "road")
    assert "횡단보도 자료가 없습니다" in text and "에 횡단보도가 있습니다" not in text


def test_button_slot_is_empty_until_data_exists():
    assert guidance.acoustic_text({"acoustic_signal": None}) == guidance.ACOUSTIC_UNKNOWN
    assert "기둥 오른쪽" in guidance.acoustic_text({"acoustic_signal": {"button": True, "location": "기둥 오른쪽"}})


def test_public_data_counts():
    assert len(public_data.read_crosswalks(routing.AREA)) == 1
    assert public_data.read_occupancy_points(routing.AREA) == []
    assert public_data.read_occupancy_areas(routing.AREA) == []
    assert len(public_data.read_occupancy_points((0, 0, 1e6, 1e6))) == 5111


def test_server_does_not_import_reference():
    for f in (ROOT / "server").glob("*.py"):
        assert not re.search(r"^\s*(from|import)\s+\S*reference", f.read_text(encoding="utf-8"), re.M)
