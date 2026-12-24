#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PYTHONDONTWRITEBYTECODE=1
unset WORKSPACE_PATH

npm run ai:check
bash tests/test_todo_state.sh
python3 -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.test.mjs
bash tests/test_post_conversation_hook.sh
bash .ai/scripts/check-env-template.sh --strict
.ai/scripts/audit-secrets.sh --all --project --strict

printf 'All Study System validations passed.\n'
