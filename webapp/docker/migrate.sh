#!/bin/sh
# migrate.sh — the one migration runner.
#
# Applies webapp/docker/migrations/NNN_*.sql in numeric order and records each
# file in tiedenwerk.schema_migrations with its checksum. Run by the webapp
# container on every start (webapp-entrypoint.sh) and by `./start.sh migrate`
# from the host; both go through this file, so there is one opinion on what the
# schema should be.
#
# What is applied:
#   - a file with no row in schema_migrations,
#   - a file whose checksum differs from the recorded one, AND every file after
#     it. Migrations here have always been edited in place and re-applied on
#     the next boot, when every boot re-ran every file in order — so a later
#     file that amends what an earlier one sets up (056's soft-delete policies
#     on top of 049's row-level security) always ran after it again. Re-running
#     only the edited file would let it quietly undo those amendments.
#     That is why every migration must stay idempotent. The few released
#     files that moved data once and could not say so themselves are listed in
#     ONCE below: this rule passes them by. A released file is not edited at
#     all (scripts/ci/check-released-migrations.mjs).
#   Everything else is skipped. A boot with nothing new runs no migration SQL.
#
# Upgrading an install that predates the table: nothing is recorded yet, so the
# first run applies every file — exactly what every boot did before — and
# records them. No mapping from the old migration_zzz_*.sql names is needed.
#
# One file, one transaction: a file and its record are committed together, or
# not at all, so a file that fails halfway leaves the schema as it was. Two
# kinds of file run as they are, and are recorded afterwards: the older ones
# that open a transaction themselves, and one that carries
# `-- no-transaction: <reason>` because it holds a statement PostgreSQL
# refuses inside one (CREATE INDEX CONCURRENTLY).
# Only a statement counts, not the words in a comment, a string or a function's
# body (opens_transaction), and the mark has to start its line, in lower case.
# scripts/ci/check-additive-migrations.mjs keeps new files to that and reads
# them the same way (e2e/migration-transaction-reading.spec.ts).
#
# Two runs at once (the container starting while somebody types
# `./start.sh migrate`) take turns, file by file, on a database lock that goes
# away with its connection. The one that waited then sees the file recorded
# and leaves it alone.
#
# A statement waits at most 30 seconds (MIGRATE_LOCK_TIMEOUT) for a table somebody else is using
# (a dump, a query that never ended). Then the file fails and is rolled back,
# and the next try, which the container makes by itself, starts it again.
# While an ALTER TABLE waits, every read of that table queues up behind it.
#
# The numbered names replace the alphabetical `migration_zzzz_` convention. The
# container's glob sorted bytewise and a host shell under en_US did not, so the
# two applied the same files in different orders and the host run failed a
# dozen of them on a fresh database. Numbers sort the same everywhere.
#
# Env:
#   MIGRATIONS_DIR  directory holding NNN_*.sql (default: next to this script)
#   PSQL            command that runs psql against the database, reading SQL
#                   from stdin. Default: psql with POSTGRES_HOST/PORT/USER/DB.
#                   start.sh passes `docker exec -i <db> psql -U postgres ...`.
#
#   MIGRATE_FAILED_FILE  when set, the name of a file that failed is written
#                   there (the all-in-one image's start record, RFC-024 §4.7)
#
#   MIGRATE_LOCK_TIMEOUT  how long a statement waits for a table in use, as
#                   PostgreSQL writes it (default 30s)
#
#   --pending       apply nothing: print the name of every file this run would
#                   apply, one per line, and exit 0. The all-in-one image asks
#                   this before it takes a verified dump (RFC-024 §4.7). It
#                   creates (or, from before the rename, moves) the
#                   bookkeeping table if missing, nothing else.
#
# Exit status: 0 when every pending file applied, 1 on the first failure (the
# failed file stays pending, so the next run retries it).

set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-$SCRIPT_DIR/migrations}"
PSQL="${PSQL:-psql -h ${POSTGRES_HOST:-db} -p ${POSTGRES_PORT:-5432} -U ${POSTGRES_USER:-postgres} -d ${POSTGRES_DB:-postgres}}"

PENDING_ONLY=0
case "${1:-}" in
  --pending) PENDING_ONLY=1 ;;
  "") ;;
  *) echo "[migrate] unknown argument: $1" >&2; exit 2 ;;
esac

log() { [ "$PENDING_ONLY" = 1 ] || echo "[migrate] $*"; }

# Released files that moved a family's data once and carry no marker of it, so
# a second run would undo what the family did since: 010 brings back devices
# removed from the catalogue, 046 a deleted car, 096 moves everyone who chose
# Sand off it again, 108 a drawn note as it was before it was redrawn or
# deleted. Applied when new (or themselves changed), never again
# because an earlier file changed. A new one-time move records its own marker
# instead (034's rooms_reconciled_at, 094's instance_settings row).
ONCE="010_catalogue_items.sql 046_vehicles.sql 096_tiedenwerk_palette.sql 108_notes_drawn.sql"
once() { case " $ONCE " in *" $1 "*) return 0 ;; esac; return 1; }

