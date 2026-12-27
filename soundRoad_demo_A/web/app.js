import { speech, canListen, listen } from "./speech.js";
import { parseCommand } from "./commands.js";
import { Walk } from "./walk.js";

const $ = (id) => document.getElementById(id);
const L = window.L;
const latlng = ([lon, lat]) => [lat, lon];
const line = (g) => g.coordinates.map(latlng);
const ORDINAL = ["첫 번째", "두 번째", "세 번째"];
const DISCLAIMER = "연구용 데모이며 실제 보행에 사용하지 마세요.";

let layers, routes = null, routeName = "", pending = null, misses = 0, requestNo = 0;
const picked = { start: null, end: null };

/* ---------- 말하기 ---------- */
function show(text) {
  // 같은 문장을 다시 넣어도 화면 낭독기가 읽도록 비웠다가 채운다
  $("live").textContent = "";
  setTimeout(() => { $("live").textContent = text; }, 40);
}
const announce = (text) => walk.aside(text);

/* ---------- 지도 ---------- */
const map = L.map("map", { zoomControl: false, maxZoom: 20 }).setView([36.3403, 127.3499], 18);
L.control.zoom({ position: "bottomright", zoomInTitle: "확대", zoomOutTitle: "축소" }).addTo(map);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>')
  .addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>')
  .addAttribution("대전광역시 공공데이터");
for (const [name, z] of [["base", 250], ["net", 380], ["blocks", 400], ["routes", 420]]) map.createPane(name).style.zIndex = z;
const routeLayer = L.layerGroup().addTo(map), pickLayer = L.layerGroup().addTo(map);
let networkLayer, marker = null;

const pin = (point, cls, text) => L.marker(latlng(point), {
  icon: L.divIcon({ className: "pin", iconSize: [0, 0], html: `<span class="tag ${cls}">${text}</span>` }), interactive: false, keyboard: false });

const BASE_STYLE = {
  building: { fillColor: "#dcd6d0", color: "#b9b0a8", weight: 1, fillOpacity: 1 },
  highway: { color: "#c4c8cc", weight: 5 },
  waterway: { color: "#a9c9dc", weight: 4 }, natural: { color: "#a9c9dc", weight: 1, fillOpacity: .5 },
  landuse: { color: "#d5d8d2", weight: 1, fillOpacity: .5 }, leisure: { color: "#c5dcc0", weight: 1, fillOpacity: .5 },
};
const FOOT = ["footway", "path", "pedestrian", "steps", "cycleway"];

function setupBase() {
  const order = ["landuse", "leisure", "natural", "waterway", "highway", "building"];
  const features = [...layers.basemap.features].sort((a, b) => order.indexOf(a.properties.layer) - order.indexOf(b.properties.layer));
  const offline = L.geoJSON({ type: "FeatureCollection", features }, {
    pane: "base", interactive: false,
    style: ({ properties: p }) => (p.layer === "highway" && FOOT.includes(p.value)
      ? { color: "#a89a90", weight: 1.5, dashArray: "3 4" } : BASE_STYLE[p.layer]),
  });
  const useOffline = () => {
    if (map.hasLayer(offline)) return;
    offline.addTo(map);
    $("tiles").textContent = "온라인 지도를 받지 못해 저장된 배경 도형을 표시합니다.";
  };
  let loaded = false;
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxNativeZoom: 19, maxZoom: 20 })
    .on("tileload", () => { loaded = true; offline.remove(); $("tiles").textContent = ""; })
    .on("tileerror", () => { if (!loaded) useOffline(); })
    .addTo(map);
  setTimeout(() => { if (!loaded) useOffline(); }, 5000);
}

