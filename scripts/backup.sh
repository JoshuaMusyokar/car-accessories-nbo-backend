#!/usr/bin/env bash
# Backs up the database (pg_dump custom format) and uploaded images, keeping 14 days.
#
#   ./scripts/backup.sh                     # → /var/backups/car-accessories-nbo
#   BACKUP_DIR=/mnt/backups ./scripts/backup.sh
#
# Daily at 02:45 (sudo crontab -e):
#   45 2 * * * /srv/car-accessories-nbo/backend/scripts/backup.sh >> /var/log/can-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-/var/backups/car-accessories-nbo}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
env_value() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | tr -d '"' || true; }
DB_USER="$(env_value POSTGRES_USER)"; DB_USER="${DB_USER:-can}"
DB_NAME="$(env_value POSTGRES_DB)"; DB_NAME="${DB_NAME:-can_dev}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
umask 077

echo "$(date -u +%FT%TZ) → database ${DB_NAME}"
docker compose exec -T postgres pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$BACKUP_DIR/db-$STAMP.dump"

echo "$(date -u +%FT%TZ) → uploaded images"
docker compose exec -T api tar czf - -C /app uploads > "$BACKUP_DIR/uploads-$STAMP.tar.gz"

find "$BACKUP_DIR" -type f \( -name 'db-*.dump' -o -name 'uploads-*.tar.gz' \) -mtime +"$KEEP_DAYS" -delete
echo "$(date -u +%FT%TZ) ✔ $(du -sh "$BACKUP_DIR" | cut -f1) in $BACKUP_DIR"
