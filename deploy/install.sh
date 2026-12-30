#!/usr/bin/env bash
# Install HATS on this machine from the published images.
#
# Needs only Docker (with the compose plugin) and curl. Creates the
# installation folder, fetches the compose file, writes .env, downloads
# voices, and starts everything. Safe to run again: it updates the compose
# file and images, and leaves .env and the data folder alone.
#
#   bash install.sh                        installs into ~/hats
#   HATS_DIR=/opt/hats HATS_VERSION=0.1.3 bash install.sh
#
# The repository and images are public, so no GitHub account is needed.
# Set HATS_VOICES to a space-separated list to choose voices, HATS_NO_START=1
# to only install.

set -euo pipefail

DIR="${HATS_DIR:-$HOME/hats}"
VERSION="${HATS_VERSION:-latest}"
REF="${HATS_REF:-main}"
REPO='rockcat/HATS'
VOICES="${HATS_VOICES:-en_GB-semaine-medium en_GB-vctk-medium en_GB-alan-medium en_GB-jenny_dioco-medium en_GB-northern_english_male-medium en_GB-southern_english_female-low}"

step() { printf '\n== %s\n' "$1"; }

# A question for the person installing. Asked on the terminal, not stdin:
# run as "curl ... | bash", stdin is this script, and read took its next
# line as the answer. With no terminal, the answer is empty.
ask() {
  local answer=''
  { printf '%s' "$1" > /dev/tty && read -r answer < /dev/tty; } 2>/dev/null || answer=''
  printf '%s' "$answer"
}

# A random password of letters and digits. Pure.
random_password() {
  head -c 400 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-20
}
fail() { printf '%s\n' "$1" >&2; exit 1; }

# ── This script, kept up to date ─────────────────────────────────────────────
# A copy saved earlier fetches the current one, saves it over itself and runs
# it instead, so its steps match the compose file it is about to download.
# Run as "curl ... | bash", it is already the current one.
SELF="${BASH_SOURCE[0]:-}"
if [ -z "${HATS_SELF_UPDATED:-}" ] && [ -f "$SELF" ] && command -v curl >/dev/null; then
  LATEST=$(mktemp)
  if curl -fsSL "https://raw.githubusercontent.com/$REPO/$REF/deploy/install.sh" -o "$LATEST" 2>/dev/null; then
    if ! cmp -s "$SELF" "$LATEST"; then
      if cp "$LATEST" "$SELF" 2>/dev/null; then echo 'install.sh: updated to the current version'
      else echo 'install.sh: running the current version (could not save it over this copy)'; fi
      HATS_SELF_UPDATED=1 exec bash "$LATEST" "$@"
    fi
  else
    echo 'install.sh: could not check for a newer version, so carrying on with this one'
  fi
  rm -f "$LATEST"
fi

# ── Docker ───────────────────────────────────────────────────────────────────
step 'Checking Docker'
command -v docker >/dev/null || fail 'Docker is not installed: https://docs.docker.com/engine/install/'
command -v curl >/dev/null || fail 'curl is not installed.'
docker info >/dev/null 2>&1 || fail 'Docker is installed but not running, or this user may not use it.'
docker compose version >/dev/null 2>&1 || fail 'This Docker has no "docker compose". Install the compose plugin.'

# ── Files ────────────────────────────────────────────────────────────────────
step "Installing into $DIR"
mkdir -p "$DIR/data/piper_voices"

repo_file() {
  curl -fsSL "https://raw.githubusercontent.com/$REPO/$REF/$1" -o "$2" \
    || fail "Could not download $1 from $REPO ($REF)."
}

COMPOSE="$DIR/docker-compose.yml"
[ -f "$COMPOSE" ] && cp "$COMPOSE" "$COMPOSE.previous"
repo_file deploy/docker-compose.yml "$COMPOSE"
echo 'docker-compose.yml: up to date'

ENV_FILE="$DIR/.env"
if [ -f "$ENV_FILE" ]; then
  echo '.env: kept as it is'
