# VPS Production Deployment & Backup Runbook (`BE-11`)

## 1. Security & Firewall
- **Open ports:** `22` (SSH), `80` (HTTP -> HTTPS redirect + ACME), `443` (HTTPS).
- **Locked ports:** `5432` (PostgreSQL is never exposed externally; in production bind `127.0.0.1:5432:5432` or remove the host port mapping in `docker-compose.yml`).
- **Production `.env` settings:**
  - `NODE_ENV=production`
  - `COOKIE_SECURE=true`
  - `COOKIE_SAME_SITE=none` (if Frontend and API are on different domains) or `lax` (same site)
  - `CORS_ORIGINS="https://app.yourdomain.com"`
  - `CHROME_EXTENSION_ID="<YOUR_EXTENSION_ID>"`

## 2. Automated Setup
```bash
chmod +x deploy/scripts/setup-vps.sh deploy/scripts/pg-backup.sh
./deploy/scripts/setup-vps.sh api.yourdomain.com admin@yourdomain.com
```

## 3. Backup & Restore Verification
- **Schedule:** `0 2 * * *` (02:00 AM daily), keeps the latest **14** gzipped dumps in `/var/backups/tiktok-shop-pg/`.
- **Manual test backup:**
  ```bash
  sudo /opt/tiktok-shop/scripts/pg-backup.sh
  ```
- **Restore from backup:**
  ```bash
  gunzip -c /var/backups/tiktok-shop-pg/tiktok_shop_db_YYYYMMDD_HHMMSS.sql.gz \
    | docker exec -i tiktok-shop-postgres psql -U tiktok_user -d tiktok_shop_db
  ```
