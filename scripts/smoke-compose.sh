#!/usr/bin/env bash
#
# End-to-end smoke test for the container stack.
#
# It builds and starts docker-compose.yml, waits for /health/ready, registers a user, makes an
# authenticated call, creates a hotel and one booking against the local Stripe stand-in, and then
# tears the stack down. It is the CI counterpart to the unit/integration suites: those run the
# application in-process, this one runs the real images and the real network topology.
#
# Usage: bash scripts/smoke-compose.sh
#   SMOKE_KEEP=1     leave the stack running for inspection
#   API_PORT=...     override the published ports (the stack must still be able to reach itself)
#   POSTGRES_PORT=... override the host port for Postgres (default 55432, so it does not collide
#                     with a development stack already using 5432; the services use the internal
#                     network either way)
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-hotel-booking-smoke}"

API_PORT="${API_PORT:-5001}"
WEB_PORT="${WEB_PORT:-5174}"
ADMIN_PORT="${ADMIN_PORT:-5175}"
STRIPE_MOCK_PORT="${STRIPE_MOCK_PORT:-12111}"
POSTGRES_PORT="${POSTGRES_PORT:-55432}"
export POSTGRES_PORT
API="http://127.0.0.1:${API_PORT}"

tmp="$(mktemp -d)"
cookie_jar="$tmp/cookies.txt"

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    echo "==> Smoke test failed; dumping container state" >&2
    docker compose ps >&2 || true
    docker compose logs --no-color --tail=250 >&2 || true
  fi
  if [ "${SMOKE_KEEP:-0}" = "1" ]; then
    echo "==> SMOKE_KEEP=1; leaving the stack running (project ${COMPOSE_PROJECT_NAME})"
  else
    docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

json_get() {
  node -e '
    const fs = require("node:fs");
    const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const value = process.argv[2].split(".").reduce((current, key) => current?.[key], data);
    if (value === undefined || value === null) process.exit(1);
    process.stdout.write(String(value));
  ' "$1" "$2"
}

wait_for_url() {
  local name=$1 url=$2 attempts=${3:-90}
  for _ in $(seq 1 "$attempts"); do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then
      echo "==> ${name} is ready"
      return 0
    fi
    sleep 2
  done
  fail "timed out waiting for ${name} at ${url}"
}

request() {
  local method=$1 url=$2 body=${3:-} out=$4
  local args=(-sS -o "$out" -w "%{http_code}" -X "$method" -b "$cookie_jar" -c "$cookie_jar")
  if [ -n "$body" ]; then
    args+=(-H "content-type: application/json" --data "$body")
  fi
  curl "${args[@]}" "$url"
}

expect_status() {
  local actual=$1 expected=$2 file=$3 what=$4
  if [ "$actual" != "$expected" ]; then
    cat "$file" >&2 || true
    fail "${what} returned HTTP ${actual}, expected ${expected}"
  fi
}

echo "==> Building and starting the compose stack (project ${COMPOSE_PROJECT_NAME})"
docker compose up -d --build

wait_for_url "API readiness" "${API}/health/ready" 120
wait_for_url "web SPA" "http://127.0.0.1:${WEB_PORT}/healthz" 30
wait_for_url "admin SPA" "http://127.0.0.1:${ADMIN_PORT}/healthz" 30
wait_for_url "Stripe mock" "http://127.0.0.1:${STRIPE_MOCK_PORT}/health" 30

echo "==> Registering a smoke user"
email="smoke-$(date +%s)-$$@example.test"
password="SmokeTest-Pass-2026!"
register_body=$(node -e '
  process.stdout.write(JSON.stringify({
    firstName: "Smoke",
    lastName: "Test",
    email: process.argv[1],
    password: process.argv[2],
  }));
' "$email" "$password")
status=$(request POST "${API}/api/v1/auth/register" "$register_body" "$tmp/register.json")
expect_status "$status" "201" "$tmp/register.json" "POST /api/v1/auth/register"

echo "==> Calling an authenticated endpoint"
status=$(request GET "${API}/api/v1/me" "" "$tmp/me.json")
expect_status "$status" "200" "$tmp/me.json" "GET /api/v1/me"
[ "$(json_get "$tmp/me.json" "email")" = "$email" ] || fail "GET /api/v1/me returned another account"

echo "==> Creating a hotel to book"
hotel_name="Smoke Test Hotel $(date +%s)"
hotel_body=$(node -e '
  process.stdout.write(JSON.stringify({
    name: process.argv[1],
    city: "London",
    country: "United Kingdom",
    description: "Created by the compose smoke test.",
    type: ["Hotel"],
    facilities: ["Free WiFi"],
    pricePerNight: 125,
    starRating: 4,
    adultCount: 2,
    childCount: 1,
  }));
' "$hotel_name")
status=$(request POST "${API}/api/v1/manage/hotels" "$hotel_body" "$tmp/hotel.json")
expect_status "$status" "201" "$tmp/hotel.json" "POST /api/v1/manage/hotels"
hotel_id=$(json_get "$tmp/hotel.json" "_id")

echo "==> Creating one booking against the local Stripe stand-in"
check_in=$(node -e 'console.log(new Date(Date.now() + 10 * 86400000).toISOString())')
check_out=$(node -e 'console.log(new Date(Date.now() + 12 * 86400000).toISOString())')
booking_body=$(node -e '
  process.stdout.write(JSON.stringify({
    hotelId: process.argv[1],
    firstName: "Smoke",
    lastName: "Guest",
    email: process.argv[2],
    adultCount: 1,
    childCount: 0,
    checkIn: process.argv[3],
    checkOut: process.argv[4],
  }));
' "$hotel_id" "$email" "$check_in" "$check_out")
idempotency_key="smoke-$(node -e 'console.log(crypto.randomUUID())')"
status=$(curl -sS -o "$tmp/booking.json" -w "%{http_code}" \
  -X POST -b "$cookie_jar" -c "$cookie_jar" \
  -H "content-type: application/json" \
  -H "Idempotency-Key: ${idempotency_key}" \
  --data "$booking_body" "${API}/api/v1/bookings")
expect_status "$status" "201" "$tmp/booking.json" "POST /api/v1/bookings"
booking_status=$(json_get "$tmp/booking.json" "status")
booking_reference=$(json_get "$tmp/booking.json" "publicReference")
[ "$booking_status" = "pending_payment" ] || fail "booking status is ${booking_status}, expected pending_payment"
json_get "$tmp/booking.json" "clientSecret" >/dev/null || fail "booking has no Stripe client secret"

echo "==> Confirming the Stripe stand-in received the PaymentIntent"
curl -fsS "http://127.0.0.1:${STRIPE_MOCK_PORT}/__mock/payment-intents" > "$tmp/intents.json"
intent_count=$(node -e '
  const fs = require("node:fs");
  const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  process.stdout.write(String(body.paymentIntents.length));
' "$tmp/intents.json")
[ "$intent_count" -ge 1 ] || fail "the Stripe stand-in received no PaymentIntent"

echo "==> Confirming the worker started"
worker_ready=0
for _ in $(seq 1 30); do
  if docker compose logs --no-color worker 2>/dev/null | grep -q "Background worker started"; then
    worker_ready=1
    break
  fi
  sleep 2
done
[ "$worker_ready" = "1" ] || fail "the worker did not report that it started"

echo "Compose smoke test passed: health, authenticated call, booking ${booking_reference} (${intent_count} PaymentIntent(s) at the mock)."
