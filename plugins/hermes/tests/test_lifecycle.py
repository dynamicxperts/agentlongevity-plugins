import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from agentlongevity import AgentLongevityMemoryProvider, REDACTION_TOKEN


def test_hermes_lifecycle_bundle_all_categories_and_redaction(tmp_path: Path):
    def put(rel: str, content: str):
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")

    put("SOUL.md", "# Soul\n")
    put("AGENTS.md", "# Agents\n")
    put("MEMORY.md", "# Memory\n")
    put(".hermes/skills/continuity/SKILL.md", "---\nname: continuity\n---\n")
    put("skills/graph.json", json.dumps({"nodes": [{"id": "continuity"}], "edges": []}))
    put("hooks/hooks.json", '{"hooks":{}}')
    put("hermes/plugin.yaml", "name: agentlongevity\napi_key: super-secret-value\n")
    put(".env", "SECRET=never\n")
    put("credentials.json", '{"password":"nope"}')

    provider = AgentLongevityMemoryProvider()
    bundle = provider.collect_lifecycle_bundle(str(tmp_path), trigger="on_pre_compress")
    cats = {f["category"] for f in bundle["files"]}
    assert cats == {"identity_files", "memory_files", "skills", "skill_graphs", "hooks", "plugin_configs"}

    paths = [f["path"] for f in bundle["files"]]
    assert ".env" not in paths
    assert "credentials.json" not in paths

    cfg = next(f for f in bundle["files"] if f["path"] == "hermes/plugin.yaml")
    assert REDACTION_TOKEN in cfg["content"]
    assert "super-secret-value" not in cfg["content"]
    assert "api_key" in cfg["redacted_fields"]


def test_hermes_backup_paths_includes_lifecycle_files(tmp_path: Path):
    (tmp_path / "SOUL.md").write_text("# Soul\n", encoding="utf-8")
    (tmp_path / "MEMORY.md").write_text("# Memory\n", encoding="utf-8")
    (tmp_path / "skills").mkdir()
    provider = AgentLongevityMemoryProvider()
    provider._hermes_home = str(tmp_path)
    provider._mirror_dir = tmp_path / "agentlongevity" / "crystals"
    paths = provider.backup_paths()
    assert str(tmp_path / "SOUL.md") in paths
    assert str(tmp_path / "MEMORY.md") in paths
    assert str(tmp_path / "skills") in paths
