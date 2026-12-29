# Hotel Rate Comparator

A full-stack app that searches hotel rates from two mock supplier APIs in
parallel, orchestrated by a **Temporal** workflow, with a React + TypeScript
frontend.

## Architecture

```
frontend/   React + TypeScript (Vite) - search form, loading/error/result states
backend/    Node.js + TypeScript
  src/suppliers.ts     Mock Supplier A & B APIs (Express)
  src/activities.ts    Temporal activities that call the suppliers over HTTP
  src/workflows.ts     searchHotelsWorkflow - parallel fetch, timeout, retry, compare
  src/worker.ts         Temporal Worker process (runs the workflow/activities)
  src/server.ts         Express API: POST /api/search-hotels + mock supplier routes
  tests/                 Jest unit tests (activities, suppliers) + Temporal workflow tests
```

The Express server exposes both the public API (`/api/search-hotels`) and the
two mock supplier endpoints (`/supplierA/hotels`, `/supplierB/hotels`) from a
single process on port 4000. A separate **Temporal Worker** process polls the
`hotel-rate-comparator` task queue and executes the workflow/activities. The
server starts a workflow via the Temporal client and waits for its result.

## Prerequisites

- Node.js 18+ (tested on Node 20/26)
- [Temporal CLI](https://docs.temporal.io/cli) for a local dev server (no
  Docker required): https://temporal.io/setup/install-temporal-cli

Install the Temporal CLI, then confirm it's on your PATH:

```bash
temporal --version
```

## Setup

```bash
# from the repo root
npm run install:all
```

This installs dependencies in both `backend/` and `frontend/`.

## Running the app

You need **four** processes running (each in its own terminal):

### 1. Temporal dev server

```bash
temporal server start-dev
```

This starts a local Temporal server (and Web UI at http://localhost:8233) on
`localhost:7233`, which is what the worker and API server connect to.

### 2. Temporal Worker

```bash
cd backend
npm run dev:worker
```

### 3. API server (also serves the mock supplier endpoints)

```bash
cd backend
npm run dev:server
```

Listens on http://localhost:4000.

### 4. Frontend

```bash
cd frontend
npm run dev
```

Opens on http://localhost:5173. The dev server proxies `/api/*` requests to
`http://localhost:4000`.

### Convenience: run worker + server + frontend together

From the repo root (requires `npm run install:all` to have been run, and the
Temporal dev server to be running separately):

```bash
npm run dev
```

## Using the app

1. Open http://localhost:5173
2. Enter a city, check-in date, and check-out date
3. Submit — the form shows a loading state, then the cheapest hotel found
   (name, price, supplier), or a clear error message on failure.

### Triggering supplier scenarios manually

The mock suppliers read magic tokens out of the `city` field so you can
exercise specific behaviors end-to-end:

| City value           | Behavior                                                |
|-----------------------|----------------------------------------------------------|
| `ERROR_CITY`           | Supplier returns HTTP 500                                |
| `EMPTY_CITY`           | Supplier returns an empty hotel list                      |
| `SLOW_CITY`             | Supplier responds after 7s (triggers the workflow's 5s per-supplier cancellation) |
| `TIMEOUT_CITY`         | Supplier never responds within a reasonable window         |
| `FAIL_A_TWICE_CITY`    | Supplier A fails its first 2 requests, then succeeds (demonstrates the retry policy) |
| any other city         | Normal response with simulated network jitter              |

Tokens only need to appear as a substring of the city value (matched
case-insensitively), e.g. `Paris_ERROR_CITY`.

## Running tests

```bash
cd backend
npm test
```

This runs:
- **`tests/suppliers.test.ts`** - HTTP-level tests of the mock supplier routes
  (via supertest).
- **`tests/activities.test.ts`** - unit tests of the Temporal activities
  (mocked HTTP responses via `nock`, plus a real local HTTP server to verify
  cancellation aborts the in-flight request).
- **`tests/workflow.test.ts`** - Temporal workflow tests using
  `@temporalio/testing`'s `TestWorkflowEnvironment`, with mocked activities,
  covering every scenario in the assignment:

  **Basic scenarios**
  - Supplier A cheaper -> returns A's result
  - Supplier B cheaper -> returns B's result
  - Both return the same rate -> deterministically picks Supplier A
  - Supplier A fails, B succeeds -> returns B's result
  - Both suppliers fail -> workflow fails with a `BothSuppliersFailed` error
  - One supplier returns empty -> uses the available result
  - Both suppliers return empty -> fails with a `NoHotelsFound` error

  **Advanced scenarios**
  - One supplier takes >5s -> that call is cancelled (aborting its HTTP
    request on the worker) and the workflow proceeds with the result that
    arrived in time
  - Supplier A fails twice before succeeding -> still succeeds because the
    activity retry policy allows up to 3 attempts
  - The client cancels the request mid-way -> the workflow is cancelled and
    stops gracefully (propagates a `CancelledFailure`, no orphaned result)

The first run of `tests/workflow.test.ts` downloads a local Temporal test
server binary, so it needs network access and may take a little longer than
subsequent runs.

> **Note:** On some Node/Jest combinations, running the Temporal workflow
> tests requires the `--experimental-vm-modules` flag (used internally by the
> Temporal SDK's workflow bundler). If `npm test` reports `A dynamic import
> callback was invoked without --experimental-vm-modules`, run:
> ```bash
> NODE_OPTIONS=--experimental-vm-modules npm test
> ```
> (PowerShell: `$env:NODE_OPTIONS='--experimental-vm-modules'; npm test`)

## How the workflow works (`backend/src/workflows.ts`)

1. `fetchSupplierA` and `fetchSupplierB` activities are called **in
   parallel** via `Promise.all`.
2. Each call is wrapped with a **5-second timeout**. If a supplier doesn't
   respond in time, its `CancellationScope` is cancelled — this aborts the
   in-flight HTTP request on the worker (via an `AbortController` tied to the
   activity's cancellation signal) — and the workflow proceeds with whichever
   result is available.
3. Each activity has a **retry policy** (up to 3 attempts, exponential
   backoff), so transient supplier failures are retried automatically before
   being treated as a failure.
4. Outcomes are combined with `pickBestRate`:
   - If both suppliers failed, the workflow fails with `BothSuppliersFailed`.
   - If both returned no hotels, it fails with `NoHotelsFound`.
   - Otherwise the cheapest available hotel wins; ties are broken in favor of
     Supplier A.
5. If the **workflow itself is cancelled** (e.g. the HTTP client disconnects
   and the server calls `handle.cancel()`), the cancellation is detected and
   re-thrown rather than swallowed into a result, so the workflow ends in a
   `Cancelled` state instead of completing normally.

## Known limitations / assumptions

- The mock supplier endpoints and the public API share a single Express
  process for simplicity; in a real system the suppliers would be separate
  services.
- Supplier scenario simulation is driven by substring tokens in the `city`
  value rather than request headers or a config file — convenient for demos
  and tests, not meant to be a realistic supplier contract.
- The "FAIL_TWICE" simulation tracks attempt counts in an in-memory `Map`,
  so it resets whenever the API server process restarts.
- No persistent datastore — all hotel data is generated in memory
  (`backend/src/suppliers.ts`).
- No authentication/authorization; this is a demo-scoped app.
- The frontend has minimal styling per the assignment's requirements and is
  not responsive-tested beyond a simple centered layout.
- Workflow IDs use random UUIDs, so there's no idempotency/dedup on repeated
  searches for the same city/dates.
