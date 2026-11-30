#!/usr/bin/env bash
# 서버의 DB를 파일 하나로 뽑아 둔다 (docs/backup.md).
#   bash scripts/server/backup-db.sh
# - 저장하는 곳: ~/yconic-backups/db/yconic-<날짜>-<시각>.sql.gz  (YCONIC_BACKUP_DIR로 바꾼다)
# - 7일보다 오래된 것은 지운다. 다만 가장 최근 3개는 날짜와 상관없이 남긴다 (YCONIC_BACKUP_KEEP_DAYS)
# - 끝까지 뽑히지 않은 파일은 남기지 않는다
# 서버에서는 systemd 타이머(yconic-backup.timer)가 하루에 한 번 실행한다.
# pg_dump가 있어야 한다: sudo apt-get install postgresql-client-18  (DB와 같은 주 버전)
set -euo pipefail
umask 077

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
# DB 주소: 환경 변수 → API의 .env → 개발용 기본값 (packages/database/src/config.ts 와 같다)
url="${DATABASE_URL:-}"
if [ -z "$url" ] && [ -f "$repo/apps/api/.env" ]; then
  url="$(grep -E '^DATABASE_URL=' "$repo/apps/api/.env" | tail -n 1 | cut -d= -f2- || true)"
fi
url="${url:-postgres://yconic:yconic@localhost:5433/yconic}"

dir="${YCONIC_BACKUP_DIR:-$HOME/yconic-backups/db}"
keep_days="${YCONIC_BACKUP_KEEP_DAYS:-7}"
mkdir -p "$dir"
chmod 700 "$dir"

name="yconic-$(date -u +%Y%m%d-%H%M%S).sql.gz"
tmp="$dir/.$name.tmp"
trap 'rm -f "$tmp"' EXIT

# --clean --if-exists: 되살릴 때 있던 테이블을 지우고 다시 만든다. 소유자·권한은 담지 않는다 (다른 계정의 DB에도 되살릴 수 있게)
pg_dump --no-owner --no-privileges --clean --if-exists "$url" | gzip > "$tmp"

# 끝까지 뽑혔는지 확인한다 (pg_dump는 마지막 줄에 완료 표시를 남긴다)
if ! gzip -dc "$tmp" | tail -n 5 | grep -q "PostgreSQL database dump complete"; then
  echo "백업 실패: 파일이 끝까지 만들어지지 않았습니다." >&2
  exit 1
fi
mv "$tmp" "$dir/$name"

# 오래된 백업 지우기. 최근 3개는 늘 남긴다
ls -1t "$dir"/yconic-*.sql.gz 2>/dev/null | tail -n +4 | while read -r old; do
  if [ -n "$(find "$old" -mtime +"$keep_days" -print)" ]; then rm -f "$old"; fi
done

count="$(ls -1 "$dir"/yconic-*.sql.gz | wc -l)"
echo "백업했습니다: $dir/$name ($(du -h "$dir/$name" | cut -f1)), 보관 중 ${count}개"
