#!/usr/bin/env bash
# End-to-end smoke test of the public library on a running server.
# It signs in as a super admin, creates a temporary category, publishes one clean file of that admin,
# confirms it with the password, checks the anonymous listing and download, reads the statistics,
# then withdraws the publication and deletes the category. Nothing else is changed.
#
# Usage (from a shell on the server or any host that can reach it):
#   EMAIL=admin@example.com FILE_ID=<clean file uuid> ./scripts/library-smoke.sh
# The password is asked for interactively and never printed.
set -euo pipefail

BASE="${BASE:-https://127.0.0.1}"
HOST_HDR="${HOST_HDR:-filehub.razaviedu.ir}"
EMAIL="${EMAIL:?set EMAIL to a super admin account}"
FILE_ID="${FILE_ID:?set FILE_ID to a clean file owned by that account}"

JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
read -rs -p "password for $EMAIL: " PASS; echo

json() { python3 -c "import sys,json; d=json.load(sys.stdin); print(d$1)"; }
ok() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; exit 1; }

# Authenticated call: cookies in $JAR, CSRF header on writes, Host/Origin for the public name.
api() {
  local method="$1" path="$2" body="${3:-}"
  local args=(-sk -b "$JAR" -c "$JAR" -X "$method" -H "Host: $HOST_HDR" -H "Origin: https://$HOST_HDR" -H "Content-Type: application/json")
  if [ "$method" != "GET" ]; then args+=(-H "X-CSRF-Token: $CSRF"); fi
  if [ -n "$body" ]; then args+=(--data "$body"); fi
  curl "${args[@]}" "$BASE$path"
}

# 1) sign in
LOGIN="$(curl -sk -c "$JAR" -H "Host: $HOST_HDR" -H "Origin: https://$HOST_HDR" -H "Content-Type: application/json" \
  --data "$(python3 -c 'import json,sys; print(json.dumps({"email": sys.argv[1], "password": sys.argv[2]}))' "$EMAIL" "$PASS")" \
  "$BASE/api/v1/auth/login")"
CSRF="$(echo "$LOGIN" | json "['csrfToken']" 2>/dev/null || true)"
[ -n "$CSRF" ] || fail "sign-in (check EMAIL and password)"
ok "sign-in"

# 2) temporary category
CAT_NAME="smoke-$(date +%s)"
CAT="$(api POST /api/v1/admin/library/categories "{\"parentId\":null,\"name\":\"$CAT_NAME\"}")"
CAT_ID="$(echo "$CAT" | json "['id']" 2>/dev/null || true)"
[ -n "$CAT_ID" ] || fail "create category: $CAT"
ok "category created"

cleanup() {
  [ -n "${PUB_ID:-}" ] && api DELETE "/api/v1/library/publications/$PUB_ID" >/dev/null 2>&1 || true
  [ -n "${CAT_ID:-}" ] && api DELETE "/api/v1/admin/library/categories/$CAT_ID" >/dev/null 2>&1 || true
  rm -f "$JAR"
}
trap cleanup EXIT

# 3) publish the file (starts pending)
PUB="$(api POST /api/v1/library/publications "{\"targetKind\":\"file\",\"targetId\":\"$FILE_ID\",\"categoryId\":\"$CAT_ID\"}")"
PUB_ID="$(echo "$PUB" | json "['id']" 2>/dev/null || true)"
[ -n "$PUB_ID" ] || fail "publish (the file must be clean and yours): $PUB"
[ "$(echo "$PUB" | json "['status']")" = "pending" ] || fail "new publication must be pending"
ok "published as pending"

# 4) pending items are not public
PUBLIC_BEFORE="$(curl -sk -H "Host: $HOST_HDR" "$BASE/api/v1/library/categories/$CAT_ID/contents")"
[ "$(echo "$PUBLIC_BEFORE" | python3 -c 'import sys,json; print(len(json.load(sys.stdin)))')" = "0" ] || fail "pending publication is visible publicly"
ok "pending is hidden from the public library"

# 5) wrong password is refused
BAD="$(api POST "/api/v1/library/publications/$PUB_ID/confirm" '{"password":"definitely-wrong-password-123"}')"
echo "$BAD" | grep -q "password_invalid" || fail "wrong password was not refused: $BAD"
ok "wrong password refused"

# 6) correct password confirms
api POST "/api/v1/library/publications/$PUB_ID/confirm" "$(python3 -c 'import json,sys; print(json.dumps({"password": sys.argv[1]}))' "$PASS")" | grep -q '"ok":true' || fail "confirm with the right password"
ok "confirmed with password"

# 7) public listing and download
PUBLIC_AFTER="$(curl -sk -H "Host: $HOST_HDR" "$BASE/api/v1/library/categories/$CAT_ID/contents")"
echo "$PUBLIC_AFTER" | grep -q "$PUB_ID" || fail "confirmed publication is not listed publicly"
ok "listed in the public library"

CODE="$(curl -sk -o /dev/null -w '%{http_code}' -H "Host: $HOST_HDR" "$BASE/api/v1/library/publications/$PUB_ID/download")"
[ "$CODE" = "200" ] || fail "anonymous download returned $CODE"
ok "anonymous download (200)"

# 8) statistics include the new download
STATS="$(api GET "/api/v1/library/stats")"
echo "$STATS" | grep -q "$PUB_ID" || fail "statistics do not include the publication"
ok "statistics include the publication"

echo "ALL CHECKS PASSED"
