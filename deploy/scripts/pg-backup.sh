#!/usr/bin/env bash
# Daily PostgreSQL backup script (02:00 AM cron, retains last 14 backups)
# Usage: /opt/tiktok-shop/scripts/pg-backup.sh

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/tiktok-shop-pg}"
CONTAINER_NAME="${CONTAINER_NAME:-tiktok-shop-postgres}"
PG_USER="${POSTGRES_USER:-tiktok_user}"
PG_DB="${POSTGRES_DB:-tiktok_shop_db}"
RETENTION_COUNT=14
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/${PG_DB}_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[$(date -Iseconds)] Starting pg_dump for ${PG_DB}..."
docker exec "${CONTAINER_NAME}" pg_dump -U "${PG_USER}" -d "${PG_DB}" --no-owner --no-acl | gzip -9 > "${BACKUP_FILE}"

# Verify backup file is non-empty and valid gzip
if [ ! -s "${BACKUP_FILE}" ] || ! gzip -t "${BACKUP_FILE}"; then
  echo "[$(date -Iseconds)] ERROR: Backup verification failed for ${BACKUP_FILE}" >&2
  exit 1
fi

echo "[$(date -Iseconds)] Backup saved: ${BACKUP_FILE} ($(du -h "${BACKUP_FILE}" | cut -f1))"

# Retain only the newest 14 backups
ls -1t "${BACKUP_DIR}/${PG_DB}"_*.sql.gz 2>/dev/null | tail -n +$((RETENTION_COUNT + 1)) | xargs -r rm -f

echo "[$(date -Iseconds)] Backup cleanup completed (keeping latest ${RETENTION_COUNT} files)."
