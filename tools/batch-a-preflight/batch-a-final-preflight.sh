#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'

EXPECTED_BRANCH="batch-a-claude-exact"
EXPECTED_HEAD="f413bdfd5b756f74f70983a6b1abc5dc817b54dd"

REPO="$HOME/mrai-batch-a-final-check/repo"
CHECKER="$HOME/batch-a-safety-check.mjs"
LOGDIR="$HOME/mrai-batch-a-preflight-logs"

fail() {
  printf 'STOP: %s\n' "$*" >&2
  exit 1
}

[[ -d "$REPO/.git" ]] || fail "Isolated Git checkout does not exist"
[[ -f "$CHECKER" ]] || fail "Checker file does not exist"
[[ -f "$REPO/package.json" ]] || fail "package.json missing"

cd "$REPO"

git rev-parse --is-inside-work-tree >/dev/null ||
  fail "Invalid Git checkout"

BRANCH="$(git branch --show-current)"
HEAD="$(git rev-parse HEAD)"
REMOTE="$(git remote get-url origin)"

[[ "$BRANCH" == "$EXPECTED_BRANCH" ]] ||
  fail "Unexpected branch: $BRANCH"

[[ "$HEAD" == "$EXPECTED_HEAD" ]] ||
  fail "Unexpected HEAD: $HEAD"

[[ "$REMOTE" == "https://github.com/mphikeleli1/Mrai-universal-core-.git" ||
   "$REMOTE" == "git@github.com:mphikeleli1/Mrai-universal-core-.git" ]] ||
  fail "Unexpected origin remote: $REMOTE"

[[ -z "$(git status --porcelain)" ]] ||
  fail "Checkout must be clean before starting"

[[ -f .gitignore ]] || fail ".gitignore missing"
grep -Eq '(^|/)?node_modules/?$' .gitignore ||
  fail ".gitignore does not exclude node_modules"

INITIAL_BRANCH="$BRANCH"
INITIAL_HEAD="$HEAD"
INITIAL_STASH="$(git stash list)"
INITIAL_MAIN="$(git rev-parse --verify refs/heads/main 2>/dev/null || printf 'NO_LOCAL_MAIN')"
INITIAL_PACKAGE_HASH="$(sha256sum package.json | awk '{print $1}')"

mkdir -p "$LOGDIR"

# The audit directory is created outside the repository.
AUDIT="$(mktemp -d "$HOME/mrai-audit-tools.XXXXXXXX")"
[[ -n "$AUDIT" && -d "$AUDIT" ]] ||
  fail "Could not create audit-tools directory"

case "$AUDIT" in
  "/"|"$HOME"|"$HOME/"|"$REPO"|"$REPO/"*)
    fail "Unsafe audit-tools directory path"
    ;;
esac

STATE_READY=1

check_protected_state() {
  local bad=0

  [[ "$(git branch --show-current)" == "$INITIAL_BRANCH" ]] ||
    { printf 'STATE FAILURE: branch changed\n' >&2; bad=1; }

  [[ "$(git rev-parse HEAD)" == "$INITIAL_HEAD" ]] ||
    { printf 'STATE FAILURE: HEAD changed\n' >&2; bad=1; }

  [[ "$(git stash list)" == "$INITIAL_STASH" ]] ||
    { printf 'STATE FAILURE: stash list changed\n' >&2; bad=1; }

  [[ "$(git rev-parse --verify refs/heads/main 2>/dev/null || printf 'NO_LOCAL_MAIN')" == "$INITIAL_MAIN" ]] ||
    { printf 'STATE FAILURE: local main changed\n' >&2; bad=1; }

  return "$bad"
}

on_exit() {
  local original=$?
  trap - EXIT

  if [[ "${STATE_READY:-0}" == "1" ]]; then
    if ! check_protected_state; then
      original=1
    fi
  fi

  if (( original != 0 )); then
    printf 'PREFLIGHT STOPPED — exit %s\n' "$original" >&2
  fi

  exit "$original"
}
trap on_exit EXIT

printf 'Repository: %s\nBranch: %s\nHEAD: %s\n' "$REPO" "$BRANCH" "$HEAD"
printf 'Checker SHA256: '
sha256sum "$CHECKER"

