# HostelFix

Hostel maintenance reporting with an Express/Mongoose API and a Next.js frontend.
The product and API requirements are in the PRD. The frontend guide covers browser
tests and API configuration. [PRD](prd.md) · [Frontend guide](frontend/docs-frontend/README.md)

## Runtime and installation

The local toolchain targets Ubuntu 24.04 and 26.04 LTS on x86_64. GitHub Actions
uses Ubuntu 24.04. Use Node.js 24.14.0 and its bundled npm 11.9.0. The repository
pins Node in `.nvmrc`. Install Git, Bash, curl, tar, util-linux (for `flock`),
and the standard Ubuntu runtime libraries.

```bash
nvm install
nvm use
npm ci
npm ci --prefix frontend
npm exec --prefix frontend -- playwright install --with-deps chromium
```

The root lockfile covers the `backend` workspace. The frontend has its own
lockfile. The Playwright install can prompt for sudo to install Ubuntu system
packages. Run the following commands from the repository root.

## Local setup

```bash
(umask 077
 [[ -e backend/.env ]] || cp backend/.env.example backend/.env
 [[ -e frontend/.env.local ]] || cp frontend/.env.example frontend/.env.local)
mkdir -p -m 700 .local/uploads
```

In `backend/.env`, set `JWT_SECRET` to a private random value of at least 32
bytes. You can generate it locally with
`node -p "require('node:crypto').randomBytes(32).toString('hex')"`.
Set `UPLOAD_DIR` to the absolute path printed by `realpath .local/uploads`.
The example sets development mode, the local replica-set URIs, the frontend
origin `http://localhost:3000`, and HTTP cookies for development.
`frontend/.env.local` points to `http://localhost:5000/api/v1`. Use
`localhost` consistently for browser access.

```bash
npm run db:install
npm run db:start
npm run seed
npm run dev
```

Open `http://localhost:3000/login`. Generated login details are in
`.local/demo/DEMO.md`. Use a second terminal to inspect or stop the services.

```bash
npm run status
npm run health
npm run stop
```

The installer verifies the official MongoDB 8.0.34 Linux archive against a
pinned SHA-256 and places it under `tools/mongodb/`. It uses the Ubuntu 24.04
build. The project runs its own loopback-only `rs0` for development and tests.
MongoDB data, logs, and process ownership are stored under `.local/`.
Use `.local/mongodb-logs/mongod.log` for the default port.

### A port conflict with another MongoDB instance

The default port is 27017. If another service uses it, select a free port such
as 27018. Change both MongoDB URIs in `backend/.env` to use that port, and
export it in every terminal that runs tests or project commands.

```bash
export HOSTELFIX_TEST_PORT=27018
npm run db:start
npm run db:status
npm test
npm run db:stop
```

The alternate port stores its data and ownership metadata in
`.local/mongodb-test-<port>/`, with logs in its `mongodb-logs/` directory.
Tests write only to the verified `hostelfix_test` database on the chosen
port. Management aborts when an unrelated listener owns that port.

## Working P0 features

Students can register, sign in, manage profiles/passwords, report issues with up to
three private photos, edit submitted complaints, comment, reopen eligible resolutions,
close repairs, and leave feedback. Administrators can triage/reject reports, change
priority, assign staff, and view scoped operational dashboards. Assigned staff can
view private evidence, start work, resolve repairs, and track their queue.

Complaint and profile mutations use version checks. Comments and activity have
paginated history. Creation retries preserve idempotency keys for the same draft;
concurrent duplicate requests return one complaint. API responses are validated at
runtime. Access tokens stay in memory; refresh cookies are HttpOnly and rotated.

Modern browsers with Web Locks serialize refresh/login/logout across tabs. Logout
is broadcast across same-origin tabs. A local queue coordinates requests even when
Web Locks are absent, but cross-tab coordination requires Web Locks support.

## Verification commands

Root `test` starts/verifies the owned replica set and sequentially runs backend
unit/integration tests, frontend tests and browser regressions. It stops the
database afterward only if it started it. Configure backend development environment
values first. Package-level backend tests still require the owned database to be
running. Infrastructure failures fail the command; they are not reported as skips.

