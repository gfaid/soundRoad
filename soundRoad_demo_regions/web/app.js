const $ = id => document.getElementById(id), W = TRAIN.weights, SCALES = [1, .5, .25, .125];
const NOTE = {
  shape: "점자블록 도형으로 위치를 정했습니다.",
  point: "점자블록 자료가 점으로만 있어 길이를 알 수 없습니다. 점마다 앞뒤 3m만 자료가 있는 구간으로 계산했습니다.",
  estimate: "추정 위치입니다. 점자블록이 있다고 등록된 보도 칸의 범위로 계산해, 실제보다 넓게 표시될 수 있습니다."};
const map = L.map("map", {preferCanvas: true, maxZoom: 19});
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 19, opacity: .55, attribution: "© OpenStreetMap contributors"}).addTo(map);
const base = L.layerGroup().addTo(map), tact = L.layerGroup().addTo(map), draw = L.layerGroup().addTo(map);
let Z, start, end;

function prepare(z) {
  if (z.adj) return z;
  z.adj = z.nodes.map(() => []);
  z.E = z.edges.map(([a, b, k, len, iv], i) => {
    let c = 0; for (let j = 0; j < iv.length; j += 2) c += iv[j + 1] - iv[j];
    const e = {a, b, k, len: Math.max(len, .05), iv, cov: len ? Math.min(1, c / len) : 0};
    z.adj[a].push(i); z.adj[b].push(i); return e;
  });
  const la = z.nodes[0][1] * Math.PI / 180; z.sx = 111320 * Math.cos(la); z.sy = 110950;
  return z;
}
// tools/train.py 의 costs 와 같은 식
const cost = (e, w) => e.k === "c" ? e.len * (1 + w[2] / 20) : e.len * (1 + (w[0] + (e.k === "m" ? w[1] : 0)) * (1 - e.cov));

function dijkstra(z, s, t, w) {
  const D = new Float64Array(z.nodes.length).fill(Infinity), P = new Int32Array(z.nodes.length).fill(-1), H = [[0, s]];
  D[s] = 0;
  const push = x => { let i = H.push(x) - 1; while (i) { const p = i - 1 >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
  const pop = () => { const r = H[0], x = H.pop(); if (H.length) { H[0] = x; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= H.length) break; if (c + 1 < H.length && H[c + 1][0] < H[c][0]) c++; if (H[i][0] <= H[c][0]) break; [H[c], H[i]] = [H[i], H[c]]; i = c; } } return r; };
  while (H.length) {
    const [d, u] = pop(); if (u === t) break; if (d > D[u]) continue;
    for (const i of z.adj[u]) { const e = z.E[i], v = e.a === u ? e.b : e.a, n = d + cost(e, w); if (n < D[v]) { D[v] = n; P[v] = i; push([n, v]); } }
  }
  if (D[t] === Infinity) return null;
  const steps = []; for (let u = t; u !== s;) { const e = z.E[P[u]], from = e.a === u ? e.b : e.a; steps.unshift({e, from, to: u}); u = from; }
  const r = {steps, len: 0, cov: 0, mixed: 0, road: 0, cross: 0}; let prev;
  for (const {e} of steps) { r.len += e.len; r.cov += e.len * e.cov; if (e.k === "m") r.mixed += e.len; if (e.k === "r") r.road += e.len; if (e.k === "c" && prev !== "c") r.cross++; prev = e.k; }
  return r;
}
function plan(z, s, t) {
  const shortest = dijkstra(z, s, t, [0, 0, 0]); if (!shortest) return null;
  for (const k of SCALES) { const r = dijkstra(z, s, t, [W.gap * k, W.road * k, W.cross * k]); if (r.len <= shortest.len * TRAIN.max_detour + 1e-6) return {shortest, tactile: r}; }
  return {shortest, tactile: shortest};
}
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
    const r = plan(Z, start, end);
    if (!r) { $("status").textContent = "두 지점을 잇는 길이 자료에 없습니다."; return; }
    const S = [at(start), ...r.shortest.steps.map(s => at(s.to))], T = [at(start), ...r.tactile.steps.map(s => at(s.to))];
    L.polyline(T, {color: "#fff", weight: 11, opacity: .9}).addTo(draw);
    L.polyline(S, {color: "#1d4ed8", weight: 4}).addTo(draw);
    const [yes, no] = pieces(r.tactile);
    L.polyline(yes, {color: "#c2410c", weight: 7, lineCap: "butt"}).addTo(draw); L.polyline(no, {color: "#c2410c", weight: 4, dashArray: "7 6", lineCap: "butt"}).addTo(draw);
    if (fit) map.fitBounds(L.latLngBounds([...S, ...T]).pad(.15), {animate: false});
    const m = v => Math.round(v).toLocaleString("ko") + "m", pc = x => Math.round(100 * x.cov / x.len) + "%";
    const rows = [["전체 길이", x => m(x.len)], ["점자블록 자료가 있는 비율", pc], ["점자블록 자료가 없는 거리", x => m(x.len - x.cov)], ["차도와 섞인 길", x => m(x.mixed)], ["큰 도로변(보도 도형 없음)", x => m(x.road)], ["등록된 횡단보도", x => x.cross + "곳"]];
    $("result").innerHTML = "<table><thead><tr><th scope=col>비교</th><th scope=col>최단</th><th scope=col>점자블록 우선</th></tr></thead><tbody>" + rows.map(([n, f]) => `<tr><td>${n}</td><td>${f(r.shortest)}</td><td>${f(r.tactile)}</td></tr>`).join("") + "</tbody></table>";
    const d = r.tactile.len - r.shortest.len;
    $("status").textContent = r.tactile.len === r.shortest.len && r.tactile.cov === r.shortest.cov ? "두 경로가 같습니다." : `점자블록 우선 경로는 ${m(d)} 더 길고, 점자블록 자료가 있는 비율은 ${pc(r.shortest)}에서 ${pc(r.tactile)}로 바뀝니다.`;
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
$("training").innerHTML = `<p>실제 보행 기록이 없어, 지역마다 무작위로 만든 이동 ${TRAIN.train_trips}건으로 가중치 ${TRAIN.tried}가지를 비교하고 따로 둔 ${TRAIN.test_trips}건으로 확인했습니다. 사람의 보행을 학습한 것이 아닙니다.</p>
<p>고른 값: 점자블록 자료 없음 ${W.gap}, 차도 혼합 ${W.road}, 횡단보도 ${W.cross}m. A구역 데모의 값(${TRAIN.old.join(", ")})과 결과가 거의 같습니다(점자블록 자료가 없거나 차도와 섞인 거리의 비율 ${TRAIN.objective.old}% → ${TRAIN.objective.new}%).</p>
<table><thead><tr><th scope=col>확인용 이동의 점자블록 비율</th><th scope=col>최단</th><th scope=col>우선</th><th scope=col>우회</th></tr></thead><tbody>${TRAIN.zones.map(z => `<tr><td>${z.name}</td><td>${z.shortest}%</td><td>${z.new}%</td><td>+${z.detour}%</td></tr>`).join("")}</tbody></table>`;
open(0);
window.__plan = (i, s, t) => plan(prepare(ZONES[i]), s, t);
