const $ = id => document.getElementById(id), opt = {...DEFAULTS};
const FIELDS = {tactMin: [0, 100], tactMax: [0, 100], crossMin: [0, 20], crossMax: [0, 20], penalty: [0, 2000], detour: [1, 5], mixPen: [0, 10], noWalk: [0, 5000], sideW: [0, 1]};
const NOTE = {
  shape: "점자블록 도형으로 위치를 정했습니다.",
  point: "점자블록 자료가 점으로만 있어 길이를 알 수 없습니다. 점마다 앞뒤 3m만 자료가 있는 구간으로 계산했습니다.",
  estimate: "추정 위치입니다. 점자블록이 있다고 등록된 보도 칸의 범위로 계산해, 실제보다 넓게 표시될 수 있습니다."};
const AUDIO = ["30m 안에서 등록된 음향신호기를 찾지 못했습니다", "30m 안에 음향신호기가 등록되어 있습니다", "음향신호기 자료가 없습니다"];
const WALK = {
  daejeon: "횡단보도 위치(2020년)만 있고 음향신호기 자료는 없습니다.",
  asan: "횡단보도 위치 자료가 없어 보행등 위치를 표시합니다. 음향신호기 유무는 있으나 작동 방식은 알 수 없습니다.",
  tongyeong: "위치가 주소 수준이라 실제 횡단보도와 수십 m 어긋날 수 있습니다. 음향신호기 유무는 신호등 자료에만 있습니다.",
  seoul: "음향신호기는 모두 버튼식으로 등록되어 있습니다. 가장 가까운 횡단보도(10m 안)에 연결했습니다."};
const XW = ["#fff", "#0f766e", "#9aa5ad"];
const map = L.map("map", {preferCanvas: true, maxZoom: 19});
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 19, opacity: .55, attribution: "© OpenStreetMap contributors"}).addTo(map);
const base = L.layerGroup().addTo(map), tact = L.layerGroup().addTo(map), walk = L.layerGroup().addTo(map), draw = L.layerGroup().addTo(map);
let Z, start, end;

