/* 경로 계산. 화면(app.js)과 평가(tools/evaluate.js)가 함께 쓴다.
   간선 종류: s 보도, c 횡단보도, m 차도와 섞인 길(보도 선이 없는 길), r 큰 도로변. x 는 보도 선이 지나는 실제 횡단보도(실제 횡단보도만 쓰는 구역) */
const DEFAULTS = {tactMin: 50, tactMax: 100, crossMin: 0, crossMax: 1, penalty: 100, detour: 1.3, mixPen: .5, noWalk: 20, sideW: .2};
const PER_M = 500, JOIN_M = 40, NEAR_M = 30;
const GAPS = [0, .5, 1, 2, 4, 8, 16, 40], CROSSES = [0, 40, 120, 400, 1000], MIXED = [0, 4], AVOID = 30, OFF = 5000;

function prepare(z) {
  if (z.E) return z;
  const prio = new Set(z.prio), minor = new Set(z.minor);
  z.adj = z.nodes.map(() => []);
  const la = z.nodes[0][1] * Math.PI / 180; z.sx = 111320 * Math.cos(la); z.sy = 110950;
  const ang = (p, q) => (Math.atan2((z.nodes[q][1] - z.nodes[p][1]) * z.sy, (z.nodes[q][0] - z.nodes[p][0]) * z.sx) * 180 / Math.PI + 360) % 360;
  z.E = z.edges.map(([a, b, k, len, iv, x = []], i) => {
    let c = 0; for (let j = 0; j < iv.length; j += 2) c += iv[j + 1] - iv[j];
    z.adj[a].push(i); z.adj[b].push(i);
    return {a, b, k, x, p: prio.has(i), side: minor.has(i), len: Math.max(len, .05), iv, cov: len ? Math.min(1, c / len) : 0, aa: ang(a, b), ab: ang(b, a)};
  });
  return z;
}
/** e 로 들어와 n 을 지나 f 로 나갈 때 큰 도로를 가로지르는가. 큰 도로가 경로의 양옆에 모두 있으면 가로지른 것으로 본다. */
function crossesMajor(z, n, e, f) {
  const M = z.major[n]; if (!M || e.k === "c" || f.k === "c") return false;
  const back = e.a === n ? e.aa : e.ab, out = f.a === n ? f.aa : f.ab, near = (x, y) => Math.abs((x - y + 540) % 360 - 180) < 12;
  const span = (out - back + 360) % 360; let l = false, r = false;
  for (const m of M) if (!near(m, back) && !near(m, out)) { if ((m - back + 360) % 360 < span) l = true; else r = true; }
  return l && r;
}
/** 상태는 방향 있는 간선(2*i 는 a→b). 횡단은 직전 간선에 따라 달라지기 때문이다. w: [자료 없음, 차도 혼합, 큰 도로 횡단 1곳의 벌점 m, 골목 어귀 횡단의 비중] */
function search(z, s, t, w) {
  const E = z.E, N = E.length * 2, D = new Float64Array(N).fill(Infinity), P = new Int32Array(N).fill(-1), H = [];
  const base = E.map(e => e.k === "c" ? e.len : e.len * (1 + (w[0] + (e.k === "m" && !e.p ? w[1] : 0)) * (1 - e.cov)));
  const push = x => { let i = H.push(x) - 1; while (i) { const p = i - 1 >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
  const pop = () => { const r = H[0], x = H.pop(); if (H.length) { H[0] = x; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= H.length) break; if (c + 1 < H.length && H[c + 1][0] < H[c][0]) c++; if (H[i][0] <= H[c][0]) break; [H[c], H[i]] = [H[i], H[c]]; i = c; } } return r; };
  const relax = (n, prev, d) => {
    for (const i of z.adj[n]) {
      if (prev >= 0 && prev >> 1 === i) continue;
      const f = E[i], q = 2 * i + (f.a === n ? 0 : 1), e = prev < 0 ? null : E[prev >> 1];
      const cross = f.k === "c" ? !e || e.k !== "c" : w[2] && e && crossesMajor(z, n, e, f), v = d + base[i] + (cross ? w[2] * (f.side ? w[3] : 1) : 0) + w[2] * w[3] * f.x.length;
      if (v < D[q]) { D[q] = v; P[q] = prev; push([v, q]); }
    }
  };
  relax(s, -1, 0);
  while (H.length) {
    const [d, q] = pop(); if (d > D[q]) continue;
    const e = E[q >> 1], n = q & 1 ? e.a : e.b;
    if (n === t) { const steps = []; for (let u = q; u >= 0; u = P[u]) { const g = E[u >> 1]; steps.unshift(u & 1 ? {e: g, from: g.b, to: g.a} : {e: g, from: g.a, to: g.b}); } return measure(z, steps); }
    relax(n, q, d);
  }
  return null;
}
function measure(z, steps) {
  const r = {steps, len: 0, cov: 0, mixed: 0, prio: 0, road: 0, mapped: 0, guessed: 0, side: 0, points: []}; let prev, last = -Infinity;
  for (const st of steps) {
    const e = st.e;
    if (e.k === "c" && (!prev || prev.k !== "c")) { r.mapped++; if (e.side) r.side++; r.points.push([st.from, true, e.side]); }
    for (const n of e.x) { r.mapped++; r.side++; r.points.push([n, true, true]); }
    // 중앙분리대로 나뉜 도로는 선이 두 개라, 40m 안에서 이어지는 추정 횡단은 하나로 센다
    if (prev && crossesMajor(z, st.from, prev, e)) { if (r.len - last > JOIN_M) { r.guessed++; r.points.push([st.from, false, false]); } last = r.len; }
    r.len += e.len; r.cov += e.len * e.cov; if (e.k === "m") r.mixed += e.len; if (e.p) r.prio += e.len; if (e.k === "r") r.road += e.len; prev = e;
  }
  r.cross = r.mapped + r.guessed; r.pct = 100 * r.cov / r.len; r.plain = r.mixed - r.prio;
  return r;
}
/** 조건과 벌점에 쓰는 횡단 수. 골목 어귀(큰 도로가 아닌 길)의 횡단보도는 한 곳을 sideW 곳으로 센다 */
const load = (r, o) => r.cross - r.side * (1 - o.sideW);
/** 500m 단위: 상한은 시작된 500m마다, 하한은 채운 500m마다 센다 */
const crossLimits = (r, o) => [Math.ceil(o.crossMin * Math.floor(r.len / PER_M)), Math.floor(o.crossMax * Math.ceil(r.len / PER_M) + 1e-9)];
function check(r, shortest, o) {
  const [lo, hi] = crossLimits(r, o);
  const tact = r.pct < o.tactMin ? (o.tactMin - r.pct) / 100 : r.pct > o.tactMax ? (r.pct - o.tactMax) / 100 : 0;
  const n = load(r, o), cross = n > hi + 1e-9 ? n - hi : n < lo - 1e-9 ? lo - n : 0;
  return {tact, cross, lo, hi, ok: !tact && !cross, far: r.len > shortest.len * o.detour + 1e-6};
}
/** 후보 가운데 조건을 지키면서 (길이 + 횡단 수 × 벌점)이 가장 작은 것을 고른다. 없으면 조건에서 가장 덜 벗어난 후보를 고른다(1·2순위: 점자블록, 횡단).
    3순위: 그보다 횡단이 늘지 않고 점자블록 조건도 나빠지지 않는 후보 안에서만 보도 없는 길에 벌점(mixPen)을 더해 다시 고른다. */
