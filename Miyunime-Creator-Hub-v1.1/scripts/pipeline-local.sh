#!/usr/bin/env bash
# Menjalankan tahapan pipeline yang SAMA dengan .github/workflows/ci-cd.yml di komputer lokal, untuk latihan dan bukti:
#   install -> build -> unit test (gerbang 200) -> deploy (simulasi ke folder "live") -> smoke test
# Deploy hanya berjalan bila semua tahap sebelumnya lulus. Pemakaian (dari folder miyunime-creator-hub/):
#   bash scripts/pipeline-local.sh            # LIVE_DIR bawaan /tmp/miyunime-live-sim
set -u
LIVE_DIR="${LIVE_DIR:-/tmp/miyunime-live-sim}"
PORT="${PIPE_PORT:-3650}"
SHA="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo ?)"
MSG="$(git log -1 --format=%s 2>/dev/null | cut -c1-70)"
FAILED=""
declare -a ROWS
mkdir -p "$LIVE_DIR/releases"
OLD="$(cat "$LIVE_DIR/VERSION" 2>/dev/null || echo '(belum ada)')"

printf '\n PIPELINE  branch=%s  commit=%s\n           "%s"\n' "$BRANCH" "$SHA" "$MSG"
printf ' %s\n' "------------------------------------------------------------"

stage() { # nama, perintah...
  local name="$1"; shift
  if [ -n "$FAILED" ]; then ROWS+=("SKIPPED  $name  (dilewati: tahap '$FAILED' gagal)"); printf ' [ - ] %-34s DILEWATI\n' "$name"; return; fi
  local t0=$(date +%s) out; out=$("$@" 2>&1); local code=$?; local dt=$(( $(date +%s) - t0 ))
  printf '%s\n' "$out" | grep -v -i 'experimentalwarning\|trace-warnings' > "/tmp/stage-$(echo "$name" | tr -c 'a-z0-9' _).log"
  if [ $code -eq 0 ]; then ROWS+=("PASSED   $name  (${dt}s)"); printf ' [ OK ] %-33s %ss\n' "$name" "$dt"
  else ROWS+=("FAILED   $name  (${dt}s)"); printf ' [FAIL] %-33s %ss\n' "$name" "$dt"; FAILED="$name"; printf '%s\n' "$out" | grep -v -i 'experimentalwarning\|trace-warnings' | tail -12 | sed 's/^/        | /'; fi
}

deploy() {
  local rel="$LIVE_DIR/releases/$SHA"; rm -rf "$rel"; mkdir -p "$rel"
  cp -r dist/. "$rel/" || return 1
  ( cd "$rel" && DATABASE_FILE="$rel/smoke.db" npm run seed --silent >/dev/null 2>&1 ) || return 1
  ( cd "$rel" && PORT="$PORT" DATABASE_FILE="$rel/smoke.db" exec node src/server-main.ts >"$rel/server.log" 2>&1 ) & SRV=$!
  for _ in $(seq 1 30); do curl -sf "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 0.3; done
  local ok=1; curl -sf "http://127.0.0.1:$PORT/healthz" | grep -q '"ok"' || ok=0
  kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null
  rm -f "$rel/smoke.db"
  [ $ok -eq 1 ] || { echo "smoke test gagal"; return 1; }
  ln -sfn "$rel" "$LIVE_DIR/current"; echo "$SHA" > "$LIVE_DIR/VERSION"
}
smoke() { [ "$(cat "$LIVE_DIR/VERSION")" = "$SHA" ] && [ -f "$LIVE_DIR/current/src/server-main.ts" ]; }

install() { [ "${SKIP_INSTALL:-0}" = 1 ] && echo "dilewati (SKIP_INSTALL=1)" || npm install --no-audit --no-fund; }
stage "1. Install (npm install)"       install
stage "2. Build (build + build:vercel)"  bash -c "npm run build && npm run build:vercel"
stage "3. Unit test (gerbang 200)"     npm run test:gate
stage "4. Deploy ke live (simulasi)"   deploy
stage "5. Smoke test live"             smoke

printf ' %s\n' "------------------------------------------------------------"
NEW="$(cat "$LIVE_DIR/VERSION" 2>/dev/null || echo '(belum ada)')"
if [ -z "$FAILED" ]; then
  printf ' HASIL   : HIJAU. Deploy berhasil.\n VERSI LIVE: %s  ->  %s\n\n' "$OLD" "$NEW"; exit 0
else
  printf ' HASIL   : MERAH di tahap "%s".\n EFEK    : tahap setelahnya DILEWATI, tidak ada deploy.\n VERSI LIVE: %s (TIDAK BERUBAH, pengguna tetap memakai versi hijau terakhir)\n\n' "$FAILED" "$NEW"; exit 1
fi