# How long a statement waits for a table in use, and how long a run waits for
# another run's file (one migration may take minutes on a slow disk).
LOCK_TIMEOUT="${MIGRATE_LOCK_TIMEOUT:-30s}"
RUNNER_TIMEOUT=10min

# shellcheck disable=SC2086
sql() { $PSQL -X -q -v ON_ERROR_STOP=1 "$@"; }

if [ ! -d "$MIGRATIONS_DIR" ]; then
  log "no migrations directory at $MIGRATIONS_DIR; nothing to do"
  exit 0
fi

# A schema of its own, so PostgREST (which serves public) never exposes it and
# the row-level-security coverage of public tables is not its concern.
#
# The schema was called `kinboard` before the rename. A database from then has
# its record there: it moves, rows and all, and `kinboard.schema_migrations`
# becomes a view of it until 2.0, so an older migrate.sh started on this
# database (a rollback) still finds, reads and records into it (its CREATE
# TABLE IF NOT EXISTS skips a view of that name; a simple view takes INSERT
# … ON CONFLICT). The rest of the old schema moves in
# migrations/100_tiedenwerk_schema.sql; this one has to move here, before
# anything is read from it. One transaction under a lock, so the entrypoint
# and `./start.sh migrate` running at once can't both move it.
sql <<'SQL'
DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('tiedenwerk.schema-rename'));

  CREATE SCHEMA IF NOT EXISTS tiedenwerk;
  REVOKE ALL ON SCHEMA tiedenwerk FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'kinboard' AND c.relname = 'schema_migrations' AND c.relkind = 'r') THEN
    IF to_regclass('tiedenwerk.schema_migrations') IS NULL THEN
      ALTER TABLE kinboard.schema_migrations SET SCHEMA tiedenwerk;
    ELSE
      -- Both are tables: something from before the rename made the old one
      -- again. Its rows fill in what the new one lacks; it stays, unread.
      INSERT INTO tiedenwerk.schema_migrations (name, checksum, applied_at)
      SELECT name, checksum, applied_at FROM kinboard.schema_migrations
      ON CONFLICT (name) DO NOTHING;
    END IF;
  END IF;

  CREATE TABLE IF NOT EXISTS tiedenwerk.schema_migrations (
    name       text PRIMARY KEY,
    checksum   text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );

  -- until 2.0: the old name, for an older migrate.sh and anyone's own query.
  CREATE SCHEMA IF NOT EXISTS kinboard;
  REVOKE ALL ON SCHEMA kinboard FROM PUBLIC;
  IF to_regclass('kinboard.schema_migrations') IS NULL THEN
    CREATE VIEW kinboard.schema_migrations AS
      SELECT name, checksum, applied_at FROM tiedenwerk.schema_migrations;
  END IF;
END $$;
SQL

# When a file was recorded, to the microsecond and without a space in it.
APPLIED_AT="to_char(applied_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS')"

# Everything recorded, in one round trip: "name checksum applied_at" per line.
recorded="$(sql -tA -F ' ' <<SQL
SELECT name, checksum, $APPLIED_AT FROM tiedenwerk.schema_migrations;
SQL
)"

# is_recorded <name> <checksum>: this very file is recorded.
is_recorded() { printf '%s\n' "$recorded" | grep -q "^$1 $2\( \|\$\)"; }

