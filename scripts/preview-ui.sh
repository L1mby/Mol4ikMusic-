#!/usr/bin/env bash
# Serves ui/ on http://127.0.0.1:8099 so the interface can be previewed in a
# browser. Without the Android bridge the UI runs in demo mode with local
# tracks, covers and short generated melodies.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8099}"
echo "Mol4ikMusic UI (demo mode): http://127.0.0.1:$PORT/"
cd "$ROOT/ui"
exec python3 -m http.server "$PORT"
