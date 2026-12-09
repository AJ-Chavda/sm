# Portal data API (what the portal team needs to provide)

The marshal app pulls **ULBs, GVPs and high footfall areas** from the portal (and optionally toilets). The app calls the portal server-to-server; the browser never talks to the portal API.

## Settings (`/etc/swachhta-marshal.env`)

| Variable | Example | Meaning |
|---|---|---|
| `PORTAL_URL` | `https://portal.example.gov.in/api/sm` | Base URL. Empty = use the files in `backend/data/` |
| `PORTAL_API_KEY` | long random string | Sent as `Authorization: Bearer <key>`. Keep it out of git |
| `PORTAL_TIMEOUT_S` | `8` | Per request |
| `PORTAL_TTL_S` | `900` | A ULB's lists are fetched at most every 15 minutes |
| `PORTAL_TOILETS` | `0` | `1` = toilets also from the portal; `0` = `data/toilets.json` (the state Excel) |

If the portal is down or slow, the app uses the **last good answer** (saved in `storage/portal_cache/`), and if it never got one, the snapshot files. The marshal sees "portal (saved copy)" under the map.

## Endpoints (all `GET`, JSON, UTF-8)

Every list endpoint may return either a bare array or `{"as_of": "<ISO time>", "items": [...]}`. Rows without usable coordinates are skipped.

### `GET {PORTAL_URL}/ulbs`
```json
{"items": [{"ulb_code": "802445", "name": "Bhuj", "district": "Kachchh"}]}
```
`ulb_code` is the same code the SSO token carries (`ulb_code` claim) and the code in `Gujarat_ULBs.kml`. Names from the portal replace the boundary file's names. A ULB must have a boundary in `data/ulbs.json` to be usable.

### `GET {PORTAL_URL}/gvps?ulb_code=802445`
```json
{"as_of": "2026-12-07T06:00:00+05:30",
 "items": [{"id": "GVP4407", "name": "Near girls school", "lat": 21.4841, "lng": 70.9297,
            "status": "P", "reported_on": "2026-11-28"}]}
```
- `id`: unique within the ULB (stable: the app avoids re-assigning the same GVP within `COOLDOWN_DAYS`).
- `status`: `P` = garbage still reported (pending), `C` = cleaned. (`pending` / `cleaned` also accepted.)
- `lat`, `lng`: WGS84 decimal degrees.

### `GET {PORTAL_URL}/footfall?ulb_code=802445`
```json
{"items": [{"id": "HFA-12", "name": "Main bus stand", "category": "Bus stand", "lat": 21.48, "lng": 70.93}]}
```
High footfall areas (markets, bus / railway stations, hospitals, religious places…). Shown on the marshal's map and the dashboard; not assigned as daily checks.

### `GET {PORTAL_URL}/toilets?ulb_code=802445` (only if `PORTAL_TOILETS=1`)
```json
{"items": [{"id": "802445PTB0003", "address": "Near ST depot", "ward": "Ward 4", "lat": 23.25, "lng": 69.67}]}
```

## Testing before the real portal exists

With `DEV_LOGIN=1` the app itself serves a stand-in portal at `/mock-portal` that answers exactly as above from the local files:

```
DEV_LOGIN=1 PORTAL_URL=http://127.0.0.1:8010/mock-portal PORTAL_API_KEY=dev-portal-key npm run dev
```
The "portal path" test in `test/api.test.ts` checks the portal → saved copy → file fallback order.

## Toilets from the Excel

`Toilet_Location_ULB_wise.xlsx` → `backend/data/toilets.json`:
```
cd backend && npm run import-toilets -- "path/to/Toilet_Location_ULB_wise.xlsx"
```
The tool repairs coordinates typed without the decimal point (only when the repaired point is inside the ULB), places "Not in ULB Master" rows in the ULB whose boundary contains them, and lists every skipped row. Toilets outside their ULB boundary are shown on the map but not given as daily checks. Re-run it when the Excel changes, then restart the service.