# opens_transaction <file>: a statement of the file starts a transaction (BEGIN
# or START TRANSACTION, with any mode). Reads past comments, strings, quoted
# names and dollar-quoted bodies, as opensTransaction in
# scripts/ci/check-additive-migrations.mjs does.
opens_transaction() {
  # Most files need no closer look.
  grep -qiE '(^|[^[:alnum:]_])(BEGIN|START[[:space:]]+TRANSACTION|START[[:space:]]*$)' "$1" || return 1
  awk '
    function add(t) { if (length(head) < 200) head = head t }
    function judge() {
      gsub(/[ \t\r\n]+/, " ", head); sub(/^ /, "", head); head = tolower(head)
      if (head ~ /^(begin|start transaction)( |$)/) { found = 1; exit }
      head = ""
    }
    BEGIN { state = ""; head = ""; found = 0 }
    {
      rest = $0; before = ""
      while (rest != "") {
        if (state == "/") {
          if (!match(rest, /\/\*|\*\//)) { rest = ""; break }
          if (substr(rest, RSTART, 2) == "/*") depth++; else if (--depth == 0) state = ""
          rest = substr(rest, RSTART + 2); before = " "
        } else if (state == "E") {
          if (!match(rest, /\\.|\\$|\047/)) { rest = ""; break }
          if (substr(rest, RSTART, 1) == "\047") state = ""
          rest = substr(rest, RSTART + RLENGTH); before = "\047"
        } else if (state != "") {
          at = index(rest, state)
          if (!at) { rest = ""; break }
          rest = substr(rest, at + length(state)); before = "\047"; state = ""
        } else {
          if (!match(rest, /--|\/\*|\047|"|;|\$([A-Za-z_][A-Za-z0-9_]*)?\$/)) { add(rest); rest = ""; break }
          token = substr(rest, RSTART, RLENGTH)
          text = substr(rest, 1, RSTART - 1)
          rest = substr(rest, RSTART + RLENGTH)
          add(text); if (text != "") before = text
          last = substr(before, length(before), 1)
          if (token == "--") rest = ""
          else if (token == "/*") { state = "/"; depth = 1; add(" ") }
          else if (token == ";") { judge(); before = "" }
          else if (token == "\047") { state = before ~ /(^|[^A-Za-z0-9_])[eE]$/ ? "E" : token; add("x") }
          else if (token == "\"") { state = token; add("x") }
          else if (last ~ /[A-Za-z0-9_]/) { rest = substr(token, 2) rest; before = "x"; add("$") }
          else { state = token; add("x") }
        }
      }
      add(" ")
    }
    END { if (!found) judge(); exit !found }
  ' "$1"
}

# apply <file> <name> <checksum>: run one file and record it, on one
# connection. The name and checksum are ours (digits, lowercase, underscores;
# hex), never user input, so plain interpolation is safe here.
#
# COMMIT is the last thing sent: if this script is stopped while it is still
# sending, the connection ends before it and nothing is kept.
apply() {
  body="$(cat "$1")" || return 1
  was="$(printf '%s\n' "$recorded" | sed -n "s/^$2 $3 //p")"
  begin="BEGIN;" commit="COMMIT;"
  if grep -q '^-- no-transaction:' "$1" || opens_transaction "$1"; then begin="" commit=""; fi
  {
    cat <<SQL
SET lock_timeout = '$RUNNER_TIMEOUT';
DO \$\$ BEGIN PERFORM pg_advisory_lock(hashtext('tiedenwerk.migrate')); END \$\$;
SELECT EXISTS (SELECT 1 FROM tiedenwerk.schema_migrations
  WHERE name = '$2' AND checksum = '$3' AND $APPLIED_AT <> '$was') AS tw_applied_meanwhile \\gset
\\if :tw_applied_meanwhile
  \\echo [migrate] $2 was applied by another run just now
  \\quit
\\endif
SET lock_timeout = '$LOCK_TIMEOUT';
$begin
SQL
    # The lone semicolon ends a last statement that has none of its own.
    printf '%s\n;\n' "$body"
    cat <<SQL
INSERT INTO tiedenwerk.schema_migrations (name, checksum) VALUES ('$2', '$3')
ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now();
$commit
SQL
  } | sql
}

applied=0
skipped=0
cascade=""
for file in "$MIGRATIONS_DIR"/[0-9]*.sql; do
  [ -f "$file" ] || continue
  name="$(basename "$file")"
  case "$name" in
    *[!a-z0-9_.]*) log "refusing $name: migration names are [a-z0-9_] only" >&2; exit 1 ;;
  esac
  sum="$(sha256sum "$file" | cut -c1-64)"

  if [ -z "$cascade" ] && is_recorded "$name" "$sum"; then
    skipped=$((skipped + 1))
    continue
  fi

  if [ -n "$cascade" ] && is_recorded "$name" "$sum"; then
    if once "$name"; then
      log "not re-applying $name (it moved data once)"
      skipped=$((skipped + 1))
      continue
    fi
    log "re-applying $name (after $cascade changed)"
  elif printf '%s\n' "$recorded" | grep -q "^$name "; then
    log "re-applying $name (changed since it was recorded)"
    cascade="$name"
  else
    log "applying $name"
  fi

  if [ "$PENDING_ONLY" = 1 ]; then
    printf '%s\n' "$name"
    applied=$((applied + 1))
    continue
  fi

  if ! apply "$file" "$name" "$sum"; then
    log "FAILED: $name" >&2
    if [ -n "${MIGRATE_FAILED_FILE:-}" ]; then printf '%s\n' "$name" >"$MIGRATE_FAILED_FILE" 2>/dev/null || true; fi
    exit 1
  fi

  applied=$((applied + 1))
done

[ "$PENDING_ONLY" = 1 ] && exit 0

# PostgREST caches the schema; a new column is not queryable until it reloads.
if [ "$applied" -gt 0 ]; then
  sql -c "NOTIFY pgrst, 'reload schema';" >/dev/null 2>&1 || true
fi

log "done: $applied applied, $skipped already up to date"
