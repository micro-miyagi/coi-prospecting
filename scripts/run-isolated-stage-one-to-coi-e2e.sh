#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/insurance-e2e.XXXXXX")"
data="$work/postgres"
port="$((20000 + RANDOM % 20000))"
default_test="artifacts/api-server/src/isolated-stage-one-to-coi.e2e.test.ts"
tests=("$@")
if [ "${#tests[@]}" -eq 0 ]; then
  tests=("$default_test")
fi
for test_file in "${tests[@]}"; do
  case "$test_file" in
    artifacts/api-server/src/*.test.ts) ;;
    *) echo "Only artifacts/api-server/src/*.test.ts test files are permitted." >&2; exit 2 ;;
  esac
  if [ ! -f "$root/$test_file" ]; then
    echo "Test file does not exist: $test_file" >&2
    exit 2
  fi
done

cleanup() {
  if [ -f "$data/postmaster.pid" ]; then
    pg_ctl -D "$data" -m immediate stop >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

mkdir -p "$work/home" "$work/tmp"
initdb -D "$data" --auth=trust --no-locale -U postgres >/dev/null
if ! pg_ctl -D "$data" -o "-h 127.0.0.1 -k $work -p $port" -l "$work/postgres.log" -w start >/dev/null; then
  cat "$work/postgres.log" >&2 || true
  exit 1
fi

env -i \
  PATH="$PATH" HOME="$work/home" TMPDIR="$work/tmp" NODE_ENV=test \
  DATABASE_URL="postgresql://postgres@127.0.0.1:$port/postgres" \
  pnpm --dir "$root" --filter @workspace/db run push-force

for test_file in "${tests[@]}"; do
  printf '\n=== Isolated test: %s ===\n' "$test_file"
  relative_test="../${test_file}"
  env -i \
    PATH="$PATH" HOME="$work/home" TMPDIR="$work/tmp" NODE_ENV=test \
    NODE_OPTIONS="--import=$root/scripts/isolated-network-guard.mjs" \
    DATABASE_URL="postgresql://postgres@127.0.0.1:$port/postgres" \
    pnpm --dir "$root" --filter @workspace/scripts exec tsx --test "$relative_test"
done