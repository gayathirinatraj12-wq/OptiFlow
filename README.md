# OptiFlow

**Intelligent Logistics, Delivery and Resource Optimization Platform**

![MERN](https://img.shields.io/badge/Stack-MERN-339933) ![TypeScript](https://img.shields.io/badge/Language-TypeScript-3178C6) ![Status](https://img.shields.io/badge/Status-In%20development-orange)

OptiFlow is an algorithm-driven logistics platform designed to transform customer orders, warehouse inventory, fleet capacity and road-network data into feasible, explainable delivery plans. Unlike a conventional CRUD application, OptiFlow places custom data structures and algorithms at the center of its backend business logic.

> **Project status:** P0 MVP implemented. Proposed targets below are PRD targets; measured results for the synthetic demo fixture set are in `fixtures/reports/demo-benchmark.md`. Deferred P1/P2 scope is listed in `docs/limitations.md`.

## Table of Contents

- [Objectives](#objectives)
- [Core Features](#core-features)
- [Application Screenshots](#application-screenshots)
- [Algorithm Engine](#algorithm-engine)
- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [Repository Structure](#repository-structure)
- [Getting Started](#getting-started)
- [API Overview](#api-overview)
- [Testing and Benchmarking](#testing-and-benchmarking)
- [Development Roadmap](#development-roadmap)
- [Development Guidelines](#development-guidelines)
- [AI Development Experience](#ai-development-experience)
- [Tasks Completed with Code0](#tasks-completed-with-code0)
- [Limitations](#limitations)

## Objectives

- Implement 35+ meaningful algorithms and data structures in TypeScript across the product and its benchmarking laboratory.
- Optimize delivery routes, vehicle utilization, warehouse selection and order scheduling under operational constraints.
- Prevent invalid stock reservations, infeasible assignments and stale dispatch plans.
- Compare optimization strategies against reproducible baselines.
- Build a modular, independently testable backend with secure APIs and real-time operational dashboards.

## Core Features

| Module | Planned capabilities |
| --- | --- |
| Order management | Order creation, bulk import, prioritization, idempotency and lifecycle tracking |
| Warehouse management | Stock ledger, atomic reservations, warehouse eligibility and inventory analytics |
| Road graph | Directed weighted graphs, graph versioning, road restrictions and connectivity validation |
| Route optimization | Shortest paths, multi-stop routing, cost matrices and local route improvement |
| Fleet management | Vehicle eligibility, capacity validation, trip assignment and load planning |
| Dispatch | Candidate comparison, manual approval, stale-plan detection and dispatch |
| Tracking | Simulated trip progress, driver events, delivery outcomes and exception reporting |
| Analytics | Operational metrics, search, rolling demand and inventory summaries |
| Benchmark laboratory | Algorithm comparisons, execution time, memory, feasibility and optimization quality |
| Administration | Authentication, role-based access, configuration and audit history |

### User roles

Admin, dispatcher, warehouse operator, driver and analyst, each with server-enforced permissions.

### Operational workflow

1. Import warehouse, product, fleet and road-network data.
2. Create orders and validate delivery requirements.
3. Select eligible warehouses and reserve inventory atomically.
4. Generate a candidate delivery plan asynchronously using versioned input snapshots.
5. Compare baseline and optimized plans, including unserved orders and constraint violations.
6. Approve a candidate after server-side revalidation and dispatch assigned trips.
7. Record delivery progress and outcomes; replan unfinished stops when supported.

## Application Screenshots

These screenshots show the demo application. The sections follow the left sidebar menu.

### Overview

The overview summarizes open and delivered orders, on-time delivery, fleet utilization, order stages, and the recommended delivery workflow.

![OptiFlow overview dashboard](docs/screenshots/overview.png)

The lower overview panels show stock availability by warehouse, delivery performance, and items that need attention.

![Warehouse availability and delivery performance](docs/screenshots/overview-warehouse-availability.png)

### Orders

Filter incoming orders by status or external reference, review delivery details, and open the import flow for new orders.

![OptiFlow orders list](docs/screenshots/orders.png)

### Inventory

Filter stock by warehouse or SKU and compare on-hand, reserved, and available quantities. Warehouse rows also show the road-graph node and operating hours.

![OptiFlow warehouse inventory](docs/screenshots/inventory.png)

### Fleet

Review vehicle status, depot, assigned driver, capacity, equipment, shift, and operating cost. Available vehicles can be sent to maintenance.

![OptiFlow fleet](docs/screenshots/fleet.png)

### Road graph

Inspect the imported road-network version and its node and edge counts, import a graph file, and find routes between node IDs that exist in that network. The seeded network is synthetic; it does not provide city-name search or live traffic.

![OptiFlow road graph](docs/screenshots/road-graph.png)

### Planning

Choose a delivery day and optimization settings, generate a candidate plan, then review recent plans and their status before approval.

![OptiFlow planning](docs/screenshots/planning.png)

### Dispatch

Follow dispatched plans and trips on the map or in a table. Trip simulation records delivery progress and outcomes.

![OptiFlow dispatch board](docs/screenshots/dispatch.png)

### Benchmark lab

Run algorithm comparisons with a selected problem size, seed, trial count, warm-up, and timeout, then compare timing, memory, and objective results.

![OptiFlow benchmark laboratory](docs/screenshots/benchmark-lab.png)

### Audit

Review the chronological workspace event log, including event type, affected entity, actor, and available details.

![OptiFlow audit log](docs/screenshots/audit.png)

### Settings

Manage workspace accounts and review each user's email, role, and active status. Administrators can deactivate accounts from this page.

![OptiFlow user settings](docs/screenshots/settings.png)

## Algorithm Engine

The core algorithms will be implemented from scratch in TypeScript, independently of React, Express and MongoDB. Production algorithms and experimental comparison algorithms are deliberately separated.

| Category | Algorithms and data structures | Application |
| --- | --- | --- |
| Graph traversal | BFS, DFS | Reachability and cycle detection |
| Shortest paths | Dijkstra, A*, Floyd–Warshall | Route queries and small-graph verification |
| Multi-stop routing | Nearest neighbor, 2-opt, feasible insertion, Held–Karp | Delivery sequencing and small exact comparisons |
| Assignment and packing | Hungarian, 0/1 knapsack, first-fit decreasing | Trip assignment and capacity planning |
| Network optimization | Prim, Kruskal, Union-Find, Ford–Fulkerson, Edmonds–Karp | Experimental network design and flow analysis |
| Scheduling | Binary heap, topological sort, interval scheduling | Priority processing and dependencies |
| Spatial and text search | KD-tree, trie, Levenshtein, KMP, Rabin–Karp, binary search | Warehouse shortlisting and search |
| Caching and deduplication | Hash map, LRU, LFU | Fast lookups and cache experiments |
| Range analytics | Fenwick tree, segment tree, sliding window | Inventory and demand analytics |
| Sorting and exact search | Merge sort, quicksort, backtracking | Benchmarking and small feasibility oracles |
| Reliability | Token bucket, exponential backoff | Rate limiting and bounded retries |

### Selected complexity targets

| Algorithm | Time complexity |
| --- | --- |
| Dijkstra with binary heap | O((V + E) log V) |
| BFS / DFS | O(V + E) |
| Floyd–Warshall | O(V³) |
| Held–Karp | O(n² × 2ⁿ) |
| Hungarian | O(n³) |
| 0/1 knapsack | O(nC), for integer capacity C |
| Fenwick / segment tree | O(log n) per supported query or update |
| Trie prefix traversal | O(L), excluding result enumeration |
| LRU cache | O(1) get/put with hash map and linked list |

Routing heuristics do not guarantee a globally optimal vehicle routing solution. Exact algorithms are restricted to small inputs. Every published plan must pass independent feasibility validation.

## System Architecture

```mermaid
flowchart TD
    UI[React Web Application] --> API[Express REST API]
    API --> DB[(MongoDB)]
    API --> Q[Redis / BullMQ]
    Q --> W[Background Worker]
    W --> ALG[Custom TypeScript Algorithm Engine]
    W --> DB
    W --> Q
    API --> WS[Socket.IO]
    WS --> UI
```

MongoDB is the authoritative data store. Redis supports caching and background jobs. Computationally intensive work runs outside the API event loop. Plans retain input and algorithm versions for traceability, and approval revalidates the underlying state.

## Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| Visualization | Leaflet, OpenStreetMap |
| Backend | Node.js, Express, TypeScript |
| Database | MongoDB (replica set), Mongoose |
| Queue and cache | Redis, BullMQ |
| Real-time events | Socket.IO |
| Compute isolation | Node.js Worker Threads |
| Validation | zod schemas shared by API and web |
| Testing | Vitest, fast-check (property tests), Supertest, Testing Library |
| Tooling | pnpm workspaces, ESLint, Prettier |
| Infrastructure | Docker, Docker Compose, GitHub Actions |
| Version control | Git, `main` branch |

## Repository Structure

```text
optiflow/
├── apps/
│   ├── web/                 # React application
│   ├── api/                 # Express API and business services
│   └── worker/              # Background optimization jobs
├── packages/
│   ├── algorithms/          # graph, routing, assignment, packing, scheduling,
│   │                        # search, structures, validation, planning, benchmarks
│   └── contracts/           # Shared schemas, types, error codes, state machines, events
├── docs/                    # Decisions, API reference, limitations
├── fixtures/                # Reproducible synthetic datasets, seed and demo scripts
├── infra/                   # Docker Compose and Dockerfiles
├── .github/workflows/       # CI
└── README.md
```

## Getting Started

### Prerequisites

- Node.js 22.9+ (tested on 24; Docker images and CI use 22)
- pnpm 9 (`npm install -g pnpm@9`, or `corepack enable pnpm` from an elevated shell)
- Git
- Docker and Docker Compose (MongoDB replica set for multi-document transactions, and Redis)

### Local setup

```bash
git clone <repository-url>
cd optiflow
git switch main
pnpm install
cp .env.example .env            # then set JWT_ACCESS_SECRET; never commit secrets
docker compose -f infra/docker-compose.yml up -d mongo redis seed
```

| Script | What it does |
| --- | --- |
| `pnpm lint` | ESLint over the whole workspace |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm test` | Unit and property tests (no services needed) |
| `pnpm test:integration` | API integration tests against Docker MongoDB/Redis |
| `pnpm test:e2e` | Full order → reserve → plan → approve → dispatch → deliver flow at API level |
| `pnpm build` | Builds api, worker and web |
| `pnpm seed` | Loads the sample dataset if the OptiFlow organization does not exist yet |
| `pnpm demo:benchmark` | Baseline vs optimized report from measured runs |

The full stack (web on :8080, API on :4000, worker, Redis, MongoDB; all bound to localhost)
runs with the following command. Set a private `JWT_ACCESS_SECRET` in `.env` first:

```bash
export JWT_ACCESS_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")"
docker compose -f infra/docker-compose.yml up -d --build
```

The full Docker stack starts a one-shot `seed` service after MongoDB becomes healthy. The schema
definitions in `apps/api/src/db/models.ts` are applied by `connectMongo()`, which creates the
collections and synchronizes indexes before sample data is inserted. The API and worker wait until
seeding finishes successfully. Inspect the result with `docker compose -f infra/docker-compose.yml logs seed`.
The seed command is safe to rerun against the named data volume and does not clear existing records.

The API refuses to start in production mode with a placeholder secret or without
`COOKIE_SECURE=true`.

### Running locally without Docker images

```bash
docker compose -f infra/docker-compose.yml up -d mongo redis seed
pnpm --filter @optiflow/api dev              # API on http://localhost:4000
pnpm --filter @optiflow/worker dev           # plan/benchmark/simulation jobs, events, expiry
pnpm --filter @optiflow/web dev              # web on http://localhost:5173
```

Set `JWT_ACCESS_SECRET` (32+ characters) in `.env` (copied from `.env.example`) first; the dev
scripts and `pnpm seed` load it when present. For a single process
with no Redis and no worker, start the API with `DISABLE_REDIS=true`; jobs then run in-process.

### Demo walkthrough (PRD §12)

`pnpm seed` creates organization **OptiFlow** (sign-in name `optiflow`):

- 3 warehouses and 5 SKUs;
- 20 vehicles and 20 drivers, plus 4 staff accounts;
- a synthetic road graph with 2,029 nodes and 11,558 edges, including a small disconnected island;
- 100 orders on 15 Dec 2026. The sample reserves 97; 3 remain pending because no warehouse is
  eligible for those destinations.

Every sample user has the password `optiflow-interview-password`, or whatever `DEMO_PASSWORD` is set
to.

#### Sample login credentials

Use organization `optiflow` and password `optiflow-interview-password` for every account.

| Role | Email | Opens on | What the role can do |
|---|---|---|---|
| Admin | `admin@optiflow.test` | Overview | Everything: users, warehouses, products, fleet, road graph, planning, audit log |
| Dispatcher | `dispatcher@optiflow.test` | Overview | Orders, reservations, planning, approval, dispatch, trip simulation |
| Warehouse operator | `warehouse-operator@optiflow.test` | Inventory | Stock receipts and adjustments, reserving orders; cannot publish plans |
| Analyst | `analyst@optiflow.test` | Overview | View dashboards, orders and plans (no changes); run benchmarks in the lab |
| Driver | `driver01@optiflow.test` … `driver20@optiflow.test` | My trips | Only their own assigned trips: acknowledge, start, arrive, deliver, report failure |

These are local demo accounts with a published password. Never use them, or `pnpm seed`, on a
shared or production system.

1. Sign in with organization `optiflow`, email `dispatcher@optiflow.test`, and password
   `optiflow-interview-password`.
   - The overview shows open orders, stock and exceptions.
2. **Planning → Generate plan.**
   - Choose 2026-12-15, then open the plan.
   - The baseline and optimized candidates are compared on identical inputs.
   - Every candidate is checked by the independent validator.
   - Unreachable island orders are listed with their reason codes.
3. **Approve**, then **Dispatch**.
   - Approval revalidates every input version first.
   - Dispatch consumes stock exactly once.
4. **Dispatch board → Simulate.**
   - The trip runs: positions move along the route and stops complete.
   - The overview updates live.
5. Sign in as a driver, for example `driver01@optiflow.test`, to see only that driver's trip.
6. To show stale-plan rejection:
   1. Generate another plan.
   2. As an admin, close a road with `POST /graphs/edges/status`, or adjust an order or
      vehicle.
   3. Approve the plan. The approval is refused with the list of changed inputs.

`pnpm demo:benchmark` regenerates `fixtures/reports/demo-benchmark.md` from measured runs.
It covers:

- baseline vs optimized planning on 10 seeded scenarios;
- route-query latency on graphs of 100, 1,000 and 10,000 nodes.

### Further documentation

- `docs/api.md`: endpoints, roles, errors, idempotency and events.
- `docs/decisions.md`: defaults chosen where the PRD left decisions open.
- `docs/limitations.md`: deferred P1/P2 scope and MVP simplifications.

## API Overview

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/auth/login` | Authenticate |
| POST / GET | `/orders` | Create or list orders |
| PATCH | `/orders/:id` | Update an order |
| POST | `/orders/:id/reserve` | Reserve inventory |
| POST | `/orders/:id/cancel` | Cancel eligible order |
| POST | `/inventory/adjustments` | Record stock adjustment |
| POST | `/graphs/import` | Validate and version road graph |
| POST | `/routes/shortest` | Compute shortest route |
| POST | `/plans` | Queue optimization |
| GET | `/plans/:id` | Retrieve candidate or progress |
| POST | `/plans/:id/approve` | Revalidate and approve plan |
| POST | `/plans/:id/dispatch` | Dispatch approved plan |
| POST | `/plans/:id/replan` | Request remaining-work plan (P1) |
| POST | `/trips/:id/events` | Record driver event |
| POST | `/benchmarks` | Queue benchmark |
| GET | `/benchmarks/:id` | Retrieve benchmark results |
| GET | `/analytics/summary` | Retrieve operational metrics |

All endpoints live under `/api/v1`. WebSocket events: `plan.progress`, `plan.ready`, `plan.failed`, `trip.updated`, `inventory.changed`.

## Testing and Benchmarking

- **Unit tests:** algorithm correctness, edge cases, heap invariants and constraint validation.
- **Property tests:** compare small shortest-path, assignment and knapsack cases with independent exact oracles.
- **Integration tests:** reservation races, idempotency, stale plans, queue retries and authorization.
- **End-to-end tests:** order → reserve → plan → approve → dispatch → deliver.
- **Performance tests:** seeded graphs with 100, 1,000 and 10,000 nodes; record hardware, runtime, memory and p95 latency.

Proposed acceptance targets (not measured results):

| Metric | Target |
| --- | --- |
| Published plan feasibility | 100% of hard constraints satisfied |
| CRUD latency | p95 < 300 ms |
| Route query latency | p95 < 500 ms on 10k vertices / 40k edges |
| Planning | Candidate or explicit timeout within 30 seconds for 100 orders / 20 vehicles |
| Distance improvement | Target 10% median reduction against a declared baseline on fixed fixtures |

Demo dataset: 3 warehouses, 20 vehicles and 100 orders. Publish only measured results with reproducible configurations; synthetic data does not establish real-world savings.

## Security and Reliability

Use password hashing, short-lived access tokens, rotating refresh tokens, input validation, role and tenant authorization, rate limiting and audit logging. Apply transactional inventory updates, idempotent operations, bounded retries, structured logs, health checks and tested backups. Never expose credentials or personal data in public demo fixtures.

## Development Roadmap

| Phase | Planned deliverable |
| --- | --- |
| Weeks 1–2 | Repository, authentication, schemas, seed data and reservation tests |
| Weeks 3–4 | Graph engine, shortest paths and route visualization |
| Weeks 5–6 | Fleet, packing, multi-stop planner and feasibility validation |
| Week 7 | Approval, dispatch and simulated tracking |
| Week 8 | Analytics and benchmark laboratory |
| Weeks 9–10 | Security, load testing, deployment and documentation |
| Weeks 11–14+ | Advanced algorithms, replanning and optional extensions |

The 10-week MVP estimate assumes one developer with full-stack familiarity. The 35+ algorithm goal is an extended target, not an MVP release dependency. Live GPS, advanced multi-tenant operation and research solvers are future scope.

## Development Guidelines

- Analyze the OptiFlow PRD before implementation and maintain alignment with approved requirements.
- Use the `main` Git branch for development; do not create or switch to other branches unless explicitly instructed.
- Preserve existing changes and review diffs before committing or pushing.
- Keep algorithms independent of database and framework code.
- Document input/output contracts, complexity, limitations and business use cases.
- Validate feasibility before publishing plans and report unserved orders explicitly.
- Run tests, linting, type checking and build verification before declaring work complete.
- Never fabricate benchmark results or claim unverified features.

## AI Development Experience

OptiFlow was built with **Code0** (CodeZero), an AI coding agent running in VS Code. Code0
follows a plan-first workflow: it reads the requirements, asks the developer about the
decisions that are theirs to make, writes a plan, and waits for a human to approve that plan
before changing any code. Throughout the build, the developer made the product decisions and
approved each step, while Code0 did the implementation and verification.

**How the work was organised**

- **Requirements to plan.** Code0 extracted the PRD from `OptiFlow_PRD.docx`. It then asked
  four decisions:
  - scope: the full P0 MVP, delivered in stages;
  - Docker for MongoDB and Redis;
  - pnpm with Vitest;
  - committing each completed phase to `main`.

  From those answers it produced a six-phase plan with 18 tasks. The developer approved the
  plan in the Code0 panel before any code was written.
- **Approved commands only.** After approval, Code0 could run only the verification commands
  listed in the plan (install, lint, typecheck, tests, build, seed, benchmark, Docker build and
  git commit). Every task was closed with evidence: the command that was run and its result.
- **One commit per phase.** Each phase was committed to `main` only after lint, typecheck and
  the relevant tests passed.
- **Specialist review.** Before the final commit, Code0 had two read-only reviewers check the
  code, a security reviewer and a code reviewer. It confirmed each finding against the code,
  fixed it, and added a regression test.
- **Honest reporting.** Code0 reported the problems it hit along the way rather than working
  around them silently:
  - Windows Application Control blocked Rollup's native binary; the fix was a WebAssembly
    override.
  - Docker Hub DNS lookups failed intermittently; retries succeeded.
  - Code0 accidentally overwrote the original README, then restored it.
  - Tests failed after changes made outside Code0; it stopped and reported them.

  Benchmark figures in this repository are measured, not estimated.

**What worked well, and what to watch**

- **Strengths.**
  - The approval gate kept the scope tied to the PRD.
  - Property tests against exact oracles caught algorithm errors early.
  - The independent reviews found real bugs that the passing test suite had missed.
- **Limits.**
  - AI-written code still needs review. The reviews found two stock-correctness bugs and
    several security gaps after all the tests were green.
  - Long sessions also hit the tool's daily usage limit.

## Tasks Completed with Code0

1. **Turning the PRD into an approved, phased plan.**
   - **Input:** the 12-section PRD.
   - **What Code0 did:** read it, asked the open decisions, and wrote a six-phase plan covering
     foundation, algorithm engine, API, planning and dispatch, web app, and demo and docs.
     Each phase was mapped to the PRD's acceptance criteria and had its own verification
     commands.
2. **Building the optimization engine (`packages/algorithms`).**
   - **Algorithms:** Dijkstra and A* with admissible heuristics, the Hungarian algorithm,
     0/1 knapsack, directed 2-opt, Held–Karp, and cheapest-insertion planning.
   - **Plan checker:** an independent plan validator.
   - **Tests:** property tests compare the results against exact oracles: Floyd–Warshall,
     brute-force assignment and subset enumeration.
3. **Concurrency-safe stock reservation and dispatch.**
   - **Reservations:** transactional, conditional MongoDB updates guarantee that two orders
     competing for the last unit cannot both reserve it (AC-01).
   - **Approval:** a plan is approved only after the versions of every input are revalidated,
     so stale plans are rejected (AC-14).
   - **Dispatch:** dispatch is idempotent and never decrements stock twice (AC-17).
   - **Tests:** each guarantee is covered by integration tests against a real replica set.
4. **Security and correctness review, then fixes.**
   - **Security findings:**
     - an out-of-memory risk in the login rate limiter;
     - a rate-limit bypass through `X-Forwarded-For`;
     - account enumeration through response timing;
     - unsafe Docker Compose defaults;
     - unfair job queues across tenants.
   - **Correctness findings:**
     - a reservation could expire while its order was planned, after which dispatch skipped
       consuming the stock;
     - idempotency keys could stay locked after a crash;
     - vehicles could be double-booked.
   - **Outcome:** every finding was fixed and covered by a regression test.
5. **Demo data and measured benchmarks.**
   - **Demo data:** a deterministic seed for the PRD's demo scenario (3 warehouses, 20 vehicles,
     100 orders).
   - **Benchmark:** `pnpm demo:benchmark` compares the baseline with the optimized planner on
     10 seeded scenarios and measures route-query latency.
   - **Results on synthetic data:** every candidate plan passed validation, and the median
     distance reduction was 20.4% against the PRD's proposed 10% target.

## Limitations

OptiFlow is a portfolio-scale MVP. It is meant to be run and demonstrated on your own machine,
not used as a production logistics service.

- **Runs locally only.**
  - **Not hosted:** it runs on your own machine, either through the local dev servers or Docker
    Compose. There is no public deployment, domain or HTTPS.
  - **Local services:** the Compose stack exposes the web app, API, MongoDB and Redis on
    `localhost` only.
  - **No database passwords:** MongoDB and Redis run without authentication, which is
    acceptable only on a local machine.
- **No Google Maps or real road data.**
  - **Map display:** maps use Leaflet with OpenStreetMap tiles purely as a visual backdrop.
    There is no Google Maps integration and no paid map API.
  - **Routing graph:** routes are calculated on a synthetic, seeded road graph (a grid city of
    about 2,000 nodes with one-way streets and a small disconnected island), not on real
    streets.
  - **No address lookup:** delivery addresses are not converted to coordinates. A destination
    is a graph node or a latitude/longitude pair, snapped to the nearest node.
  - **No traffic:** travel times come from the graph's fixed edge times, not from live or
    historical traffic.
- **Synthetic demo data.**
  - **Demo dataset:** warehouses, vehicles, drivers and orders are generated, not real.
  - **Benchmark results:** the figures in `fixtures/reports/demo-benchmark.md` come from that
    synthetic data on one machine. They are not evidence of real-world savings.
- **Simulated tracking.**
  - **No live GPS:** vehicle positions come from driver events in the app or from the built-in
    trip simulator.
  - **ETAs:** estimates based on the planned route, not guarantees.
- **Simplified operations.**
  - **Time zones:** all times are UTC; there is no time-zone support.
  - **Depots:** each order is served from one warehouse.
  - **Trips:** every trip starts and ends at that warehouse.
- **Features not yet built.**
  - Automatic replanning after road closures or breakdowns.
  - Retrying a failed delivery.
  - Fuzzy search.
  - Live GPS ingestion.
  - The optional algorithm-lab extras from the PRD.
- **Single-instance assumptions.** Rate limits and the route cache are held in memory per API
  process. Running several API instances would need shared, Redis-backed versions.

The full list, with the reasoning behind each decision, is in `docs/limitations.md` and
`docs/decisions.md`.

## Documentation

The OptiFlow Product Requirements Document (PRD v1.0) is the primary functional specification. Defaults chosen where the PRD leaves decisions open are recorded in `docs/decisions.md`; architecture, API, security and testing documentation is maintained in `docs/` as development progresses.
