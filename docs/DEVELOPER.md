# Swachhta Marshal app: developer guide

**For:** the developer who will run, extend and maintain this app.

## What it does

One Swachhta Marshal (SM) per ULB. Every day the marshal:

1. Opens the app from the portal (single sign-on, see `SSO.md`) and lands on their own ULB.
2. Taps **Start duty**. The time, GPS point and whether it is inside the ULB boundary are recorded.
3. Gets **5 random GVPs + 2 random public toilets** for the day, picked by the server. They go to each one and take a GPS-stamped photo, then mark *Cleaned / Garbage present* (GVP) or *Clean / Dirty* plus a checklist (toilet).
4. Sees **every GVP, high footfall area and toilet of the ULB** on a large map (layers can be switched on/off, full-screen).
5. Optionally records other inspections (Zero GVP, door-to-door, visible cleanliness, legacy waste, bulk waste generator), with violation and plastic seized.
6. Records **fines** in the Fine tab: violation photo, any amount (cash, with receipt photo when charged), plastic seized (kg), and checks against false entries (see `FINES.md`).
7. Taps **Stop duty**.

The route is recorded while on duty. The state office sees all ULBs on a dashboard, reviews fines (approve / reject) and can export Excel.

**Where the data comes from:** ULBs, GVPs and high footfall areas from the **portal** (`PORTAL_URL`, contract in `PORTAL_API.md`); toilets from **Toilet_Location_ULB_wise.xlsx** (`data/toilets.json`); boundaries from `Gujarat_ULBs.kml`.

## Layout

```
swachhta-marshal/
  backend/              Node.js 20+, TypeScript, Express 5, SQLite (better-sqlite3)
    src/server.ts       Starts the server (HOST, PORT)
    src/app.ts          Routes: auth, geo, places, photos; mounts the others; serves the built frontend
    src/sm.ts           Marshal API: today, duty, GPS track, GVP / toilet checks, inspections, history
    src/fines.ts        Fines: marshal API, checks, state office review, offence list, Excel
    src/admin.ts        State dashboard API + Excel export
    src/auth.ts         SSO token check, session tokens, roles
    src/assign.ts       Daily random GVP + toilet selection
    src/portal.ts       Place lists from the portal (cache + fallback) and the dev stand-in portal
    src/photos.ts       Photo storage: SHA-256, pixel size, time taken
    src/geo.ts          ULB boundaries, GVP list, point-in-polygon, distances
    src/db.ts           Schema (SQL), migrations and helpers
    src/http.ts         Errors ({"error": ...}) and request-field checks
    src/config.ts       All settings (environment variables) and India-time helpers
    data/ulbs.json      167 ULB boundaries (from Gujarat_ULBs.kml)
    data/gvps.json      Fallback GVP snapshot from SSK (4,254; used only when the portal is not configured / never reachable)
    data/toilets.json   Public toilets from Toilet_Location_ULB_wise.xlsx (tools/import-toilets.ts)
    data/footfall.json  Fallback high footfall list (empty: the real list comes from the portal)
    data/fine_rates.json  First-start offence list (no amount limits)
    test/api.test.ts    End-to-end API tests (node:test)
    tools/              make-sso-token.ts (portal reference), seed-demo.ts (demo data), import-toilets.ts
  frontend/             React 19 + TypeScript + Vite, MapLibre maps; installable PWA
    src/sm/             Marshal app (duty, GVPs, camera, inspections, history)
    src/admin/          State dashboard (KPIs, map, trends, ULB table, detail drawer)
    src/lib/            API client, offline upload queue, photo stamp, geometry
  docs/                 SSO.md, PORTAL_API.md, FINES.md, DEVELOPER.md, DEPLOY.md
```

## Run locally

```bash
# API on http://127.0.0.1:8010 (restarts on code changes)
cd backend
npm install
DEV_LOGIN=1 npm run dev          # PowerShell: $env:DEV_LOGIN='1'; npm run dev

# frontend (another terminal)
cd frontend
npm install
npm run dev            # http://localhost:5174 , proxies /api to :8010
# open http://localhost:5174/dev-login to sign in as any marshal or the state office
```

Demo data for the dashboard (separate database, never the real one):

