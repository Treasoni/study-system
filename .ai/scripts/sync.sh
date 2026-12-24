#!/usr/bin/env bash
# Only orchestrate project indexes and Rulesync. Never install or target global profiles.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
export PYTHONDONTWRITEBYTECODE=1

rulesync=node_modules/.bin/rulesync
if [[ ! -x "$rulesync" ]]; then
  echo "Missing local Rulesync. Run npm run ai:setup." >&2
  exit 1
fi
registry=(python3 .ai/scripts/sync-skill-registry.py)
routing=.ai/scripts/sync-workflow-routing.sh
generate=("$rulesync" generate --strict)

python3 .ai/scripts/validate_portability.py --root .
case "${1:-}" in
  preview)
    "${registry[@]}" --dry-run
    "$routing" --preview
    "${generate[@]}" --dry-run
    ;;
  sync)
    "${registry[@]}"
    "$routing"
    "${generate[@]}"
    ;;
  check)
    "${registry[@]}" --check
    "${generate[@]}" --check
    "$rulesync" doctor --strict
    bash .ai/scripts/workflow-health-check.sh
    python3 .ai/scripts/check-memory.py
    ;;
  *)
    echo "Usage: $0 {preview|sync|check}" >&2
    exit 2
    ;;
esac
