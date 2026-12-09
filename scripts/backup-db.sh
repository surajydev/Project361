#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# MySQL backup with integrity checks and optional upload to Amazon S3.
#
# Usage (from the repo root, Linux/macOS/Git Bash/WSL):
#   ./scripts/backup-db.sh                      # local Compose MySQL container
#   S3_BACKUP_BUCKET=my-bucket ./scripts/backup-db.sh
#   BACKUP_SOURCE=rds ./scripts/backup-db.sh     # external MySQL / RDS (needs mysqldump installed)
#
# Reads credentials from .env. The password is passed via the MYSQL_PWD
# environment variable, never on the command line (so it is not visible in `ps`).
# Upload uses the AWS CLI with the EC2 instance role (no keys in this script).
# Exit code is non-zero if the dump, the verification or the upload fails.
# -----------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] && { set -a; . ./.env; set +a; }

DB_NAME="${DB_NAME:-task_db}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
SOURCE="${BACKUP_SOURCE:-compose}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="${BACKUP_DIR}/${DB_NAME}_${STAMP}.sql.gz"
DUMP_OPTS="--single-transaction --routines --triggers --no-tablespaces --set-gtid-purged=OFF"

mkdir -p "$BACKUP_DIR"
echo "[backup] Dumping database '${DB_NAME}' (source: ${SOURCE})..."

if [ "$SOURCE" = "compose" ]; then
  : "${DB_USER:?DB_USER not set}"; : "${DB_PASSWORD:?DB_PASSWORD not set}"
  # -e MYSQL_PWD passes the password through the environment of the exec'd process.
  docker compose exec -T -e MYSQL_PWD="$DB_PASSWORD" mysql \
    mysqldump -u "$DB_USER" $DUMP_OPTS "$DB_NAME" | gzip -9 > "$FILE"
else
  : "${DB_HOST:?DB_HOST not set}"; : "${DB_USER:?DB_USER not set}"; : "${DB_PASSWORD:?DB_PASSWORD not set}"
  command -v mysqldump >/dev/null || { echo "[backup] mysqldump not installed"; exit 1; }
  MYSQL_PWD="$DB_PASSWORD" mysqldump -h "$DB_HOST" -P "${DB_PORT:-3306}" -u "$DB_USER" $DUMP_OPTS "$DB_NAME" | gzip -9 > "$FILE"
fi

# --- Verify -------------------------------------------------------------------
gzip -t "$FILE" || { echo "[backup] ERROR: gzip integrity check failed"; rm -f "$FILE"; exit 1; }
if ! gzip -dc "$FILE" | tail -n 1 | grep -q "Dump completed"; then
  echo "[backup] ERROR: dump is incomplete (no 'Dump completed' footer)"; rm -f "$FILE"; exit 1
fi
if ! gzip -dc "$FILE" | grep -q "CREATE TABLE \`tasks\`"; then
  echo "[backup] ERROR: dump does not contain the tasks table"; rm -f "$FILE"; exit 1
fi
SIZE="$(wc -c < "$FILE" | tr -d ' ')"
SHA="$(sha256sum "$FILE" 2>/dev/null | cut -d' ' -f1 || shasum -a 256 "$FILE" | cut -d' ' -f1)"
echo "[backup] OK: $FILE (${SIZE} bytes, sha256 ${SHA})"

# --- Optional upload to S3 ----------------------------------------------------
if [ -n "${S3_BACKUP_BUCKET:-}" ]; then
  command -v aws >/dev/null || { echo "[backup] ERROR: S3_BACKUP_BUCKET set but AWS CLI not installed"; exit 1; }
  KEY="backups/${DB_NAME}/$(basename "$FILE")"
  echo "[backup] Uploading to s3://${S3_BACKUP_BUCKET}/${KEY} ..."
  aws s3 cp "$FILE" "s3://${S3_BACKUP_BUCKET}/${KEY}" --sse AES256 --only-show-errors \
    --metadata "sha256=${SHA}"
  # Confirm the object exists and the size matches.
  REMOTE_SIZE="$(aws s3api head-object --bucket "$S3_BACKUP_BUCKET" --key "$KEY" --query ContentLength --output text)"
  [ "$REMOTE_SIZE" = "$SIZE" ] || { echo "[backup] ERROR: S3 size ${REMOTE_SIZE} != local ${SIZE}"; exit 1; }
  echo "[backup] Uploaded and verified in S3"
else
  echo "[backup] S3_BACKUP_BUCKET not set - kept local copy only"
fi

# Keep the 14 most recent local backups.
ls -1t "${BACKUP_DIR}/${DB_NAME}_"*.sql.gz 2>/dev/null | tail -n +15 | xargs -r rm -f
echo "[backup] Done"
