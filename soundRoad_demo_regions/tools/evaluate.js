/* 무작위 이동으로 기본 조건을 얼마나 지킬 수 있는지 재고, 화면의 예시 경로를 고른다. 실행: node tools/evaluate.js */
const fs = require("fs"), path = require("path"), R = require("../web/route.js"), D = path.join(__dirname, "../data/");
const trips = new Map(), Z = JSON.parse(fs.readFileSync(D + "regions.json", "utf8")), N = +process.argv[2] || 60, out = {trips: N, defaults: R.DEFAULTS, zones: []};
let seed = 20261227; const rnd = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
for (const z of Z) {
  R.prepare(z); const near = [...new Set(z.E.filter(e => e.cov > .5).flatMap(e => [e.a, e.b]))].sort((a, b) => a - b), T = [];
  while (T.length < N) { const s = near[rnd(near.length)], t = near[rnd(near.length)], d = Math.hypot((z.nodes[s][0] - z.nodes[t][0]) * z.sx, (z.nodes[s][1] - z.nodes[t][1]) * z.sy); if (d >= 300 && d <= 1200) T.push([s, t, R.plan(z, s, t)]); }
  trips.set(z, T);
  const mean = f => T.reduce((a, x) => a + f(x[2]), 0) / N, pct = f => Math.round(100 * mean(f)), r1 = v => Math.round(v * 10) / 10;
  const okS = p => { const c = R.check(p.shortest, p.shortest, R.DEFAULTS); return c.ok; };
  // 예시끼리 출발지나 도착지가 200m 넘게 떨어지도록 고른다
  const gap = (a, b) => Math.hypot((z.nodes[a][0] - z.nodes[b][0]) * z.sx, (z.nodes[a][1] - z.nodes[b][1]) * z.sy), far = (y, x) => Math.min(Math.max(gap(y[0], x[1]), gap(y[1], x[2])), Math.max(gap(y[0], x[2]), gap(y[1], x[1]))) > 200;
  out.zones.push({name: z.name, ok_shortest: pct(okS), ok: pct(p => p.check.ok), ok_tact: pct(p => !p.check.tact), ok_cross: pct(p => !p.check.cross),
    tact: [r1(mean(p => p.shortest.pct)), r1(mean(p => p.tactile.pct))], cross: [r1(mean(p => p.shortest.cross)), r1(mean(p => p.tactile.cross))], detour: r1(100 * mean(p => p.tactile.len / p.shortest.len - 1)),
    plain: [Math.round(mean(p => p.base.plain)), Math.round(mean(p => p.tactile.plain))], prio: Math.round(mean(p => p.tactile.prio)), changed: pct(p => p.base !== p.tactile), worse: pct(p => p.tactile.cross > p.base.cross || p.check.tact > R.check(p.base, p.shortest, R.DEFAULTS).tact + 1e-9),
    // 예시: 조건을 지키면서 최단 경로보다 나아진 이동을 먼저, 모자라면 조건에 가장 가까운 이동
    // 실제 횡단보도 구역의 예시는 횡단이 있는 이동에서 고른다
    examples: T.filter(x => !z.real || x[2].tactile.cross).map(x => { const p = x[2], c = R.check(p.shortest, p.shortest, R.DEFAULTS), v = c => c.tact * 10 + c.cross; return [p.check.ok && !c.ok ? 1000 + v(c) : -v(p.check) + Math.min(0, v(c) - v(p.check) - .5), x[0], x[1]]; }).sort((a, b) => b[0] - a[0]).reduce((L, x) => L.length < 3 && L.every(y => far(y, x)) ? [...L, [x[1], x[2]]] : L, [])});
}
/* 실제 횡단보도만 쓰는 구역: 같은 출발지·도착지를 횡단을 추정하는 원래 구역에서도 계산해 비교한다 */
for (const z of Z.filter(z => z.real)) {
  const o = Z.find(x => x.id + "_real" === z.id), at = new Map(o.nodes.map((p, i) => [p.join(), i])), T = trips.get(z);
  const P = T.filter(x => at.has(z.nodes[x[0]].join()) && at.has(z.nodes[x[1]].join())).map(x => [R.plan(o, at.get(z.nodes[x[0]].join()), at.get(z.nodes[x[1]].join())), x[2]]);
  const m = f => P.reduce((a, x) => a + f(x), 0) / P.length, r1 = v => Math.round(v * 10) / 10, both = f => [r1(m(x => f(x[0]))), r1(m(x => f(x[1])))];
  if (T.some(x => x[2].tactile.guessed || x[2].shortest.guessed || x[2].tactile.road)) throw Error("추정한 횡단이 남아 있음");
  out.zones.find(x => x.name === z.name).compare = {with: o.name, trips: P.length, assumed_trips: [Math.round(100 * m(x => x[0].shortest.guessed + x[0].shortest.road > 0)), Math.round(100 * m(x => x[0].tactile.guessed + x[0].tactile.road > 0))],   // 추정한 횡단이나 도로 중심선이 들어간 이동
    ok: [Math.round(100 * m(x => x[0].check.ok)), Math.round(100 * m(x => x[1].check.ok))], tact: both(p => p.tactile.pct), cross: both(p => p.tactile.cross), len: both(p => p.tactile.len), shortest: both(p => p.shortest.len), shortest_cross: both(p => p.shortest.cross)};
  // 추정 방식이 도로 중심선을 지난 이동만 따로: 어느 쪽 보도인지 몰라 빠뜨린 횡단이 드러난다
  const c = P.filter(x => x[0].tactile.road > 0), n = f => r1(c.reduce((a, x) => a + f(x), 0) / c.length), more = x => x[1].tactile.cross > x[0].tactile.cross;
  out.zones.find(x => x.name === z.name).compare.centerline = {trips: c.length, cross: [n(x => x[0].tactile.cross), n(x => x[1].tactile.cross)], more: c.filter(more).length, more_other: P.filter(x => !c.includes(x) && more(x)).length};
}
/* 같은 이동을 골목 어귀의 횡단보도(x)를 세지 않고도 계산해, 세는 기준에 따른 차이를 남긴다 */
for (const z of Z.filter(z => z.real)) {
  const q = R.prepare({...z, E: undefined, edges: z.edges.map(e => e.slice(0, 5))}), P = trips.get(z).map(x => R.plan(q, x[0], x[1])), m = f => P.reduce((a, p) => a + f(p), 0) / P.length, r1 = v => Math.round(v * 10) / 10;
  out.zones.find(x => x.name === z.name).compare.without_side = {ok: Math.round(100 * m(p => p.check.ok)), tact: r1(m(p => p.tactile.pct)), cross: r1(m(p => p.tactile.cross)), len: r1(m(p => p.tactile.len)), plain: Math.round(m(p => p.tactile.plain))};
}
fs.writeFileSync(D + "evaluation.json", JSON.stringify(out, null, 1)); console.table(out.zones.map(({examples, compare, ...x}) => ({...x, tact: x.tact.join("→"), cross: x.cross.join("→"), plain: x.plain.join("→")})));
