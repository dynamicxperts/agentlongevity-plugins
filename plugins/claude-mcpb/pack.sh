#!/usr/bin/env bash
# Pack the AgentLongevity Claude Desktop .mcpb (formerly DXT) bundle.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_FILE="${1:-$SCRIPT_DIR/agentlongevity.mcpb}"

cd "$SCRIPT_DIR"
echo "[mcpb] Validating manifest.json..."
python3 -m json.tool manifest.json >/dev/null

echo "[mcpb] Packing bundle -> $OUT_FILE"
npx --yes @anthropic-ai/mcpb pack "$SCRIPT_DIR" "$OUT_FILE"
echo "[mcpb] Done: $OUT_FILE"
