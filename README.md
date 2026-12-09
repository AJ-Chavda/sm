# Swachhta Marshal

A daily duty app for Swachhta Marshals (one per ULB) and a dashboard for the state office.

- **Marshal (phone):** opens from the portal already signed in, on their own ULB → **Start duty** → today's **5 random GVPs + 2 random toilets** on a large map that also shows every GVP, high footfall area and toilet of the ULB → GPS-stamped photo at each (within 50 m, GPS ±10 m) → inspections → **fines** with violation photo + receipt photo → **Stop duty**. Works with weak network: everything is saved on the phone and uploads when online.
- **State office (desktop):** every ULB for any day: who started, GVPs and toilets verified, routes, photos, inspections. **Fines tab:** review every fine with its proof and automatic checks, approve / reject, edit the offence list. Gujarat map, 30-day trends, Excel export.
- **Data:** ULBs, GVPs and high footfall areas from the portal; toilets from `Toilet_Location_ULB_wise.xlsx`.

This is only the Swachhta Marshal app. The Swachhta Flying Squad field tool is a separate project.

| Read this | If you are |
|---|---|
| [docs/SSO.md](docs/SSO.md) | the portal developer adding the "Swachhta Marshal" link |
| [docs/PORTAL_API.md](docs/PORTAL_API.md) | the portal developer providing GVP / high footfall / ULB data |
| [docs/FINES.md](docs/FINES.md) | anyone deciding or checking fine rules and the false-data checks |
| [docs/DEVELOPER.md](docs/DEVELOPER.md) | the developer running or extending the app (rules, database, API, offline) |
| [docs/DEPLOY.md](docs/DEPLOY.md) | setting up the production server |

Quick start (development):

```bash
cd backend && npm install && DEV_LOGIN=1 npm run dev     # API on :8010 (Node 20+)
cd ../frontend && npm install && npm run dev               # another terminal
# open http://localhost:5174/dev-login
```