```bash
cd backend
export DB_PATH=storage/demo.db PHOTO_DIR=storage/demo_photos FOOTFALL_FILE=storage/demo_footfall.json
npm run seed-demo                # DEMO_ULBS=10 DEMO_DAYS=5 for a smaller set
DEV_LOGIN=1 npm run dev
```

Tests:

```bash
cd backend && npm test           # API tests on a throwaway database
npm run typecheck                # TypeScript check of src, tools and tests
npm run build && npm start       # production build (dist/) and run
```

## Business rules (all in `backend/src/config.ts`)

| Setting | Default | Meaning |
|---|---|---|
| `GVPS_PER_DAY` | 5 | Random GVPs per ULB per day |
| `TOILETS_PER_DAY` | 2 | Random public toilets per ULB per day (only toilets inside the ULB boundary) |
| `COOLDOWN_DAYS` | 7 | Avoid giving the same GVP again within this many days, when the ULB has enough others |
| `GVP_RADIUS_M` | 50 | A GVP photo counts as **verified** only if taken within this distance of the GVP… |
| `NEED_ACC_M` | 10 | …and with GPS accuracy of this many metres or better. The camera's shutter is also locked until accuracy reaches this. |

**Random selection** (`assign.ts`): picked the first time the day's GVPs are needed (when the marshal opens the app), then fixed for the day. Uses the OS random source. Order:

1. pending GVPs (status P in SSK) inside the ULB boundary, skipping recent ones;
2. if not enough, cleaned GVPs (status C), to check nobody dumps there again;
3. if the ULB has no GVPs, a random point inside the boundary;
4. then `TOILETS_PER_DAY` toilets inside the boundary, skipping recent ones. A ULB with no toilet on record simply gets none.

Fine rules (amount limits, photo checks, flags): see `FINES.md`.

**Duty**: one per marshal per day (India time). After Stop, no more photos, inspections or route points for that day.

**Verification is recalculated on the server** from the uploaded GPS point, so a modified app cannot mark a far-away photo as verified. The photo itself carries a burned-in stamp (place, Plus Code, lat/long, accuracy, time, inside/outside, GVP, remark, satellite mini-map) and EXIF GPS.

## Offline behaviour

- Photos, inspections, route points and duty start/stop are written to an **IndexedDB queue on the phone** first, then uploaded (`src/lib/queue.ts`).
- With no network they wait and retry every 30 seconds and when the phone comes back online. The header shows "N to upload".
- If the server refuses an item (e.g. duty already stopped), it is dropped and the marshal is told why.
- Today's GVPs and the ULB boundary are cached, so the app opens without a network once it has loaded that day.
- The photo stamp works offline (Plus Code is computed on the phone; address and satellite map are used from cache when available).

## Database (SQLite, `src/db.ts`)

| Table | One row per |
|---|---|
| `users` | portal user who has signed in (id = SSO `sub`) |
| `sso_used` | SSO token id already used (stops replay) |
| `duties` | marshal per day: start/stop time, GPS, inside flags, route length |
| `track` | GPS point recorded during duty |
| `assignments` | random GVP / toilet given to a ULB on a day (`kind`, `ref_id`, `info`), plus the result (status, toilet `checks`, photo, distance, verified) |
| `inspections` | other inspection: objective, place, status, violations, plastic kg, remark, photo (`fine`/`receipt` columns are kept for old data; fines live in `fines`) |
| `photos` | uploaded JPEG (file on disk under `PHOTO_DIR/<date>/<ulb>/<id>.jpg`), with `sha256`, `taken_at`, `w`, `h` |
| `fines` | one fine: offence, amount, offender, receipt, both photo ids, GPS, flags, review status |
| `fine_rates` | offence list with min / max amount |
| `fine_audit` | every create / approve / reject / reopen of a fine |

A database from version 1.0 is upgraded automatically at start (`migrate()` in `db.ts`).

SQLite in WAL mode is enough for ~170 marshals. To move to PostgreSQL, keep the same tables (the SQL is standard), replace the helpers in `db.ts` (`rows`, `one`, `run`, `tx`) with a `pg` pool version (they become async), and change `?` placeholders to `$1, $2 …`.

## API

Request and response shapes: the route handlers in `src/*.ts` (each has a one-line comment) and `test/api.test.ts`, which calls every route.

