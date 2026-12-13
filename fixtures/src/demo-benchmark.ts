/**
 * Demo benchmark (PRD §01 success metrics, §12 demo scenario). Everything here is measured on
 * this machine and written to fixtures/reports/; nothing is estimated or invented.
 *
 *  1. Planning quality: baseline (nearest neighbour + first fit) vs optimized planner on a
 *     declared fixture set of seeded demo scenarios (3 depots, 20 vehicles, 100 orders),
 *     identical inputs. Reports distance, unserved orders, feasibility and runtime.
 *  2. Route query latency: Dijkstra and A* on seeded graphs of 100, 1,000 and 10,000 nodes
 *     (4 edges per node: 10k vertices / 40k edges at the top size), p50/p95/max.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALGORITHM_VERSION,
  aStar,
  createRng,
  dijkstra,
  generateScenario,
  Graph,
  planBaseline,
  planDeliveries,
  randomGraph,
  runtimeStats,
  validatePlan,
  defaultNormalization,
  type PlanningInput,
} from '@optiflow/algorithms';

const FIXTURE_SEEDS = [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035];
const ROUTE_QUERIES = 300;
const reportsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'reports');

const environment = {
  runtime: `node ${process.version}`,
  platform: `${process.platform}/${process.arch}`,
  cpu: cpus()[0]?.model ?? 'unknown',
  cores: cpus().length,
  totalMemoryGiB: Math.round((totalmem() / 2 ** 30) * 10) / 10,
};

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function planningComparison() {
  const rows = FIXTURE_SEEDS.map((seed) => {
    const { input: raw } = generateScenario({
      seed,
      rows: 45,
      cols: 45,
      depots: 3,
      vehiclesPerDepot: 7,
      orders: 100,
      islandShare: 0.02,
      equipmentShare: 0.08,
    });
    const base: PlanningInput = { ...raw, vehicles: raw.vehicles.slice(0, 20) };
    const input = { ...base, normalization: defaultNormalization(base) };
    const t0 = performance.now();
    const baseline = planBaseline(input, { seed, deadlineMs: 30_000 });
    const t1 = performance.now();
    const optimized = planDeliveries(input, { seed, deadlineMs: 30_000 });
    const t2 = performance.now();
    const feasible = (r: typeof baseline) =>
      r.solution !== null && r.violations.length === 0 && validatePlan(input, r.solution).length === 0;
    return {
      seed,
      baseline: {
        status: baseline.status,
        feasible: feasible(baseline),
        served: 100 - (baseline.solution?.unserved.length ?? 100),
        unservedPriority: baseline.objective?.unservedPriority ?? null,
        distanceKm: (baseline.objective?.distanceM ?? NaN) / 1000,
        runtimeMs: t1 - t0,
      },
      optimized: {
        status: optimized.status,
        feasible: feasible(optimized),
        served: 100 - (optimized.solution?.unserved.length ?? 100),
        unservedPriority: optimized.objective?.unservedPriority ?? null,
        distanceKm: (optimized.objective?.distanceM ?? NaN) / 1000,
        runtimeMs: t2 - t1,
      },
    };
  });
  // Distance comparison is meaningful only where both serve the same orders count.
  const comparable = rows.filter((r) => r.baseline.served === r.optimized.served);
  const reductions = comparable.map((r) => (r.baseline.distanceKm - r.optimized.distanceKm) / r.baseline.distanceKm);
  return {
    fixtureSeeds: FIXTURE_SEEDS,
    rows,
    summary: {
      allFeasible: rows.every((r) => r.baseline.feasible && r.optimized.feasible),
      comparableScenarios: comparable.length,
      medianDistanceReduction: reductions.length ? median(reductions) : null,
      scenariosWhereOptimizedServesMore: rows.filter((r) => r.optimized.served > r.baseline.served).length,
      maxOptimizedRuntimeMs: Math.max(...rows.map((r) => r.optimized.runtimeMs)),
    },
  };
}

function routeLatency() {
  return [100, 1_000, 10_000].map((n) => {
    const rng = createRng(n);
    const { nodes, edges } = randomGraph(rng, n, n * 4);
    const graph = Graph.build(nodes, edges);
    const queries = Array.from({ length: ROUTE_QUERIES }, () => [rng.int(0, n - 1), rng.int(0, n - 1)] as const);
    const measure = (fn: typeof dijkstra) => {
      for (const [s, t] of queries.slice(0, 20)) fn(graph, s, t, { weight: 'time' }); // warm-up
      const samples = queries.map(([s, t]) => {
        const t0 = performance.now();
        fn(graph, s, t, { weight: 'time' });
        return performance.now() - t0;
      });
      return runtimeStats(samples)!;
    };
    return { nodes: n, edges: graph.edgeCount, queries: ROUTE_QUERIES, dijkstra: measure(dijkstra), astar: measure(aStar) };
  });
}

function toMarkdown(report: ReturnType<typeof build>) {
  const p = report.planning;
  const f = (x: number | null, d = 1) => (x == null || Number.isNaN(x) ? '—' : x.toFixed(d));
  const lines = [
    '# OptiFlow demo benchmark',
    '',
    `Generated ${report.generatedAt} · algorithms v${report.algorithmVersion}`,
    '',
    `Environment: ${report.environment.runtime}, ${report.environment.platform}, ${report.environment.cpu} (${report.environment.cores} cores, ${report.environment.totalMemoryGiB} GiB).`,
    '',
    'All numbers are measured on synthetic, seeded data. They describe this fixture set on this machine and are not evidence of real-world savings.',
    '',
    '## Planning: baseline vs optimized (3 depots, 20 vehicles, 100 orders)',
    '',
    '| Seed | Baseline served | Baseline km | Optimized served | Optimized km | Distance change | Optimized runtime | Both feasible |',
    '|---|---|---|---|---|---|---|---|',
    ...p.rows.map(
      (r) =>
        `| ${r.seed} | ${r.baseline.served} | ${f(r.baseline.distanceKm)} | ${r.optimized.served} | ${f(r.optimized.distanceKm)} | ${
          r.baseline.served === r.optimized.served
            ? `${f(((r.optimized.distanceKm - r.baseline.distanceKm) / r.baseline.distanceKm) * 100)}%`
            : 'n/a (different orders served)'
        } | ${f(r.optimized.runtimeMs, 0)} ms | ${r.baseline.feasible && r.optimized.feasible ? 'yes' : 'NO'} |`,
    ),
    '',
    `- Every candidate passed the independent validator: **${p.summary.allFeasible ? 'yes' : 'no'}**.`,
    `- Median distance reduction over the ${p.summary.comparableScenarios} scenarios where both plans serve the same number of orders: **${
      p.summary.medianDistanceReduction == null ? '—' : `${(p.summary.medianDistanceReduction * 100).toFixed(1)}%`
    }** (PRD proposed target: 10%).`,
    `- Scenarios where the optimized plan serves more orders than the baseline: ${p.summary.scenariosWhereOptimizedServesMore}.`,
    `- Slowest optimized run: ${f(p.summary.maxOptimizedRuntimeMs, 0)} ms (PRD budget: 30 s).`,
    '',
    '## Route query latency (engine, single thread, time-weighted)',
    '',
    '| Nodes | Edges | Queries | Dijkstra p50 | Dijkstra p95 | A* p50 | A* p95 |',
    '|---|---|---|---|---|---|---|',
    ...report.routes.map(
      (r) =>
        `| ${r.nodes} | ${r.edges} | ${r.queries} | ${f(r.dijkstra.medianMs, 2)} ms | ${f(r.dijkstra.p95Ms, 2)} ms | ${f(r.astar.medianMs, 2)} ms | ${f(r.astar.p95Ms, 2)} ms |`,
    ),
    '',
    'These are in-process algorithm timings. HTTP, authentication and serialisation overhead are not included; the PRD route-query p95 target (< 500 ms) applies to the full API call.',
    '',
  ];
  return lines.join('\n');
}

function build() {
  return {
    generatedAt: new Date().toISOString(),
    algorithmVersion: ALGORITHM_VERSION,
    environment,
    planning: planningComparison(),
    routes: routeLatency(),
  };
}

const report = build();
mkdirSync(reportsDir, { recursive: true });
writeFileSync(join(reportsDir, 'demo-benchmark.json'), JSON.stringify(report, null, 2));
writeFileSync(join(reportsDir, 'demo-benchmark.md'), toMarkdown(report));
console.log(toMarkdown(report));
console.log(`Reports written to ${reportsDir}`);
