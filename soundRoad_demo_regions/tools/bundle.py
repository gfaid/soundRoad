"""data 와 web 을 합쳐 서버 없이 열리는 index.html 을 만든다."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]; V = ROOT.parent / "soundRoad_demo_A/web/vendor/leaflet"
rd = lambda p: p.read_text(encoding="utf-8")
zones, ev = json.loads(rd(ROOT / "data/regions.json")), json.loads(rd(ROOT / "data/evaluation.json"))
for z, e in zip(zones, ev["zones"]):
    z["examples"] = e.pop("examples")
js = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
h = rd(ROOT / "web/template.html")
for k, v in {"/*LEAFLET_CSS*/": rd(V / "leaflet.css"), "/*STYLE*/": rd(ROOT / "web/style.css"), "/*LEAFLET_JS*/": rd(V / "leaflet.js").replace("//# sourceMappingURL=leaflet.js.map", ""),
             "/*ZONES*/": js(zones), "/*EVAL*/": js(ev), "/*ROUTE*/": rd(ROOT / "web/route.js"), "/*APP*/": rd(ROOT / "web/app.js")}.items():
    assert h.count(k) == 1, k; h = h.replace(k, v)
(ROOT / "index.html").write_text(h, encoding="utf-8"); print("index.html", len(h.encode()) // 1024, "KB")