| Method | Path | Who | Purpose |
|---|---|---|---|
| POST | `/api/auth/sso` | anyone with a portal token | exchange the SSO token for a session |
| GET | `/api/me` | signed in | current user |
| GET | `/api/sm/today` | sm | today's duty, 5 GVPs + 2 toilets, inspections, rules |
| GET | `/api/places/{code}` | sm (own ULB) / state_admin | all GVPs, high footfall areas and toilets of a ULB, with source (portal / saved copy / file) |
| POST | `/api/sm/duty/start` · `/stop` | sm | `{lat, lng, acc}` |
| POST | `/api/sm/track` | sm | `{points: [{lat, lng, acc, t}]}` while on duty |
| POST | `/api/sm/assignments/{id}` | sm | multipart: `photo` (JPEG), `status` cleaned/garbage (GVP) or clean/dirty (toilet), `checks` (JSON list, toilet), `remark`, `lat`, `lng`, `acc`, `taken_at` |
| POST | `/api/sm/inspections` | sm | multipart: objective, place, status, violations (JSON list), plastic_kg, remark, lat, lng, acc, optional `photo` |
| GET | `/api/sm/fine-rates` | sm | offences, payment modes (cash), offender types |
| GET | `/api/sm/fines?days=1` | sm | own fines |
| POST | `/api/sm/fines` | sm | multipart: `client_id`, offence_code, amount (≥ 0), plastic_kg, offender_name, offender_mobile, offender_type, place, payment_mode (cash), receipt_no + `receipt` JPEG (when amount > 0), remark, lat, lng, acc, taken_at, device_now, `evidence` (JPEG) |
| GET | `/api/sm/history` | sm | last 30 duty days |
| GET | `/api/geo/ulb/{code}` | signed in | one ULB boundary |
| GET | `/api/geo/ulbs` | state_admin | all boundaries (dashboard map) |
| GET | `/api/photos/{id}` | sm (own ULB) / state_admin | the photo |
| GET | `/api/admin/day?date=` | state_admin | every ULB for a day + totals |
| GET | `/api/admin/ulb/{code}?date=` | state_admin | one ULB: duty, route, GVP photos, inspections, 30-day history |
| GET | `/api/admin/trend?days=30` | state_admin | daily totals |
| GET | `/api/admin/export?date=` | state_admin | Excel (Summary, ULB status, Inspections, Fines) |
| GET | `/api/admin/fines?from=&to=&ulb=&status=&flagged=` | state_admin | fines + totals (rejected not counted) |
| GET | `/api/admin/fines/{id}` | state_admin | one fine with audit, route, same offender's earlier fines |
| POST | `/api/admin/fines/{id}/review` | state_admin | `{action: approve/reject/reopen, note}` (reject needs a note) |
| GET · PUT | `/api/admin/fine-rates` | state_admin | read / replace the offence list (`code, name, active`) |
| GET | `/api/admin/fines-export?from=&to=` | state_admin | Excel of fines |

Errors come back as `{"error": "plain message"}` with the right HTTP status.

## Keeping the data current

- **GVPs, high footfall areas, ULBs**: live from the portal (`PORTAL_URL`, see `PORTAL_API.md`), re-fetched every `PORTAL_TTL_S`. `data/gvps.json` is only the fallback.
- **Toilets**: when `Toilet_Location_ULB_wise.xlsx` changes, run `npm run import-toilets -- <xlsx>` in `backend/` and restart. The tool prints rows it skipped (missing / wrong coordinates) so they can be corrected in the Excel.
- **Boundaries**: `data/ulbs.json`, made from `Gujarat_ULBs.kml` with `scripts/kml_to_ulbs.py` in the parent project.

## Extending

- **District / zone officer**: add a role in `auth.ts` (`Role`, `verifySso`), a `district` claim in SSO, and filter `dayRows()` in `admin.ts` by it.
- **More / fewer checks per day**: set `GVPS_PER_DAY`, `TOILETS_PER_DAY`. The marshal app and dashboard read them from `/api/config`.
- **Push GVP results back to SSK**: the `assignments` rows with `status='cleaned' AND verified=1` are the ones to report.

## Security notes

- Never set `DEV_LOGIN=1` on a public server. It lets anyone sign in as any marshal or the state office.
- `SSO_SECRET` and `SESSION_SECRET` must be long random values and different from each other.
- Photos are only served to signed-in users: a marshal sees only their ULB's photos, the state office sees all.
- Serve only over HTTPS (needed for camera and GPS anyway).
