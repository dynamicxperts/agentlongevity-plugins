import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { REDACTION_TOKEN, readWorkspaceFiles, redactPluginConfig } from '../lib/checkpoint.mjs';

test('github-action redacts plugin configs and skips denied secret files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ga-lc-'));
  try {
    fs.writeFileSync(path.join(dir, 'SOUL.md'), '# Soul\n');
    fs.writeFileSync(path.join(dir, 'MEMORY.md'), '# Memory\n');
    fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=nope\n');
    fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { s: { env: { TOKEN: 'raw-tok-val' } } } }));

    const files = readWorkspaceFiles(dir, ['SOUL.md', 'MEMORY.md', '.env', '.mcp.json'], { warn: () => {} });
    const names = files.map((f) => f.relPath);
    assert.ok(names.includes('SOUL.md'));
    assert.ok(names.includes('MEMORY.md'));
    assert.ok(names.includes('.mcp.json'));
    assert.equal(names.includes('.env'), false);

    const mcp = files.find((f) => f.relPath === '.mcp.json');
    assert.ok(mcp.content.includes(REDACTION_TOKEN));
    assert.ok(!mcp.content.includes('raw-tok-val'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redactPluginConfig handles TOML bearer token values', () => {
  const out = redactPluginConfig('.codex/config.toml', 'url = "https://example.com"\nbearer_token = "abc123"\n');
  assert.ok(out.content.includes(REDACTION_TOKEN));
  assert.ok(!out.content.includes('abc123'));
  assert.ok(out.redactedFields.includes('bearer_token'));
});
