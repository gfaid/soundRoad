"""data 와 web 을 합쳐 서버 없이 열리는 index.html 을 만든다. 예시는 확인용 이동 중 점자블록 비율이 많이 오르는 3개다."""
import json, random
from pathlib import Path
import train as T

ROOT = Path(__file__).resolve().parents[1]; V = ROOT.parent / "soundRoad_demo_A/web/vendor/leaflet"
rd = lambda p: p.read_text(encoding="utf-8")
zones, rep = json.loads(rd(ROOT / "data/regions.json")), json.loads(rd(ROOT / "data/training.json")); rng = random.Random(T.SEED)
w = tuple(rep["weights"][k] for k in ("gap", "road", "cross"))
for z in zones:
    f = T.features(z); tr = T.trips(z, f, rng)[int(T.PER_ZONE * .7):]
    b, r = T.run(z, f, tr, (0, 0, 0)), T.run(z, f, tr, w); z.pop("_idx")
    gain = (b[:, 1] / b[:, 0] - r[:, 1] / r[:, 0]) * (r[:, 0] <= b[:, 0] * T.MAX_DETOUR)
    z["examples"] = [tr[i] for i in gain.argsort()[::-1][:3]]
js = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
h = rd(ROOT / "web/template.html")
for k, v in {"/*LEAFLET_CSS*/": rd(V / "leaflet.css"), "/*STYLE*/": rd(ROOT / "web/style.css"), "/*LEAFLET_JS*/": rd(V / "leaflet.js").replace("//# sourceMappingURL=leaflet.js.map", ""),
             "/*ZONES*/": js(zones), "/*TRAIN*/": js(rep), "/*APP*/": rd(ROOT / "web/app.js")}.items():
    assert h.count(k) == 1, k; h = h.replace(k, v)
(ROOT / "index.html").write_text(h, encoding="utf-8"); print("index.html", len(h.encode()) // 1024, "KB")
