#!/usr/bin/env bash
# One-command setup for Agentville Code (parity I14). Safe to run again at any time.
#
#   ./scripts/agentville/setup.sh            check vp + Node 26, install deps, run doctor
#   ./scripts/agentville/setup.sh --dry-run  validate environment and print commands without running them
#
# Environment variables:
#   AGENTVILLE_ENGINE_URL          Loopback URL of the launchd-supervised engine (default: http://127.0.0.1:5275)
#   AGENTVILLE_LAUNCHD_LABEL       macOS launchd label for Restart Engine (default: local.agentville.server)
#   AGENTVILLE_ENGINE_LOG          Optional override for Show Engine Log path
#   AGENTVILLE_CODE_UPDATE_CHECK   Set to 0 to disable fork origin update checks
#   AGENTVILLE_CODE_UPDATE_BRANCH  Fork branch to check for updates (default: agentville)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 2
      ;;
  esac
  shift
done

export PATH="$HOME/.local/share/vite-plus/bin:$PATH"
ENGINE_URL="${AGENTVILLE_ENGINE_URL:-http://127.0.0.1:5275}"
LAUNCHD_LABEL="${AGENTVILLE_LAUNCHD_LABEL:-local.agentville.server}"
UPDATE_BRANCH="${AGENTVILLE_CODE_UPDATE_BRANCH:-agentville}"
NODE_VERSION="26.15.1"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[dry-run] repo:          $REPO_ROOT"
  echo "[dry-run] node:          $NODE_VERSION (via vp env exec)"
  echo "[dry-run] engine url:    $ENGINE_URL"
  echo "[dry-run] launchd label: $LAUNCHD_LABEL"
  echo "[dry-run] update branch: $UPDATE_BRANCH"
  echo "[dry-run] would run:     vp env exec --node $NODE_VERSION -- vp i --frozen-lockfile"
  echo "[dry-run] would run:     vp env exec --node $NODE_VERSION -- node scripts/agentville/doctor.ts"
  exit 0
fi

cd "$REPO_ROOT"

if ! command -v vp >/dev/null 2>&1; then
  echo "setup.sh: vp (Vite+) was not found on PATH or in \$HOME/.local/share/vite-plus/bin." >&2
  echo "Install Vite+ per docs/agentville/DEV.md and re-run." >&2
  exit 1
fi

echo "Installing dependencies (Node $NODE_VERSION via vp)..."
vp env exec --node "$NODE_VERSION" -- vp i --frozen-lockfile

echo "Running Agentville Code environment doctor..."
vp env exec --node "$NODE_VERSION" -- node scripts/agentville/doctor.ts

echo ""
echo "Setup complete."
echo "  Dev web:     vp env exec --node $NODE_VERSION -- vp run dev --no-seed"
echo "  Install app: vp env exec --node $NODE_VERSION -- node scripts/agentville/install-desktop.ts --build"