# Phase 1: regenerate lockfile only.
npm install --package-lock-only --ignore-scripts --no-audit --no-fund

[[ "$(sha256sum package.json | awk '{print $1}')" == "$INITIAL_PACKAGE_HASH" ]] ||
  fail "package.json changed during lockfile regeneration"

node --input-type=module <<'NODE'
import fs from "node:fs";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));

if (lock.lockfileVersion !== 3) throw Error("Expected lockfileVersion 3");

const root = lock.packages?.[""];
if (!root) throw Error("Missing lockfile root package entry");

for (const group of [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies"
]) {
  const declared = pkg[group] ?? {};
  const locked = root[group] ?? {};

  for (const [name, range] of Object.entries(declared)) {
    if (locked[name] !== range) {
      throw Error(\`${group}.${name} differs between manifest and lockfile\`);
    }
  }

  for (const name of Object.keys(locked)) {
    if (!(name in declared)) {
      throw Error(\`${group}.${name} exists only in lockfile root\`);
    }
  }
}

const version = lock.packages?.["node_modules/wrangler"]?.version;
if (version !== "4.177.0") {
  throw Error(\`Expected Wrangler 4.177.0; got ${version ?? "MISSING"}\`);
}

console.log("LOCKFILE_ASSERTIONS_PASS");
console.log(\`WRANGLER_VERSION=${version}\`);
NODE

[[ "$(git -c core.quotepath=false diff --name-only)" == "package-lock.json" ]] ||
  fail "Unexpected changed-file set after lockfile regeneration"

[[ -n "$(git diff -- package-lock.json)" ]] ||
  fail "Lockfile regeneration produced no change; expected repair was not made"

printf '\n===== LOCKFILE DIFF — REVIEW REQUIRED =====\n'
git --no-pager diff -- package-lock.json

# Phase 2: install audit-only parsers outside the repository.
npm install --prefix "$AUDIT" --ignore-scripts --no-audit --no-fund \
  acorn@8.15.0 jsonc-parser@3.3.1 @iarna/toml@2.2.5

[[ -f "$AUDIT/node_modules/acorn/dist/acorn.js" ]] ||
  fail "Acorn installation failed"

[[ -f "$AUDIT/node_modules/jsonc-parser/lib/umd/main.js" ]] ||
  fail "JSONC parser installation failed"

[[ -f "$AUDIT/node_modules/@iarna/toml/parse-string.js" ]] ||
  fail "TOML parser installation failed"

node "$CHECKER" "$REPO" "$AUDIT/node_modules"

# Phase 3 and 4: validation is sequential.
# --ignore-scripts is intentional: no dependency lifecycle scripts execute.
# If the tests require install-time scripts, this preflight fails rather than
# silently enabling arbitrary dependency lifecycle execution.
run_stage() {
  local stage="$1"
  shift
  local log="$LOGDIR/$stage.log"
  local status

  printf '\n===== START %s =====\n' "$stage"

  if "$@" >"$log" 2>&1; then
    status=0
  else
    status=$?
  fi

  cat "$log"
  printf '===== END %s EXIT=%s =====\n' "$stage" "$status"

  if (( status != 0 )); then
    fail "$stage failed; subsequent stages were not run"
  fi
}

run_stage "npm-ci" npm ci --ignore-scripts --no-audit --no-fund
run_stage "npm-test" npm test
run_stage "validate-migrations" npm run validate:migrations
run_stage "test-d1" npm run test:d1

# Final tracked/untracked state check.
[[ "$(git -c core.quotepath=false diff --name-only)" == "package-lock.json" ]] ||
  fail "Unexpected tracked-file changes"

[[ -z "$(git ls-files --others --exclude-standard)" ]] ||
  fail "Unexpected untracked files in repository"

check_protected_state ||
  fail "Protected Git state changed"

printf '\nPREFLIGHT_STAGES_PASS\n'
printf 'No commit was made.\n'
printf 'No push, merge, deployment, production migration or stash deletion occurred.\n'
printf 'Audit tools remain outside the repository at: %s\n' "$AUDIT"
printf 'Logs are at: %s\n' "$LOGDIR"