else
  repo_file deploy/.env.example "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  ANTHROPIC=$(ask 'Anthropic API key (Enter to fill in later): ')
  # Never a known default: the dashboard is reachable from the network.
  ADMIN_PASSWORD=$(random_password)
  [ ${#ADMIN_PASSWORD} -eq 20 ] || fail 'Could not make a random admin password.'
  # Through a small awk script rather than sed, so a key with / or & in it
  # cannot break the substitution.
  awk -v a="$ANTHROPIC" -v p="$ADMIN_PASSWORD" -v v="$VERSION" '
    /^ANTHROPIC_API_KEY=/   && a != "" { print "ANTHROPIC_API_KEY=" a; next }
    /^HATS_ADMIN_PASSWORD=/ && p != "" { print "HATS_ADMIN_PASSWORD=" p; next }
    /^HATS_VERSION=/                   { print "HATS_VERSION=" v; next }
    { print }' "$ENV_FILE" > "$ENV_FILE.tmp" && mv "$ENV_FILE.tmp" "$ENV_FILE"
  echo ".env: written. Add your other keys to $ENV_FILE"
fi
# Shown when it finishes, once: only a new .env has a password made here.
NEW_ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"
show_password() {
  [ -n "$NEW_ADMIN_PASSWORD" ] || return 0
  cat <<EOF

Sign in as admin, with this password:

  $NEW_ADMIN_PASSWORD

It is also in $ENV_FILE. Change it in the dashboard: Settings, Users.
EOF
}

# The runner token: what runners show the services to prove they belong here.
# Made once, for a new .env or one from before it existed, and kept after.
if ! grep -q '^HATS_RUNNER_TOKEN=.' "$ENV_FILE"; then
  RUNNER_TOKEN=$(openssl rand -hex 24 2>/dev/null || head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  if grep -q '^HATS_RUNNER_TOKEN=' "$ENV_FILE"; then
    awk -v t="$RUNNER_TOKEN" '/^HATS_RUNNER_TOKEN=/ { print "HATS_RUNNER_TOKEN=" t; next } { print }' \
      "$ENV_FILE" > "$ENV_FILE.tmp" && mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    printf '\n# What runners show the services to prove they belong to this installation.\nHATS_RUNNER_TOKEN=%s\n' "$RUNNER_TOKEN" >> "$ENV_FILE"
  fi
  chmod 600 "$ENV_FILE"
  echo '.env: runner token made'
fi

# ── Voices ───────────────────────────────────────────────────────────────────
# Piper voices are named <lang>_<REGION>-<name>-<quality>, which is also
# their path in the published collection.
step 'Voices'
for voice in $VOICES; do
  IFS=- read -r locale name quality extra <<< "$voice"
  if [ -z "$quality" ] || [ -n "$extra" ]; then echo "  $voice is not a Piper voice name, skipped"; continue; fi
  base="https://huggingface.co/rhasspy/piper-voices/resolve/main/${locale%%_*}/$locale/$name/$quality/$voice"
  for ext in .onnx.json .onnx; do
    dest="$DIR/data/piper_voices/$voice$ext"
    [ -f "$dest" ] && continue
    echo "  downloading $voice$ext"
    curl -fsSL "$base$ext" -o "$dest" || { rm -f "$dest"; echo "  could not download $voice$ext"; }
  done
done

# ── Images ───────────────────────────────────────────────────────────────────
step 'Pulling images'
docker compose -f "$COMPOSE" pull || fail 'Could not pull the images.'

if [ -n "${HATS_NO_START:-}" ]; then
  show_password
  echo "Installed. Start it with: docker compose -f $COMPOSE up -d --remove-orphans"; exit 0
fi

step 'Starting'
# --remove-orphans retires what an older installation ran and this one does
# not, such as its single runner.
docker compose -f "$COMPOSE" up -d --remove-orphans || fail 'Could not start the containers.'

echo 'Waiting for the launcher...'
for _ in $(seq 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://localhost:4000/api/v1/health || true)
  [ "$code" = "200" ] && break
  sleep 3
done
[ "$code" = "200" ] || fail "The launcher has not answered after 3 minutes. See: docker compose -f $COMPOSE logs runner-manager"

cat <<EOF

HATS is running.

  Launcher           http://localhost:4000
  Agent Template Library      http://localhost:4001
  Project Designer   http://localhost:4003
  Project View       http://localhost:4007

The launcher lists every project. Each runs on a runner of its own: start
one there and open it. Create a project there too, or import one exported
from another machine.

Update later by running this script again.
EOF
show_password
