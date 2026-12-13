#!/usr/bin/env bash
# Local HAIP on a Mac (docs/LOCAL_TESTING.md describes the same stack for Windows).
# Tools live in ~/.haip-tools (micromamba env: Python 3.12, Node 22, Postgres 16 + pgvector, Redis); no Docker needed.
# Database files: ~/.haip-tools/data (kept out of Desktop so iCloud never syncs a live database).
#
#   bash scripts/local/mac.sh start [--beat] [--reseed]   database, Redis, migrations, demo data, API, worker, website
#   bash scripts/local/mac.sh stop                        stops everything (data is kept)
#   bash scripts/local/mac.sh status                      what is running
#   bash scripts/local/mac.sh restart [api worker ...]    after editing backend/.env.local (default: api + worker)
#   bash scripts/local/mac.sh run api|worker|beat|frontend   one part in the foreground (for debugging)
#   bash scripts/local/mac.sh dev                         what .claude/launch.json runs: the rest in the background, website in front
#
# Only backend/.env.local is read (HAIP_ENV_FILE), never backend/.env. EXTERNAL_SERVICES=fake: nothing reaches a guest.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND="$REPO/backend"
FRONTEND="$REPO/frontend"
TOOLS="${HAIP_TOOLS:-$HOME/.haip-tools}"
DATA="$TOOLS/data"
LOCAL_DATA="$REPO/.local-data"
LOGS="$LOCAL_DATA/logs"
PIDS="$LOCAL_DATA/pids"
ENV_FILE="$BACKEND/.env.local"
PY="$BACKEND/.venv/bin/python"

export PATH="$TOOLS/env/bin:$PATH"
mkdir -p "$LOGS" "$PIDS" "$LOCAL_DATA/dumps"

load_env() {
  [ -f "$ENV_FILE" ] || { echo "backend/.env.local is missing."; exit 1; }
  set -a; . "$ENV_FILE"; set +a
  export HAIP_ENV_FILE="$ENV_FILE"
  export LOCAL_DATA_DIR="${LOCAL_DATA_DIR:-$LOCAL_DATA}"
  export PYTHONUTF8=1 PYTHONUNBUFFERED=1
  # Celery's prefork workers and macOS's fork safety check do not mix; the worker runs solo anyway.
  export OBJC_DISABLE_INITIALIZE_FORK_SAFETY=YES
  [ "${EXTERNAL_SERVICES:-}" = "fake" ] || { echo "backend/.env.local must keep EXTERNAL_SERVICES=fake."; exit 1; }
  case "$DATABASE_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "DATABASE_URL must point at the local database."; exit 1;; esac
}

psql_local() { PGPASSWORD=haip psql -h 127.0.0.1 -p 55432 -U haip -d "${2:-haip_local}" -v ON_ERROR_STOP=1 -tAc "$1"; }

start_db() {
  if ! pg_ctl -D "$DATA/pg" status >/dev/null 2>&1; then
    echo "Starting Postgres (127.0.0.1:55432)..."
    pg_ctl -D "$DATA/pg" -l "$DATA/pg.log" -w start >/dev/null
  fi
  if ! redis-cli -p 56379 ping >/dev/null 2>&1; then
    echo "Starting Redis (127.0.0.1:56379)..."
    redis-server --port 56379 --bind 127.0.0.1 --daemonize yes --dir "$DATA" --logfile "$DATA/redis.log" --save ""
  fi
}

running() { [ -f "$PIDS/$1.pid" ] && kill -0 "$(cat "$PIDS/$1.pid")" 2>/dev/null; }

run_part() {
  load_env
  case "$1" in
    api) cd "$BACKEND"; exec "$PY" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 ;;
    worker) cd "$BACKEND"; exec "$PY" -m celery -A app.workers.celery_app worker --pool=solo --loglevel=info \
              --queues=transcription,ai_scoring,whatsapp,call_ingest,default,replies,personal ;;
    beat) cd "$BACKEND"; exec "$PY" -m celery -A app.workers.celery_app beat --loglevel=info -s "$LOCAL_DATA/celerybeat-schedule" ;;
    frontend)
      cd "$FRONTEND"
      [ -x node_modules/.bin/next ] || npm ci --no-audit --no-fund
      # The browser talks to Next (3000), which proxies /api/v1 to the API; sign-in calls the API directly.
      export BACKEND_URL="http://127.0.0.1:8000" NEXT_PUBLIC_API_URL="http://localhost:3000"
      export AUTH_URL="http://localhost:3000" AUTH_TRUST_HOST=true
      exec npm run dev -- --port 3000 --webpack ;;
    *) echo "Unknown part: $1"; exit 1 ;;
  esac
}

