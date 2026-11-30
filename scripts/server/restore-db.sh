#!/usr/bin/env bash
# 백업 파일로 운영 DB를 되살린다 (docs/backup.md). 지금 DB의 내용은 백업 시점의 내용으로 바뀐다. 되돌릴 수 없다.
#   bash scripts/server/restore-db.sh <백업 파일> --yes
# 실행하기 전에
#   1) API와 웹앱을 멈춘다:  sudo systemctl stop yconic-api yconic-agent yconic-web   (DB는 켜 둔다)
#   2) 되살린 뒤 다시 켠다:  sudo systemctl start yconic-api yconic-agent yconic-web
# 이 스크립트는 되살리기 직전에 지금 DB를 한 번 더 백업해 둔다 (잘못 되살렸을 때 돌아갈 수 있게).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
url="${DATABASE_URL:-}"
if [ -z "$url" ] && [ -f "$repo/apps/api/.env" ]; then
  url="$(grep -E '^DATABASE_URL=' "$repo/apps/api/.env" | tail -n 1 | cut -d= -f2- || true)"
fi
url="${url:-postgres://yconic:yconic@localhost:5433/yconic}"

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ] || [ "${2:-}" != "--yes" ]; then
  echo "사용법: bash scripts/server/restore-db.sh <백업 파일> --yes" >&2
  echo "지금 DB의 내용이 백업 시점의 내용으로 바뀝니다. 먼저 API·에이전트·웹앱을 멈추세요." >&2
  exit 2
fi
if ! gzip -dc "$file" | tail -n 5 | grep -q "PostgreSQL database dump complete"; then
  echo "이 파일은 끝까지 만들어진 백업이 아닙니다: $file" >&2
  exit 1
fi

echo "되살리기 전에 지금 DB를 백업합니다."
bash "$here/backup-db.sh"

echo "되살립니다: $file"
export PGOPTIONS="-c client_min_messages=warning"
# 하나라도 실패하면 전부 되돌린다 (--single-transaction)
gzip -dc "$file" | psql "$url" -q -v ON_ERROR_STOP=1 --single-transaction > /dev/null
echo "되살렸습니다. 이제 서비스를 다시 켜세요: sudo systemctl start yconic-api yconic-agent yconic-web"