function drawLayers() {
  L.geoJSON(layers.blocks, { pane: "blocks", interactive: false, style: { color: "#0b57d0", weight: 2.5, fillColor: "#0b57d0", fillOpacity: .9 } }).addTo(map);
  networkLayer = L.geoJSON(layers.network, { pane: "net", interactive: false,
    style: ({ properties: p }) => ({ color: "#6b4fa0", weight: 2, dashArray: { sidewalk: null, crossing: "2 5", road: "8 5" }[p.kind] }) });
  L.polygon(layers.area.map(latlng), { pane: "net", fill: false, color: "#15202b", weight: 1.5, dashArray: "2 6", interactive: false }).addTo(map);
}

const which = () => document.querySelector("input[name=which]:checked").value;

function drawRoutes() {
  routeLayer.clearLayers();
  const opt = { pane: "routes", interactive: false };
  const { tactile, shortest } = routes, chosen = routes[which()];
  L.polyline(line(tactile.geometry), { ...opt, color: "#fff", weight: 13 }).addTo(routeLayer);
  L.polyline(line(tactile.geometry), { ...opt, color: "#0a7a3b", weight: 9 }).addTo(routeLayer);
  L.polyline(line(shortest.geometry), { ...opt, color: "#fff", weight: 7, dashArray: "10 7", lineCap: "butt" }).addTo(routeLayer);
  L.polyline(line(shortest.geometry), { ...opt, color: "#4a4f55", weight: 4, dashArray: "10 7", lineCap: "butt" }).addTo(routeLayer);
  for (const r of chosen.roads) {
    L.polyline(line(r.geometry), { ...opt, color: "#b3261e", weight: 9, dashArray: "1 13" }).addTo(routeLayer);
    pin(pointAt(chosen, (r.start_m + r.end_m) / 2), "road", "차도").addTo(routeLayer);
  }
  chosen.crossings.forEach((c, i) => pin(pointAt(chosen, (c.start_m + c.end_m) / 2), "cross", `횡${i + 1}`).addTo(routeLayer));
  const ends = chosen.geometry.coordinates;
  pin(ends[0], "end", "출발").addTo(routeLayer);
  pin(ends.at(-1), "end", "도착").addTo(routeLayer);
  marker = pin(ends[0], "me", "").setZIndexOffset(1000).addTo(routeLayer);
}

function pointAt(route, m) {
  const cum = route.cumulative_m, pts = route.geometry.coordinates;
  let i = cum.findIndex((c) => c >= m);
  if (i < 0) i = cum.length - 1;
  if (i === 0) return pts[0];
  const t = (m - cum[i - 1]) / (cum[i] - cum[i - 1]);
  return [0, 1].map((k) => pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * t);
}

/* ---------- 모의 보행 ---------- */
const walk = new Walk({
  onMove(at, total) {
    $("progress").value = (at / total) * 100;
    if (!marker) return;
    const p = latlng(pointAt(walk.route, at));
    marker.setLatLng(p);
    if (walk.state === "walking" && !map.getBounds().pad(-0.15).contains(p)) map.panTo(p, { animate: false });
  },
  onSay(text, event) {
    show(text);
    if (!event) return;
    for (const li of $("script").children) {
      if (Number(li.dataset.id) === event.id) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    }
  },
  onState(state) {
    const active = state === "walking" || state === "paused";
    // 초점이 놓인 버튼을 끄면 키보드 사용자가 자리를 잃는다
    if (!active && document.activeElement === $("pause")) $("start").focus();
    $("start").disabled = false;
    $("start").textContent = { paused: "계속 걷기", done: "처음부터 다시 걷기", walking: "걷는 중" }[state] || "모의 보행 출발";
    $("pause").disabled = !active;
    $("pause").textContent = state === "paused" ? "계속" : "일시정지";
    $("again").disabled = $("left").disabled = false;
  },
});

