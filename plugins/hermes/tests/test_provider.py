"""Tests for the Agent Longevity memory provider.

WHAT THESE TESTS ARE FOR (the done-bar, stated so it can fail):

  1. THE HOST'S CONTRACT IS SATISFIED. The four abstract members exist, the
     optional hooks have the signatures the host calls them with, and the module
     is discoverable by the host's cheap text scan. A signature mismatch here
     surfaces as a crash mid-session in somebody else's agent.
  2. THE PRE-COMPRESSION SAFETY NET ACTUALLY FIRES. This is the hook that
     converts an unrecoverable loss into a versioned artifact; if it silently
     does nothing, the provider's main reason to exist is gone.
  3. WRITES NEVER BLOCK THE AGENT, AND NEVER LIE. A full queue drops and COUNTS,
     and a dropped write is reported as not preserved. "ok" for a dropped write
     is how an agent comes to believe it has a backup it does not have.
  4. NON-PRIMARY CONTEXTS DO NOT POLLUTE THE LINEAGE. The host warns that cron
     and subagent contexts would corrupt the user's representation.
  5. THE SEAL IS STABLE. Message rendering is deterministic, because the crystal
     id is derived from the transcript hash.

No network: the client is a fake. No host install required: the provider falls
back to a plain base class when the host package is absent.
"""

from __future__ import annotations

import json
import queue
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agentlongevity import (  # noqa: E402
    AgentLongevityMemoryProvider,
    _keyword_score,
    provider as module_provider,
    register_memory_provider,
)


class FakeCheckpointResult:
    def __init__(self, crystal_id: str, content_hash: str):
        self.crystal_id = crystal_id
        self.content_hash = content_hash


class FakeSummary:
    """A summary as the published 0.2.0 client builds it: ``id`` is read from a
    field the site does not send, so only ``raw`` says which save it is."""

    def __init__(self, raw):
        self.id = raw.get("id", "")
        self.content_hash = raw.get("content_hash", "")
        self.raw = raw


class FakeListing:
    """What the site answers (``shapeSessionCrystal``): ``crystal_id``, newest first."""

    def __init__(self, ids, marks):
        rows = []
        for n, crystal_id in enumerate(ids):
            row = {"crystal_id": crystal_id, "created_at": f"2026-12-27T08:00:{n:02d}.000Z"}
            if crystal_id in marks:
                row[marks[crystal_id]] = True
            else:
                row["content_hash"] = f"0x{crystal_id}"
            rows.append(row)
        self.session_crystals = [FakeSummary(r) for r in reversed(rows)]
        self.count = len(ids)


class FakeGot:
    def __init__(self, transcript):
        self.transcript_present = transcript is not None
        self.transcript = transcript
        self.crystal = {}


class FakeClient:
    """Stands in for AgentLongevityClient; records every checkpoint."""

    def __init__(self, fail: bool = False):
        self.checkpoints = []
        self.fail = fail
        self.transcripts = {}
        self.marks = {}
        self.loaded = []

    def checkpoint(self, agent_id, *, transcript, summary=None, source=None, label=None, **_):
        if self.fail:
            raise RuntimeError("service unreachable")
        crystal_id = f"sess_{len(self.checkpoints) + 1}"
        self.checkpoints.append(
            {"agent_id": agent_id, "transcript": transcript, "summary": summary, "source": source, "label": label}
        )
        self.transcripts[crystal_id] = transcript
        return FakeCheckpointResult(crystal_id, f"0x{crystal_id}")

    def list_context(self, _agent_id):
        return FakeListing(list(self.transcripts.keys()), self.marks)

    def get_context(self, _agent_id, crystal_id):
        self.loaded.append(crystal_id)
        return FakeGot(self.transcripts.get(crystal_id))


