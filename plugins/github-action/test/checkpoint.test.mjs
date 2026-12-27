import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  ConfigError,
  validateInputs,
  parsePathList,
  readWorkspaceFiles,
  buildTranscript,
  buildCheckpointRequest,
  postCheckpoint,
} from '../lib/checkpoint.mjs';
import { run } from '../index.mjs';

const SECRET_TOKEN = 'ali_sk_super-secret-do-not-leak-1234567890';

function makeFixtureWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-gha-fixture-'));
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# rules\nAlways be honest.\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# agents\nBuild things.\n');
  fs.mkdirSync(path.join(dir, '.claude', 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'skills', 'demo', 'SKILL.md'), '---\nname: demo\n---\nDo the demo.\n');
  fs.mkdirSync(path.join(dir, 'node_modules', 'ignored-pkg'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'ignored-pkg', 'index.js'), 'module.exports = 1;\n');
  // A binary-ish file to prove the binary guard never dumps raw bytes.
  fs.writeFileSync(path.join(dir, 'CLAUDE.md.bin'), Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x00, 0x02]));
  return dir;
}

function mockFetchFactory({ status = 201, ok = true, capture }) {
  return async (url, opts) => {
    if (capture) capture({ url, opts });
    return {
      ok,
      status,
      text: async () => JSON.stringify({ status: 'stored', crystal: { id: 'sess_mock' } }),
    };
  };
}

describe('validateInputs (hard config errors)', () => {
  test('throws ConfigError when agent-id is missing', () => {
    assert.throws(() => validateInputs({ agentId: undefined }), ConfigError);
  });
  test('throws ConfigError when agent-id is blank', () => {
    assert.throws(() => validateInputs({ agentId: '   ' }), ConfigError);
  });
  test('does not throw for a valid agent-id', () => {
    assert.doesNotThrow(() => validateInputs({ agentId: 'agent_abc123', token: 't' }));
  });
});

describe('parsePathList', () => {
  test('splits on newlines and commas, trims, drops blanks', () => {
    const out = parsePathList('CLAUDE.md\nAGENTS.md, .claude/skills\n\n .cursor/rules ');
    assert.deepEqual(out, ['CLAUDE.md', 'AGENTS.md', '.claude/skills', '.cursor/rules']);
  });
  test('returns empty array for falsy input', () => {
    assert.deepEqual(parsePathList(''), []);
    assert.deepEqual(parsePathList(undefined), []);
  });
});

describe('readWorkspaceFiles (fixture workspace)', () => {
  const dir = makeFixtureWorkspace();

  test('reads configured files with correct sha256/bytes', () => {
    const files = readWorkspaceFiles(dir, ['CLAUDE.md']);
    assert.equal(files.length, 1);
    const content = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
    const expectedHash = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
    assert.equal(files[0].relPath, 'CLAUDE.md');
    assert.equal(files[0].sha256, expectedHash);
    assert.equal(files[0].bytes, Buffer.byteLength(content, 'utf8'));
    assert.equal(files[0].binary, false);
  });

  test('walks directories recursively and skips node_modules', () => {
    const files = readWorkspaceFiles(dir, ['.claude/skills', 'node_modules']);
    const relPaths = files.map((f) => f.relPath).sort();
    assert.ok(relPaths.includes(path.join('.claude', 'skills', 'demo', 'SKILL.md')));
    assert.ok(!relPaths.some((p) => p.includes('node_modules')), 'node_modules must be excluded from the walk');
  });

  test('missing paths are skipped, not an error', () => {
    assert.doesNotThrow(() => readWorkspaceFiles(dir, ['this/path/does/not/exist.md']));
    assert.deepEqual(readWorkspaceFiles(dir, ['this/path/does/not/exist.md']), []);
  });

  test('binary content is never dumped raw into the transcript', () => {
    const files = readWorkspaceFiles(dir, ['CLAUDE.md.bin']);
    assert.equal(files.length, 1);
    assert.equal(files[0].binary, true);
    assert.equal(files[0].content, '[binary file omitted]');
  });
});

/**
 * A fixture with a workspace directory PLUS a sibling "outside" directory
 * (both under one throwaway tmp parent), so tests can prove the confinement
 * check actually rejects absolute paths, `../` traversal, and symlinks that
 * point outside the workspace — not just that it "works" on well-behaved
 * relative paths.
 */
