// @vitest-environment node
/**
 * Agent Longevity Grok Bot plugin — done-bar tests.
 *
 * Fails if mcp.json regresses to stdio, if hooks/skills disagree with the
 * manifest, or if the hooks guess an identity when AGENTLONGEVITY_AGENT is unset.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJson(...segments: string[]): unknown {
  return JSON.parse(readFileSync(path.join(PLUGIN_DIR, ...segments), 'utf8'));
}

function payloadFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      out.push(...payloadFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe('mcp.json is HTTP + Bearer (not stdio)', () => {
  const mcp = readJson('mcp.json') as {
    mcpServers: Record<string, Record<string, unknown>>;
  };
  const server = mcp.mcpServers.agentlongevity;

  it('declares type http to the public Agent Longevity MCP URL', () => {
    expect(server).toBeDefined();
    expect(server.type).toBe('http');
    expect(server.url).toBe('https://agentlongevity.com/api/agent-longevity/mcp');
  });

  it('fails if the server regresses to stdio / a local command', () => {
    expect(server.type).not.toBe('stdio');
    expect(server.command).toBeUndefined();
    expect(server.args).toBeUndefined();
  });

  it('sends a Bearer header from AGENTLONGEVITY_TOKEN', () => {
    const headers = server.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer ${AGENTLONGEVITY_TOKEN}');
  });
});

describe('manifest, hooks, and skill agree', () => {
  it('plugin.json points at mcp.json and hooks/hooks.json', () => {
    const plugin = readJson('plugin.json') as Record<string, unknown>;
    expect(plugin.displayName).toBe('Agent Longevity');
    expect(plugin.mcpServers).toBe('./mcp.json');
    expect(plugin.hooks).toBe('./hooks/hooks.json');
    expect(existsSync(path.join(PLUGIN_DIR, 'mcp.json'))).toBe(true);
    expect(existsSync(path.join(PLUGIN_DIR, 'hooks', 'hooks.json'))).toBe(true);
  });

  it('hooks.json wires PreCompact, SessionStart, and SessionEnd', () => {
    const hooks = readJson('hooks', 'hooks.json') as { hooks: Record<string, unknown[]> };
    expect(Array.isArray(hooks.hooks.PreCompact)).toBe(true);
    expect(Array.isArray(hooks.hooks.SessionStart)).toBe(true);
    expect(Array.isArray(hooks.hooks.SessionEnd)).toBe(true);
    const saveCmd = JSON.stringify(hooks.hooks.PreCompact);
    expect(saveCmd).toContain('save-context.sh');
    const restoreCmd = JSON.stringify(hooks.hooks.SessionStart);
    expect(restoreCmd).toContain('restore-context.sh');
  });

  it('the skill names the three MCP tools', () => {
    const skill = readFileSync(path.join(PLUGIN_DIR, 'skills', 'preserve-memory', 'SKILL.md'), 'utf8');
    expect(skill).toContain('save_context');
    expect(skill).toContain('restore_context');
    expect(skill).toContain('list_context');
    expect(skill).toContain('AGENTLONGEVITY_AGENT');
  });
});

describe('hooks stay inert without AGENTLONGEVITY_AGENT', () => {
  function runHook(script: string, extraEnv: Record<string, string> = {}) {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'ali-grok-hook-'));
    const fakeBin = path.join(tmp, 'bin');
    mkdirSync(fakeBin);
    const curlLog = path.join(tmp, 'curl.log');
    writeFileSync(
      path.join(fakeBin, 'curl'),
      `#!/bin/bash\necho "CALLED $*" >> ${JSON.stringify(curlLog)}\nexit 0\n`,
    );
    chmodSync(path.join(fakeBin, 'curl'), 0o755);

    const env = { ...process.env, ...extraEnv };
    delete env.AGENTLONGEVITY_AGENT;
    delete env.AGENTLONGEVITY_AGENT_ID;
    env.PATH = `${fakeBin}:${env.PATH ?? ''}`;
    env.HOME = tmp;
    env.GROK_PLUGIN_ROOT = PLUGIN_DIR;

    const result = spawnSync('bash', [path.join(PLUGIN_DIR, 'hooks', script)], {
      env,
      input: '{"sessionId":"sess-test"}',
      encoding: 'utf8',
    });
    return { result, curlLog };
  }

  it('save-context.sh exits 0 and never calls curl when AGENTLONGEVITY_AGENT is unset', () => {
    const { result, curlLog } = runHook('save-context.sh');
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/inert/);
    expect(existsSync(curlLog)).toBe(false);
  });

  it('restore-context.sh exits 0 and never calls curl when AGENTLONGEVITY_AGENT is unset', () => {
    const { result, curlLog } = runHook('restore-context.sh');
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/inert/);
    expect(existsSync(curlLog)).toBe(false);
  });

  it('does not guess an identity from cwd', () => {
    const save = readFileSync(path.join(PLUGIN_DIR, 'hooks', 'save-context.sh'), 'utf8');
    const restore = readFileSync(path.join(PLUGIN_DIR, 'hooks', 'restore-context.sh'), 'utf8');
    expect(save).not.toMatch(/basename "\$REPO_DIR"/);
    expect(restore).not.toMatch(/basename "\$REPO_DIR"/);
    expect(save).toMatch(/AGENTLONGEVITY_AGENT/);
    expect(restore).toMatch(/AGENTLONGEVITY_AGENT/);
  });
});

describe('plugin payload — white-label (host product, not our model)', () => {
  /**
   * Naming Grok Bot / Grok Build is required — they are the host products this
   * plugin plugs into. Standalone "Grok" as if it were our model is still banned.
   */
  const stripHost = (text: string) =>
    text
      .replace(/Grok Bot/gi, '')
      .replace(/Grok Build/gi, '')
      .replace(/Grok-Bot/gi, '')
      .replace(/grok-bot/gi, '')
      .replace(/grok mcp/gi, '')
      .replace(/Grok\/Agent-Plugins/gi, '');

  const FORBIDDEN: Array<{ pattern: RegExp; why: string }> = [
    { pattern: /\bDynamoDB\b/i, why: 'names our database vendor' },
    { pattern: /\bNeptune\b/i, why: 'names our graph vendor' },
    { pattern: /\bOpenSearch\b/i, why: 'names our search vendor' },
    { pattern: /\bBedrock\b/i, why: 'names an AI hosting vendor' },
    { pattern: /\bSupabase\b/i, why: 'names our auth vendor' },
    { pattern: /s3:\/\//i, why: 'leaks an object-store URI' },
    { pattern: /\barn:aws:/i, why: 'leaks a cloud resource ARN' },
    { pattern: /\.amazonaws\.com/i, why: 'leaks a cloud endpoint' },
    { pattern: /\b[0-9]{12}\b/, why: 'leaks a 12-digit cloud account id' },
    { pattern: /\bAnthropic\b/i, why: 'names a model vendor' },
    { pattern: /\bOpenAI\b/i, why: 'names a model vendor' },
    { pattern: /\bGemini\b/i, why: 'names a model vendor' },
    { pattern: /\bGrok\b/i, why: 'names a model vendor (standalone; host product phrases are stripped first)' },
    { pattern: /\bElevenLabs\b/i, why: 'names a voice vendor' },
    { pattern: /\bTavus\b/i, why: 'names a video vendor' },
    { pattern: /v3-kms-minter/i, why: 'leaks an internal service name' },
    { pattern: /\bpolecat/i, why: 'leaks an internal orchestrator name' },
    { pattern: /\bgas ?town\b/i, why: 'a retired internal codename that must not resurface' },
    { pattern: /internal-prod-prefix/i, why: 'leaks an internal resource prefix' },
    { pattern: /\/Users\/[a-z]/i, why: 'a developer machine path' },
    { pattern: /\/home\/(?!polecats|ubuntu|ec2-user)[a-z]/i, why: 'a developer machine path' },
    { pattern: /\.specstory/i, why: "hardcodes a third-party recorder's directory layout as a default" },
  ];

  const FILES = payloadFiles(PLUGIN_DIR);

  it('finds the real payload', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(6);
    const names = FILES.map((f) => path.basename(f));
    expect(names).toContain('plugin.json');
    expect(names).toContain('mcp.json');
    expect(names).toContain('save-context.sh');
    expect(names).toContain('SKILL.md');
  });

  it.each(FILES.map((f) => [path.relative(PLUGIN_DIR, f), f]))(
    '%s carries no forbidden token after host-product phrases are stripped',
    (_rel, full) => {
      const content = stripHost(readFileSync(full as string, 'utf8'));
      for (const { pattern, why } of FORBIDDEN) {
        const m = content.match(pattern);
        expect(
          m,
          `${path.relative(PLUGIN_DIR, full as string)} contains ${JSON.stringify(m?.[0])} — ${why}`,
        ).toBeNull();
      }
    },
  );

  it('the matcher actually works (positive control)', () => {
    const plantedHomePath = ['', 'Users', 'someone', 'Dev', 'private-repo'].join('/');
    const planted = [
      'writes to DynamoDB table internal-prod-prefix-ali',
      'model: Grok via our AI',
      `cd ${plantedHomePath}`,
    ].join('\n');
    const hits = FORBIDDEN.filter(({ pattern }) => pattern.test(stripHost(planted)));
    expect(hits.length).toBeGreaterThanOrEqual(3);
  });

  it('does NOT flag the host products it legitimately integrates with', () => {
    const legitimate = [
      'This plugin extends Grok Bot with durable memory.',
      'Compaction auto-save fires when Grok Build has the plugin installed.',
      'GROK_PLUGIN_ROOT',
      'grok mcp add --transport http',
      "source: 'agentlongevity'",
    ].join('\n');
    const scanned = stripHost(legitimate);
    for (const { pattern } of FORBIDDEN) {
      expect(pattern.test(scanned), `${pattern} must not flag host-platform references`).toBe(false);
    }
  });
});