def make_provider(tmp_path, *, context="primary", client=None, queue_size=None) -> AgentLongevityMemoryProvider:
    """Initialize a provider with a fake client, bypassing the real import."""
    p = AgentLongevityMemoryProvider()
    p._client = client or FakeClient()
    p._agent_id = "reg_test"
    p._session_id = "sess-a"
    p._hermes_home = str(tmp_path)
    p._context = context
    p._mirror_dir = tmp_path / "agentlongevity" / "crystals"
    p._mirror_dir.mkdir(parents=True, exist_ok=True)
    if queue_size is not None:
        p._queue = queue.Queue(maxsize=queue_size)
    return p


def drain(p: AgentLongevityMemoryProvider, timeout: float = 2.0) -> None:
    """Run the writer until the queue is empty (tests do not start a thread)."""
    deadline = time.time() + timeout
    while not p._queue.empty() and time.time() < deadline:
        item = p._queue.get_nowait()
        if item is None:
            p._queue.task_done()
            continue
        try:
            p._preserve(item)
        except Exception:
            p._failed += 1
        finally:
            p._queue.task_done()


# ---------------------------------------------------------------------------
# 1. The host's contract
# ---------------------------------------------------------------------------


def test_implements_the_four_abstract_members():
    p = AgentLongevityMemoryProvider()
    assert p.name == "agentlongevity"
    assert callable(p.is_available)
    assert callable(p.initialize)
    assert callable(p.get_tool_schemas)


def test_optional_hooks_accept_the_signatures_the_host_calls_them_with(tmp_path):
    p = make_provider(tmp_path)
    # A signature mismatch here becomes a crash mid-session in someone else's agent.
    p.on_turn_start(1, "hello", remaining_tokens=100, model="m", platform="cli", tool_count=3)
    p.on_session_switch("sess-b", parent_session_id="sess-a", reset=False, rewound=False)
    p.on_delegation("do a thing", "did the thing", child_session_id="child-1")
    assert p.on_pre_compress([]) == ""
    p.on_session_end([])
    p.sync_turn("u", "a", session_id="sess-b", messages=[])
    assert isinstance(p.system_prompt_block(), str)


def test_the_module_is_discoverable_by_the_host_text_scan():
    # The host gates discovery on a cheap text scan for one of these names in
    # __init__.py, BEFORE importing anything. Fail that and the plugin is
    # invisible with no error message anywhere.
    source = (Path(__file__).resolve().parents[1] / "agentlongevity" / "__init__.py").read_text()
    assert "MemoryProvider" in source or "register_memory_provider" in source


def test_the_manifest_declares_the_hooks_the_provider_implements():
    manifest = (Path(__file__).resolve().parents[1] / "agentlongevity" / "plugin.yaml").read_text()
    assert "name: agentlongevity" in manifest
    for hook in ("on_session_end", "on_pre_compress"):
        assert hook in manifest, f"{hook} is implemented but not declared in plugin.yaml"


def test_a_top_level_provider_instance_is_exported():
    # The loader instantiates a top-level subclass; the instance and the
    # register_* entry point are both honoured.
    assert isinstance(module_provider, AgentLongevityMemoryProvider)
    assert register_memory_provider() is module_provider


def test_tool_schemas_are_openai_function_shaped():
    schemas = AgentLongevityMemoryProvider().get_tool_schemas()
    assert len(schemas) == 3
    for schema in schemas:
        assert schema["name"]
        assert len(schema["description"]) > 20
        assert schema["parameters"]["type"] == "object"


def test_is_available_needs_an_identity_and_makes_no_network_call(monkeypatch, tmp_path):
    p = AgentLongevityMemoryProvider()
    monkeypatch.delenv("AGENTLONGEVITY_AGENT", raising=False)
    p._hermes_home = str(tmp_path)
    # No identity configured → do not activate. Preserving turns under a guessed
    # identity would scatter one agent's memory across several lineages.
    assert p.is_available() is False

    monkeypatch.setenv("AGENTLONGEVITY_AGENT", "reg_1")
    assert p.is_available() is True


