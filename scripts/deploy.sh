#!/usr/bin/env bash
# Cloudflare 첫 배포 · 업데이트 배포 스크립트
# 사용법: (처음 한 번 `npx wrangler login`) 후  bash scripts/deploy.sh
# - D1 데이터베이스와 R2 버킷이 없으면 만들고, wrangler.jsonc 의 database_id 를 채웁니다.
# - DB 마이그레이션 적용 → 빌드 → 배포
# - 최초 관리자 생성용 SETUP_TOKEN 이 없으면 새로 만들어 한 번만 보여 줍니다.
set -euo pipefail
cd "$(dirname "$0")/.."

DB_NAME="ai-portfolio"
BUCKET="ai-portfolio-files"
WORKER="ai-portfolio"
W="npx wrangler"

echo "▶ Cloudflare 계정 확인"
$W whoami

if grep -q '"database_id": "00000000-0000-0000-0000-000000000000"' wrangler.jsonc; then
  echo "▶ D1 데이터베이스 준비 ($DB_NAME)"
  find_db_id() {
    $W d1 list --json 2>/dev/null | node -e '
      let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
        try { const db = JSON.parse(s).find(d => d.name === process.argv[1]); if (db) console.log(db.uuid); } catch {}
      });' "$DB_NAME"
  }
  DB_ID="$(find_db_id)"
  if [ -z "$DB_ID" ]; then
    $W d1 create "$DB_NAME" >/dev/null
    DB_ID="$(find_db_id)"
  fi
  [ -n "$DB_ID" ] || { echo "D1 ID를 찾지 못했습니다."; exit 1; }
  node -e '
    const fs = require("fs");
    const p = "wrangler.jsonc";
    fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("00000000-0000-0000-0000-000000000000", process.argv[1]));
  ' "$DB_ID"
  echo "  database_id = $DB_ID (wrangler.jsonc 에 저장됨 — 커밋해 두세요)"
fi

echo "▶ R2 버킷 준비 ($BUCKET)"
if ! $W r2 bucket list 2>/dev/null | grep -q "$BUCKET"; then
  $W r2 bucket create "$BUCKET"
fi

echo "▶ DB 마이그레이션"
$W d1 migrations apply "$DB_NAME" --remote

echo "▶ 빌드 · 배포"
npm run build
$W deploy

if ! $W secret list --name "$WORKER" 2>/dev/null | grep -q SETUP_TOKEN; then
  TOKEN="$(node -e 'console.log(require("crypto").randomBytes(24).toString("base64url"))')"
  printf '%s' "$TOKEN" | $W secret put SETUP_TOKEN --name "$WORKER"
  echo
  echo "============================================================"
  echo " 최초 관리자 만들기: 배포된 주소의 /setup 에서 아래 토큰 입력"
  echo "   $TOKEN"
  echo " (관리자를 만든 뒤에는 /setup 이 자동으로 막힙니다)"
  echo "============================================================"
fi
echo "✅ 완료"