const actions = {
  start() {
    if (!routes) return announce("먼저 경로를 골라 주세요.");
    if (walk.state === "walking") return announce("이미 모의 보행 중입니다.");
    walk.interrupt(); walk.held = false; walk.start();
  },
  pause() {
    if (walk.pause()) return announce("모의 보행을 멈췄습니다.");
    announce("지금은 모의 보행 중이 아닙니다.");
  },
  again() {
    if (!routes) return announce("다시 들려드릴 안내가 없습니다. 먼저 경로를 골라 주세요.");
    // 읽던 문장이면 줄에서 빼고 여기서 한 번만 읽는다
    const event = walk.last || walk.route.guidance[0];
    walk.interrupt();
    if (walk.queue[0] === event && walk.state === "walking") { walk.held = false; return; }
    announce(event.text);
  },
  left() {
    if (!routes) return announce("먼저 경로를 골라 주세요.");
    announce(`남은 거리는 약 ${Math.round(walk.remaining())}미터입니다.`);
  },
};

/* ---------- 경로 ---------- */
async function loadRoute(start, end, name) {
  const no = ++requestNo;
  let data;
  try {
    const res = await fetch("/api/route", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ start, end }) });
    data = await res.json();
    if (no !== requestNo) return;
    if (!res.ok) return announce(data.message);
  } catch {
    return announce("서버에 연결하지 못했습니다. 서버가 실행 중인지 확인해 주세요.");
  }
  routes = data; routeName = name;
  pickLayer.clearLayers();
  marker = null;
  render();
  const { tactile: t, shortest: s } = routes;
  const extra = t.crossing_count - s.crossing_count;
  announce(`${name} 경로를 불러왔습니다. 점자블록 우선 경로는 ${Math.round(t.length_m)}미터, 최단 경로는 ${Math.round(s.length_m)}미터입니다.`
    + (extra > 0 ? ` 점자블록 우선 경로가 횡단보도를 ${extra}곳 더 지납니다.` : "") + " 출발이라고 하거나 출발 버튼을 누르면 시작합니다.");
}

function selectExample(id) {
  const e = layers.examples[id - 1];
  for (const b of $("examples").children) b.setAttribute("aria-pressed", String(Number(b.dataset.id) === id));
  picked.start = picked.end = null;
  $("picked").textContent = "출발지와 도착지를 아직 고르지 않았습니다.";
  return loadRoute(e.start, e.end, `${ORDINAL[id - 1]}, ${e.name}`);
}

function render() {
  const { tactile: t, shortest: s } = routes, m = (v) => `${Math.round(v)}m`;
  $("result").hidden = $("detail").hidden = false;
  $("route-name").textContent = routeName;
  $("compare").replaceChildren(...[
    ["거리", m(t.length_m), m(s.length_m)],
    ["점자블록 자료 비율", `${Math.round(t.coverage * 100)}%`, `${Math.round(s.coverage * 100)}%`],
    ["횡단보도", `${t.crossing_count}곳`, `${s.crossing_count}곳`],
    ["차도와 섞인 길", m(t.road_m), m(s.road_m)],
  ].map((cells) => {
    const tr = document.createElement("tr");
    cells.forEach((c, i) => {
      const el = document.createElement(i ? "td" : "th");
      if (!i) el.scope = "row";
      el.textContent = c; tr.append(el);
    });
    return tr;
  }));
  const notes = [], extra = t.crossing_count - s.crossing_count, longer = t.length_m - s.length_m;
  if (t.weight === 0) notes.push("우회 한도(최단 거리의 1.3배) 안에서 점자블록을 더 따라가는 길이 없어 두 경로가 같습니다.");
  else if (longer >= 0.5) notes.push(`점자블록 우선 경로가 ${m(longer)} 더 깁니다.`);
  if (extra > 0) notes.push(`점자블록 우선 경로는 횡단보도를 ${extra}곳 더 지납니다.`);
  for (const [label, r] of [["점자블록 우선 경로", t], ["최단 경로", s]]) {
    const names = [...new Set(r.roads.flatMap((x) => x.unmarked_roads))];
    if (names.length) notes.push(`${label}는 차도와 섞인 구간에서 ${names.join(", ")}와 만나지만, 그곳의 횡단보도 자료가 없습니다.`);
  }
  $("notes").replaceChildren(...notes.map(item));
  showChosen();
  map.fitBounds(L.latLngBounds([...line(t.geometry), ...line(s.geometry)]).pad(0.08), {
    // 넓은 화면에서는 오른쪽 위 범례가 경로를 가리지 않게 비켜 놓는다
    animate: false, paddingBottomRight: [matchMedia("(max-width: 56rem)").matches ? 0 : 270, 0] });
}

