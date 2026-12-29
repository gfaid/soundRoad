/* 무작위 이동으로 기본 조건을 얼마나 지킬 수 있는지 재고, 화면의 예시 경로를 고른다. 실행: node tools/evaluate.js */
const {Worker, isMainThread, parentPort, workerData} = require("worker_threads"), fs = require("fs"), path = require("path"), R = require("../web/route.js"), D = path.join(__dirname, "../data/");
const Z = JSON.parse(fs.readFileSync(D + "regions.json", "utf8")), N = +process.argv[2] || 60;
const STRICT = {...R.DEFAULTS, sideW: 1};       // 골목 어귀도 큰 도로와 똑같이 한 곳으로 세는 이전 기준
const small = r => r && {...r, steps: 0, points: 0};
if (!isMainThread) {        // 구역 하나의 경로를 계산한다. bare 는 골목 어귀의 횡단보도(x)를 세지 않는다
  const {i, bare, pairs} = workerData, z = R.prepare(bare ? {...Z[i], edges: Z[i].edges.map(e => e.slice(0, 5))} : Z[i]);
  parentPort.postMessage(pairs.map(([s, t]) => { const p = R.plan(z, s, t), q = R.plan(z, s, t, STRICT); return {...p, shortest: small(p.shortest), base: small(p.base), tactile: small(p.tactile), before: {...q.before, base: 0, tactile: small(q.before.tactile)}, strict: {check: q.check, tactile: small(q.tactile)}, hard: R.check(p.tactile, p.shortest, STRICT).ok, sc: R.check(p.shortest, p.shortest, R.DEFAULTS), bc: R.check(p.base, p.shortest, R.DEFAULTS)}; }));
} else main();
function run(i, pairs, bare = false) { return new Promise((ok, no) => new Worker(__filename, {workerData: {i, bare, pairs}}).on("message", ok).on("error", no)); }
async function main() {
  let seed = 20261227; const rnd = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
  const pairs = Z.map(z => {
    R.prepare(z); const near = [...new Set(z.E.filter(e => e.cov > .5).flatMap(e => [e.a, e.b]))].sort((a, b) => a - b), T = [];
    while (T.length < N) { const s = near[rnd(near.length)], t = near[rnd(near.length)], d = Math.hypot((z.nodes[s][0] - z.nodes[t][0]) * z.sx, (z.nodes[s][1] - z.nodes[t][1]) * z.sy); if (d >= 300 && d <= 1200) T.push([s, t]); }
    return T;
  });
  // 실제 횡단보도만 쓰는 구역은 같은 출발지·도착지를 원래 구역과, 골목 어귀를 세지 않는 방식으로도 계산한다
  const ri = Z.findIndex(z => z.real && !z.net), oi = Z.findIndex(z => z.id + "_real" === Z[ri].id), at = new Map(Z[oi].nodes.map((p, i) => [p.join(), i]));
  const same = pairs[ri].map(p => p.map(n => at.get(Z[ri].nodes[n].join()))); if (same.flat().some(n => n == null)) throw Error("원래 구역에 없는 지점");
  // 서울시 보행망 구역은 지점이 달라, 같은 출발지·도착지에서 가장 가까운 원래 구역의 지점으로 옮겨 계산한다
  const nets = Z.map((z, i) => i).filter(i => Z[i].net), move = [];
  const olds = nets.map(i => {
    const o = Z.findIndex(z => z.id === Z[i].of), near = n => { let b = -1, m = Infinity; Z[o].nodes.forEach((p, j) => { const d = Math.hypot((p[0] - Z[i].nodes[n][0]) * Z[i].sx, (p[1] - Z[i].nodes[n][1]) * Z[i].sy); if (d < m) { m = d; b = j; } }); move.push(m); return b; };
    return run(o, pairs[i].map(p => p.map(near)));
  });
  const [plans, est, bare, old] = await Promise.all([Promise.all(Z.map((_, i) => run(i, pairs[i]))), run(oi, same), run(ri, pairs[ri], true), Promise.all(olds)]);
  move.sort((a, b) => a - b);
  const mean = (P, f) => P.reduce((a, p) => a + f(p), 0) / P.length, pct = (P, f) => Math.round(100 * mean(P, f)), r1 = v => Math.round(v * 10) / 10;
  /** 고른 경로들의 평균. get 으로 지금 방식(p), 골목 어귀를 똑같이 세는 방식(p.strict), 거기에 보도 없는 길 조건도 없는 방식(p.before)을 고른다 */
  const stat = (P, get) => ({ok: pct(P, p => get(p).check.ok), tact: r1(mean(P, p => get(p).tactile.pct)), cross: r1(mean(P, p => get(p).tactile.cross)), side: r1(mean(P, p => get(p).tactile.side)), len: r1(mean(P, p => get(p).tactile.len)), plain: Math.round(mean(P, p => get(p).tactile.plain)), detour: r1(100 * mean(P, p => get(p).tactile.len / p.shortest.len - 1))});
  const now = p => p, even = p => p.strict, was = p => p.before, out = {trips: N, defaults: R.DEFAULTS, zones: []};
  Z.forEach((z, i) => {
    const P = plans[i], gap = (a, b) => Math.hypot((z.nodes[a][0] - z.nodes[b][0]) * z.sx, (z.nodes[a][1] - z.nodes[b][1]) * z.sy);
    // 예시끼리 출발지나 도착지가 200m 넘게 떨어지도록 고른다
    const far = (y, x) => Math.min(Math.max(gap(y[0], x[1]), gap(y[1], x[2])), Math.max(gap(y[0], x[2]), gap(y[1], x[1]))) > 200, v = c => c.tact * 10 + c.cross, s = stat(P, now);
    out.zones.push({name: z.name, ok_shortest: pct(P, p => p.sc.ok), ok: s.ok, ok_tact: pct(P, p => !p.check.tact), ok_cross: pct(P, p => !p.check.cross),
      tact: [r1(mean(P, p => p.shortest.pct)), s.tact], cross: [r1(mean(P, p => p.shortest.cross)), s.cross], detour: s.detour,
      plain: [Math.round(mean(P, p => p.shortest.plain)), Math.round(mean(P, p => p.before.tactile.plain)), s.plain], prio: Math.round(mean(P, p => p.tactile.prio)), before: stat(P, was), strict: stat(P, even), side: s.side, ok_hard: pct(P, p => p.hard),
      changed: pct(P, p => p.base.len !== p.tactile.len), worse: pct(P, p => R.load(p.tactile, R.DEFAULTS) > R.load(p.base, R.DEFAULTS) + 1e-9 || p.check.tact > p.bc.tact + 1e-9),
      // 예시: 조건을 지키면서 최단 경로보다 나아진 이동을 먼저, 모자라면 조건에 가장 가까운 이동. 실제 횡단보도 구역은 횡단이 있는 이동에서 고른다
      examples: P.map((p, k) => [p.check.ok && !p.sc.ok ? 1000 + v(p.sc) : -v(p.check) + Math.min(0, v(p.sc) - v(p.check) - .5), ...pairs[i][k], p]).filter(x => !z.real || x[3].tactile.cross).sort((a, b) => b[0] - a[0]).reduce((L, x) => L.length < 3 && L.every(y => far(y, x)) ? [...L, [x[1], x[2]]] : L, [])});
  });
  const real = plans[ri]; if ([ri, ...nets].some(i => plans[i].some(p => [p.tactile, p.shortest, p.before.tactile].some(r => r.guessed || r.road)))) throw Error("추정한 횡단이 남아 있음");
  // 추정 방식이 도로 중심선을 지난 이동만 따로: 어느 쪽 보도인지 몰라 빠뜨린 횡단이 드러난다
  const center = (get, A = est, B = real) => { const K = A.map((p, k) => [get(p).tactile, get(B[k]).tactile]).filter(x => x[0].road > 0); return {trips: K.length, cross: [r1(mean(K, x => x[0].cross)), r1(mean(K, x => x[1].cross))], more: K.filter(x => x[1].cross > x[0].cross).length}; };
  const compare = get => ({estimated: stat(est, get), without_side: stat(bare, get), real: stat(real, get), assumed_trips: pct(est, p => get(p).tactile.guessed + get(p).tactile.road > 0), centerline: center(get)});
  out.zones[ri].compare = {with: Z[oi].name, trips: N, before: compare(was), strict: compare(even), now: compare(now)};
  nets.forEach((i, k) => { const O = old[k], hard = P => pct(P, p => p.hard), s = P => ({...stat(P, now), road: Math.round(mean(P, p => p.tactile.road)), guessed: r1(mean(P, p => p.tactile.guessed)), ok_hard: hard(P), shortest: r1(mean(P, p => p.shortest.len))});
    out.zones[i].net = {with: Z.find(z => z.id === Z[i].of).name, trips: N, moved: [r1(move[move.length >> 1]), r1(move[move.length - 1])], old: s(O), now: s(plans[i]), centerline: center(now, O, plans[i])}; });
  fs.writeFileSync(D + "evaluation.json", JSON.stringify(out, null, 1));
  console.table(out.zones.map(({examples, compare, before, strict, net, ...x}) => ({...x, tact: x.tact.join("→"), cross: x.cross.join("→"), plain: x.plain.join("→"), "이전 충족": strict.ok})));
}
