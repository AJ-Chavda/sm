# Deploying to a Linux server (Ubuntu 22.04 / 24.04)

**For:** whoever sets up the production server.

The API and the built web app run as one Node.js service (127.0.0.1:8010). Nginx in front gives HTTPS. The server needs **Node.js 20 or newer** (`node -v`).

## 1. Build (on any machine with Node 20+)

```bash
cd frontend && npm ci && npm run build      # web app  -> frontend/dist
cd ../backend && npm ci && npm test && npm run build   # API -> backend/dist
```

## 2. Copy to the server

```
/opt/swachhta-marshal/backend      (dist/, data/, package.json, package-lock.json)
/opt/swachhta-marshal/frontend/dist
/var/lib/swachhta-marshal/         (database + photos; created below)
```

```bash
# Node.js 20+ (e.g. from https://nodejs.org or the NodeSource packages)
cd /opt/swachhta-marshal/backend
npm ci --omit=dev        # installs the runtime packages for this server (SQLite driver is built for Linux here)
sudo useradd --system --home /var/lib/swachhta-marshal sm
sudo mkdir -p /var/lib/swachhta-marshal/photos && sudo chown -R sm:sm /var/lib/swachhta-marshal
```

## 3. Settings: `/etc/swachhta-marshal.env` (chmod 600, owner root)

```ini
SSO_SECRET=<same random value as the portal>
SESSION_SECRET=<a different random value>
SSO_ISSUER=swachhta-portal
SSO_AUDIENCE=swachhta-marshal-app
DB_PATH=/var/lib/swachhta-marshal/sm.db
PHOTO_DIR=/var/lib/swachhta-marshal/photos
FRONTEND_DIR=/opt/swachhta-marshal/frontend/dist
DEV_LOGIN=0
# portal data (docs/PORTAL_API.md); keep the key secret
PORTAL_URL=https://<portal>/api/sm
PORTAL_API_KEY=<long random key agreed with the portal team>
# optional rule changes
# GVPS_PER_DAY=5
# TOILETS_PER_DAY=2
# GVP_RADIUS_M=50
# NEED_ACC_M=10
```

Make secrets with: `openssl rand -base64 48` (or `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`)

`HOST` (default 127.0.0.1) and `PORT` (default 8010) set where the service listens. Keep it on 127.0.0.1 behind Nginx. The server refuses to start with `DEV_LOGIN=1` on any other address.

## 4. Service: `/etc/systemd/system/swachhta-marshal.service`

```ini
[Unit]
Description=Swachhta Marshal app
After=network.target

[Service]
User=sm
EnvironmentFile=/etc/swachhta-marshal.env
WorkingDirectory=/opt/swachhta-marshal/backend
ExecStart=/usr/bin/node /opt/swachhta-marshal/backend/dist/server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now swachhta-marshal
curl http://127.0.0.1:8010/api/config      # should answer
```

## 5. Nginx + HTTPS

```nginx
server {
    server_name marshal.example.gov.in;
    client_max_body_size 15m;                 # photos
    location / {
        proxy_pass http://127.0.0.1:8010;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

```bash
sudo certbot --nginx -d marshal.example.gov.in
```

Give the portal developer the address: `https://marshal.example.gov.in/sso#token=…` (see `SSO.md`).

## 6. Backups (daily)

```bash
# /etc/cron.daily/swachhta-marshal-backup
sqlite3 /var/lib/swachhta-marshal/sm.db ".backup '/backup/sm-$(date +%F).db'"
rsync -a /var/lib/swachhta-marshal/photos/ /backup/photos/
```

Photos are roughly 1–3 MB each. About 170 marshals × 3–6 photos a day is around 1–3 GB a day, so plan disk space or move old photos to cheaper storage.

## 7. Updating

Copy the new `backend/dist`, `backend/data`, `backend/package*.json` and `frontend/dist`, run `npm ci --omit=dev` in `backend/` if `package-lock.json` changed, then `sudo systemctl restart swachhta-marshal`. The database is upgraded automatically at start. Phones pick up the new web app on their next open (the service worker updates itself).

## 8. Data refresh

- GVPs / high footfall / ULBs come from the portal automatically (`PORTAL_URL`).
- Toilets: on a machine with the full backend (`npm ci`), `npm run import-toilets -- Toilet_Location_ULB_wise.xlsx`, copy the new `data/toilets.json`, then restart. Days already assigned keep their toilets.
- Fine offences can be edited in Dashboard → Fines → Offence list (no amount limits; cash only).
