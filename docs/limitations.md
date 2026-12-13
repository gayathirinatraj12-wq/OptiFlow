# Known limitations and deferred scope

The MVP implements the PRD's P0 scope. This page records what is deliberately not done and
where behaviour is simplified.

## Deferred PRD items (P1, P2 and Lab)

| Item | PRD | Status |
|---|---|---|
| Replanning on closures, breakdowns, failed deliveries or urgent orders | FR-14 (P1) | Not built. |
| Retrying a failed delivery | FR-11 note | Not built. The state machine allows FAILED → PENDING, but no endpoint performs it yet. Stock consumed at dispatch is not returned automatically; record a `RETURN` adjustment and create a new order. |
| Split fulfilment (several warehouses per order) | FR-03 (P1) | Not built; one warehouse per order. |
| Multi-dimensional DP load planning | FR-10 (P1) | Not built. Capacity is enforced in both dimensions by the insertion heuristic and the validator; knapsack is single-dimension. |
| Fenwick / segment trees and the daily movement buckets | FR-04 (P1) | Not built. The immutable stock ledger is in place, so they can be rebuilt from it later. |
| Trie / Levenshtein fuzzy search, KD-tree shortlist | FR-15, FR-03 (P1) | Not built. Search uses indexed exact filters. Coordinate snapping is a linear nearest-node scan. |
| LRU / LFU caches, token bucket | §08 (P1/Lab) | Not built. A bounded FIFO cache keyed by immutable graph versions is used, and login and compute endpoints use a fixed-window in-memory limiter. |
| Interval scheduling for dock slots | FR-11 (P1) | Not built. |
| Live GPS ingestion (authorised devices) | FR-13 (P1) | Not built. Positions come from the driver event API or the simulator. |
| Prim, Kruskal, Union-Find, Edmonds–Karp, Ford–Fulkerson, merge sort, quicksort, sliding window, backtracking, binary search | §08 (Lab) | Not built. |
| Multi-tenant onboarding UI | P1 | Not built. Tenants are created by `pnpm seed` or `AuthService.bootstrapTenant`. |

## Simplifications in the MVP

**Depot rule.** An order is loaded at the warehouse holding its reservation. Only vehicles
based there can serve it, and every trip starts and ends at that depot.

**Time.** Shifts and opening hours are seconds-of-day in UTC on the planning day. There is no
time-zone support.

**Opening hours.** The rule is that the warehouse opens before the delivery window closes on
the delivery day. Pick and pack durations are not modelled.

**Tracked distance.** It is summed from position reports. The simulator does not report the
empty return leg to the depot, so tracked distance is lower than planned distance, which
includes that leg.

**Rate limits.** They are held in process memory. With more than one API instance, limits
apply per instance. A Redis-backed token bucket is the P1 fix.

**Route cache.** The cache is per process. Entries are keyed by graph version, so they never
go stale, but each instance warms its own cache.

**A\* with time weights.** The heuristic divides straight-line distance by the fastest speed
any edge implies. This keeps it admissible, but it is weak on graphs with uneven speeds. The
demo benchmark measures A* as slightly slower than Dijkstra for time-weighted queries on
random graphs; distance-weighted queries benefit more.

**Optimality.** Multi-vehicle routes come from heuristics: cheapest insertion, Hungarian trip
reassignment, 2-opt and relocate. They are validated as feasible, never claimed optimal.
Held–Karp, which is exact, is limited to 15 stops and used only in the benchmark lab.

**Map tiles.** OpenStreetMap tiles are a visual backdrop for the demo only. The production
map and road-data provider, and its licensing, are still an open decision (see
`decisions.md`).

**Benchmarks.** Demo benchmark results come from synthetic, seeded data on one machine. They
are not evidence of real-world savings.

**Single-process mode.** With `DISABLE_REDIS=true`, planning and benchmarks run on the API's
event loop, with no worker-thread isolation or hard kill. Per-family benchmark size caps and the
per-tenant job cap (`MAX_ACTIVE_JOBS_PER_TENANT`) bound the damage. Use the worker for anything
beyond a demo.

**Compose security.** MongoDB and Redis run without authentication. The compose file publishes
them on loopback only, which is fine for local and demo use. A shared environment needs
database auth and a Redis password.

**Session lifetime.** Refresh tokens rotate, but nothing sets an absolute session lifetime.

## Operations not covered by this repository

The following are not covered here and need deployment configuration:

- backups and restore drills (proposed RPO 24 h, RTO 4 h);
- a staging environment;
- a secrets manager;
- HTTPS termination.

The Compose file is for local and demo use only.
