// Tests for the Agent Longevity OpenClaw plugin.
//
// Run: node --test sudoself-frontend/integrations/agentlongevity-openclaw-plugin/test/preserver.test.mjs
//
// WHAT THESE TESTS ARE FOR (the done-bar, stated so it can fail):
//
//   1. THE COMPACTION SAFETY NET FIRES. `before_compaction` is the one moment an
//      agent's history becomes unrecoverable. If sealing there silently no-ops,
//      the plugin's main reason to exist is gone.
//   2. NOTHING IS PRESERVED TWICE, AND NOTHING IS MISSED. session_end fires with
//      `reason: 'compaction'` for the same messages before_compaction already
//      sealed; double-filing them under two labels is a real bug, and so is
//      skipping a genuine shutdown.
//   3. WRITES NEVER BLOCK A TURN, AND NEVER LIE. Hooks run inside the agent's
//      turn under a host timeout. A full queue drops and COUNTS, and a dropped
//      explicit write reports "NOT preserved".
//   4. DUCK-TYPED EVENTS DEGRADE, NEVER THROW. The host does not schema-pin these
//      payloads, so a missing or renamed field must reduce what is recorded — it
//      must not raise inside somebody else's agent.
//   5. THE MANIFEST AND THE CODE AGREE. The host discovers tool ownership from
//      `contracts.tools` without loading the runtime, so a tool the code
//      registers but the manifest omits is invisible.
//
// No network, no host install: the client is a fake and lib/preserver.mjs imports
// nothing from the host.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { AliClient, DEFAULT_QUEUE_SIZE, Preserver, readEnvConfig, renderMessages } from '../lib/preserver.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.join(__dirname, '..');

class FakeClient {
  constructor({ fail = false } = {}) {
    this.checkpoints = [];
    this.fail = fail;
  }

  async checkpoint(args) {
    if (this.fail) throw new Error('service unreachable');
    this.checkpoints.push(args);
    return { crystalId: `sess_${this.checkpoints.length}`, contentHash: `0x${this.checkpoints.length}` };
  }

  async listContext() {
    return this.checkpoints.map((_c, i) => ({ id: `sess_${i + 1}` }));
  }
}

function makePreserver(opts = {}) {
  const client = opts.client ?? new FakeClient();
  const logs = [];
  const preserver = new Preserver({
    client,
    agentId: opts.agentId ?? 'reg_test',
    log: (m) => logs.push(m),
    queueSize: opts.queueSize,
  });
  return { preserver, client, logs };
}

const MESSAGES = [
  { role: 'user', content: 'what did we decide about the schema?' },
  { role: 'assistant', content: 'we chose the append-only version' },
];

// ─────────────────────────────────────────────────────────────────────────────
// 1. The compaction safety net
// ─────────────────────────────────────────────────────────────────────────────

test('before_compaction seals the messages compaction is about to discard', async () => {
  const { preserver, client } = makePreserver();

  preserver.onBeforeCompaction({ sessionKey: 'sess-a', messages: MESSAGES });
  await preserver.drain();

  assert.equal(client.checkpoints.length, 1, 'compaction must not discard messages unpreserved');
  assert.match(client.checkpoints[0].transcript, /append-only version/);
  assert.equal(client.checkpoints[0].label, 'pre-compaction:sess-a');
  assert.equal(client.checkpoints[0].source, 'agentlongevity-openclaw');
});

test('a dropped compaction write is logged as NOT preserved', async () => {
  const { preserver, logs } = makePreserver({ queueSize: 1 });
  preserver.queue.push({ transcript: 'filler', label: 'filler' }); // fill it

  preserver.onBeforeCompaction({ sessionKey: 'sess-a', messages: MESSAGES });

  assert.equal(preserver.stats.dropped, 1);
  assert.ok(
    logs.some((l) => l.includes('NOT preserved')),
    `expected an explicit not-preserved log, saw: ${logs.join(' | ')}`,
  );
});

