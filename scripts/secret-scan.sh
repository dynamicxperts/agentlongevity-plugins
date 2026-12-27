#!/usr/bin/env bash
# Strict public-repo scan for secrets, credential literals, local user paths, and private repo refs.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

python3 - <<'PY'
import pathlib, re, sys

root = pathlib.Path(".")
patterns = [
    ("stripe_live_key", re.compile(r"sk_live_[A-Za-z0-9]{10,}")),
    ("stripe_test_key", re.compile(r"sk_test_[A-Za-z0-9]{10,}")),
    ("aws_key_literal", re.compile(r"(?:AKIA|ASIA)[0-9A-Z]{16}")),
    ("gh_oauth_token", re.compile(r"gh[opsu]_[A-Za-z0-9]{20,}")),
    ("supabase_token", re.compile(r"sbp_[A-Za-z0-9]{20,}")),
    ("private_key_pem", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
    ("local_mac_home_path", re.compile(r"/Users/[A-Za-z0-9._-]+")),
    ("aws_account_id_literal", re.compile(r"\b[0-9]{12}\b")),
    ("private_ali_repo", re.compile(r"github\.com/dynamicxperts/agentlongevity(?!/|-plugins)")),
]

skip_dirs = {".git", "node_modules", "__pycache__", ".pytest_cache"}
self_file = pathlib.Path("scripts/secret-scan.sh")
hits = []

for p in sorted(root.rglob("*")):
    if not p.is_file():
        continue
    if any(part in skip_dirs for part in p.parts):
        continue
    if p == self_file:
        continue
    try:
        text = p.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        continue
    for lineno, line in enumerate(text.splitlines(), 1):
        for name, rx in patterns:
            if rx.search(line):
                hits.append((name, str(p), lineno))

if hits:
    print("FAIL: secret/internal-string scan found matches:", file=sys.stderr)
    for name, path, lineno in hits:
        print(f"  [{name}] {path}:{lineno}", file=sys.stderr)
    sys.exit(1)

print("OK: 0 secrets, 0 internal IDs, 0 local paths, 0 private repo references found")
PY
