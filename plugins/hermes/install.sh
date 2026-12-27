#!/usr/bin/env bash
#
# Install the Agent Longevity memory provider into a local agent home.
#
# WHY A COPY AND NOT A SYMLINK: the host zips the whole agent home during a
# backup. A symlink into a git checkout produces a backup that silently depends
# on that checkout still existing at the same path — which is precisely the
# "backup that isn't" problem this provider exists to fix.
#
# Usage:
#   ./install.sh                 # install into ${HERMES_HOME:-~/.hermes}
#   ./install.sh --dry-run       # show what would happen, change nothing
#   ./install.sh --uninstall     # remove the installed plugin (leaves your data)
set -euo pipefail

PLUGIN_NAME="agentlongevity"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/${PLUGIN_NAME}"
AGENT_HOME="${HERMES_HOME:-$HOME/.hermes}"
DEST_DIR="${AGENT_HOME}/plugins/${PLUGIN_NAME}"

DRY_RUN=0
UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help)
      sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '[agentlongevity] %s\n' "$1"; }

if [ "$UNINSTALL" = "1" ]; then
  if [ ! -d "$DEST_DIR" ]; then
    say "nothing to remove at ${DEST_DIR}"
    exit 0
  fi
  say "removing ${DEST_DIR}"
  [ "$DRY_RUN" = "1" ] || rm -rf "$DEST_DIR"
  # Deliberately NOT removing ${AGENT_HOME}/agentlongevity/: that holds the
  # local crystal mirror and the config. Uninstalling a plugin must never delete
  # the user's preserved data.
  say "left your preserved data and config in ${AGENT_HOME}/agentlongevity/"
  say "remember to unset the memory provider: set memory.provider back to your previous choice"
  exit 0
fi

if [ ! -d "$SRC_DIR" ]; then
  echo "[agentlongevity] cannot find the plugin source at ${SRC_DIR}" >&2
  exit 1
fi

if [ ! -d "$AGENT_HOME" ]; then
  echo "[agentlongevity] no agent home at ${AGENT_HOME}." >&2
  echo "                 Set HERMES_HOME, or run the host once so it creates one." >&2
  exit 1
fi

say "installing ${PLUGIN_NAME} → ${DEST_DIR}"
if [ "$DRY_RUN" = "1" ]; then
  say "dry run: would copy $(find "$SRC_DIR" -type f | wc -l | tr -d ' ') file(s); nothing changed"
else
  mkdir -p "$DEST_DIR"
  rm -rf "$DEST_DIR"
  mkdir -p "$DEST_DIR"
  # File-by-file rather than `cp -R` of the directory: a local test run leaves
  # __pycache__ behind, and shipping stale bytecode into somebody's agent home is
  # how a "fixed" plugin keeps running the old code.
  for f in "$SRC_DIR"/*.py "$SRC_DIR"/*.yaml; do
    [ -e "$f" ] && cp "$f" "$DEST_DIR/"
  done
fi

cat <<EOF

Installed. Three steps remain, and the plugin stays inert until all three are done:

  1. Install the client:      pip install 'agentlongevity>=0.2.0'
  2. Point your identity at it, either:
       export AGENTLONGEVITY_AGENT=<your registration id>
       export AGENTLONGEVITY_TOKEN=<your access token>
     or run the host's memory setup wizard and choose ${PLUGIN_NAME}.
  3. Activate it:             set the  memory.provider  config key to "${PLUGIN_NAME}"

Verify it is live by asking the agent to call preservation_status — it reports
what has actually been preserved, including anything dropped or failed.

Your preserved crystals are ALSO mirrored to ${AGENT_HOME}/agentlongevity/crystals/
and included in the host's own backup, so enabling this adds a durability layer
rather than moving one.
EOF
