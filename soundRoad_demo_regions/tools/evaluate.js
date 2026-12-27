/* 무작위 이동으로 기본 조건을 얼마나 지킬 수 있는지 재고, 화면의 예시 경로를 고른다. 실행: node tools/evaluate.js */
const fs = require("fs"), path = require("path"), R = require("../web/route.js"), D = path.join(__dirname, "../data/");
const Z = JSON.parse(fs.readFileSync(D + "regions.json", "utf8")), N = +process.argv[2] || 60, out = {trips: N, defaults: R.DEFAULTS, zones: []};
let seed = 20261227; const rnd = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
for (const z of Z) {
  R.prepare(z); const near = [...new Set(z.E.filter(e => e.cov > .5).flatMap(e => [e.a, e.b]))].sort((a, b) => a - b), T = [];
  while (T.length < N) { const s = near[rnd(near.length)], t = near[rnd(near.length)], d = Math.hypot((z.nodes[s][0] - z.nodes[t][0]) * z.sx, (z.nodes[s][1] - z.nodes[t][1]) * z.sy); if (d >= 300 && d <= 1200) T.push([s, t, R.plan(z, s, t)]); }
  const mean = f => T.reduce((a, x) => a + f(x[2]), 0) / N, pct = f => Math.round(100 * mean(f)), r1 = v => Math.round(v * 10) / 10;
  const okS = p => { const c = R.check(p.shortest, p.shortest, R.DEFAULTS); return c.ok; };
  // 예시끼리 출발지나 도착지가 200m 넘게 떨어지도록 고른다
  const gap = (a, b) => Math.hypot((z.nodes[a][0] - z.nodes[b][0]) * z.sx, (z.nodes[a][1] - z.nodes[b][1]) * z.sy), far = (y, x) => Math.min(Math.max(gap(y[0], x[1]), gap(y[1], x[2])), Math.max(gap(y[0], x[2]), gap(y[1], x[1]))) > 200;
  out.zones.push({name: z.name, ok_shortest: pct(okS), ok: pct(p => p.check.ok), ok_tact: pct(p => !p.check.tact), ok_cross: pct(p => !p.check.cross),
    tact: [r1(mean(p => p.shortest.pct)), r1(mean(p => p.tactile.pct))], cross: [r1(mean(p => p.shortest.cross)), r1(mean(p => p.tactile.cross))], detour: r1(100 * mean(p => p.tactile.len / p.shortest.len - 1)),
    plain: [Math.round(mean(p => p.base.plain)), Math.round(mean(p => p.tactile.plain))], prio: Math.round(mean(p => p.tactile.prio)), changed: pct(p => p.base !== p.tactile), worse: pct(p => p.tactile.cross > p.base.cross || p.check.tact > R.check(p.base, p.shortest, R.DEFAULTS).tact + 1e-9),
    // 예시: 조건을 지키면서 최단 경로보다 나아진 이동을 먼저, 모자라면 조건에 가장 가까운 이동
    examples: T.map(x => { const p = x[2], c = R.check(p.shortest, p.shortest, R.DEFAULTS), v = c => c.tact * 10 + c.cross; return [p.check.ok && !c.ok ? 1000 + v(c) : -v(p.check) + Math.min(0, v(c) - v(p.check) - .5), x[0], x[1]]; }).sort((a, b) => b[0] - a[0]).reduce((L, x) => L.length < 3 && L.every(y => far(y, x)) ? [...L, [x[1], x[2]]] : L, [])});
}
fs.writeFileSync(D + "evaluation.json", JSON.stringify(out, null, 1)); console.table(out.zones.map(({examples, ...x}) => ({...x, tact: x.tact.join("→"), cross: x.cross.join("→"), plain: x.plain.join("→")})));