start_part() {
  if running "$1"; then echo "  $1 already running"; return; fi
  printf '\n==== %s start %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$1" >> "$LOGS/$1.log"
  nohup bash "$0" run "$1" >> "$LOGS/$1.log" 2>&1 &
  echo $! > "$PIDS/$1.pid"
  echo "  $1 started (log: .local-data/logs/$1.log)"
}

stop_part() {
  if running "$1"; then
    local pid; pid="$(cat "$PIDS/$1.pid")"
    pkill -TERM -P "$pid" 2>/dev/null || true
    kill -TERM "$pid" 2>/dev/null || true
    echo "  $1 stopped"
  fi
  rm -f "$PIDS/$1.pid"
}

prepare() {
  load_env
  start_db
  echo "Migrating the local database to head..."
  (cd "$BACKEND" && "$PY" -m alembic upgrade head)
  # The Ask HAIP analyst needs its read-only role able to log in (migration 052 leaves that to the operator).
  psql_local "DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='haip_analyst_ro') THEN ALTER ROLE haip_analyst_ro WITH LOGIN PASSWORD 'haip_analyst_ro_local'; END IF; END \$\$;" >/dev/null
  if [ "${1:-0}" = 1 ] || [ "$(psql_local "SELECT count(*) FROM tenants WHERE slug='demo-caravans'")" = "0" ]; then
    echo "Seeding the demo business (the sign-in password is printed below, once)..."
    (cd "$BACKEND" && "$PY" scripts/seed_local_demo.py)
  fi
}

cmd="${1:-start}"; shift || true
case "$cmd" in
  dev)
    # For .claude/launch.json: everything in the background except the website, which runs here on port 3000.
    prepare 0
    start_part api; start_part worker
    exec bash "$0" run frontend
    ;;
  start)
    beat=0; reseed=0
    for a in "$@"; do case "$a" in --beat) beat=1;; --reseed) reseed=1;; esac; done
    prepare "$reseed"
    echo "Starting the app:"
    start_part api; start_part worker
    [ "$beat" = 1 ] && start_part beat
    start_part frontend
    echo
    echo "  App:          http://localhost:3000   (first page load compiles for about a minute)"
    echo "  API docs:     http://localhost:8000/docs"
    echo "  Fake outbox:  http://localhost:8000/dev/outbox   (everything that would have been sent)"
    echo "  Sign in:      owner@wanderwheel.example (or manager@ / agent@) with the demo password"
    echo "Stop everything with: bash scripts/local/mac.sh stop"
    ;;
  stop)
    for p in frontend beat worker api; do stop_part "$p"; done
    redis-cli -p 56379 shutdown nosave >/dev/null 2>&1 && echo "  redis stopped" || true
    pg_ctl -D "$DATA/pg" status >/dev/null 2>&1 && pg_ctl -D "$DATA/pg" -m fast stop >/dev/null && echo "  postgres stopped" || true
    ;;
  status)
    pg_ctl -D "$DATA/pg" status >/dev/null 2>&1 && echo "postgres: running" || echo "postgres: stopped"
    redis-cli -p 56379 ping >/dev/null 2>&1 && echo "redis: running" || echo "redis: stopped"
    for p in api worker beat frontend; do running "$p" && echo "$p: running" || echo "$p: stopped"; done
    ;;
  restart)
    # After editing backend/.env.local: bash scripts/local/mac.sh restart api worker
    [ $# -gt 0 ] || set -- api worker
    for p in "$@"; do stop_part "$p"; done
    sleep 2
    for p in "$@"; do start_part "$p"; done
    ;;
  run) run_part "${1:?api|worker|beat|frontend}" ;;
  *) echo "Usage: bash scripts/local/mac.sh start [--beat] [--reseed] | dev | stop | status | restart [parts] | run <part>"; exit 1 ;;
esac
