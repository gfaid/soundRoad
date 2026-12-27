const $ = id => document.getElementById(id), opt = {...DEFAULTS};
const FIELDS = {tactMin: [0, 100], tactMax: [0, 100], crossMin: [0, 20], crossMax: [0, 20], penalty: [0, 2000], detour: [1, 5]};
const NOTE = {
  shape: "점자블록 도형으로 위치를 정했습니다.",
  point: "점자블록 자료가 점으로만 있어 길이를 알 수 없습니다. 점마다 앞뒤 3m만 자료가 있는 구간으로 계산했습니다.",
  estimate: "추정 위치입니다. 점자블록이 있다고 등록된 보도 칸의 범위로 계산해, 실제보다 넓게 표시될 수 있습니다."};
const map = L.map("map", {preferCanvas: true, maxZoom: 19});
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 19, opacity: .55, attribution: "© OpenStreetMap contributors"}).addTo(map);
const base = L.layerGroup().addTo(map), tact = L.layerGroup().addTo(map), draw = L.layerGroup().addTo(map);
let Z, start, end;

const at = n => [Z.nodes[n][1], Z.nodes[n][0]];
function nearest(ll) {
  let b = -1, m = Infinity; Z.nodes.forEach((p, i) => { const d = Math.hypot((p[0] - ll.lng) * Z.sx, (p[1] - ll.lat) * Z.sy); if (d < m) { m = d; b = i; } });
  return m <= 40 ? b : -1;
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
    const rows = [["전체 길이", x => m(x.len)], ["점자블록 자료가 있는 비율", pc], ["점자블록 자료가 없는 거리", x => m(x.len - x.cov)], ["차도와 섞인 길", x => m(x.mixed)], ["큰 도로변(보도 도형 없음)", x => m(x.road)], ["횡단 (지도에 표시됨)", x => x.mapped + "곳"], ["횡단 (큰 도로, 추정)", x => x.guessed + "곳"]];
    $("result").innerHTML = "<table><thead><tr><th scope=col>비교</th><th scope=col>최단</th><th scope=col>점자블록 우선</th></tr></thead><tbody>" + rows.map(([n, f]) => `<tr><td>${n}</td><td>${f(r.shortest)}</td><td>${f(r.tactile)}</td></tr>`).join("") + "</tbody></table>";
    const d = r.tactile.len - r.shortest.len, c = r.check, one = (ok, name, now, want) => `<li class="${ok ? "ok" : "no"}"><b>${ok ? "충족" : "미충족"}</b> ${name} ${now} <span>(조건 ${want})</span></li>`;
    $("result").insertAdjacentHTML("afterbegin", `<ul class="checks">${one(!c.tact, "점자블록 비율", r.tactile.pct.toFixed(1) + "%", `${opt.tactMin}~${opt.tactMax}%`)}${one(!c.cross, "횡단", r.tactile.cross + "곳", `${c.lo}~${c.hi}곳`)}</ul>` + (c.ok ? "" : "<p>살펴본 후보 가운데 조건을 모두 지키는 경로를 찾지 못해, 조건에 가장 가까운 경로를 보여 줍니다.</p>"));
    for (const [n, known] of r.tactile.points) L.circleMarker(at(n), {radius: 6, weight: 3, color: "#5b21b6", fillColor: "#fff", fillOpacity: 1, dashArray: known ? null : "3 3"}).bindTooltip(known ? "횡단보도" : "큰 도로를 가로지르는 곳(추정)").addTo(draw);
    $("status").textContent = (c.ok ? "조건을 충족합니다. " : "조건을 충족하지 못했습니다. ") + (d < .5 ? "최단 경로와 길이가 같습니다." : `최단 경로보다 ${m(d)} 더 길고, 점자블록 비율은 ${pc(r.shortest)}에서 ${pc(r.tactile)}로, 횡단은 ${r.shortest.cross}곳에서 ${r.tactile.cross}곳으로 바뀝니다.`);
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
  base.clearLayers(); tact.clearLayers();
  const st = {w: ["#9cc4dd", 3], R: ["#aab4bb", 4], r: ["#c5ccd1", 2]};
  for (const c of "wrR") L.polyline(Z.base.filter(b => b[0] === c).map(b => b[1].map(p => [p[1], p[0]])), {color: st[c][0], weight: st[c][1], interactive: false}).addTo(base);
  L.polyline(Z.edges.filter(e => e[2] === "s" || e[2] === "c").map(e => [at(e[0]), at(e[1])]), {color: "#8b97a0", weight: 1, interactive: false}).addTo(base);
  for (const b of Z.blocks) { const q = b.map(p => [p[1], p[0]]); (q.length === 1 ? L.circleMarker(q[0], {radius: 3, weight: 1, color: "#8a6500", fillColor: "#e0a800", fillOpacity: 1, interactive: false}) : L.polygon(q, {weight: Z.precision === "estimate" ? 1 : 3, color: "#e0a800", fillColor: "#e0a800", fillOpacity: Z.precision === "estimate" ? .25 : .9, interactive: false})).addTo(tact); }
  $("note").textContent = `${Z.name}: 점자블록 자료 ${Z.count.toLocaleString("ko")}개. ${NOTE[Z.precision]}`;
  $("examples").replaceChildren(...Z.examples.map(([s, t], k) => { const b = document.createElement("button"); b.textContent = `예시 ${k + 1}`; b.onclick = () => { start = s; end = t; show(true); }; return b; }));
  map.fitBounds([[Z.bbox[0], Z.bbox[1]], [Z.bbox[2], Z.bbox[3]]], {animate: false}); [start, end] = Z.examples[0]; show(true);
}
ZONES.forEach((z, i) => { const b = document.createElement("button"); b.textContent = z.name; b.onclick = () => open(i); $("zones").append(b); });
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
$("evaluation").innerHTML = `<p>구역마다 무작위 이동 ${EVAL.trips}건을 만들어 기본 조건(점자블록 ${V.tactMin}% 이상, 횡단 500m당 ${V.crossMax}곳 이하, 최단 거리의 ${V.detour}배 이내)으로 계산한 결과입니다. 실제 보행 기록이 아닙니다.</p>
<table><thead><tr><th scope=col>구역</th><th scope=col>조건 충족</th><th scope=col>점자블록 비율</th><th scope=col>횡단</th><th scope=col>우회</th></tr></thead><tbody>${EVAL.zones.map(z => `<tr><td>${z.name}</td><td>${z.ok}%</td><td>${z.tact.join("→")}%</td><td>${z.cross.join("→")}</td><td>+${z.detour}%</td></tr>`).join("")}</tbody></table><p>화살표는 최단 경로에서 점자블록 우선 경로로 바뀐 평균입니다.</p>`;
open(0);