function makeConfinementFixture() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-gha-confine-'));
  const workspace = path.join(parent, 'workspace');
  fs.mkdirSync(workspace);
  fs.writeFileSync(path.join(workspace, 'CLAUDE.md'), '# rules\ninside the workspace.\n');
  fs.mkdirSync(path.join(workspace, '.claude', 'skills'), { recursive: true });
  fs.writeFileSync(path.join(workspace, '.claude', 'skills', 'ok.md'), 'a normal skill file, inside.\n');

  const outsideSecret = path.join(parent, 'outside-secret.txt');
  fs.writeFileSync(outsideSecret, 'TOP SECRET — must never appear in a checkpoint\n');

  // Top-level symlink, workspace -> outside.
  fs.symlinkSync(outsideSecret, path.join(workspace, 'link-to-outside.md'));
  // Top-level symlink, workspace -> an inside file (still rejected: policy is
  // "never follow any symlink", not "only reject ones that escape").
  fs.symlinkSync(path.join(workspace, 'CLAUDE.md'), path.join(workspace, 'link-to-inside.md'));
  // Nested symlink inside a directory that IS walked, pointing outside —
  // proves the walkDir recursion enforces the same policy, not just the
  // top-level paths loop.
  fs.symlinkSync(outsideSecret, path.join(workspace, '.claude', 'skills', 'nested-link-outside.md'));

  return { parent, workspace, outsideSecret };
}

function collectWarnings() {
  const warnings = [];
  return { warn: (msg) => warnings.push(msg), warnings };
}

describe('readWorkspaceFiles — workspace confinement (security)', () => {
  test('an absolute path input is skipped, not read', () => {
    const { workspace, outsideSecret } = makeConfinementFixture();
    const { warn, warnings } = collectWarnings();
    const files = readWorkspaceFiles(workspace, [outsideSecret], { warn });
    assert.deepEqual(files, []);
    assert.ok(warnings.some((w) => /absolute path/i.test(w)));
    assert.ok(!warnings.join('\n').includes('TOP SECRET'));
  });

  test('a ../ traversal that escapes the workspace is skipped, not read', () => {
    const { workspace } = makeConfinementFixture();
    const { warn, warnings } = collectWarnings();
    const files = readWorkspaceFiles(workspace, ['../outside-secret.txt'], { warn });
    assert.deepEqual(files, []);
    assert.ok(warnings.some((w) => /outside workspace/i.test(w)));
  });

  test('a deeper, dir-then-.. traversal that still lands outside is skipped (not a missing-path false pass)', () => {
    const { workspace } = makeConfinementFixture();
    const { warn, warnings } = collectWarnings();
    // .claude -> back up to workspace -> back up to parent -> outside-secret.txt.
    // Collapses to a real, existing file outside the workspace, so a pass here
    // proves the realpath confinement check fired — not that the path merely
    // didn't exist (which would skip for an unrelated, uninteresting reason).
    const files = readWorkspaceFiles(workspace, ['.claude/../../outside-secret.txt'], { warn });
    assert.deepEqual(files, []);
    assert.ok(warnings.some((w) => /outside workspace/i.test(w)));
    assert.ok(!warnings.join('\n').includes('TOP SECRET'));
  });

  test('a top-level symlink pointing OUTSIDE the workspace is skipped (not followed)', () => {
    const { workspace } = makeConfinementFixture();
    const { warn, warnings } = collectWarnings();
    const files = readWorkspaceFiles(workspace, ['link-to-outside.md'], { warn });
    assert.deepEqual(files, []);
    assert.ok(warnings.some((w) => /symlink/i.test(w)));
    assert.ok(!warnings.join('\n').includes('TOP SECRET'));
  });

  test('a top-level symlink pointing INSIDE the workspace is ALSO skipped (documented policy: never follow any symlink)', () => {
    const { workspace } = makeConfinementFixture();
    const { warn, warnings } = collectWarnings();
    const files = readWorkspaceFiles(workspace, ['link-to-inside.md'], { warn });
    assert.deepEqual(files, []);
    assert.ok(warnings.some((w) => /symlink/i.test(w)));
    // The real, non-symlink file is still readable when requested directly —
    // this proves the rejection is symlink-specific, not a blanket failure.
    const direct = readWorkspaceFiles(workspace, ['CLAUDE.md'], { warn: () => {} });
    assert.equal(direct.length, 1);
    assert.equal(direct[0].relPath, 'CLAUDE.md');
  });

  test('a symlink NESTED inside a walked directory is skipped by the recursive walk too, siblings still collected', () => {
    const { workspace } = makeConfinementFixture();
    const { warn, warnings } = collectWarnings();
    const files = readWorkspaceFiles(workspace, ['.claude/skills'], { warn });
    const relPaths = files.map((f) => f.relPath).sort();
    assert.ok(relPaths.includes(path.join('.claude', 'skills', 'ok.md')), 'sibling regular file must still be collected');
    assert.ok(!relPaths.some((p) => p.includes('nested-link-outside')), 'the nested symlink must never appear in the output');
    assert.ok(warnings.some((w) => /symlink/i.test(w)));
    assert.ok(!warnings.join('\n').includes('TOP SECRET'));
  });

  test('nothing from the outside-the-workspace file ever reaches the built transcript, end to end', () => {
    const { workspace } = makeConfinementFixture();
    const files = readWorkspaceFiles(
      workspace,
      ['CLAUDE.md', 'link-to-outside.md', '../outside-secret.txt', '.claude/skills'],
      { warn: () => {} },
    );
    const { transcript } = buildTranscript({
      meta: { repo: 'x', ref: 'x', sha: 'x', eventName: 'push', actor: 'x', capturedAt: '2026-01-01T00:00:00.000Z', gitLog: '' },
      files,
    });
    assert.ok(!transcript.includes('TOP SECRET'));
  });
});

