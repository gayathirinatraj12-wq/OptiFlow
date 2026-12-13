# OptiFlow API reference (v1)

Base path `/api/v1`. JSON in and out. All endpoints except `/auth/*` need
`Authorization: Bearer <accessToken>`. Request bodies are validated with the shared zod schemas
in `packages/contracts`.

## Conventions

- **Errors** always use the envelope `{ code, message, details?, requestId }`.

  | Status | Codes |
  |---|---|
  | 400 | `VALIDATION_ERROR`, `LIMIT_EXCEEDED` |
  | 401 | `UNAUTHENTICATED` |
  | 403 | `FORBIDDEN` |
  | 404 | `NOT_FOUND` |
  | 409 | `CONFLICT`, `STALE_VERSION`, `INSUFFICIENT_STOCK`, `IDEMPOTENCY_CONFLICT` |
  | 422 | `INVALID_TRANSITION`, `BUSINESS_RULE` |
  | 429 | `RATE_LIMITED` (with `retry-after`) |
  | 500 | `INTERNAL` |

- **Request ids.** Send `x-request-id` to correlate logs; the response always echoes one.
- **Pagination.** List endpoints take `?limit=1..100&cursor=…` and return
  `{ items, nextCursor }`. Results are newest first.
- **Optimistic concurrency.** Mutations of versioned records take `version`. A mismatch
  returns `409 STALE_VERSION`.
- **Idempotency.** Mutations accept an `Idempotency-Key` header (8–128 characters).
  - A repeat with the same body replays the stored response, with
    `idempotent-replay: true`.
  - A repeat with a different body returns 409.
  - Keys expire after 24 h.
  - `POST /plans/:id/dispatch` requires a key.
- **Units.** Grams, cm³, metres, seconds, minor currency units. Dates are ISO-8601 UTC.
- **Tenancy.** Every query is scoped to the caller's tenant. Records of other tenants are
  reported as 404.