const item = (text) => Object.assign(document.createElement("li"), { textContent: text });

function showChosen() {
  const r = routes[which()];
  marker = null;
  walk.load(r);
  drawRoutes();
  $("script").replaceChildren(...r.guidance.map((g) => {
    const li = item(`${Math.round(g.trigger_m)}m 지점: ${g.text}`);
    li.dataset.id = g.id;
    return li;
  }));
  $("facts").replaceChildren(
    ...r.gaps.map((g) => item(`${Math.round(g.start_m)}~${Math.round(g.end_m)}m: 점자블록 자료가 없는 구간`)),
    ...r.crossings.map((c, i) => item(`횡단보도 ${i + 1}: ${Math.round(c.start_m)}m 지점, 길이 ${Math.round(c.length_m)}m. `
      + (c.traffic_signals ? "신호등이 있는 것으로 등록됨. " : "신호등 정보 미확인. ") + "음향신호기 정보 미확인.")),
    ...r.roads.map((x) => item(`${Math.round(x.start_m)}~${Math.round(x.end_m)}m: 차도와 섞인 구간`)));
}

function pick(kind, { lat, lng }) {
  if (kind === "start") picked.end = null;
  picked[kind] = { lon: lng, lat };
  for (const b of $("examples").children) b.setAttribute("aria-pressed", "false");
  if (picked.start && picked.end) {
    $("picked").textContent = "출발지와 도착지를 골랐습니다. 지도를 다시 누르면 새 출발지가 됩니다.";
    const { start, end } = picked;
    picked.start = picked.end = null;
    return loadRoute(start, end, "직접 고른 지점");
  }
  pickLayer.clearLayers();
  pin([lng, lat], "end", kind === "start" ? "출발" : "도착").addTo(pickLayer);
  const text = kind === "start" ? "출발지를 골랐습니다. 도착지를 골라 주세요." : "도착지를 골랐습니다. 출발지를 골라 주세요.";
  $("picked").textContent = text;
  announce(text);
}

/* ---------- 명령 ---------- */
function ask(id) {
  pending = id;
  $("confirm").hidden = false;
  return announce(`${ORDINAL[id - 1]} 경로, ${layers.examples[id - 1].name}입니다. 맞으면 네, 아니면 아니요라고 해 주세요.`);
}

function answer(ok) {
  const id = pending;
  pending = null; misses = 0;
  const focused = $("confirm").contains(document.activeElement);
  $("confirm").hidden = true;
  if (focused) $(ok ? "start" : "mic").focus();
  return ok ? selectExample(id) : announce("취소했습니다. 경로를 다시 골라 주세요.");
}

// 알아들었으면 true. 확인 질문처럼 이어서 들어야 하면 "more"
async function run(text) {
  const c = parseCommand(text, pending !== null);
  if (!c) return false;
  misses = 0;
  if (c.type === "yes" || c.type === "no") { answer(c.type === "yes"); return true; }
  if (c.type === "route") return (await ask(c.id)) ? "more" : true;
  if (pending !== null) { pending = null; $("confirm").hidden = true; }
  actions[c.type]();
  return true;
}

function fallback(reason) {
  misses = 0;
  const target = pending !== null ? $("yes") : $("examples").firstElementChild;
  target.focus();
  announce(`${reason} 화면의 큰 버튼을 눌러 주세요.`);
}

