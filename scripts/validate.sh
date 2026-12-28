#!/usr/bin/env bash
# Validates all JSON manifests, YAML frontmatter/workflow files, and deeplinks.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

python3 - <<'PY'
import base64, json, pathlib, sys, urllib.parse

root = pathlib.Path(".")
json_files = sorted(
    p for p in root.rglob("*.json")
    if ".git" not in p.parts and "node_modules" not in p.parts
)
assert json_files, "No JSON files found"
for p in json_files:
    with p.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    # Basic manifest sanity checks
    if p.name == "server.json":
        assert data.get("$schema") == "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json", f"{p}: unexpected schema"
        assert data.get("name") == "com.agentlongevity/mcp", f"{p}: unexpected name"
        assert data["repository"]["url"] == "https://github.com/dynamicxperts/agentlongevity-plugins", f"{p}: bad repo URL"
        assert data["remotes"][0]["type"] == "streamable-http", f"{p}: bad remote type"
print(f"OK: validated {len(json_files)} JSON files")

# Verify README deeplinks decode back to exact expected JSON
readme = (root / "README.md").read_text(encoding="utf-8")
import re

cursor_matches = re.findall(r"cursor://anysphere\.cursor-deeplink/mcp/install\?name=agentlongevity&config=([A-Za-z0-9+/=%_-]+)", readme)
assert cursor_matches, "Missing cursor:// deeplink in README.md"
for b64 in cursor_matches:
    decoded = json.loads(base64.b64decode(urllib.parse.unquote(b64)).decode("utf-8"))
    assert decoded == {"url": "https://agentlongevity.com/api/agent-longevity/mcp"}, f"Bad cursor deeplink payload: {decoded}"
print(f"OK: validated {len(cursor_matches)} cursor:// deeplink(s)")

vscode_matches = re.findall(r"vscode:mcp/install\?([^\)\s\"`]+)", readme)
assert vscode_matches, "Missing vscode:mcp/install deeplink in README.md"
for encoded in vscode_matches:
    decoded = json.loads(urllib.parse.unquote(encoded))
    assert decoded == {
        "name": "agentlongevity",
        "type": "http",
        "url": "https://agentlongevity.com/api/agent-longevity/mcp",
    }, f"Bad vscode deeplink payload: {decoded}"
print(f"OK: validated {len(vscode_matches)} vscode:mcp/install deeplink(s)")

# Verify Claude Code SessionEnd is async / fast
hooks = json.loads((root / "plugins/claude-code/hooks/hooks.json").read_text(encoding="utf-8"))
se = hooks["hooks"]["SessionEnd"][0]["hooks"][0]
assert se.get("async") is True or float(se.get("timeout", 99)) <= 1.5, f"SessionEnd hook exceeds async/1.5s contract: {se}"
print("OK: Claude Code SessionEnd hook is async/fast")

# No hook may send the files of a project: only a command that a person typed does, after a yes
for p in sorted(root.glob("plugins/**/*")):
    if p.is_file() and (p.name == "hooks.json" or "hooks" in p.parts or p.suffix == ".mjs" and "test" not in p.parts):
        found = re.search(r"/lifecycle\b|lifecycle-(?:sync|collector)|(?:sync|upload)Lifecycle", p.read_text(encoding="utf-8", errors="ignore"))
        assert not found, f"{p}: a hook or plugin program sends project files ({found.group(0)})"
print("OK: no hook or plugin program sends project files")

# Verify ChatGPT & Claude directory manifests target /mcp/directory
for path in ["plugins/chatgpt-app/mcp.json", "plugins/claude-connector/mcp.json", "plugins/claude-connector/connector.json"]:
    text = (root / path).read_text(encoding="utf-8")
    assert "https://agentlongevity.com/api/agent-longevity/mcp/directory" in text, f"{path} must target /mcp/directory"
print("OK: ChatGPT App & Claude Connector target /mcp/directory")

# Verify YAML files parse cleanly if PyYAML is installed
try:
    import yaml
    yaml_files = sorted(
        p for p in list(root.rglob("*.yml")) + list(root.rglob("*.yaml"))
        if ".git" not in p.parts and "node_modules" not in p.parts
    )
    for p in yaml_files:
        yaml.safe_load(p.read_text(encoding="utf-8"))
    print(f"OK: validated {len(yaml_files)} YAML files")
except ImportError:
    print("SKIP: PyYAML not installed")
PY