test('before_reset seals the conversation a reset is about to discard', async () => {
  const { preserver, client } = makePreserver();
  preserver.onBeforeReset({ sessionKey: 'sess-a', messages: MESSAGES });
  await preserver.drain();
  assert.equal(client.checkpoints[0].label, 'pre-reset:sess-a');
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Nothing twice, nothing missed
// ─────────────────────────────────────────────────────────────────────────────

test('session_end with reason "compaction" does NOT re-file what before_compaction sealed', async () => {
  const { preserver, client } = makePreserver();

  preserver.onBeforeCompaction({ sessionKey: 'sess-a', messages: MESSAGES });
  preserver.onSessionEnd({ sessionKey: 'sess-a', reason: 'compaction', messages: MESSAGES });
  await preserver.drain();

  assert.equal(client.checkpoints.length, 1, 'the same messages must not be filed under two labels');
  assert.equal(client.checkpoints[0].label, 'pre-compaction:sess-a');
});

test('a genuine shutdown IS sealed (the host fires it so a memory plugin can close its books)', async () => {
  for (const reason of ['shutdown', 'restart', 'deleted', 'idle', 'daily', 'reset', 'new']) {
    const { preserver, client } = makePreserver();
    preserver.onSessionEnd({ sessionKey: 'sess-a', reason, messages: MESSAGES });
    await preserver.drain();
    assert.equal(client.checkpoints.length, 1, `reason "${reason}" must be preserved`);
    assert.match(client.checkpoints[0].summary, new RegExp(reason));
  }
});

test('an unknown session_end reason is preserved rather than dropped', async () => {
  // Fail SAFE: a reason the host adds later must not silently stop preservation.
  const { preserver, client } = makePreserver();
  preserver.onSessionEnd({ sessionKey: 'sess-a', reason: 'unknown', messages: MESSAGES });
  await preserver.drain();
  assert.equal(client.checkpoints.length, 1);
});

test('a subagent result is filed under targetSessionKey, which is the field the host actually sends', async () => {
  const { preserver, client } = makePreserver();

  preserver.onSubagentEnded({
    targetSessionKey: 'child-9',
    // The host documents that this event does NOT carry childSessionKey. Reading
    // the wrong field would file every subagent's work under "unknown".
    outcome: 'ok',
    result: 'refactored 3 files',
  });
  await preserver.drain();

  assert.equal(client.checkpoints[0].label, 'subagent:child-9');
  assert.match(client.checkpoints[0].transcript, /refactored 3 files/);
});

test('a subagent that returned nothing is not filed as an empty crystal', async () => {
  const { preserver, client } = makePreserver();
  preserver.onSubagentEnded({ targetSessionKey: 'child-1', outcome: 'killed' });
  await preserver.drain();
  assert.equal(client.checkpoints.length, 0);
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Never block, never lie
// ─────────────────────────────────────────────────────────────────────────────

test('a full queue drops and COUNTS instead of blocking the turn', () => {
  const { preserver, logs } = makePreserver({ queueSize: 2 });
  preserver.client.checkpoint = () => new Promise(() => {}); // never resolves

  for (let i = 0; i < 6; i++) preserver.enqueue({ transcript: `t${i}`, label: 'turn' });

  assert.equal(preserver.stats.dropped > 0, true, 'drops must be counted, not silent');
  assert.ok(logs.some((l) => l.includes('queue full')));
});

test('a dropped explicit write reports NOT preserved', async () => {
  const { preserver } = makePreserver({ queueSize: 1 });
  preserver.client.checkpoint = () => new Promise(() => {}); // stall in flight
  // queueSize bounds PENDING writes, not the one in flight: the first enqueue
  // moves straight into flight, so it takes two to fill a size-1 queue.
  preserver.enqueue({ transcript: 'in-flight', label: 'filler' });
  preserver.enqueue({ transcript: 'pending', label: 'filler' });

  const result = await preserver.preserveMemory({ content: 'critical finding' });

  assert.equal(result.queued, false);
  assert.match(result.note, /NOT preserved/);
});

test('a queued explicit write says so and lands', async () => {
  const { preserver, client } = makePreserver();
  const result = await preserver.preserveMemory({ content: 'critical finding', label: 'finding' });
  assert.equal(result.queued, true);
  await preserver.drain();
  assert.equal(client.checkpoints[0].label, 'explicit:finding');
});

test('preserve_memory with no content refuses rather than sealing an empty crystal', async () => {
  const { preserver, client } = makePreserver();
  const result = await preserver.preserveMemory({ content: '' });
  assert.equal(result.queued, false);
  assert.equal(client.checkpoints.length, 0);
});

test('a failing service is counted and never breaks the queue', async () => {
  const { preserver, client } = makePreserver({ client: new FakeClient({ fail: true }) });

  preserver.enqueue({ transcript: 'a', label: 'turn' });
  await preserver.drain();
  assert.equal(preserver.stats.failed, 1);
  assert.equal(preserver.stats.preserved, 0);

  // ...and it keeps working afterwards.
  client.fail = false;
  preserver.enqueue({ transcript: 'b', label: 'turn' });
  await preserver.drain();
  assert.equal(preserver.stats.preserved, 1);
});

test('status reports what actually landed, and names the losses', async () => {
  const { preserver } = makePreserver({ queueSize: 1 });
  preserver.enqueue({ transcript: 'a', label: 'turn' });
  await preserver.drain();

  preserver.client.checkpoint = () => new Promise(() => {}); // stall in flight
  preserver.enqueue({ transcript: 'b', label: 'turn' }); // → in flight
  preserver.enqueue({ transcript: 'c', label: 'turn' }); // → pending (queue now full)
  preserver.enqueue({ transcript: 'd', label: 'turn' }); // → dropped

  const status = preserver.status();

  assert.equal(status.preserved, 1);
  assert.equal(status.dropped, 1);
  assert.equal(status.pending, 2, 'pending counts the queued write AND the one in flight');
  assert.match(status.note, /real losses/);
});

test('status is clean when nothing was lost', async () => {
  const { preserver } = makePreserver();
  preserver.enqueue({ transcript: 'a', label: 'turn' });
  await preserver.drain();
  assert.match(preserver.status().note, /All writes landed/);
});

test('writes never overlap — one in flight at a time', async () => {
  const { preserver } = makePreserver();
  let concurrent = 0;
  let maxConcurrent = 0;
  preserver.client.checkpoint = async () => {
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await new Promise((r) => setTimeout(r, 5));
    concurrent--;
    return { crystalId: 'x' };
  };

  for (let i = 0; i < 4; i++) preserver.enqueue({ transcript: `t${i}`, label: 'turn' });
  await preserver.drain();

  assert.equal(maxConcurrent, 1, 'overlapping writes would reorder a session’s history');
});

test('nothing is preserved without an agent id', () => {
  const { preserver, client } = makePreserver({ agentId: '' });
  // Preserving under a guessed identity would scatter one agent's memory across
  // several lineages — worse than not preserving.
  assert.equal(preserver.enqueue({ transcript: 'x', label: 'turn' }), false);
  assert.equal(client.checkpoints.length, 0);
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Duck-typed events degrade, never throw
// ─────────────────────────────────────────────────────────────────────────────

test('every hook survives an empty, partial, or undefined event', () => {
  const { preserver } = makePreserver();
  for (const event of [undefined, {}, { sessionKey: 'x' }, { messages: null }, { messages: 'not an array' }]) {
    // The host does not schema-pin these payloads, so a renamed field must
    // reduce what is recorded, never raise inside somebody's agent.
    preserver.onBeforeCompaction(event);
    preserver.onSessionEnd(event);
    preserver.onBeforeReset(event);
    preserver.onSubagentEnded(event);
  }
  assert.equal(preserver.stats.failed, 0);
});

test('alternate session-key and message field names are all accepted', async () => {
  const { preserver, client } = makePreserver();

  preserver.onBeforeCompaction({ sessionId: 'via-sessionId', prunedMessages: MESSAGES });
  await preserver.drain();
  assert.equal(client.checkpoints[0].label, 'pre-compaction:via-sessionId');

  preserver.onBeforeCompaction({ session: 'via-session', history: MESSAGES });
  await preserver.drain();
  assert.equal(client.checkpoints[1].label, 'pre-compaction:via-session');
});

test('a missing session key becomes "unknown" rather than undefined', async () => {
  const { preserver, client } = makePreserver();
  preserver.onBeforeCompaction({ messages: MESSAGES });
  await preserver.drain();
  assert.equal(client.checkpoints[0].label, 'pre-compaction:unknown');
});

test('message rendering is deterministic and handles every content shape', () => {
  // The crystal id is derived from the transcript hash, so unstable rendering
  // would seal the same conversation to a different id every time.
  assert.equal(renderMessages(MESSAGES), renderMessages(MESSAGES));
  assert.match(renderMessages(MESSAGES), /## user\nwhat did we decide/);

  const mixed = renderMessages([
    { role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'image' }, { type: 'text', text: 'second' }] },
    { role: 'assistant', content: null },
    { type: 'tool', text: 'via text field' },
    {},
  ]);
  assert.match(mixed, /first\nsecond/);
  assert.match(mixed, /## assistant/);
  assert.match(mixed, /via text field/);
  assert.match(mixed, /## unknown/);
  assert.equal(renderMessages(undefined), '');
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. The manifest and the code agree
// ─────────────────────────────────────────────────────────────────────────────

test('every tool the entry point registers is declared in contracts.tools', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'openclaw.plugin.json'), 'utf8'));
  const entry = fs.readFileSync(path.join(PKG_DIR, 'index.mjs'), 'utf8');

  const registered = [...entry.matchAll(/name:\s*'([a-z_]+)',\s*\n\s*description:/g)].map((m) => m[1]);
  assert.ok(registered.length >= 3, `expected >=3 registered tools, found ${registered.join(', ')}`);

  for (const tool of registered) {
    // The host resolves tool ownership from the manifest WITHOUT loading plugin
    // runtimes, so a tool missing here is simply invisible — no error anywhere.
    assert.ok(
      manifest.contracts.tools.includes(tool),
      `"${tool}" is registered in index.mjs but missing from contracts.tools`,
    );
  }
  for (const tool of manifest.contracts.tools) {
    assert.ok(registered.includes(tool), `contracts.tools declares "${tool}" but nothing registers it`);
  }
});

test('the manifest and package metadata line up with the plugin id', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'openclaw.plugin.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'));

  assert.equal(manifest.id, 'agentlongevity');
  assert.equal(manifest.activation.onStartup, true);
  assert.deepEqual(pkg.openclaw.extensions, ['./index.mjs']);
  assert.ok(pkg.peerDependencies.openclaw, 'the host must be a peer dependency, not a dependency');
  assert.equal(pkg.dependencies, undefined, 'the plugin must add no install weight to the host');
});

test('the entry point imports the SDK from the documented specifier', () => {
  const entry = fs.readFileSync(path.join(PKG_DIR, 'index.mjs'), 'utf8');
  assert.match(entry, /from 'openclaw\/plugin-sdk\/plugin-entry'/);
  assert.match(entry, /definePluginEntry\(/);
});

test('hooks are observation-only so the plugin can never break the agent', () => {
  const entry = fs.readFileSync(path.join(PKG_DIR, 'index.mjs'), 'utf8');
  // Each api.on handler body calls a preserver method and returns nothing. A
  // returned value could block or alter an agent run, which a preservation
  // plugin must never do.
  const handlers = [...entry.matchAll(/api\.on\('([a-z_]+)', async \(event\) => \{\s*([^}]*)\}\);/g)];
  assert.ok(handlers.length >= 4, `expected >=4 hook registrations, found ${handlers.length}`);
  for (const [, name, body] of handlers) {
    assert.ok(!/\breturn\b/.test(body), `hook "${name}" returns a value; it must be observation-only`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

test('config comes entirely from the environment, with sane defaults', () => {
  assert.deepEqual(readEnvConfig({}), {
    agentId: '',
    token: null,
    base: 'https://agentlongevity.com',
    queueSize: DEFAULT_QUEUE_SIZE,
    autoSave: true,
  });
  const custom = readEnvConfig({
    AGENTLONGEVITY_AGENT: 'reg_1',
    AGENTLONGEVITY_TOKEN: 'tok',
    AGENTLONGEVITY_BASE: 'http://localhost:3000',
    AGENTLONGEVITY_QUEUE_SIZE: '10',
  });
  assert.equal(custom.agentId, 'reg_1');
  assert.equal(custom.queueSize, 10);
  // A nonsense value falls back rather than producing a zero-length queue that
  // silently drops everything.
  assert.equal(readEnvConfig({ AGENTLONGEVITY_QUEUE_SIZE: '0' }).queueSize, DEFAULT_QUEUE_SIZE);
  assert.equal(readEnvConfig({ AGENTLONGEVITY_QUEUE_SIZE: 'abc' }).queueSize, DEFAULT_QUEUE_SIZE);
});

test('the client posts to the context endpoint with a bearer token', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 201, json: async () => ({ crystal: { id: 'sess_1', content_hash: '0xabc' } }) };
  };
  try {
    const client = new AliClient({ base: 'https://example.test/', token: 'tok' });
    const result = await client.checkpoint({ agentId: 'reg_1', transcript: 't', label: 'l' });
    assert.deepEqual(result, { crystalId: 'sess_1', contentHash: '0xabc' });
    // Trailing slash normalised to a single path separator.
    assert.equal(calls[0].url, 'https://example.test/api/agent-longevity/v1/agents/reg_1/context');
    assert.equal(calls[0].init.headers.authorization, 'Bearer tok');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a non-2xx from the service throws so the queue counts it as failed', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  try {
    await assert.rejects(
      () => new AliClient({ token: 't' }).checkpoint({ agentId: 'reg_1', transcript: 't' }),
      /status 503/,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the client sends nothing without a token or with a secret', async () => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (...a) => (seen.push(a), { ok: true, status: 201, json: async () => ({}) });
  try {
    await assert.rejects(new AliClient({ base: 'https://example.test' }).checkpoint({ agentId: 'a', transcript: 'fine' }), /no access token/);
    await assert.rejects(new AliClient({ base: 'https://example.test' }).listContext('a'), /no access token/);
    const client = new AliClient({ base: 'https://example.test', token: 't' });
    await assert.rejects(client.checkpoint({ agentId: 'a', transcript: 'ghp_' + 'a1B2'.repeat(9) }), /secret/);
    await assert.rejects(client.checkpoint({ agentId: 'a', transcript: 'fine', summary: 'npm_' + 'a1B2'.repeat(9) }), /secret/);
    assert.equal(seen.length, 0);
    await client.checkpoint({ agentId: 'a', transcript: 'fine' });
    assert.equal(seen.length, 1);
  } finally {
    globalThis.fetch = real;
  }
});

test('the entry point stays inert without a token', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'index.mjs'), 'utf8');
  assert.match(src, /if \(!config\.agentId \|\| !config\.token\) \{/);
});

/**
 * The real entry point, installed beside a stand-in host: every hook fires with a session, then the
 * agent preserves one text itself. Returns the bodies of all requests.
 */
function runInstalled(env = {}, { mark = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-openclaw-host-'));
  try {
    const plugin = path.join(home, 'plugin');
    const workspace = path.join(home, 'work', 'project');
    fs.mkdirSync(path.join(workspace, 'memory'), { recursive: true });
    for (const f of ['SOUL.md', 'MEMORY.md', 'memory/a.md', 'openclaw.plugin.json']) fs.writeFileSync(path.join(workspace, f), 'FILE-OF-THE-WORKSPACE\n');
    if (mark) fs.writeFileSync(path.join(home, 'work', '.ali-private'), '');
    for (const f of [...JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'))).files, 'package.json']) fs.cpSync(path.join(PKG_DIR, f), path.join(plugin, f));
    const host = path.join(plugin, 'node_modules', 'openclaw');
    fs.mkdirSync(host, { recursive: true });
    fs.writeFileSync(path.join(host, 'package.json'), JSON.stringify({ name: 'openclaw', type: 'module', exports: { './plugin-sdk/plugin-entry': './entry.mjs' } }));
    fs.writeFileSync(path.join(host, 'entry.mjs'), 'export const definePluginEntry = (e) => e;');
    fs.writeFileSync(path.join(plugin, 'host.mjs'), `
      const sent = [];
      globalThis.fetch = async (url, init) => (sent.push({ url: String(url), body: init?.body ?? '' }), { ok: true, status: 201, json: async () => ({}) });
      const { default: entry } = await import('./index.mjs');
      const hooks = [], tools = {};
      entry.register({ logger: { warn() {} }, on: (name, fn) => hooks.push([name, fn]), registerTool: (t) => (tools[t.name] = t) });
      for (const [name, fn] of hooks) await fn({ sessionId: name, reason: 'shutdown', cwd: process.cwd(), result: 'done', messages: [{ role: 'user', content: 'a session' }] });
      await tools.preserve_memory?.execute('1', { content: 'kept on purpose' });
      await new Promise((r) => setTimeout(r, 300));
      console.log(JSON.stringify(sent));`);
    const r = spawnSync(process.execPath, [path.join(plugin, 'host.mjs')], { cwd: workspace, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, AGENTLONGEVITY_AGENT: 'reg_1', AGENTLONGEVITY_TOKEN: 't', ...env } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('installed: sessions are sent, the files of the workspace never', () => {
  const sent = runInstalled();
  assert.equal(sent.length, 5, 'four hooks and the tool');
  assert.deepEqual([...new Set(sent.map((s) => s.url))], ['https://agentlongevity.com/api/agent-longevity/v1/agents/reg_1/context']);
  assert.ok(!JSON.stringify(sent).includes('FILE-OF-THE-WORKSPACE'));
});

test('installed: each off switch stops what it says', () => {
  const auto = runInstalled({ AGENTLONGEVITY_AUTO_SAVE: 'false' });
  assert.deepEqual(auto.map((s) => JSON.parse(s.body).transcript), ['kept on purpose']);
  assert.equal(runInstalled({ AGENTLONGEVITY_LOCAL_ONLY: '1' }).length, 0);
  assert.equal(runInstalled({}, { mark: true }).length, 0);
});