const at = n => [Z.nodes[n][1], Z.nodes[n][0]];
function nearest(ll) {
  let b = -1, m = Infinity; Z.nodes.forEach((p, i) => { const d = Math.hypot((p[0] - ll.lng) * Z.sx, (p[1] - ll.lat) * Z.sy); if (d < m) { m = d; b = i; } });
  return m <= 40 ? b : -1;
}
/** 횡단하는 곳의 설명. 음향신호기는 등록 자료일 뿐, 지금 작동하는지는 알 수 없다 */
function spot(n, known, side) {
  const q = nearby(Z, n);
  return (known ? (Z.real ? "횡단보도(서울시 자료로 확인)" : "횡단보도") + (side ? ", 골목 어귀" : "") : "큰 도로를 가로지르는 곳(추정)") + "<br>" + (q.audio == null ? "30m 안에 횡단보도·신호등 자료가 없습니다" : AUDIO[q.audio] + (q.how ? ` (${q.how})` : "")) + (q.button ? "<br>보행 신호 요청 버튼이 등록되어 있습니다" : "");
}
function heard(r) {
  const q = r.points.map(p => nearby(Z, p[0]).audio), known = q.filter(a => a === 0 || a === 1).length;
  return known ? `${q.filter(a => a === 1).length}/${q.length}곳` : q.length ? "자료 없음" : "0곳";
}
/** 경로를 자료가 있는 조각과 없는 조각으로 나눈다 */
function pieces(r) {
  const out = [[], []];
  for (const {e} of r.steps) {
    const p = at(e.a), q = at(e.b), f = x => { const u = Math.min(1, x / e.len); return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]; };
    let x = 0; for (let j = 0; j < e.iv.length; j += 2) { if (e.iv[j] > x) out[1].push([f(x), f(e.iv[j])]); out[0].push([f(e.iv[j]), f(e.iv[j + 1])]); x = e.iv[j + 1]; }
    if (x < e.len - .05) out[1].push([f(x), q]);
  }
  return out;
}
function pin(n, label, color) { L.circleMarker(at(n), {radius: 9, color: "#fff", weight: 3, fillColor: color, fillOpacity: 1}).bindTooltip(label, {permanent: true, direction: "top", offset: [0, -8]}).addTo(draw); }
function show(fit) {
  draw.clearLayers(); $("result").replaceChildren();
  if (start != null && end != null) {
    if (start === end) { $("status").textContent = "출발지와 도착지가 같습니다. 다른 도착지를 골라 주세요."; end = null; return show(); }
    const r = plan(Z, start, end, opt);
    if (!r) { $("status").textContent = "두 지점을 잇는 길이 자료에 없습니다."; return; }
    const S = [at(start), ...r.shortest.steps.map(s => at(s.to))], T = [at(start), ...r.tactile.steps.map(s => at(s.to))];
    L.polyline(T, {color: "#fff", weight: 11, opacity: .9}).addTo(draw);
    L.polyline(S, {color: "#1d4ed8", weight: 4}).addTo(draw);
    const [yes, no] = pieces(r.tactile);
    L.polyline(yes, {color: "#c2410c", weight: 7, lineCap: "butt"}).addTo(draw); L.polyline(no, {color: "#c2410c", weight: 4, dashArray: "7 6", lineCap: "butt"}).addTo(draw);
    if (fit) map.fitBounds(L.latLngBounds([...S, ...T]).pad(.15), {animate: false});
    const m = v => Math.round(v).toLocaleString("ko") + "m", pc = x => Math.round(100 * x.cov / x.len) + "%";
    const rows = [["전체 길이", x => m(x.len)], ["점자블록 자료가 있는 비율", pc], ["점자블록 자료가 없는 거리", x => m(x.len - x.cov)], ["보도 없는 길(차도와 섞임)", x => m(x.mixed)], ["그중 보행자우선도로", x => m(x.prio)], ["큰 도로변(보도 도형 없음)", x => m(x.road)], [Z.real ? "횡단 (실제 횡단보도)" : "횡단 (지도에 표시됨)", x => x.mapped + "곳"], ["그중 골목 어귀", x => x.side + "곳"], ["횡단 (큰 도로, 추정)", x => x.guessed + "곳"], ["음향신호기가 등록된 횡단(30m 안)", x => heard(x)]].filter(x => !Z.real || !/추정|큰 도로변/.test(x[0]));
    $("result").innerHTML = "<table><thead><tr><th scope=col>비교</th><th scope=col>최단</th><th scope=col>점자블록 우선</th></tr></thead><tbody>" + rows.map(([n, f]) => `<tr><td>${n}</td><td>${f(r.shortest)}</td><td>${f(r.tactile)}</td></tr>`).join("") + "</tbody></table>";
    const old = r.before.tactile;
    if (old.plain - r.tactile.plain >= 1) $("result").insertAdjacentHTML("beforeend", `<p>보도 없는 길을 줄이는 조건으로 ${m(old.plain)}에서 ${m(r.tactile.plain)}로 줄였습니다(보행자우선도로 제외). 이 조건이 없으면 횡단은 ${old.cross}곳, 점자블록 비율은 ${pc(old)}입니다.</p>`);
    if (opt.noWalk < OFF && r.least >= 50) $("result").insertAdjacentHTML("beforeend", `<p>살펴본 후보 모두 보도 없는 길을 ${m(r.least)} 이상 지납니다.</p>`);
    const d = r.tactile.len - r.shortest.len, c = r.check, one = (ok, name, now, want) => `<li class="${ok ? "ok" : "no"}"><b>${ok ? "충족" : "미충족"}</b> ${name} ${now} <span>(조건 ${want})</span></li>`;
    $("result").insertAdjacentHTML("afterbegin", `<ul class="checks">${one(!c.tact, "점자블록 비율", r.tactile.pct.toFixed(1) + "%", `${opt.tactMin}~${opt.tactMax}%`)}${one(!c.cross, "횡단", r.tactile.side ? `${+load(r.tactile, opt).toFixed(1)}곳 (큰 도로 ${r.tactile.cross - r.tactile.side}곳 + 골목 어귀 ${r.tactile.side}곳×${opt.sideW})` : r.tactile.cross + "곳", `${c.lo}~${c.hi}곳`)}</ul>` + (c.ok ? "" : "<p>살펴본 후보 가운데 조건을 모두 지키는 경로를 찾지 못해, 조건에 가장 가까운 경로를 보여 줍니다.</p>"));
    for (const [n, known, side] of r.tactile.points) L.circleMarker(at(n), {radius: 6, weight: 3, color: "#5b21b6", fillColor: "#fff", fillOpacity: 1, dashArray: known ? null : "3 3"}).bindTooltip(spot(n, known, side)).addTo(draw);
    $("status").textContent = (c.ok ? "조건을 충족합니다. " : "조건을 충족하지 못했습니다. ") + (d < .5 ? "최단 경로와 길이가 같습니다." : `최단 경로보다 ${m(d)} 더 길고, 점자블록 비율은 ${pc(r.shortest)}에서 ${pc(r.tactile)}로, 횡단은 ${r.shortest.cross}곳에서 ${r.tactile.cross}곳${r.tactile.side ? `(골목 어귀 ${r.tactile.side}곳 포함)` : ""}으로 바뀝니다.`);
  } else if (start != null) $("status").textContent = "출발지를 정했습니다. 도착지를 골라 주세요.";
  if (start != null) pin(start, "출발", "#14212b"); if (end != null) pin(end, "도착", "#c2410c");
}
function choose(ll, which) {
  const n = nearest(ll); if (n < 0) { $("status").textContent = "40m 안에 길 자료가 없습니다. 길에 더 가까운 곳을 골라 주세요."; return; }
  if (which === "start") start = n; else if (which === "end") end = n;
  else if (start == null || end != null) { start = n; end = null; } else end = n;
  show();
}
function open(i) {
  Z = prepare(ZONES[i]); start = end = null;
  [...$("zones").children].forEach((b, j) => b.setAttribute("aria-pressed", i === j));
  base.clearLayers(); tact.clearLayers(); walk.clearLayers();
  const st = {w: ["#9cc4dd", 3], R: ["#aab4bb", 4], r: ["#c5ccd1", 2]};
  for (const c of "wrR") L.polyline(Z.base.filter(b => b[0] === c).map(b => b[1].map(p => [p[1], p[0]])), {color: st[c][0], weight: st[c][1], interactive: false}).addTo(base);
  L.polyline(Z.edges.filter(e => e[2] === "s" || e[2] === "c").map(e => [at(e[0]), at(e[1])]), {color: "#8b97a0", weight: 1, interactive: false}).addTo(base);
  for (const b of Z.blocks) { const q = b.map(p => [p[1], p[0]]); (q.length === 1 ? L.circleMarker(q[0], {radius: 3, weight: 1, color: "#8a6500", fillColor: "#e0a800", fillOpacity: 1, interactive: false}) : L.polygon(q, {weight: Z.precision === "estimate" ? 1 : 3, color: "#e0a800", fillColor: "#e0a800", fillOpacity: Z.precision === "estimate" ? .25 : .9, interactive: false})).addTo(tact); }
  L.polyline(Z.prio.map(i => [at(Z.edges[i][0]), at(Z.edges[i][1])]), {color: "#4d7c0f", weight: 5, opacity: .75, interactive: false}).addTo(base);
  for (const w of Z.xw) L.circleMarker([w[1], w[0]], {radius: 4, weight: 1.5, color: w[3] === 2 ? "#5d6b75" : "#0f766e", fillColor: XW[w[3]], fillOpacity: 1}).bindTooltip(`${w[2]}<br>음향신호기 ${["확인되지 않음", "등록 있음", "자료 없음"][w[3]]}${w[4] ? ` (${w[4]})` : ""}${w[5] ? "<br>보행 신호 요청 버튼 있음" : ""}`).addTo(walk);
  $("walkNote").textContent = (Z.real ? "횡단을 추정하지 않는 시험 구역입니다. 큰 도로는 서울시 횡단보도 도형으로 확인된 곳에서만 건너고, 보도를 따라 지나는 골목 어귀의 횡단보도도 셉니다. 보도가 그려지지 않은 큰 도로변은 쓰지 않습니다. " : "") + (Z.net ? "보행망은 지도 대신 서울시 도보 네트워크(2020년 기준)를 썼습니다. 보도인지 골목인지는 자료에 없어 큰 도로와 나란한지로 정했습니다. " : "") + WALK[Z.id.split("_")[0]];
  $("note").textContent = `${Z.name}: 점자블록 자료 ${Z.count.toLocaleString("ko")}개. ${NOTE[Z.precision]}`;
  $("examples").replaceChildren(...Z.examples.map(([s, t], k) => { const b = document.createElement("button"); b.textContent = `예시 ${k + 1}`; b.onclick = () => { start = s; end = t; show(true); }; return b; }));
  map.fitBounds([[Z.bbox[0], Z.bbox[1]], [Z.bbox[2], Z.bbox[3]]], {animate: false}); [start, end] = Z.examples[0]; show(true);
}
ZONES.forEach((z, i) => { const b = document.createElement("button"); b.textContent = z.name; b.onclick = () => open(i); $("zones").append(b); });
$("showWalk").onchange = e => { if (e.target.checked) walk.addTo(map); else walk.remove(); show(); };
map.on("click", e => choose(e.latlng)); $("setStart").onclick = () => choose(map.getCenter(), "start"); $("setEnd").onclick = () => choose(map.getCenter(), "end");
const readOptions = () => {
  const v = {};
  for (const [k, [lo, hi]] of Object.entries(FIELDS)) { const x = $(k).valueAsNumber; if (!(x >= lo && x <= hi)) return `${$(k).labels[0].textContent.trim()} 값은 ${lo}~${hi} 사이로 넣어 주세요.`; v[k] = x; }
  if (v.tactMin > v.tactMax || v.crossMin > v.crossMax) return "하한은 상한보다 클 수 없습니다.";
  Object.assign(opt, v); return "";
};
const fill = () => { for (const k in FIELDS) $(k).value = opt[k]; };
$("options").addEventListener("change", () => { const e = readOptions(); $("optError").textContent = e; if (!e) show(); });
$("options").addEventListener("submit", e => e.preventDefault());
$("reset").onclick = () => { Object.assign(opt, DEFAULTS); fill(); $("optError").textContent = ""; show(); };
fill();
const V = EVAL.defaults;
$("evaluation").innerHTML = `<p>구역마다 무작위 이동 ${EVAL.trips}건을 만들어 기본 조건(점자블록 ${V.tactMin}% 이상, 횡단 500m당 ${V.crossMax}곳 이하, 골목 어귀의 횡단은 ${V.sideW}곳으로 계산, 최단 거리의 ${V.detour}배 이내)으로 계산한 결과입니다. 실제 보행 기록이 아닙니다.</p>
<table><thead><tr><th scope=col>구역</th><th scope=col>조건 충족</th><th scope=col>점자블록 비율</th><th scope=col>횡단</th><th scope=col>보도 없는 길</th><th scope=col>우회</th></tr></thead><tbody>${EVAL.zones.map(z => `<tr><td>${z.name}</td><td>${z.ok}%</td><td>${z.tact.join("→<wbr>")}%</td><td>${z.cross.join("→<wbr>")}${z.side ? ` (골목 ${z.side})` : ""}</td><td>${z.plain.join("→<wbr>")}m</td><td>+${z.detour}%</td></tr>`).join("")}</tbody></table><p>화살표는 최단 경로에서 점자블록 우선 경로로 바뀐 평균입니다. 보도 없는 길은 최단 경로, 조건을 넣기 전, 넣은 후의 순서이고 보행자우선도로는 뺀 길이입니다.</p>` + EVAL.zones.filter(z => z.compare).map(({name, ok_hard, compare: {trips, before: b, strict: t, now: c}}) => `<p><b>${name}</b>: 보도 없는 길을 줄이는 조건으로 평균 ${b.real.plain}m가 ${t.real.plain}m로 줄었습니다. 여기에 골목 어귀 횡단의 비중을 ${V.sideW}로 낮추자 조건 충족은 ${t.real.ok}%에서 ${c.real.ok}%가 됐습니다. 이 변화는 대부분 세는 기준이 바뀐 결과입니다. 골목 어귀도 한 곳으로 세면 새 경로의 충족은 ${ok_hard}%이고, 실제로 건너는 곳은 ${t.real.cross}곳에서 ${c.real.cross}곳이 됐습니다(같은 이동 ${trips}건).</p>`).join("") + EVAL.zones.filter(z => z.net).map(({name, net: {with: w, trips, old: a, now: b, centerline: c}}) => `<p><b>${name}</b>: 같은 이동 ${trips}건을 지금의 지도(${w})와 비교하면 조건 충족은 ${a.ok}%에서 ${b.ok}%, 횡단은 ${a.cross}곳에서 ${b.cross}곳, 보도 없는 길은 ${a.plain}m에서 ${b.plain}m입니다. 지도로는 평균 ${a.road}m를 보도를 모르는 큰 도로 중심선으로 걷고 횡단 ${a.guessed}곳을 추정했지만, 서울시 보행망에는 그런 구간이 없습니다.</p>`).join("");
open(0);