def test_agent_id_can_come_from_the_profile_scoped_config(tmp_path, monkeypatch):
    monkeypatch.delenv("AGENTLONGEVITY_AGENT", raising=False)
    cfg = tmp_path / "agentlongevity"
    cfg.mkdir()
    (cfg / "config.json").write_text(json.dumps({"agent_id": "reg_from_config"}))
    p = AgentLongevityMemoryProvider()
    p._hermes_home = str(tmp_path)
    assert p._agent_id_from_config() == "reg_from_config"


# ---------------------------------------------------------------------------
# 2. The pre-compression safety net
# ---------------------------------------------------------------------------


def test_pre_compress_preserves_the_messages_about_to_be_discarded(tmp_path):
    p = make_provider(tmp_path)
    messages = [
        {"role": "user", "content": "what did we decide about the schema?"},
        {"role": "assistant", "content": "we chose the append-only version"},
    ]

    contribution = p.on_pre_compress(messages)
    drain(p)

    assert p._client.checkpoints, "compression must not discard messages unpreserved"
    saved = p._client.checkpoints[-1]
    assert "append-only version" in saved["transcript"]
    assert saved["label"].startswith("pre-compress:")
    # The compressor is told the detail survives, so it can summarize freely.
    assert "preserved off-box" in contribution


def test_pre_compress_claims_nothing_when_the_write_was_dropped(tmp_path):
    # Telling the compressor "preserved, summarize freely" when nothing was
    # preserved is how detail gets destroyed on our advice.
    p = make_provider(tmp_path, queue_size=1)
    p._queue.put_nowait({"transcript": "x", "label": "filler"})

    contribution = p.on_pre_compress([{"role": "user", "content": "important"}])

    assert contribution == ""
    assert p._dropped == 1


def test_session_end_seals_the_whole_conversation(tmp_path):
    p = make_provider(tmp_path)
    p.on_session_end([{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}])
    drain(p)
    assert p._client.checkpoints[-1]["label"] == "session:sess-a"


def test_each_turn_is_preserved(tmp_path):
    p = make_provider(tmp_path)
    p.sync_turn("what is the plan?", "ship the adapter", session_id="sess-a")
    drain(p)
    saved = p._client.checkpoints[-1]
    assert "what is the plan?" in saved["transcript"]
    assert "ship the adapter" in saved["transcript"]
    assert saved["source"] == "agentlongevity-hermes"


def test_delegation_is_preserved_because_a_subagent_has_no_session_of_its_own(tmp_path):
    p = make_provider(tmp_path)
    p.on_delegation("refactor the parser", "done, 3 files", child_session_id="child-9")
    drain(p)
    saved = p._client.checkpoints[-1]
    assert "refactor the parser" in saved["transcript"]
    assert saved["label"] == "delegation:child-9"


def test_session_switch_retargets_later_writes(tmp_path):
    p = make_provider(tmp_path)
    p.on_session_switch("sess-b", parent_session_id="sess-a")
    p.on_session_end([{"role": "user", "content": "x"}])
    drain(p)
    # Without following the switch, this write would be filed under the session
    # the agent already left, and a restore would look in the wrong place.
    assert p._client.checkpoints[-1]["label"] == "session:sess-b"


# ---------------------------------------------------------------------------
# 3. Writes never block, and never lie
# ---------------------------------------------------------------------------


def test_a_full_queue_drops_and_counts_rather_than_blocking(tmp_path):
    p = make_provider(tmp_path, queue_size=2)

    for i in range(5):
        p.sync_turn(f"u{i}", f"a{i}")  # must return immediately, never block

    assert p._queue.qsize() == 2
    assert p._dropped == 3, "drops must be counted, not silent"


def test_a_dropped_explicit_write_is_reported_as_NOT_preserved(tmp_path):
    p = make_provider(tmp_path, queue_size=1)
    p._queue.put_nowait({"transcript": "filler", "label": "filler"})

    result = json.loads(p.handle_tool_call("preserve_memory", {"content": "critical finding"}))

    assert result["queued"] is False
    assert "NOT preserved" in result["note"]


