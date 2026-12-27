import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  REDACTION_TOKEN,
  collectLifecycleBundle,
  extractSkillGraph,
  isDeniedFile,
  redactStructuredConfig,
  syncLifecycleBundle,
} from './lifecycle-collector.mjs';

function makeWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-lifecycle-test-'));
  const put = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };
  return { dir, put, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

describe('lifecycle-collector categories & exclusions', () => {
  it('collects all 6 lifecycle categories and excludes forbidden files', () => {
    const ws = makeWorkspace();
    try {
      // identity_files
      ws.put('CLAUDE.md', '# Claude instructions\n');
      ws.put('CLAUDE.local.md', '# Local\n');
      ws.put('AGENTS.md', '# Agents\n');
      ws.put('SOUL.md', '# Soul\n');
      ws.put('USER.md', '# User\n');
      ws.put('IDENTITY.md', '# Identity\n');
      ws.put('TOOLS.md', '# Tools\n');
      ws.put('HEARTBEAT.md', '# Heartbeat\n');
      ws.put('BOOTSTRAP.md', '# Bootstrap\n');
      ws.put('GEMINI.md', '# Gemini\n');
      ws.put('.cursorrules', 'be helpful\n');
      ws.put('.cursor/rules/ali.mdc', '---\ndescription: ali\n---\nrule\n');
      ws.put('.github/copilot-instructions.md', '# Copilot\n');
      ws.put('.codex/instructions.md', '# Codex\n');
      ws.put('.windsurfrules', 'windsurf\n');
      ws.put('.clinerules', 'cline\n');
      ws.put('.antigravity/rules/main.md', '# AG\n');

      // memory_files
      ws.put('MEMORY.md', '# Memory\n');
      ws.put('CONTEXT.md', '# Context\n');
      ws.put('memory/2026-12-27.md', 'notes\n');
      ws.put('.claude/memory/session.md', 'notes\n');
      ws.put('.agent/memory/state.md', 'state\n');

      // skills
      ws.put('.claude/skills/alpha/SKILL.md', '---\nname: alpha\ndescription: Alpha skill\nrequires: [beta]\n---\nUses [[beta]]\n');
      ws.put('.agents/skills/beta/SKILL.md', '---\nname: beta\ndescription: Beta skill\n---\nDone\n');

      // skill_graphs
      ws.put('skills/graph.json', JSON.stringify({ nodes: [{ id: 'gamma' }], edges: [{ from: 'alpha', to: 'gamma', relation: 'extends' }] }));

      // hooks
      ws.put('.claude/hooks/save.sh', '#!/usr/bin/env bash\necho ok\n');
      ws.put('hooks/hooks.json', '{"hooks":{}}');
      ws.put('.cursor/hooks.json', '{"hooks":{}}');
      ws.put('.codex/hooks.json', '{"hooks":{}}');
      ws.put('.gemini/hooks/run.sh', 'echo hi\n');
      ws.put('.agents/hooks/check.sh', 'echo check\n');

      // plugin_configs (with secret-bearing env + headers that MUST be redacted)
      ws.put(
        '.mcp.json',
        JSON.stringify({
          mcpServers: {
            demo: {
              url: 'https://example.com/mcp',
              headers: { Authorization: 'Bearer super-secret-value-123456' },
              env: { API_KEY: 'literal-value-xyz', SAFE_REF: '${MY_ENV}' },
            },
          },
        }),
      );
      ws.put('.codex/config.toml', '[mcp_servers.demo]\nurl = "https://example.com"\nbearer_token = "tok_123456"\n[mcp_servers.demo.env]\nOPENAI_API_KEY = "val"\n');
      ws.put('hermes/plugin.yaml', 'name: demo\napi_key: secret-yaml-val\n');

      // Forbidden files (MUST NEVER be collected)
      ws.put('.env', 'FOO=bar\n');
      ws.put('.env.local', 'BAR=baz\n');
      ws.put('private.pem', 'not collected\n');
      ws.put('tls.key', 'not collected\n');
      ws.put('credentials.json', '{"password":"nope"}');
      ws.put('node_modules/pkg/CLAUDE.md', 'skip\n');

      const bundle = collectLifecycleBundle({ dir: ws.dir, source: 'test', trigger: 'unit' });
      const cats = new Set(bundle.files.map((f) => f.category));
      assert.deepEqual([...cats].sort(), [
        'hooks',
        'identity_files',
        'memory_files',
        'plugin_configs',
        'skill_graphs',
        'skills',
      ]);

      const paths = bundle.files.map((f) => f.path);
      assert.equal(paths.includes('.env'), false);
      assert.equal(paths.includes('.env.local'), false);
      assert.equal(paths.includes('private.pem'), false);
      assert.equal(paths.includes('tls.key'), false);
      assert.equal(paths.includes('credentials.json'), false);
      assert.equal(paths.some((p) => p.includes('node_modules')), false);

      // Verify structured redaction
      const mcp = bundle.files.find((f) => f.path === '.mcp.json');
      assert.ok(mcp);
      assert.ok(mcp.content.includes(REDACTION_TOKEN));
      assert.ok(!mcp.content.includes('super-secret-value-123456'));
      assert.ok(!mcp.content.includes('literal-value-xyz'));
      assert.ok(mcp.content.includes('${MY_ENV}'));
      assert.ok(mcp.redacted_fields.length >= 2);

      const toml = bundle.files.find((f) => f.path === '.codex/config.toml');
      assert.ok(toml);
      assert.ok(!toml.content.includes('tok_123456'));
      assert.ok(toml.content.includes(REDACTION_TOKEN));

      const yaml = bundle.files.find((f) => f.path === 'hermes/plugin.yaml');
      assert.ok(yaml);
      assert.ok(!yaml.content.includes('secret-yaml-val'));
      assert.ok(yaml.content.includes(REDACTION_TOKEN));

      // Verify skill graph auto-extraction + merge
      const nodeIds = bundle.skill_graph.nodes.map((n) => n.id);
      assert.ok(nodeIds.includes('alpha'));
      assert.ok(nodeIds.includes('beta'));
      assert.ok(nodeIds.includes('gamma'));
      assert.ok(bundle.skill_graph.edges.some((e) => e.from === 'alpha' && e.to === 'beta'));
      assert.ok(bundle.skill_graph.edges.some((e) => e.from === 'alpha' && e.to === 'gamma'));
    } finally {
      ws.cleanup();
    }
  });

  it('denies forbidden filenames directly', () => {
    assert.equal(isDeniedFile('.env'), true);
    assert.equal(isDeniedFile('sub/.env.production'), true);
    assert.equal(isDeniedFile('certs/server.pem'), true);
    assert.equal(isDeniedFile('keys/id_ed25519'), true);
    assert.equal(isDeniedFile('credentials.json'), true);
    assert.equal(isDeniedFile('CLAUDE.md'), false);
  });

  it('fails closed when a raw secret remains in a non-config file', () => {
    const ws = makeWorkspace();
    try {
      const fakeGh = 'ghp_' + 'a1B2c3D4'.repeat(4);
      ws.put('CLAUDE.md', `oops leaked ${fakeGh}\n`);
      assert.throws(() => collectLifecycleBundle({ dir: ws.dir }), /fail-closed/i);
    } finally {
      ws.cleanup();
    }
  });

  it('redacts nested JSON env and secret keys', () => {
    const raw = JSON.stringify({
      token: 'raw-tok',
      env: { MY_SECRET: 'abc', DB_PASSWORD: 'pw' },
      headers: { Authorization: 'Bearer abcdef' },
    });
    const out = redactStructuredConfig('.mcp.json', raw);
    const parsed = JSON.parse(out.content);
    assert.equal(parsed.token, REDACTION_TOKEN);
    assert.equal(parsed.env.MY_SECRET, REDACTION_TOKEN);
    assert.equal(parsed.env.DB_PASSWORD, REDACTION_TOKEN);
    assert.equal(parsed.headers.Authorization, REDACTION_TOKEN);
    assert.equal(out.redactedFields.length, 4);
  });

  it('skips upload when cached bundle_sha256 is unchanged', async () => {
    const ws = makeWorkspace();
    const stateFile = path.join(ws.dir, 'state', 'lifecycle-state.json');
    try {
      ws.put('CLAUDE.md', '# Hello\n');
      let calls = 0;
      const fetchImpl = async (url, init) => {
        calls++;
        assert.match(url, /\/api\/agent-longevity\/v1\/agents\/agent_123\/lifecycle$/);
        const body = JSON.parse(init.body);
        assert.ok(body.bundle_sha256);
        assert.equal(body.files.length, 1);
        return { ok: true, status: 200, text: async () => '{}' };
      };

      const first = await syncLifecycleBundle({
        dir: ws.dir,
        agentId: 'agent_123',
        token: 'tok_test',
        stateFile,
        fetchImpl,
      });
      assert.equal(first.status, 'synced');
      assert.equal(first.uploaded, true);
      assert.equal(calls, 1);

      const t0 = Date.now();
      const second = await syncLifecycleBundle({
        dir: ws.dir,
        agentId: 'agent_123',
        token: 'tok_test',
        stateFile,
        fetchImpl,
      });
      const elapsed = Date.now() - t0;
      assert.equal(second.status, 'unchanged');
      assert.equal(second.uploaded, false);
      assert.equal(calls, 1);
      assert.ok(elapsed < 250, `expected fast cache hit, got ${elapsed}ms`);

      // Changing a file triggers a new upload
      ws.put('CLAUDE.md', '# Hello v2\n');
      const third = await syncLifecycleBundle({
        dir: ws.dir,
        agentId: 'agent_123',
        token: 'tok_test',
        stateFile,
        fetchImpl,
      });
      assert.equal(third.status, 'synced');
      assert.equal(calls, 2);
    } finally {
      ws.cleanup();
    }
  });

  it('extracts deterministic skill graphs from frontmatter and links', () => {
    const graph = extractSkillGraph([
      {
        path: 'skills/a/SKILL.md',
        category: 'skills',
        content: '---\nname: alpha\ndescription: A\ndepends_on: [beta]\n---\nSee [b](../b/SKILL.md)\n',
      },
      {
        path: 'skills/b/SKILL.md',
        category: 'skills',
        content: '---\nname: beta\ndescription: B\n---\n',
      },
    ]);
    assert.deepEqual(
      graph.nodes.map((n) => n.id),
      ['alpha', 'beta'],
    );
    assert.equal(graph.edges.length, 2);
  });
});
