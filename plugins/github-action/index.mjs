#!/usr/bin/env node
/**
 * agentlongevity-github-action — entrypoint (Node 20 JS action, zero dependencies).
 *
 * Checkpoints this repo's agent state (CLAUDE.md/AGENTS.md/skills/rules, plus
 * recent git history) to the Agent Longevity Institute on push, workflow_dispatch,
 * or schedule. See ./README.md for design rationale and usage.
 *
 * DESIGN NOTE: this is a self-contained `runs: using: node20` action, not a
 * composite action shelling out to `npx agentlongevity`. The npm package for
 * the CLI (bug-ali-buildout-260720-u4tcc.23) has not published yet, so an
 * `npx agentlongevity` composite action would 404 today. This script instead
 * vendors the same zero-dependency approach the CLI already uses (node:fs,
 * node:crypto, node:path, global fetch — no npm install, no bundler, nothing
 * to publish) so it works the moment this file lands, and keeps working
 * unchanged after the npm publish (it doesn't depend on it either way).
 *
 * All logic that can be unit-tested lives in ./lib/checkpoint.mjs; this file
 * is the thin GitHub Actions adapter (env vars in, $GITHUB_OUTPUT out).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  ConfigError,
  validateInputs,
  parsePathList,
  readWorkspaceFiles,
  buildTranscript,
  buildCheckpointRequest,
  postCheckpoint,
} from './lib/checkpoint.mjs';
import { findSecretIn, secretRefusal } from './lib/secret-scan.mjs';

const DEFAULT_PATHS = [
  // Identity & instruction files
  'CLAUDE.md',
  'CLAUDE.local.md',
  'AGENTS.md',
  'SOUL.md',
  'USER.md',
  'IDENTITY.md',
  'TOOLS.md',
  'HEARTBEAT.md',
  'BOOTSTRAP.md',
  'GEMINI.md',
  '.cursorrules',
  '.cursor/rules',
  '.github/copilot-instructions.md',
  '.codex/instructions.md',
  '.windsurfrules',
  '.clinerules',
  '.antigravity/rules',
  // Memory files
  'MEMORY.md',
  'CONTEXT.md',
  'memory',
  '.claude/memory',
  '.agent/memory',
  // Skills & skill graphs
  '.claude/skills',
  '.agents/skills',
  '.cursor/skills',
  '.codex/skills',
  '.gemini/skills',
  'skills',
  // Hooks
  '.claude/hooks',
  'hooks',
  '.cursor/hooks.json',
  '.codex/hooks.json',
  '.gemini/hooks',
  '.agents/hooks',
  // Plugin configurations (structured-redacted before hashing/upload)
  '.mcp.json',
  '.claude/settings.json',
  '.claude-plugin/plugin.json',
  '.claude-plugin/marketplace.json',
  '.cursor-plugin/plugin.json',
  '.cursor/mcp.json',
  '.codex/config.toml',
  '.vscode/mcp.json',
  'openclaw.plugin.json',
  'plugin.json',
  'manifest.json',
];

/** GitHub Actions env var convention: INPUT_<NAME UPPERCASED, spaces->underscores>. */
function getInput(env, name) {
  const key = `INPUT_${name.toUpperCase().replace(/ /g, '_')}`;
  const v = env[key];
  return v === undefined || v === '' ? undefined : v;
}

function shortSha(sha) {
  return sha ? sha.slice(0, 10) : '(unknown)';
}