describe('buildTranscript + buildCheckpointRequest', () => {
  const dir = makeFixtureWorkspace();
  const meta = {
    repo: 'dynamicxperts/agentlongevity-plugins',
    ref: 'refs/heads/main',
    sha: 'abcdef0123456789abcdef0123456789abcdef01',
    eventName: 'push',
    actor: 'sudosteve',
    runId: '12345',
    gitLog: '  abc123 2026-07-21 sudosteve: fix thing\n',
    capturedAt: '2026-07-21T00:00:00.000Z',
  };

  test('transcript includes trigger metadata and file bodies, deterministically sorted', () => {
    const files = readWorkspaceFiles(dir, ['AGENTS.md', 'CLAUDE.md']);
    const { transcript, truncated } = buildTranscript({ meta, files });
    assert.equal(truncated, false);
    assert.match(transcript, /repo: dynamicxperts\/agentlongevity-plugins/);
    assert.match(transcript, /event: push/);
    assert.match(transcript, /fix thing/);
    assert.match(transcript, /### AGENTS\.md/);
    assert.match(transcript, /### CLAUDE\.md/);
    // AGENTS.md sorts before CLAUDE.md alphabetically — assert ordering.
    assert.ok(transcript.indexOf('### AGENTS.md') < transcript.indexOf('### CLAUDE.md'));
  });

  test('the same fixture workspace produces a byte-identical transcript across two runs (determinism)', () => {
    const files1 = readWorkspaceFiles(dir, ['AGENTS.md', 'CLAUDE.md']);
    const files2 = readWorkspaceFiles(dir, ['AGENTS.md', 'CLAUDE.md']);
    const t1 = buildTranscript({ meta, files: files1 }).transcript;
    const t2 = buildTranscript({ meta, files: files2 }).transcript;
    assert.equal(t1, t2);
  });

  test('buildCheckpointRequest produces the exact backend contract shape, no token field anywhere', () => {
    const files = readWorkspaceFiles(dir, ['CLAUDE.md']);
    const { transcript } = buildTranscript({ meta, files });
    const { body, envelope } = buildCheckpointRequest({
      transcript,
      source: 'github-action',
      label: 'push:refs/heads/main@abcdef0123',
      summary: 'ci checkpoint',
      anchor: true,
    });

    assert.equal(body.transcript, transcript);
    assert.equal(body.source, 'github-action');
    assert.equal(body.label, 'push:refs/heads/main@abcdef0123');
    assert.equal(body.summary, 'ci checkpoint');
    assert.equal(body.anchor, true);
    assert.ok(!('token' in body));
    assert.ok(!('Authorization' in body));
    assert.ok(!JSON.stringify(body).includes(SECRET_TOKEN));

    assert.match(envelope.content_hash, /^0x[0-9a-f]{64}$/);
    assert.match(envelope.id, /^wk_[0-9a-f]{16}$/);
  });

  test('anchor defaults to false and coerces truthy/falsy inputs to a strict boolean', () => {
    const { body: bodyOn } = buildCheckpointRequest({ transcript: 'x', anchor: 'true' });
    const { body: bodyOff } = buildCheckpointRequest({ transcript: 'x', anchor: undefined });
    assert.equal(bodyOn.anchor, true);
    assert.equal(bodyOff.anchor, false);
  });
});

describe('postCheckpoint (mocked transport)', () => {
  test('sends the right URL, headers, and JSON body — and never leaks the token into anything but the header', async () => {
    let captured = null;
    const fetchImpl = mockFetchFactory({ capture: (c) => (captured = c) });
    const body = { transcript: 'hello world', source: 'github-action', anchor: false };

    const result = await postCheckpoint({
      apiBase: 'https://agentlongevity.com/',
      agentId: 'agent_abc123',
      token: SECRET_TOKEN,
      body,
      fetchImpl,
    });

    assert.equal(result.ok, true);
    assert.equal(result.httpStatus, 201);
    assert.equal(captured.url, 'https://agentlongevity.com/api/agent-longevity/v1/agents/agent_abc123/context');
    assert.equal(captured.opts.method, 'POST');
    assert.equal(captured.opts.headers.Authorization, `Bearer ${SECRET_TOKEN}`);
    assert.deepEqual(JSON.parse(captured.opts.body), body);
    // The token must ONLY appear inside the Authorization header, nowhere else
    // in what we handed to fetch (not duplicated into the body/url/query).
    assert.ok(!captured.opts.body.includes(SECRET_TOKEN));
    assert.ok(!captured.url.includes(SECRET_TOKEN));
  });

  // was: "omits the Authorization header … (free tier)". A call without a token is no longer made.
  test('makes no request at all when no token is provided', async () => {
    let captured = null;
    const fetchImpl = mockFetchFactory({ capture: (c) => (captured = c) });
    const result = await postCheckpoint({ apiBase: 'https://agentlongevity.com', agentId: 'agent_x', token: undefined, body: {}, fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(captured, null);
  });

  test('a transport failure (fetch rejects) is caught and returned as ok:false, never thrown', async () => {
    const fetchImpl = async () => {
      throw new Error('ECONNREFUSED — mock network failure');
    };
    const result = await postCheckpoint({ apiBase: 'https://agentlongevity.com', agentId: 'agent_x', token: SECRET_TOKEN, body: {}, fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 0);
    assert.match(result.error, /ECONNREFUSED/);
    assert.ok(!result.error.includes(SECRET_TOKEN));
  });

  test('a non-2xx API response is reported as ok:false with the status code, not thrown', async () => {
    const fetchImpl = mockFetchFactory({ status: 429, ok: false });
    const result = await postCheckpoint({ apiBase: 'https://agentlongevity.com', agentId: 'agent_x', token: SECRET_TOKEN, body: {}, fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 429);
  });
});

describe('run() — full action entrypoint (mocked env + transport, no real GH runtime)', () => {
  const dir = makeFixtureWorkspace();
  const baseEnv = {
    GITHUB_REPOSITORY: 'dynamicxperts/agentlongevity-plugins',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: 'abcdef0123456789abcdef0123456789abcdef01',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_ACTOR: 'sudosteve',
    GITHUB_RUN_ID: '999',
  };

  test('hard config error: missing agent-id -> exitCode 1, no network call attempted', async () => {
    let called = false;
    const fetchImpl = async () => {
      called = true;
      throw new Error('should never be called');
    };
    const logs = [];
    const log = { log: (m) => logs.push(m), error: (m) => logs.push(m) };
    const { exitCode, outputs } = await run({ env: { ...baseEnv }, cwd: dir, fetchImpl, log });
    assert.equal(exitCode, 1);
    assert.equal(outputs.status, 'config-error');
    assert.equal(called, false);
  });

  test('happy path: valid agent-id + token -> exitCode 0, status sent, outputs populated, no token in logs', async () => {
    let captured = null;
    const fetchImpl = mockFetchFactory({ capture: (c) => (captured = c) });
    const logs = [];
    const log = { log: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
    const env = { ...baseEnv, 'INPUT_AGENT-ID': 'agent_abc123', INPUT_TOKEN: SECRET_TOKEN };

    const { exitCode, outputs } = await run({ env, cwd: dir, fetchImpl, log });

    assert.equal(exitCode, 0);
    assert.equal(outputs.status, 'sent');
    assert.equal(outputs['http-status'], 201);
    assert.match(outputs['crystal-id'], /^wk_[0-9a-f]{16}$/);
    assert.match(outputs['content-hash'], /^0x[0-9a-f]{64}$/);
    assert.equal(captured.opts.headers.Authorization, `Bearer ${SECRET_TOKEN}`);

    const allLogs = logs.join('\n');
    assert.ok(!allLogs.includes(SECRET_TOKEN), 'the token must never appear in logs');
  });

  test('API failure with default fail-on-error=false -> exitCode 0 (soft-fail), status failed', async () => {
    const fetchImpl = mockFetchFactory({ status: 500, ok: false });
    const env = { ...baseEnv, 'INPUT_AGENT-ID': 'agent_abc123', INPUT_TOKEN: 't' };
    const { exitCode, outputs } = await run({ env, cwd: dir, fetchImpl, log: { log() {}, error() {} } });
    assert.equal(exitCode, 0);
    assert.equal(outputs.status, 'failed');
  });

  test('API failure with fail-on-error=true -> exitCode 1', async () => {
    const fetchImpl = mockFetchFactory({ status: 500, ok: false });
    const env = { ...baseEnv, 'INPUT_AGENT-ID': 'agent_abc123', INPUT_TOKEN: 't', 'INPUT_FAIL-ON-ERROR': 'true' };
    const { exitCode, outputs } = await run({ env, cwd: dir, fetchImpl, log: { log() {}, error() {} } });
    assert.equal(exitCode, 1);
    assert.equal(outputs.status, 'failed');
  });

  test('dry-run: never calls the network, still returns computed hash/id', async () => {
    let called = false;
    const fetchImpl = async () => {
      called = true;
      return { ok: true, status: 201, text: async () => '{}' };
    };
    const env = { ...baseEnv, 'INPUT_AGENT-ID': 'agent_abc123', INPUT_TOKEN: 't', 'INPUT_DRY-RUN': 'true' };
    const { exitCode, outputs } = await run({ env, cwd: dir, fetchImpl, log: { log() {}, error() {} } });
    assert.equal(exitCode, 0);
    assert.equal(outputs.status, 'dry-run');
    assert.equal(called, false);
    assert.match(outputs['content-hash'], /^0x[0-9a-f]{64}$/);
  });

  test('custom paths input (comma/newline separated) overrides the default list', async () => {
    let captured = null;
    const fetchImpl = mockFetchFactory({ capture: (c) => (captured = c) });
    const env = { ...baseEnv, 'INPUT_AGENT-ID': 'agent_abc123', INPUT_TOKEN: 't', INPUT_PATHS: 'AGENTS.md' };
    await run({ env, cwd: dir, fetchImpl, log: { log() {}, error() {} } });
    const sentBody = JSON.parse(captured.opts.body);
    assert.match(sentBody.transcript, /### AGENTS\.md/);
    assert.doesNotMatch(sentBody.transcript, /### CLAUDE\.md/);
  });
});

describe('safety: token and secrets', () => {
  const calls = () => {
    const seen = [];
    return { seen, fetchImpl: async (...a) => (seen.push(a), { ok: true, status: 201, text: async () => '' }) };
  };
  const quiet = { log() {}, error() {} };

  test('without a token nothing is sent and the step fails', async () => {
    const { seen, fetchImpl } = calls();
    const r = await run({ env: { 'INPUT_AGENT-ID': 'agent_x' }, cwd: fs.mkdtempSync(path.join(os.tmpdir(), 'ali-gha-safe-')), fetchImpl, log: quiet });
    assert.equal(r.exitCode, 1);
    assert.equal(seen.length, 0);
    const direct = await postCheckpoint({ apiBase: 'https://example.test', agentId: 'agent_x', body: {}, fetchImpl });
    assert.equal(direct.ok, false);
    assert.equal(seen.length, 0);
  });

  test('a file holding a secret fails the step and nothing is sent', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-gha-safe-'));
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), `use ${['sk', 'live', 'a1B2'.repeat(8)].join('_')}`);
    const { seen, fetchImpl } = calls();
    const env = { 'INPUT_AGENT-ID': 'agent_x', INPUT_TOKEN: 't' };
    const r = await run({ env, cwd: dir, fetchImpl, log: quiet });
    assert.equal(r.exitCode, 1);
    assert.equal(seen.length, 0);
    const direct = await postCheckpoint({ apiBase: 'https://example.test', agentId: 'agent_x', token: 't', body: { summary: 'npm_' + 'a1B2'.repeat(9) }, fetchImpl });
    assert.equal(direct.ok, false);
    assert.equal(seen.length, 0);
  });
});