def test_a_queued_explicit_write_says_so_and_lands(tmp_path):
    p = make_provider(tmp_path)
    result = json.loads(p.handle_tool_call("preserve_memory", {"content": "critical finding", "label": "finding"}))
    assert result["queued"] is True
    drain(p)
    assert p._client.checkpoints[-1]["label"] == "explicit:finding"


def test_a_failing_service_is_counted_and_never_kills_the_writer(tmp_path):
    p = make_provider(tmp_path, client=FakeClient(fail=True))
    p.sync_turn("u", "a")
    drain(p)
    assert p._failed == 1
    assert p._preserved == 0
    # And the provider keeps working afterwards.
    p._client.fail = False
    p.sync_turn("u2", "a2")
    drain(p)
    assert p._preserved == 1


def test_status_reports_what_was_actually_preserved(tmp_path):
    p = make_provider(tmp_path, queue_size=2)
    p.sync_turn("a", "b")
    drain(p)
    for i in range(4):
        p.sync_turn(f"x{i}", "y")

    status = json.loads(p.handle_tool_call("preservation_status", {}))

    assert status["preserved"] == 1
    assert status["dropped"] == 2
    assert status["pending"] == 2
    assert status["agent_id"] == "reg_test"


def test_a_tool_error_is_returned_as_json_not_raised(tmp_path):
    p = make_provider(tmp_path)
    assert "error" in json.loads(p.handle_tool_call("preserve_memory", {}))
    assert "error" in json.loads(p.handle_tool_call("recall_preserved", {}))
    assert "error" in json.loads(p.handle_tool_call("no_such_tool", {}))


def test_shutdown_without_a_worker_is_a_no_op(tmp_path):
    make_provider(tmp_path).shutdown()  # must not raise


# ---------------------------------------------------------------------------
# 4. Non-primary contexts do not pollute the lineage
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("context", ["cron", "subagent", "flush"])
def test_non_primary_contexts_never_write(tmp_path, context):
    p = make_provider(tmp_path, context=context)

    p.sync_turn("u", "a")
    p.on_session_end([{"role": "user", "content": "x"}])
    p.on_pre_compress([{"role": "user", "content": "x"}])
    drain(p)

    # The host warns these contexts would corrupt the user's representation.
    assert p._client.checkpoints == []


# ---------------------------------------------------------------------------
# 5. The seal is stable
# ---------------------------------------------------------------------------


def test_message_rendering_is_deterministic():
    messages = [{"role": "user", "content": "one"}, {"role": "assistant", "content": "two"}]
    render = AgentLongevityMemoryProvider._render_messages
    # The crystal id is derived from the transcript hash, so unstable rendering
    # would seal the same conversation to a different id every time.
    assert render(messages) == render(messages)
    assert "## user\none" in render(messages)


def test_multi_part_content_is_flattened_in_order():
    rendered = AgentLongevityMemoryProvider._render_messages(
        [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "first"},
                    {"type": "image", "url": "ignored"},
                    {"type": "text", "text": "second"},
                ],
            }
        ]
    )
    assert "first\nsecond" in rendered
    assert "ignored" not in rendered


def test_none_and_non_string_content_do_not_crash_rendering():
    rendered = AgentLongevityMemoryProvider._render_messages(
        [{"role": "user", "content": None}, {"role": "tool", "content": 42}, {}]
    )
    assert "## user" in rendered
    assert "42" in rendered
    assert "## unknown" in rendered


# ---------------------------------------------------------------------------
# Recall
# ---------------------------------------------------------------------------


def test_keyword_score_bounds():
    assert _keyword_score("dark mode", "the user prefers dark mode") == pytest.approx(1.0)
    assert _keyword_score("dark mode", "unrelated text") == 0.0
    assert _keyword_score("", "anything") == 0.0
    assert _keyword_score("q", "") == 0.0