## Auth

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/auth/login` | public | `{tenant, email, password}`. See [Login and session](#login-and-session). |
| POST | `/auth/refresh` | cookie | Needs the `x-csrf-token` header equal to the `of_csrf` cookie. |
| POST | `/auth/logout` | cookie | Revokes the refresh-token family and clears cookies. |
| GET | `/me` | any | Returns the token's user, tenant and role. |

### Login and session

**Login response.** `/auth/login` returns `{accessToken, expiresInSec, csrfToken, user}`.

**Cookies.** Login sets two cookies:

- `of_refresh`: HttpOnly, SameSite=Strict, path `/api/v1/auth`;
- `of_csrf`: readable by the page.

**Rate limit.** Login attempts are limited to `LOGIN_RATE_LIMIT` per
`LOGIN_RATE_WINDOW_SEC`, counted per IP + tenant + email.

**Refresh rotation.** Each refresh issues a new token and revokes the old one. Presenting a
token that was already rotated revokes the whole family.

## Master data

| Method | Path | Roles |
|---|---|---|
| GET | `/warehouses` | admin, dispatcher, warehouse operator, analyst |
| POST, PATCH | `/warehouses`, `/warehouses/:id` | admin |
| GET | `/products` | admin, dispatcher, warehouse operator, analyst |
| POST, PATCH | `/products`, `/products/:id` | admin |
| GET | `/vehicles` | admin, dispatcher, analyst |
| POST | `/vehicles` | admin |
| PATCH | `/vehicles/:id` | admin, dispatcher. A status change follows the vehicle state machine (maintenance excludes assignment). |
| GET, POST, PATCH | `/users`, `/users/:id` | admin. Admins cannot change their own role or deactivate themselves. |

## Orders and inventory

| Method | Path | Roles | Behaviour |
|---|---|---|---|
| POST | `/orders` | admin, dispatcher | Idempotent on `externalRef` (see [Order rules](#order-rules)). |
| POST | `/orders/import` | admin, dispatcher | `{rows: [...]}`, at most 5,000 rows. |
| GET | `/orders` | staff | Filters: `status`, `externalRef`, `id`. All use indexes. |
| GET | `/orders/:id` | staff | |
| PATCH | `/orders/:id` | admin, dispatcher | Version-checked (see [Order rules](#order-rules)). |
| POST | `/orders/:id/submit` | admin, dispatcher | DRAFT → PENDING. |
| POST | `/orders/:id/reserve` | admin, dispatcher, warehouse operator | Optional `{warehouseId, ttlSec}` (see [Reservation](#reservation)). |
| POST | `/orders/:id/cancel` | admin, dispatcher | `{version, reason?}` (see [Order rules](#order-rules)). |
| GET | `/inventory` | staff | Filters: `warehouseId`, `sku`. |
| POST | `/inventory/adjustments` | admin, warehouse operator | See [Inventory adjustments](#inventory-adjustments). |

### Order rules

**Create.** Returns 201 when the order is new. When the `externalRef` already exists, the
call returns 200 with the existing order.

**Import.** Each row is validated and created on its own. The response is
`{created, duplicates, failed, errors: [{row, externalRef, issues}]}`.

**Edit.** Items and destination can change only while the order is DRAFT or PENDING.

**Cancel.** Allowed from DRAFT, PENDING or RESERVED. It releases the reservation exactly once.
A PLANNED order returns 422: cancel its plan first.

### Reservation

1. **Rank warehouses.** Candidates are filtered by stock, opening hours and service region,
   then ranked by road-network cost.
2. **Exclude the unreachable.** Unreachable warehouses are excluded.
3. **Reserve.** Every SKU is reserved in one transaction.
4. **Errors.**
   - `409 INSUFFICIENT_STOCK` when no warehouse has the stock.
   - `422 BUSINESS_RULE` for other ineligibility. `details.candidates` explains each
     warehouse.

### Inventory adjustments

The body is `{warehouseId, sku, delta, reason}`, where `reason` is one of:

- `RECEIPT`
- `COUNT_CORRECTION`
- `DAMAGE`
- `RETURN`

An adjustment can never take stock below what is reserved; that returns 409.

## Road graph and routing

| Method | Path | Roles | Behaviour |
|---|---|---|---|
| POST | `/graphs/import` | admin | See [Graph import](#graph-import). |
| POST | `/graphs/edges/status` | admin, dispatcher | `{from, to, disabled}`. Closes or reopens an edge as a new graph version. |
| GET | `/graphs` | admin, dispatcher, analyst | Version history; one version is active. |
| GET | `/graphs/:id` | staff, driver | Nodes and edges of one version (used for maps). |
| POST | `/routes/shortest` | admin, dispatcher, analyst | See [Shortest route](#shortest-route). |

### Graph import

**Body.**

- `{name?, nodes: [{id, lat, lng}], edges: [...]}`.
- Each edge is `{from, to, distanceM, travelSec, restrictions?, disabled?, bidirectional?}`.

**Validation.**

- Rejects negative or non-finite weights, dangling edges and duplicate nodes. Every issue
  found is listed in `details`.
- Graphs are capped by `MAX_GRAPH_NODES` and `MAX_GRAPH_EDGES`.

**Result.** The import creates a new version, which becomes the active one.

### Shortest route

**Request.** `{from, to, weight: distance|time, algorithm: dijkstra|astar, avoid?: [tags], graphId?}`.

**Response.**

| Field | Meaning |
|---|---|
| `status` | `FOUND` or `UNREACHABLE`. |
| `nodes` | The path as a list of node ids. |
| `distanceM`, `durationSec` | Length and travel time of the path. |
| `expandedNodes` | How many nodes the search expanded. |
| `elapsedMs` | Compute time. |
| `cached` | Whether the answer came from the cache. |

**Rate limit.** Limited to `COMPUTE_RATE_LIMIT` requests per minute per tenant.

## Planning, dispatch and tracking

| Method | Path | Roles | Behaviour |
|---|---|---|---|
| POST | `/plans` | admin, dispatcher | See [Creating a plan](#creating-a-plan). Rate-limited. |
| GET | `/plans`, `/plans/:id` | admin, dispatcher, analyst | See [Plan contents](#plan-contents). |
| GET | `/plans/:id/export?format=json\|csv` | admin, dispatcher, analyst | Leaves out addresses and other personal data. |
| POST | `/plans/:id/approve` | admin, dispatcher | `{version}`. See [Approval](#approval). |
| POST | `/plans/:id/dispatch` | admin, dispatcher | See [Dispatch](#dispatch). |
| POST | `/plans/:id/cancel` | admin, dispatcher | `{version}`. Works from CANDIDATE or APPROVED and undoes an approval. |
| GET | `/trips`, `/trips/:id` | staff, driver | Drivers see only their own trips; others' trips return 404. |
| POST | `/trips/:id/events` | admin, dispatcher, driver | See [Trip events](#trip-events). |
| POST | `/trips/:id/simulate` | admin, dispatcher | Queues the MVP tracking simulation. |

### Creating a plan

**Body.** `{planningDate, orderIds?, vehicleIds?, deadlineMs, seed, weights}`.

**What it does.** Snapshots the current inputs and queues the plan job.

**Response.** Returns 202 with the plan id.

### Plan contents

A plan record carries:

- its status and progress;
- the candidate routes, with their legs;
- the objective;
- the baseline comparison;
- unserved orders, each with a reason code;
- the validation result;
- the algorithm and its version;
- the graph version;
- metrics and warnings.

### Approval

1. **Revalidate.** The graph, order, reservation and vehicle versions are all checked inside one
   transaction.
2. **Stale inputs.** If anything changed, the plan becomes STALE and the call returns
   `409 STALE_VERSION` with `details.reasons`.
3. **Commit.** Otherwise the approval creates the trips, moves the orders to PLANNED and the
   vehicles to ASSIGNED, and extends the reservations.

### Dispatch

- **Header.** Requires `Idempotency-Key`.
- **Stock.** Stock is consumed exactly once.
- **Repeats.** Calling it again returns the dispatched plan and changes nothing.

### Trip events

**Body.** `{sequence, type, stopId?, location?, observedAt, reason?}`.

**Event types.**

- `ACKNOWLEDGE`
- `START`
- `POSITION`
- `ARRIVE`
- `COMPLETE`
- `FAIL`

**Rules.**

- An event whose sequence is not above the last accepted one is ignored and returns
  `{ignored: true}`.
- A COMPLETE or FAIL event on the last open stop completes the trip.
- When the last trip completes, the plan completes.

## Analytics, benchmarks, audit

| Method | Path | Roles | Behaviour |
|---|---|---|---|
| GET | `/analytics/summary` | admin, dispatcher, analyst | See [Analytics summary](#analytics-summary). |
| POST | `/benchmarks` | admin, dispatcher, analyst | `{family, algorithms, size, seed, trials, warmup, timeoutMs}`. Returns 202. |
| GET | `/benchmarks`, `/benchmarks/:id` | admin, dispatcher, analyst | See [Benchmark results](#benchmark-results). |
| GET | `/audit` | admin | Every state transition, with actor and request id. |

### Analytics summary

**Contents.** The summary includes:

- order counts by status, and open, delivered, failed and cancelled totals;
- the number of unserved orders in the latest plan;
- the on-time rate and its denominator;
- planned and tracked distance;
- utilisation of weight and volume capacity;
- stock per warehouse;
- exception counts.

**Missing data.** Missing values are returned as `null`, never as 0.

### Benchmark results

**Report contents.** Each report carries:

- the seed and dataset hash;
- the environment and the algorithm version;
- per algorithm:
  - the status;
  - the number of trials completed;
  - median, p95, minimum and maximum runtime;
  - the peak heap growth;
  - the objective value.

**Timeouts.** A timeout is recorded as `TIMEOUT` with no invented metrics.

## Health

- `GET /healthz`: the process is up.
- `GET /readyz`: MongoDB, and Redis when enabled, are reachable. Returns 503 otherwise.

## Socket events

**Connecting.** Connect to the API origin with Socket.IO and pass `auth: { token: accessToken }`.

**Rooms.** Staff receive all of their tenant's events. Drivers receive only `trip.updated` for
their own trips.

**Events.**

- `plan.progress`
- `plan.ready`
- `plan.failed`
- `trip.updated`
- `inventory.changed`

**Payload.** Each event is `{eventId, type, tenantId, entityId, version, timestamp, data}`.

**Reconnects.** Clients should refetch from the API after reconnecting, because events are
hints, not the source of truth.