Stop the managed application with `npm run stop` before root or browser test
runs, then restart it afterward. Next.js permits one development server per
frontend checkout, so the test server on 3100 cannot share that lock with an
application server on 3000.

| Location      | Command                                    | Purpose                                                                                                       |
| ------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Root          | `npm test`                                 | Backend, frontend and browser suites, with owned database management.                                         |
| Root          | `npm run backend:test -- tests/unit`       | Backend unit suite through the root interface.                                                                |
| Root          | `npm run test:coverage`                    | Backend V8 coverage plus frontend and browser suites.                                                         |
| Root          | `npm run build --workspace backend`        | Syntax-check interpreted backend JavaScript; no bundle is needed.                                             |
| Root          | `npm run verify:production`                | Fresh production-only installation outside the checkout, startup and health probes against the owned test DB. |
| Root          | `npm run format:check`                     | Repository formatting.                                                                                        |
| Root          | `npm run format:check --workspace backend` | Backend formatting.                                                                                           |
| Frontend      | `npm test`                                 | Frontend unit/contract/session regression tests.                                                              |
| Frontend      | `npm run lint`                             | ESLint with zero permitted warnings.                                                                          |
| Frontend      | `npm run typecheck`                        | Next route generation and TypeScript.                                                                         |
| Frontend      | `npm run build`                            | Production build; requires an explicit HTTPS API URL.                                                         |
| Frontend      | `npm run format:check`                     | Frontend formatting.                                                                                          |
| Frontend      | `npm run test:browser`                     | Real browser flows using unique owned test accounts and exact-ID cleanup.                                     |
| Both packages | `npm audit`                                | Complete dependency audit, including development tools.                                                       |

Type generation and production builds require an HTTPS API URL. The following
placeholder is suitable for local build verification.

```bash
NEXT_PUBLIC_API_BASE_URL=https://api.hostelfix.example/api/v1 npm run frontend:typecheck
NEXT_PUBLIC_API_BASE_URL=https://api.hostelfix.example/api/v1 npm run build
```

Playwright runs headless Chromium against a frontend on 3100 and API on 5100.
It refuses occupied ports and cleans its isolated test data by ID. To check the
replica set or run the browser suite independently, start MongoDB first.

```bash
node scripts/mongodb/test-safety.js
node scripts/database.js verify
npm run test:browser --prefix frontend
```

GitHub Actions runs the same replica-set checks, test suites, build, seed
verification, lifecycle checks, and production-only API smoke test on Ubuntu.

## Production deployment

1. Provision an authenticated, TLS-protected MongoDB replica set with appropriate
   backups and transaction support. Use a random secret from a secret manager.
2. Set backend `NODE_ENV=production`, `COOKIE_SECURE=true`, an exact HTTPS
   `CORS_ORIGIN`, and an absolute durable `UPLOAD_DIR`. Configure HTTPS termination.
3. Use frontend/API hosts within the same site for `SameSite=Strict` refresh cookies.
   Host-only cookies are the default. If setting `COOKIE_DOMAIN`, it must match the
   frontend site and also be valid for the API host; avoid unnecessary domain sharing.
4. Set `TRUST_PROXY` only to actual proxy IPs/CIDRs or the narrowly applicable
   `loopback` value. Empty trusts no proxy. Booleans, hop counts and catch-all networks
   are rejected. Verify forwarded client IPs through the actual proxy.
5. Run `npm run db:ensure-indexes` against the intended deployment configuration.
   Production disables auto-index creation and refuses startup when declared indexes
   are missing or have incompatible uniqueness/TTL/partial-filter options. The migration
   adds indexes; it does not drop unrelated indexes.
6. Build the frontend with its real HTTPS `NEXT_PUBLIC_API_BASE_URL`. This value is
   bundled into browser assets: changing it requires a rebuild. Missing production
   configuration cannot silently fall back to localhost.
7. Install backend production dependencies with `npm ci --omit=dev` at root
   and frontend production dependencies with `npm ci --omit=dev --prefix frontend`
   after building. Root `npm start` starts both services under production backend
   configuration and leaves external MongoDB management to the deployment. Check both
   `/api/v1/health` and `/api/v1/health/ready`.
8. Verify real HTTPS/cookie behavior, monitoring, backup restoration and rollback in
   staging before routing production traffic.