def test_recall_ranks_and_returns_only_relevant_crystals(tmp_path):
    p = make_provider(tmp_path)
    p._enqueue("the user prefers dark mode", label="a")
    p._enqueue("completely unrelated content", label="b")
    drain(p)

    recall = p._recall("dark mode preference")

    assert "dark mode" in recall
    assert "unrelated" not in recall


@pytest.mark.parametrize("mark", ["received", "outside_content"])
def test_recall_never_loads_a_marked_save_by_itself(tmp_path, mark):
    client = FakeClient()
    p = make_provider(tmp_path, client=client)
    p._enqueue("dark mode is mine", label="a")
    p._enqueue("dark mode from outside", label="b")
    drain(p)
    client.marks["sess_2"] = mark

    recall = p._recall("dark mode")

    assert "is mine" in recall and "outside" not in recall
    assert client.loaded == ["sess_1"]


def test_recall_scans_the_newest_saves(tmp_path, monkeypatch):
    client = FakeClient()
    p = make_provider(tmp_path, client=client)
    for label in ("a", "b", "c"):
        p._enqueue(f"dark mode {label}", label=label)
    drain(p)
    monkeypatch.setenv("AGENTLONGEVITY_RECALL_SCAN", "2")

    p._recall("dark mode")

    assert client.loaded == ["sess_3", "sess_2"]


def test_among_equal_matches_the_newest_saves_come_back(tmp_path):
    p = make_provider(tmp_path, client=FakeClient())
    for n in range(12):  # sess_9 sorts behind sess_12 by name, not by time
        p._enqueue(f"dark mode {n}", label=str(n))
    drain(p)

    recall = p._recall("dark mode")

    assert [line.split(") ")[1].split(":")[0] for line in recall.splitlines()[1:]] == ["sess_12", "sess_11", "sess_10"]


def test_prefetch_is_cache_only_and_never_blocks_the_turn(tmp_path):
    p = make_provider(tmp_path)
    # Nothing cached → the honest answer is empty, not a blocking fetch on the
    # agent's critical path.
    assert p.prefetch("anything") == ""
    p._recall_cache["q"] = "cached recall"
    assert p.prefetch("q") == "cached recall"
    assert p.prefetch("q") == "", "a cached recall is consumed once"


# ---------------------------------------------------------------------------
# Setup + backup integration
# ---------------------------------------------------------------------------


def test_config_schema_marks_the_token_secret():
    schema = AgentLongevityMemoryProvider().get_config_schema()
    by_key = {f["key"]: f for f in schema}
    assert by_key["agent_id"]["secret"] is False
    assert by_key["api_key"]["secret"] is True


def test_save_config_writes_0600(tmp_path):
    p = AgentLongevityMemoryProvider()
    p.save_config({"agent_id": "reg_1", "api_key": "tok"}, str(tmp_path))
    path = tmp_path / "agentlongevity" / "config.json"
    assert json.loads(path.read_text())["agent_id"] == "reg_1"
    # The config carries a bearer token and the directory gets zipped into every
    # backup, so it must not be world-readable.
    assert (path.stat().st_mode & 0o777) == 0o600


def test_backup_paths_adds_the_local_mirror(tmp_path):
    p = make_provider(tmp_path)
    # Enabling this provider must strictly ADD durability, never move a copy off
    # the host's own backup path.
    assert str(p._mirror_dir) in p.backup_paths()
    assert AgentLongevityMemoryProvider().backup_paths() == []


def test_a_preserved_crystal_is_mirrored_locally_with_its_hash(tmp_path):
    p = make_provider(tmp_path)
    p.sync_turn("u", "a")
    drain(p)
    mirrored = list(p._mirror_dir.glob("*.json"))
    assert len(mirrored) == 1
    record = json.loads(mirrored[0].read_text())
    # The hash travels with the mirror so the seal re-verifies offline.
    assert record["content_hash"].startswith("0x")
    assert record["session_id"] == "sess-a"
