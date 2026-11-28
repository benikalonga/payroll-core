# Payroll Core

**Offline-first payroll & HR engine** with progressive income tax, capped social security,
prorations, overtime and a **maker-checker** pay-run workflow. HR officers maintain employees and
attendance from any site, even offline; pay runs are computed by the server from the same shared
calculation engine the browser uses for instant previews.

## Features

* **Employee master data** referenced by opaque codes (`EMP-0001`) and placeholder labels
  (`EMPLOYEE_0001`). No names, IDs, bank details or contact data are stored - integrate your HRIS
  for those.
* **Optimistic concurrency** - every employee edit carries the version it was based on. If two
  officers edit the same record offline, the second sync becomes a visible **conflict** instead of
  a silent overwrite.
* **Configurable pay components** - fixed or %-of-base earnings and deductions, each flagged
  taxable and/or pensionable.
* **Policy per currency** - progressive tax brackets (JSON), employee/employer social security
  rates in basis points with a monthly ceiling, standard hours and overtime multiplier.
  *The seeded numbers are illustrative only - they are not any country's tax law.*
* **Deterministic calculation** (`computePayslip`) - calendar-day proration for joiners, leavers
  and unpaid absence; overtime from hourly rate; social security on capped pensionable pay; tax on
  taxable pay net of employee social security; banker's rounding everywhere.
* **Pay-run lifecycle** `DRAFT → APPROVED → PAID` with one run per period. Approval requires the
  `APPROVER` role **and** a different user from the preparer (segregation of duties). Attendance is
  locked once a run is approved.
* **GL hand-off** - `GET /api/payruns/:id/journal` returns a balanced journal (salaries, employer
  charges, net pay, withholding, social security) and `/summary` returns totals per component.
* Printable payslips available offline.

## Domain commands

| Command | Role | Rules |
| --- | --- | --- |
| `employee.upsert` | `HR` | version check, unique code, known department & components, exit ≥ hire |
| `attendance.record` | `HR` | period not locked by an approved run |
| `payrun.create` | `PAYROLL` | one run per period, computes all payslips in one transaction |
| `payrun.recompute` | `PAYROLL` | DRAFT only |
| `payrun.approve` | `APPROVER` | DRAFT only, approver ≠ preparer |
| `payrun.markPaid` | `PAYROLL` | APPROVED only |

## Data model (MariaDB)

`departments`, `pay_components`, `payroll_policies` (JSON brackets), `employees` (versioned, JSON
component assignments), `attendance (employee, period)`, `pay_runs` (unique period, totals,
approval trail), `payslips` (JSON lines + warnings).

## Sync scope

Single-company deployment: all rows are published unscoped. Use separate databases per
company/tenant.

> Try the maker-checker flow locally: prepare a run as `OPERATOR_001` with roles `HR,PAYROLL`, then
> switch the operator code to `OPERATOR_002` with role `APPROVER` in **Settings** and approve.

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict) end to end |
| Web client | React 18, React Router, Vite, `vite-plugin-pwa` (Workbox) |
| Offline store | IndexedDB via Dexie (`dexie-react-hooks` live queries) |
| API | Node.js 20+, Express, Zod validation |
| Database | MariaDB 10.6+ (InnoDB, utf8mb4) via the official `mariadb` connector |
| Tests | Vitest (pure domain logic in `packages/shared`) |
| Tooling | npm workspaces, `tsx` for dev, `tsup` for server builds. **No Docker required.** |

## Offline-first sync model

```
 ┌──────────── Browser / PWA ─────────────┐          ┌──────────── API (Express) ────────────┐
 │ React UI ──reads──▶ IndexedDB (Dexie)  │          │ POST /api/sync/push                    │
 │    │                     ▲             │  push    │   for each command (in order):         │
 │    └─ command ─▶ outbox ─┼─────────────┼────────▶ │   • idempotency check (mutationId)     │
 │       (+ optimistic row) │             │          │   • Zod validation + domain rules      │
 │                          │  pull       │          │   • write rows in ONE transaction      │
 │       change log ────────┴─────────────┼◀──────── │   • append snapshots to change log     │
 └────────────────────────────────────────┘          │ GET /api/sync/pull?since=<seq>         │
                                                     └──────────────── MariaDB ───────────────┘
```

* **Commands, not row diffs.** The client queues intent (`entity.op` + payload) in an outbox. The
  server is the source of truth and re-validates every command against current state, so
  business invariants hold even when devices were offline for days.