On an Ubuntu VM, run the API and Next.js as a non-root service user under
systemd. Set the services' working directories and environments, give that user
write access to a private durable directory such as `/var/lib/hostelfix/uploads`,
and put a TLS reverse proxy in front of the services. Keep the production
database and services under the deployment's process manager.

Current rate limiting is in memory. Deploy a single API process unless shared rate
state is provided. Multiple API instances also require shared durable upload storage.
The cleanup worker removes old unreferenced UUID photo files with a safety grace
period; referenced files, recent writes, unrelated names and symbolic links are kept.
Database unavailability prevents cleanup rather than risking evidence deletion.

Next.js is pinned to the patched 16.4.5 release with matching ESLint configuration.
Recheck advisories before release; passing local tests does not verify production
credentials, real domains/cookies, load capacity or backup recovery.

## Demo data

`npm run seed` creates 3 demo hostels, 12 wings (`Block` records), 48 rooms,
84 students (7 per wing), 2 admins scoped to all demo hostels, and 15 staff
(3 each for ELECTRICAL, PLUMBING, FURNITURE, CIVIL and CLEANING). All accounts use
the application's password hashing and authorization conventions. The 84 initial
complaints have distinct owners/titles and dated model/audit history over roughly
the preceding 84 days: 45 CLOSED, 22 RESOLVED, 8 ASSIGNED, 7 IN_PROGRESS,
1 TRIAGED and 1 SUBMITTED. This is 67 finished and 17 open (79.8%/20.2%).
Every staff member has one open job and resolved history. Dashboards query these
records through the real scoped APIs.

Generated credentials and account emails are in `.local/demo/DEMO.md` and
`.local/demo/credentials.json`, both ignored by Git. Sign in at
`http://localhost:3000/login`. Passwords persist across resets unless overridden
with `HOSTELFIX_DEMO_STUDENT_PASSWORD`, `HOSTELFIX_DEMO_STAFF_PASSWORD`,
`HOSTELFIX_DEMO_ADMIN_PASSWORD` or `HOSTELFIX_DEMO_ENROLLMENT_PASSWORD` before
`reset:demo`; use at least 12 characters. Never deploy these accounts or files.

Plain seed is repeatable and preserves ready demo records, including workflow
changes. `reset:demo` removes only explicitly registered demo records and regenerates
their relative dates. Cleanup requires a verified local `hostelfix` database,
the checkout-bound `.local/demo/owner.json`, matching MongoDB ownership manifest
and matching per-record `demoSeedOwner`. It deletes exact IDs inside a transaction.
Missing/mismatched ownership or external references aborts cleanup. Production,
remote databases, unmarked legacy seeds and arbitrary user data are never reset.
If ownership files are lost, restore them from your local backup; do not delete or
rewrite the manifest to claim existing records. Legacy seed exports remain only
for isolated, marked backend test fixtures.

## Root commands

The orchestrator uses Node process handles,
PID metadata and an authenticated loopback control endpoint under
`.local/project-runtime/`. A second start reuses its supervisor and children.
Startup failures stop owned children; unrelated listeners are never adopted.
Ctrl+C stops children and a database started by that supervisor. Explicit `stop`
also stops the verified project database, retaining its files. Standalone package
servers started outside this interface are not claimed or stopped.

`dev` starts MongoDB, then backend with watch, then Next development server.
`start` uses backend's configured mode: in development it starts backend without
watch and Next dev; in production it starts the built frontend and leaves the
database external. `frontend:start` always requires an existing production build.
The supervisor retains its initial mode/configuration; stop before changing modes
or ports. Default URLs are API `http://localhost:5000/api/v1` and frontend
`http://localhost:3000`. Set `PORT`, `HOSTELFIX_FRONTEND_PORT` and the matching
`CORS_ORIGIN` for alternate ports. Production uses the deployed HTTPS API URL
embedded at build time.