let listening = false;
async function voiceCommand() {
  if (listening) return;
  listening = true;
  $("mic").setAttribute("aria-pressed", "true");
  try {
    for (;;) {
      walk.interrupt(); walk.held = true; // 앱 소리를 스스로 알아듣지 않게 멈추고 듣는다
      $("mic").textContent = "듣고 있습니다. 말씀해 주세요";
      const text = await listen();
      $("mic").textContent = "음성으로 명령하기";
      const result = text ? await run(text) : false;
      if (result === true) break;
      if (result === "more") continue;
      if (++misses >= 2) { fallback("음성을 두 번 알아듣지 못했습니다."); break; }
      if (!(await announce("잘 알아듣지 못했습니다. 다시 말씀해 주세요."))) break;
    }
  } catch (e) {
    fallback(e.message === "not-allowed" ? "마이크를 쓸 수 없습니다. 브라우저의 마이크 권한을 확인해 주세요." : "음성 인식을 쓸 수 없습니다.");
  }
  listening = false;
  $("mic").textContent = "음성으로 명령하기";
  $("mic").setAttribute("aria-pressed", "false");
}

/* ---------- 연결 ---------- */
$("start").onclick = actions.start;
$("pause").onclick = () => (walk.state === "paused" ? actions.start() : actions.pause());
$("again").onclick = actions.again;
$("left").onclick = actions.left;
$("yes").onclick = () => answer(true);
$("no").onclick = () => answer(false);
$("speed").onchange = (e) => { walk.speed = Number(e.target.value); };
$("rate").onchange = (e) => { speech.rate = Number(e.target.value); };
$("voice").onchange = (e) => {
  speech.enabled = e.target.checked;
  if (!e.target.checked && walk.current) walk.interrupt(); // 읽던 문장은 글자로 다시 보여 준다
  else if (!e.target.checked) { speech.cancel(); walk.held = false; }
};
$("show-network").onchange = (e) => (e.target.checked ? networkLayer.addTo(map) : networkLayer.remove());
document.querySelectorAll("input[name=which]").forEach((r) => { r.onchange = showChosen; });
map.on("click", (e) => pick(picked.start ? "end" : "start", e.latlng));
$("center-start").onclick = () => pick("start", map.getCenter());
$("center-end").onclick = () => pick("end", map.getCenter());
$("typed").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("command").value.trim();
  if (!text) return;
  $("command").value = "";
  if (!(await run(text))) announce("모르는 명령입니다. 첫 번째 경로, 출발, 멈춰, 다시 들려줘, 남은 거리처럼 적어 주세요.");
};
if (canListen) $("mic").onclick = voiceCommand;
else {
  $("mic").disabled = true;
  $("mic-hint").textContent = "이 브라우저는 음성 인식을 지원하지 않습니다. 버튼이나 글자로 명령해 주세요.";
}

let warned = false;
$("intro").addEventListener("close", async () => {
  $("examples-title").focus();
  // 첫 화면에서 자동 음성이 막혔으면 첫 버튼을 누른 지금 읽는다
  if (!warned) await announce(DISCLAIMER);
});

async function init() {
  $("intro").showModal();
  speech.say(DISCLAIMER).then((ok) => { warned = ok && !speech.blocked && speech.enabled && "speechSynthesis" in window; });
  try {
    layers = await (await fetch("/api/layers")).json();
  } catch {
    show("서버에 연결하지 못했습니다. 서버가 실행 중인지 확인해 주세요.");
    return;
  }
  setupBase();
  drawLayers();
  $("examples").replaceChildren(...layers.examples.map((e) => {
    const b = document.createElement("button");
    b.textContent = `${e.id}. ${e.name}`;
    b.dataset.id = e.id;
    b.setAttribute("aria-pressed", "false");
    b.onclick = () => { pending = null; $("confirm").hidden = true; selectExample(e.id); };
    return b;
  }));
}
new ResizeObserver(([e]) => {
  document.documentElement.style.setProperty("--now", `${e.target.offsetHeight}px`);
  map.invalidateSize({ animate: false });
}).observe($("now"));
$("intro-ok").onclick = () => $("intro").close();
init();
