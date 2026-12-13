# Decisions and defaults

The PRD (§12) leaves several decisions open. This file records the default chosen for each one,
so behaviour is predictable, and marks which still need an owner before production.

| Topic | Default in this codebase | Where it lives | Status |
|---|---|---|---|
| Stock consumption | Stock is **consumed at dispatch** (FR-02 proposal). Reservation moves ACTIVE → CONSUMED and `onHand`/`reserved` both decrease in the same transaction. | API dispatch service | Decided (PRD proposal) |
| Reservation expiry | Default TTL 1 h (`RESERVATION_TTL_SEC`). An expiry job releases stock transactionally; TTL indexes never release stock. | API/worker | Decided |
| Delivery windows | Windows are **hard by default** (`window.hard = true`). Soft windows add lateness to the objective instead of failing validation. | contracts, algorithms | Decided |
| Objective | Lexicographic: (1) minimise priority-weighted unserved orders; (2) minimise `w_d·distance/D₀ + w_c·cost/C₀ + w_l·lateness/L₀`, normalised by the baseline values. Default weights `distance 1, cost 0.5, lateness 0.25`. Hard constraints are never traded for score. | `packages/algorithms/src/planning/objective.ts` | Default; tune with real data |
| Priority scale | Integer 1 (lowest) … 10 (highest), default 5. Unserved weight = priority. | contracts | Decided |
| Warehouse per order | One warehouse per order (MVP, FR-03). Split fulfilment is P1. | API reservation service | Decided |
| Destination snapping | A destination given as coordinates is snapped to the nearest graph node by straight-line distance. This is a convenience, not road-distance proof. | API orders service | Decided |
| Shifts and hours | Vehicle shifts and warehouse hours are seconds-of-day in UTC, anchored to the plan's planning date. | contracts | Decided; time zones are P1 |
| Failed delivery | Order FAILED may return to PENDING as a new attempt (`attempt` counter incremented); stock must be re-reserved. | contracts state machine | Decided |
| Map / road data provider | Synthetic seeded graph for the demo; OpenStreetMap raster tiles only as a visual backdrop in the web UI. | fixtures, web | **Open**: choose provider and licence before production |
| Operating region, data retention, hardware budget, team capacity | Not decided. | — | **Open** |
| Password hashing | bcrypt (cost 12) via `bcryptjs` (pure JS, no native build step on Windows/Alpine). | API auth | Decided |
| Tokens | 15-minute JWT access token (bearer header); 14-day rotating refresh token in an HttpOnly, SameSite=Strict cookie, stored hashed, with reuse detection; refresh guarded by double-submit CSRF token. | API auth | Decided |