| Command                                                  | Purpose                                                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `dev`, `start`, `stop`                                   | Complete application lifecycle                                                                       |
| `status`, `health`                                       | Ownership/PIDs/URLs and real DB/API/frontend health                                                  |
| `build`                                                  | Backend syntax validation and frontend production build                                              |
| `test`, `test:coverage`                                  | Full sequential suites; backend coverage for the latter                                              |
| `seed`, `reset:demo`                                     | Add/preserve demo, or safely clean and regenerate it                                                 |
| `backend:start`, `backend:dev`, `backend:stop`           | Managed backend lifecycle                                                                            |
| `backend:build`, `backend:test`, `backend:coverage`      | Syntax validation, tests, V8 coverage                                                                |
| `backend:format`                                         | Backend format check; no separate backend linter is configured                                       |
| `frontend:dev`, `frontend:start`, `frontend:stop`        | Managed frontend lifecycle                                                                           |
| `frontend:build`, `frontend:test`                        | Production build, frontend tests                                                                     |
| `frontend:lint`, `frontend:typecheck`, `frontend:format` | ESLint, types, formatting                                                                            |
| `db:install`, `db:start`, `db:stop`                      | Install and manage the checkout-owned Ubuntu MongoDB instance                                        |
| `db:status`, `db:health`, `db:init`                      | Ownership/status, ping, idempotent rs0 setup                                                         |
| `db:ensure-indexes`                                      | Existing deployment index migration; verify target configuration first                               |
| `db:seed`                                                | Alias of `seed`                                                                                      |
| `db:reset`, `seed:reset`                                 | Aliases of `reset:demo`; never a general database reset                                              |
| `demo:clean`, `demo:verify`, `demo:logins`               | Scoped cleanup, seed integrity checks, local login document                                          |
| `demo:verify:api`                                        | Real demo logins/workflow/dashboard and preservation checks; cleans demo on success, then run `seed` |
| `verify:lifecycle`                                       | Alternate-port lifecycle regression; requires application stopped, restores initial DB running state |
| `verify:production`                                      | Fresh backend production-only install/startup smoke test                                             |
| `format`, `format:check`                                 | Repository formatting write/check                                                                    |

To move retained data from an old checkout, use MongoDB Database Tools for a
logical backup and restore. Back up the private upload directory at the same
point and preserve storage-key filenames. Restore into an isolated replica set
and verify counts, indexes and attachments before cutover. Generate fresh
Ubuntu runtime metadata. Demo ownership is tied to the original checkout path,
so regenerate disposable demo data on a fresh instance.

## MongoDB structure and read-only exploration

Install `mongosh` separately if you want to inspect the data. Use the verified
port shown by `npm run db:status`.

```bash
mongosh "mongodb://127.0.0.1:27017/hostelfix?replicaSet=rs0"
```

```javascript
show dbs
use hostelfix
show collections
db.hostelfix_demo_ownership.find({}, { ids: 0 })
const demoOwner = db.hostelfix_demo_ownership.findOne({kind: 'demo-v2'})._id
db.hostels.find({demoSeedOwner: demoOwner}, {name: 1, code: 1})
db.blocks.find({demoSeedOwner: demoOwner}, {name: 1, hostelId: 1})
db.users.find({demoSeedOwner: demoOwner, role: 'STUDENT'}, {name: 1, email: 1, hostelId: 1, blockId: 1}).limit(10)
db.complaints.find({demoSeedOwner: demoOwner}, {title: 1, status: 1, priority: 1, ownerId: 1}).sort({createdAt: -1}).limit(10)
db.complaints.aggregate([{$match: {demoSeedOwner: demoOwner}}, {$group: {_id: '$status', count: {$sum: 1}}}])
const complaint = db.complaints.findOne({demoSeedOwner: demoOwner})
db.activities.find({complaintId: complaint._id}).sort({occurredAt: 1})
db.comments.find({complaintId: complaint._id}).sort({createdAt: 1})
db.feedbacks.find({complaintId: complaint._id})
exit
```

Collections are `users`, `sessions`, `hostels`, `blocks` (wings), `rooms`,
`categories`, `hostelpolicies`, `complaints`, `activities`, `comments`,
`attachments`, `feedbacks`, plus the demo ownership manifest. Students reference
hostel/block/room; staff reference hostel/categories; admins hold `adminHostelIds`.
Complaints reference owner, hostel, category, location, assignee/resolver and
attachments. Activities/comments/feedback reference complaint and actor/author.
`hostelfix_test` is separate and contains isolated test fixtures, never demo cleanup.
