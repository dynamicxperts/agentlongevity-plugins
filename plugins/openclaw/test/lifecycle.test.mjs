import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { REDACTION_TOKEN, collectLifecycleBundle } from '../lib/lifecycle.mjs';
import { Preserver } from '../lib/preserver.mjs';

test('openclaw lifecycle collector captures all 6 categories and redacts secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-lc-'));
  const put = (rel, c) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), c, 'utf8');
  };
  try {
    put('SOUL.md', '# Soul\n');
    put('MEMORY.md', '# Memory\n');
    put('.agents/skills/demo/SKILL.md', '---\nname: demo\n---\n');
    put('skills/graph.json', '{"nodes":[{"id":"demo"}],"edges":[]}');
    put('hooks/hooks.json', '{"hooks":{}}');
    put('openclaw.plugin.json', JSON.stringify({ id: 'demo', env: { API_KEY: 'literal-secret-123' } }));
    put('.env', 'SECRET=never\n');

    const bundle = collectLifecycleBundle({ dir, trigger: 'before_compaction' });
    assert.deepEqual([...new Set(bundle.files.map((f) => f.category))].sort(), [
      'hooks',
      'identity_files',
      'memory_files',
      'plugin_configs',
      'skill_graphs',
      'skills',
    ]);
    assert.equal(bundle.files.some((f) => f.path === '.env'), false);
    const cfg = bundle.files.find((f) => f.path === 'openclaw.plugin.json');
    assert.ok(cfg.content.includes(REDACTION_TOKEN));
    assert.ok(!cfg.content.includes('literal-secret-123'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Preserver.syncLifecycle deduplicates unchanged bundles by hash', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-lc-sync-'));
  try {
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8');
    let uploads = 0;
    const client = {
      checkpoint: async () => ({}),
      uploadLifecycle: async () => { uploads++; },
    };
    const p = new Preserver({ client, agentId: 'agent_oc' });
    await p.syncLifecycle({ workspaceDir: dir, trigger: 'before_compaction' });
    await p.syncLifecycle({ workspaceDir: dir, trigger: 'session_end' });
    assert.equal(uploads, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