function select(list, o) {
  // 점자블록 비율 10%p 부족과 횡단 1곳 초과를 같은 크기로 본다
  const miss = c => c.ok ? 0 : c.tact * 10 + c.cross; let best = null;
  for (const {r, c} of list) {
    const x = [miss(c), r.len + o.penalty * load(r, o)];
    if (!best || x[0] < best.x[0] - 1e-9 || Math.abs(x[0] - best.x[0]) <= 1e-9 && x[1] < best.x[1]) best = {r, c, x};
  }
  let pick = best, score = best.x[1] + o.mixPen * best.r.plain;
  if (o.mixPen > 0) for (const {r, c} of list) {
    if (miss(c) > best.x[0] + 1e-9 || load(r, o) > load(best.r, o) + 1e-9 || r.pct < Math.min(best.r.pct, o.tactMin) - 1e-9) continue;
    const s = r.len + o.penalty * load(r, o) + o.mixPen * r.plain;
    if (s < score - 1e-6) { score = s; pick = {r, c}; }
  }
  return {base: best.r, tactile: pick.r, check: pick.c};
}
/** 가중치를 바꿔 가며 후보를 모은다. 먼저 보도 없는 길이 가장 짧은 후보와 그보다 noWalk(m) 안쪽인 후보만 남기고, 그 안에서 select 로 고른다.
    보행자우선도로는 보도 없는 길로 세지 않는다. noWalk 가 OFF 이상이면 이 조건을 쓰지 않는다.
    before 는 이 조건을 쓰지 않았을 때의 답이다. 모든 경로를 다 살피는 방법은 아니다. */
function plan(z, s, t, o = DEFAULTS) {
  const shortest = search(z, s, t, [0, 0, 0, 1]); if (!shortest) return null;
  // 골목 어귀의 벌점을 낮춰도 보도 위주의 후보가 빠지지 않도록 낮추지 않은 벌점으로도 찾는다
  const sides = o.sideW !== 1 && z.E.some(e => e.side || e.x.length) ? [1, o.sideW] : [1];
  const gather = (seen, M) => { for (const g of GAPS) for (const c of CROSSES) for (const m of M) for (const w of sides) { const r = search(z, s, t, [g, m, c, w]); seen.set(key(r), r); } return seen; };
  const fit = seen => [...seen.values()].map(r => ({r, c: check(r, shortest, o)})).filter(x => !x.c.far);
  const seen = gather(new Map([[key(shortest), shortest]]), MIXED), before = select(fit(seen), o);
  if (o.noWalk >= OFF) return {shortest, ...before, before, candidates: seen.size};
  const all = fit(gather(seen, [AVOID])), least = Math.min(...all.map(x => x.r.plain));
  return {shortest, ...select(all.filter(x => x.r.plain <= least + o.noWalk + 1e-6), o), before, least, candidates: seen.size};
}
/** 횡단하는 곳 30m 안의 횡단보도·신호등 자료. audio: 1 음향신호기 등록 있음, 0 확인되지 않음, 2 자료에 항목 없음, null 자료 없음 */
function nearby(z, n) {
  const [x, y] = z.nodes[n], L = z.xw.filter(w => Math.hypot((w[0] - x) * z.sx, (w[1] - y) * z.sy) <= NEAR_M);
  return {found: L.length, audio: L.some(w => w[3] === 1) ? 1 : L.some(w => w[3] === 0) ? 0 : L.length ? 2 : null, how: (L.find(w => w[3] === 1) || [])[4] || "", button: L.some(w => w[5])};
}
const key = r => r.steps.map(s => s.to).join();
if (typeof module !== "undefined") module.exports = {DEFAULTS, OFF, prepare, plan, search, check, load, crossesMajor, nearby};