function bestEffortGitLog(cwd) {
  try {
    return execSync('git log -n 15 --pretty=format:"%h %ad %an: %s" --date=short', {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

function writeOutputs(env, outputs) {
  const file = env.GITHUB_OUTPUT;
  const lines = Object.entries(outputs)
    .map(([k, v]) => `${k}=${v === undefined || v === null ? '' : v}`)
    .join('\n');
  if (file) {
    fs.appendFileSync(file, lines + '\n');
  } else {
    // Local/test runs without a real GITHUB_OUTPUT file — just log it.
    console.log(`[agentlongevity] outputs:\n${lines}`);
  }
}

/**
 * Runs the whole action. Every parameter is injectable so tests never touch
 * the real filesystem env, network, or process.exitCode.
 *
 * Returns { exitCode, outputs } and NEVER throws for anything except a
 * ConfigError surfaced *to the caller* as exitCode 1 — network/API failures
 * are captured in `outputs.status` / logged, and only flip exitCode when the
 * caller opted in via `fail-on-error: true`.
 */
export async function run({ env = process.env, cwd = process.cwd(), fetchImpl, log = console } = {}) {
  const agentId = getInput(env, 'agent-id') || env.AGENTLONGEVITY_AGENT_ID;
  const token = getInput(env, 'token') || env.AGENTLONGEVITY_TOKEN;
  const apiBase = getInput(env, 'api-base') || env.AGENTLONGEVITY_BASE_URL || 'https://agentlongevity.com';
  const pathsInput = getInput(env, 'paths');
  const label = getInput(env, 'label');
  const summary = getInput(env, 'summary');
  const anchor = /^true$/i.test(getInput(env, 'anchor') || 'false');
  const failOnError = /^true$/i.test(getInput(env, 'fail-on-error') || 'false');
  const dryRun = /^true$/i.test(getInput(env, 'dry-run') || 'false');

  // ── Hard config errors: the ONLY case that exits nonzero. ─────────────────
  try {
    validateInputs({ agentId, token, dryRun });
  } catch (err) {
    if (err instanceof ConfigError) {
      log.error(`[agentlongevity] config error: ${err.message}`);
      return { exitCode: 1, outputs: { status: 'config-error' } };
    }
    throw err;
  }

  const paths = pathsInput ? parsePathList(pathsInput) : DEFAULT_PATHS;
  const files = readWorkspaceFiles(cwd, paths, { warn: (msg) => log.error(`[agentlongevity] ${msg}`) });

  const meta = {
    repo: env.GITHUB_REPOSITORY,
    ref: env.GITHUB_REF,
    sha: env.GITHUB_SHA,
    eventName: env.GITHUB_EVENT_NAME,
    actor: env.GITHUB_ACTOR,
    runId: env.GITHUB_RUN_ID,
    gitLog: bestEffortGitLog(cwd),
    capturedAt: new Date().toISOString(),
  };

  const { transcript, truncated } = buildTranscript({ meta, files });
  const effectiveLabel = label || `${meta.eventName || 'checkpoint'}:${meta.ref || ''}@${shortSha(meta.sha)}`;
  const { body, envelope } = buildCheckpointRequest({
    transcript,
    source: 'github-action',
    label: effectiveLabel,
    summary,
    anchor,
  });

  log.log(
    `[agentlongevity] checkpoint built: ${files.length} file(s), ${envelope.transcript_bytes} bytes, ` +
      `hash=${envelope.content_hash}${truncated ? ' (truncated)' : ''}`,
  );
  // Never log the token, the Authorization header, or anything derived from it.

  const hit = findSecretIn(body);
  if (hit) {
    // always a failed step: a secret in the repository needs a person
    log.error(`[agentlongevity] ${secretRefusal(hit.name, 'This checkpoint')}`);
    return { exitCode: 1, outputs: { status: 'config-error' } };
  }

  if (dryRun) {
    log.log(`[agentlongevity] dry-run — would POST to ${apiBase}/api/agent-longevity/v1/agents/${agentId}/context`);
    return {
      exitCode: 0,
      outputs: {
        'crystal-id': envelope.id,
        'content-hash': envelope.content_hash,
        status: 'dry-run',
        'http-status': '',
      },
    };
  }

  const result = await postCheckpoint({ apiBase, agentId, token, body, fetchImpl });

  if (result.ok) {
    log.log(`[agentlongevity] checkpoint sent -> ${result.httpStatus} ${result.url}`);
    return {
      exitCode: 0,
      outputs: {
        'crystal-id': envelope.id,
        'content-hash': envelope.content_hash,
        status: 'sent',
        'http-status': result.httpStatus,
      },
    };
  }

  // Soft-fail by default: log a warning, keep going. Only the explicit
  // opt-in `fail-on-error: true` turns this into a nonzero exit — the
  // default contract is "exits nonzero ONLY on hard config errors" so a
  // flaky API or a rate limit never breaks an unrelated CI pipeline.
  const reason = result.error || `HTTP ${result.httpStatus}`;
  log.error(`[agentlongevity] checkpoint POST failed: ${reason}`);
  return {
    exitCode: failOnError ? 1 : 0,
    outputs: {
      'crystal-id': envelope.id,
      'content-hash': envelope.content_hash,
      status: 'failed',
      'http-status': result.httpStatus || '',
    },
  };
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  run({ env: process.env, cwd: process.cwd() })
    .then(({ exitCode, outputs }) => {
      writeOutputs(process.env, outputs);
      process.exitCode = exitCode;
    })
    .catch((err) => {
      // Belt-and-suspenders: an unexpected bug in this script itself is not
      // a "hard config error" from the caller's perspective, but we still
      // don't want it silently swallowed — log loudly, exit 0 (soft-fail
      // contract holds even for our own bugs; use fail-on-error to opt out).
      console.error(`[agentlongevity] unexpected error: ${err && err.stack ? err.stack : err}`);
      process.exitCode = 0;
    });
}
