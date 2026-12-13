# OptiFlow demo benchmark

Generated 2026-12-13T20:32:40.538Z · algorithms v0.1.0

Environment: node v24.18.0, win32/x64, Intel(R) Core(TM) i5-10300H CPU @ 2.50GHz (8 cores, 15.8 GiB).

All numbers are measured on synthetic, seeded data. They describe this fixture set on this machine and are not evidence of real-world savings.

## Planning: baseline vs optimized (3 depots, 20 vehicles, 100 orders)

| Seed | Baseline served | Baseline km | Optimized served | Optimized km | Distance change | Optimized runtime | Both feasible |
|---|---|---|---|---|---|---|---|
| 2026 | 97 | 551.8 | 97 | 439.4 | -20.4% | 160 ms | yes |
| 2027 | 98 | 515.2 | 98 | 399.5 | -22.5% | 90 ms | yes |
| 2028 | 97 | 525.4 | 98 | 417.6 | n/a (different orders served) | 105 ms | yes |
| 2029 | 99 | 545.8 | 99 | 432.6 | -20.7% | 105 ms | yes |
| 2030 | 99 | 575.2 | 100 | 452.0 | n/a (different orders served) | 90 ms | yes |
| 2031 | 98 | 556.1 | 98 | 449.8 | -19.1% | 110 ms | yes |
| 2032 | 97 | 526.8 | 97 | 419.1 | -20.4% | 83 ms | yes |
| 2033 | 99 | 580.1 | 99 | 458.4 | -21.0% | 85 ms | yes |
| 2034 | 99 | 573.5 | 99 | 461.8 | -19.5% | 73 ms | yes |
| 2035 | 97 | 491.9 | 97 | 425.6 | -13.5% | 103 ms | yes |

- Every candidate passed the independent validator: **yes**.
- Median distance reduction over the 8 scenarios where both plans serve the same number of orders: **20.4%** (PRD proposed target: 10%).
- Scenarios where the optimized plan serves more orders than the baseline: 2.
- Slowest optimized run: 160 ms (PRD budget: 30 s).

## Route query latency (engine, single thread, time-weighted)

| Nodes | Edges | Queries | Dijkstra p50 | Dijkstra p95 | A* p50 | A* p95 |
|---|---|---|---|---|---|---|
| 100 | 400 | 300 | 0.01 ms | 0.04 ms | 0.02 ms | 0.05 ms |
| 1000 | 4000 | 300 | 0.10 ms | 0.19 ms | 0.12 ms | 0.29 ms |
| 10000 | 40000 | 300 | 1.48 ms | 3.20 ms | 1.28 ms | 2.84 ms |

These are in-process algorithm timings. HTTP, authentication and serialisation overhead are not included; the PRD route-query p95 target (< 500 ms) applies to the full API call.