* **Exactly-once.** Every command carries a client-generated UUID `mutationId`; replays return the
  stored result (`sync_mutations` table), so flaky networks never double-post.
* **Optimistic UI.** Screens write a provisional row flagged `_pending` in the same Dexie
  transaction as the outbox entry. The authoritative snapshot from the change log replaces it.
* **Rejections are visible.** A command that breaks a rule is marked `rejected`/`conflict` and shown
  on the **Sync** screen where the operator can retry or discard it (discard removes the
  optimistic row).
* **Partitioned pull.** Change-log rows carry an optional `scope` (see below); a device only
  pulls the partitions listed in its `X-Sync-Scope` header.
* **Resilient loop.** Sync runs on start, on `online`/`visibilitychange`, every 15 s, with
  exponential backoff (max 5 min) on failure. The service worker precaches the app shell and
  never caches `/api` traffic.

## Getting started (no Docker)

Prerequisites: **Node.js ≥ 20.11** and a local or remote **MariaDB ≥ 10.6** server.

```bash
# 1. install all workspaces
npm install

# 2. configure the API (replace every CAPITALISED placeholder)
cp apps/server/.env.example apps/server/.env

# 3. create the database (if needed) and apply migrations
npm run db:migrate

# 4. load demo reference data (placeholders only, no real data)
npm run db:seed

# 5. start API (http://localhost:4000) + web app (http://localhost:5173)
npm run dev
```

The MariaDB user configured in `.env` needs `CREATE`, `ALTER`, `INDEX`, `SELECT`, `INSERT`,
`UPDATE`, `DELETE` on the `payroll_core` schema (plus `CREATE` on the server the first time, if the
migrator should create the database for you).

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API with hot reload (`tsx watch`) + Vite dev server with `/api` proxy |
| `npm run build` | Bundles the API to `apps/server/dist` and the PWA to `apps/web/dist` |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Vitest unit tests for the domain rules |
| `npm run db:migrate` | Applies `apps/server/migrations/*.sql` in order (checksummed) |
| `npm run db:seed` | Inserts placeholder reference data and publishes it to the change log |

Production: `npm run build`, then `node apps/server/dist/index.js` behind your reverse proxy,
and serve `apps/web/dist` as static files (with `/api` proxied to the Node process).

## Identity & security

This repository intentionally contains **no passwords, API keys, tokens or personal data**.

* The API expects to run **behind an identity-aware gateway** (OIDC proxy, mTLS, etc.) that
  verifies the user and injects `X-Actor-Id`, `X-Actor-Roles` and `X-Sync-Scope` from trusted
  claims. The web app's *Settings* screen lets you set these values for local development only.
* Records reference people and places by opaque codes (e.g. `OPERATOR_001`, `CUSTOMER_REF`).
  Any field that could hold personal data in a real deployment is represented by a
  CAPITALISED placeholder such as `ORG_NAME`, `CONTACT_PHONE` or `SITE_ADDRESS`.
* All configuration lives in `apps/server/.env` (git-ignored); `.env.example` only holds
  placeholders.
* Helmet security headers, strict CORS allow-list, 1 MB JSON body limit, parameterised SQL
  everywhere, and an append-only command log (`sync_mutations`) that doubles as an audit trail.

## Repository layout

```
.
├── apps/
│   ├── server/                 # Express API
│   │   ├── migrations/         # Versioned MariaDB DDL (001_sync_core.sql, 002_*.sql…)
│   │   └── src/
│   │       ├── db/             # pool, migrator, seed
│   │       ├── domain/         # command handlers (business rules, transactions)
│   │       ├── http/           # request context, error mapping
│   │       ├── routes/         # read-only/report endpoints
│   │       └── sync/           # push/pull engine + command registry
│   └── web/                    # React PWA
│       └── src/
│           ├── db/             # Dexie schema (local mirror + outbox)
│           ├── sync/           # sync manager, session headers
│           ├── pages/          # screens
│           └── components/
├── packages/
│   └── shared/                 # Zod schemas + pure domain logic used by both sides (unit-tested)
├── .github/workflows/ci.yml    # typecheck, test, build
└── LICENSE                     # MIT
```

## License

[MIT](./LICENSE) © 2026 benikalonga. Free to use, copy, modify, merge, publish, distribute, sublicense and sell, for any purpose, provided the copyright and licence notice are kept.
