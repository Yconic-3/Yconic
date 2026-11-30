#!/usr/bin/env bash
# 백업 파일이 실제로 되살아나는지 확인한다 (docs/backup.md). 운영 DB는 건드리지 않는다.
#   bash scripts/server/verify-backup.sh [백업 파일]     파일을 주지 않으면 가장 최근 백업을 쓴다
# 임시 DB(yconic_restore_check)를 만들어 백업을 되살리고, 테이블마다 줄 수를 운영 DB와 견준 뒤 임시 DB를 지운다.
# 백업한 뒤에 운영 DB가 바뀌었으면 줄 수가 다를 수 있다 (그때는 "다름"이라고만 알려 준다).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
url="${DATABASE_URL:-}"
if [ -z "$url" ] && [ -f "$repo/apps/api/.env" ]; then
  url="$(grep -E '^DATABASE_URL=' "$repo/apps/api/.env" | tail -n 1 | cut -d= -f2- || true)"
fi
url="${url:-postgres://yconic:yconic@localhost:5433/yconic}"

dir="${YCONIC_BACKUP_DIR:-$HOME/yconic-backups/db}"
file="${1:-$(ls -1t "$dir"/yconic-*.sql.gz 2>/dev/null | head -n 1 || true)}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "백업 파일이 없습니다. 먼저 bash scripts/server/backup-db.sh 를 실행하세요." >&2
  exit 1
fi

check_db="yconic_restore_check"
base="${url%/*}"            # 마지막 /DB이름 을 뗀 주소
check_url="$base/$check_db"
cleanup() { psql "$url" -q -c "DROP DATABASE IF EXISTS $check_db" > /dev/null 2>&1 || true; }
trap cleanup EXIT

# 알림(NOTICE)은 보지 않는다: 임시 DB가 없으면 "없어서 건너뜀"이라고 알리는데, 정상이다
export PGOPTIONS="-c client_min_messages=warning"
psql "$url" -q -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $check_db" -c "CREATE DATABASE $check_db" > /dev/null
gzip -dc "$file" | psql "$check_url" -q -v ON_ERROR_STOP=1 > /dev/null

tables="$(psql "$check_url" -At -c "select tablename from pg_tables where schemaname = 'public' order by tablename")"
if [ -z "$tables" ]; then
  echo "확인 실패: 되살린 DB에 테이블이 없습니다." >&2
  exit 1
fi
echo "백업 파일: $file ($(du -h "$file" | cut -f1))"
printf '%-22s %10s %10s\n' "테이블" "백업" "지금 DB"
same=1
for t in $tables; do
  a="$(psql "$check_url" -At -c "select count(*) from \"$t\"")"
  b="$(psql "$url" -At -c "select count(*) from \"$t\"" 2>/dev/null || echo "-")"
  mark=""
  if [ "$a" != "$b" ]; then mark="  다름"; same=0; fi
  printf '%-22s %10s %10s%s\n' "$t" "$a" "$b" "$mark"
done
if [ "$same" = 1 ]; then
  echo "확인했습니다: 백업이 되살아나고, 테이블마다 줄 수가 지금 DB와 같습니다."
else
  echo "확인했습니다: 백업이 되살아납니다. 줄 수가 다른 테이블은 백업한 뒤에 바뀐 것입니다."
fi
