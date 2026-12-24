#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PYTHONDONTWRITEBYTECODE=1
unset WORKSPACE_PATH

if [[ "${1:-}" != --maintenance ]]; then
  exec node src/cli.mjs test
fi
bash tests/test_todo_state.sh
bash tests/test_post_conversation_hook.sh
bash .ai/scripts/check-env-template.sh --strict
.ai/scripts/audit-secrets.sh --all --project --strict
