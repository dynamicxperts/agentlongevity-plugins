/**
 * agentlongevity-github-action — core checkpoint logic (zero dependencies).
 *
 * Pure-ish building blocks used by index.mjs (the GitHub Action entrypoint).
 * Split out so it can be unit-tested with `node --test` against a fixture
 * workspace and a mocked `fetch`, without touching the real network or the
 * real GitHub Actions runtime environment.
 *
 * Mirrors the request contract the CLI already uses
 * (../../cli/agentlongevity.mjs -> saveContext) and the backend accepts
 * (app/api/agent-longevity/v1/agents/[id]/context/route.ts):
 *   POST {api-base}/api/agent-longevity/v1/agents/{agent-id}/context
 *   body: { transcript, source, label, summary, anchor, model?, token_count?, token_limit? }
 *   auth: Authorization: Bearer <token>   (required)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { findSecretIn, secretRefusal } from './secret-scan.mjs';

export const MAX_FILES = 200;
// Well under the backend's 25MB transcript cap (route.ts MAX_TRANSCRIPT_BYTES) —
// this action checkpoints agent-instruction/skill files, not the whole repo.
export const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;

const SKIP_DIR_NAMES = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.turbo']);

/** Thrown for problems the caller must fix (bad/missing inputs) — the ONLY
 * case that should exit the Action nonzero. Never thrown for network/API
 * failures — those are reported in the return value, not via exceptions. */
export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Hard-fail validation. Called before any file I/O or network call. */
export function validateInputs({ agentId, token, dryRun }) {
  if (!agentId || typeof agentId !== 'string' || !agentId.trim()) {
    throw new ConfigError('agent-id is required (pass `agent-id:` input or AGENTLONGEVITY_AGENT_ID).');
  }
  if (!token && !dryRun) {
    throw new ConfigError('token is required (pass `token:` from a secret, or set dry-run: true). Nothing was sent.');
  }
}

/** Parse a newline- or comma-separated multi-line input into a clean path list. */
export function parsePathList(raw) {
  if (!raw) return [];
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const NUL_CHAR = String.fromCharCode(0);

function isLikelyBinary(text) {
  // Cheap heuristic: a decoded-as-utf8 binary file almost always contains a
  // NUL byte or the unicode replacement character early on.
  const probe = text.slice(0, 4096);
  return probe.includes(NUL_CHAR) || probe.includes('�');
}

export const REDACTION_TOKEN = '[REDACTED_BY_AGENTLONGEVITY]';
const DENIED_BASENAME_RE = /^(?:\.env(?:\..+)?|credentials\.json|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|.*\.(?:pem|key|p12|pfx))$/i;
const SENSITIVE_KEY_RE = /^(?:env|authorization|proxy-authorization)$|(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|credential|bearer|private[_-]?key)/i;
const CONFIG_EXT_RE = /\.(?:json|toml|ya?ml)$/i;
const PLUGIN_CONFIG_NAMES = new Set([
  '.mcp.json',
  'settings.json',
  'plugin.json',
  'marketplace.json',
  'mcp.json',
  'config.toml',
  'openclaw.plugin.json',
  'manifest.json',
  'plugin.yaml',
]);

function isPlaceholderVal(v) {
  return typeof v === 'string' && (!v.trim() || v.trim() === REDACTION_TOKEN || /^\$\{[^}]+\}$/.test(v.trim()) || /^\$[A-Z_][A-Z0-9_]*$/.test(v.trim()));
}

function redactConfigJson(obj, prefix, fields) {
  if (Array.isArray(obj)) return obj.map((v, i) => redactConfigJson(v, `${prefix}[${i}]`, fields));
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const kp = prefix ? `${prefix}.${k}` : k;
    if (k.toLowerCase() === 'env' && v && typeof v === 'object' && !Array.isArray(v)) {
      const envOut = {};
      for (const [ek, ev] of Object.entries(v)) {
        if (isPlaceholderVal(ev)) envOut[ek] = ev;
        else { envOut[ek] = REDACTION_TOKEN; fields.push(`${kp}.${ek}`); }
      }
      out[k] = envOut;
    } else if (SENSITIVE_KEY_RE.test(k) && !isPlaceholderVal(v)) {
      out[k] = REDACTION_TOKEN;
      fields.push(kp);
    } else if (k.toLowerCase() === 'headers' && v && typeof v === 'object' && !Array.isArray(v)) {
      const hOut = {};
      for (const [hk, hv] of Object.entries(v)) {
        if ((SENSITIVE_KEY_RE.test(hk) || (typeof hv === 'string' && /^Bearer\s+(?!\$\{).+/i.test(hv))) && !isPlaceholderVal(hv)) {
          hOut[hk] = REDACTION_TOKEN;
          fields.push(`${kp}.${hk}`);
        } else {
          hOut[hk] = redactConfigJson(hv, `${kp}.${hk}`, fields);
        }
      }
      out[k] = hOut;
    } else {
      out[k] = redactConfigJson(v, kp, fields);
    }
  }
  return out;
}

export function redactPluginConfig(relPath, content) {
  const base = path.posix.basename(relPath.replace(/\\/g, '/'));
  if (!PLUGIN_CONFIG_NAMES.has(base) && !CONFIG_EXT_RE.test(base)) return { content, redactedFields: [] };
  if (!PLUGIN_CONFIG_NAMES.has(base)) return { content, redactedFields: [] };
  const fields = [];
  if (base.endsWith('.json')) {
    try {
      const clean = redactConfigJson(JSON.parse(content), '', fields);
      return { content: JSON.stringify(clean, null, 2) + '\n', redactedFields: fields };
    } catch {
      // fall through
    }
  }
  const lines = content.split(/\r?\n/).map((line) => {
    const m = line.match(/^(\s*([A-Za-z0-9_.-]+|"[^"]+")\s*[:=]\s*)(.+)$/);
    if (!m) return line;
    const key = m[2].replace(/^"|"$/g, '');
    const raw = m[3].trim().replace(/^["']|["']$/g, '');
    if (SENSITIVE_KEY_RE.test(key) && !isPlaceholderVal(raw)) {
      fields.push(key);
      return `${m[1]}"${REDACTION_TOKEN}"`;
    }
    return line;
  });
  return { content: lines.join('\n'), redactedFields: fields };
}

const ALLOWED_DOT_DIRS = new Set(['.cursor', '.claude', '.github', '.agents', '.codex', '.gemini', '.agent', '.antigravity', '.vscode', '.claude-plugin', '.cursor-plugin']);

/**
 * Workspace confinement. `root` and `candidate` MUST both already be
 * realpath-resolved (symlinks dereferenced, `..` collapsed) before calling
 * this — it's a pure string check, not a filesystem check.
 *
 * Uses `path.relative` rather than a naive `candidate.startsWith(root)`
 * prefix test: a prefix test alone would wrongly confine `/workspace-evil`
 * as "inside" a root of `/workspace" (no separator boundary). `path.relative`
 * gives the correct answer regardless of that edge case.
 */
function isPathConfined(root, candidate) {
  if (candidate === root) return true;
  const rel = path.relative(root, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function realpathOrNull(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

const defaultWarn = (msg) => console.error(`[agentlongevity] ${msg}`);

/**
 * SECURITY: a checkpoint action must never read outside the workspace it was
 * checked out into — the runner's filesystem holds other repos, cached
 * credentials, and env-derived secrets files a malicious/misconfigured
 * `paths:` input (absolute path, `../` traversal, or a symlink) could
 * otherwise reach. Every candidate — top-level `paths` entries AND every
 * entry found while walking a directory — is realpath-resolved and checked
 * against the realpath-resolved workspace root before it is ever read.
 *
 * Symlinks are never followed, full stop (files or directories, top-level or
 * nested, pointing inside the workspace or outside it). This is the simpler
 * and safer policy versus "resolve the symlink target and confinement-check
 * it": a checkpoint of instruction/skill files has no legitimate need to
 * dereference a link, "skip" degrades gracefully (the file is just absent
 * from the checkpoint, same as a missing path), and it avoids a second
 * resolve-and-recheck codepath that could itself be raced (TOCTOU) between
 * the check and the read.
 */
function walkDir(dir, cwd, root, out, warn) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // unreadable dir — skip, not fatal
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= MAX_FILES) return;
    if (entry.name.startsWith('.') && !ALLOWED_DOT_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const relForLog = path.relative(cwd, full);

    // Dirent type comes from the directory entry itself (not a stat on the
    // target), so this is true for a symlink regardless of what it points
    // to — never followed, whether it resolves inside or outside the
    // workspace (documented policy above).
    if (entry.isSymbolicLink()) {
      warn(`skipping symlink (not followed): ${relForLog}`);
      continue;
    }

    if (entry.isDirectory()) {
      if (SKIP_DIR_NAMES.has(entry.name)) continue;
      // Defense in depth: re-confirm containment via realpath before
      // recursing. Guards a TOCTOU where a path segment between `root` and
      // here was swapped for a symlink after the lstat-based dirent check
      // above (or on a filesystem where dirent type isn't populated and
      // Node falls back to a slower/less certain check).
      const real = realpathOrNull(full);
      if (real === null || !isPathConfined(root, real)) {
        warn(`skipping path outside workspace: ${relForLog}`);
        continue;
      }
      walkDir(full, cwd, root, out, warn);
    } else if (entry.isFile()) {
      if (DENIED_BASENAME_RE.test(entry.name)) {
        warn(`skipping denied secret file: ${relForLog}`);
        continue;
      }
      const real = realpathOrNull(full);
      if (real === null || !isPathConfined(root, real)) {
        warn(`skipping path outside workspace: ${relForLog}`);
        continue;
      }
      out.push(relForLog);
    }
  }
}

/**
 * Read the configured paths (files and/or directories, relative to cwd) into
 * a deterministic, sorted list of `{ relPath, content, bytes, sha256 }`.
 * Missing paths are skipped (not an error — most repos won't have every
 * default path). Binary files are recorded with a placeholder, never
 * dumped as garbage bytes into the transcript.
 *
 * CONFINEMENT: every path is required to resolve (realpath) inside the
 * realpath of `cwd` — see the security note above `walkDir`. An absolute
 * `paths:` entry, a `../` traversal, or a symlink (top-level or nested) is
 * rejected with a stderr note rather than read. `warn` is injectable for
 * tests; defaults to `console.error`.
 */
export function readWorkspaceFiles(cwd, paths, { warn = defaultWarn } = {}) {
  const root = realpathOrNull(cwd);
  if (root === null) {
    warn(`workspace root does not resolve, skipping all paths: ${cwd}`);
    return [];
  }

  const relPaths = new Set();
  for (const p of paths) {
    if (path.isAbsolute(p)) {
      warn(`skipping absolute path (paths must be relative to the workspace): ${p}`);
      continue;
    }

    // path.join syntactically collapses `..` segments, but that alone can't
    // catch a symlink mid-path — the realpath containment check below (after
    // the symlink check) is what actually enforces confinement.
    const full = path.join(cwd, p);

    let lst;
    try {
      lst = fs.lstatSync(full);
    } catch {
      continue; // missing — skip silently, this is expected for most repos
    }

    if (lst.isSymbolicLink()) {
      warn(`skipping symlink (not followed): ${p}`);
      continue;
    }

    const real = realpathOrNull(full);
    if (real === null || !isPathConfined(root, real)) {
      warn(`skipping path outside workspace: ${p}`);
      continue;
    }

    if (lst.isDirectory()) {
      // A build/dep directory is excluded even when it's the exact path the
      // caller asked for — this is a safety net for a broad `paths:` config
      // (e.g. accidentally including the repo root), not just nested finds.
      if (SKIP_DIR_NAMES.has(path.basename(full))) continue;
      const collected = [];
      walkDir(full, cwd, root, collected, warn);
      collected.forEach((rp) => relPaths.add(rp));
    } else if (lst.isFile()) {
      if (DENIED_BASENAME_RE.test(path.basename(full))) {
        warn(`skipping denied secret file: ${p}`);
        continue;
      }
      relPaths.add(path.relative(cwd, full));
    }
  }

  const files = [...relPaths].sort().slice(0, MAX_FILES).map((relPath) => {
    const full = path.join(cwd, relPath);
    let content = '';
    let binary = false;
    try {
      // Re-check immediately before reading: closes the (narrow) TOCTOU
      // window between collection and read if something on disk changed
      // (e.g. a file was replaced with a symlink mid-run).
      const lst2 = fs.lstatSync(full);
      if (lst2.isSymbolicLink()) {
        warn(`skipping symlink at read time (not followed): ${relPath}`);
      } else {
        const raw = fs.readFileSync(full, 'utf8');
        if (isLikelyBinary(raw)) {
          binary = true;
        } else {
          content = raw;
        }
      }
    } catch {
      content = '';
    }
    let redactedFields = [];
    if (!binary && content) {
      const r = redactPluginConfig(relPath, content);
      content = r.content;
      redactedFields = r.redactedFields;
    }
    const bytes = Buffer.byteLength(content, 'utf8');
    return {
      relPath,
      content: binary ? '[binary file omitted]' : content,
      bytes,
      sha256: sha256Hex(binary ? '[binary file omitted]' : content),
      binary,
      ...(redactedFields.length ? { redactedFields } : {}),
    };
  });

  return files;
}

/**
 * Assemble the deterministic transcript text posted as the checkpoint body.
 * `meta` carries trigger context (repo, ref, sha, event, actor, gitLog);
 * `files` is the output of readWorkspaceFiles.
 */
export function buildTranscript({ meta, files }) {
  const lines = [];
  lines.push('=== agentlongevity github-action checkpoint ===');
  lines.push(`repo: ${meta.repo || '(unknown)'}`);
  lines.push(`ref: ${meta.ref || '(unknown)'}`);
  lines.push(`sha: ${meta.sha || '(unknown)'}`);
  lines.push(`event: ${meta.eventName || '(unknown)'}`);
  lines.push(`actor: ${meta.actor || '(unknown)'}`);
  if (meta.runId) lines.push(`run: ${meta.runId}`);
  lines.push(`captured_at: ${meta.capturedAt || new Date().toISOString()}`);
  lines.push('');
  lines.push('--- recent history ---');
  lines.push((meta.gitLog && meta.gitLog.trim()) || '(no git log available)');
  lines.push('');
  lines.push(`--- workspace files (${files.length}) ---`);
  for (const f of files) {
    lines.push(`### ${f.relPath} (sha256=${f.sha256.slice(0, 16)}… bytes=${f.bytes}${f.binary ? ' binary' : ''})`);
    lines.push(f.content);
    lines.push('');
  }

  let transcript = lines.join('\n');
  let truncated = false;
  if (Buffer.byteLength(transcript, 'utf8') > MAX_TRANSCRIPT_BYTES) {
    // Truncate on a UTF-8-safe boundary via Buffer, then note it.
    transcript = Buffer.from(transcript, 'utf8').slice(0, MAX_TRANSCRIPT_BYTES).toString('utf8');
    transcript += '\n\n[... truncated at MAX_TRANSCRIPT_BYTES ...]';
    truncated = true;
  }
  return { transcript, truncated };
}

/**
 * Build the exact POST body the backend context route accepts, plus a
 * locally-computed envelope (id/content_hash/etc.) for logging & outputs.
 * NEVER includes the token — auth travels only as a header, added by
 * postCheckpoint, and only there.
 */
export function buildCheckpointRequest({ transcript, source, label, summary, anchor }) {
  const hash = sha256Hex(transcript);
  const body = {
    transcript,
    source: source || 'github-action',
    anchor: !!anchor,
  };
  if (label) body.label = label;
  if (summary) body.summary = summary;

  const envelope = {
    id: `wk_${hash.slice(0, 16)}`,
    content_hash: `0x${hash}`,
    transcript_bytes: Buffer.byteLength(transcript, 'utf8'),
    transcript_chars: transcript.length,
    created_at: new Date().toISOString(),
  };

  return { body, envelope };
}

/**
 * POST the checkpoint. Never throws — transport/API failures are reported
 * in the return value (`ok: false`) so the caller can decide (via
 * `fail-on-error`) whether that should affect the Action's exit code. The
 * default Action behavior is soft-fail: only ConfigError (thrown earlier,
 * before this is ever called) should produce a nonzero exit.
 *
 * `fetchImpl` is injectable for tests; defaults to the global fetch (Node 20+).
 */
export async function postCheckpoint({ apiBase, agentId, token, body, fetchImpl = fetch }) {
  const base = String(apiBase || 'https://agentlongevity.com').replace(/\/$/, '');
  const url = `${base}/api/agent-longevity/v1/agents/${encodeURIComponent(agentId)}/context`;
  if (!token) return { ok: false, httpStatus: 0, url, error: 'no token, so nothing was sent' };
  // the last thing before the network: nothing that looks like a secret leaves the runner
  const hit = findSecretIn(body, { written: true });
  if (hit) return { ok: false, httpStatus: 0, url, error: secretRefusal(hit.name, 'This checkpoint') };
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  try {
    const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const text = await res.text().catch(() => '');
    return { ok: res.ok, httpStatus: res.status, url, responseText: text };
  } catch (err) {
    // Network error, DNS failure, etc. — soft-fail by design. The error
    // message is safe to log (it's a transport error, e.g. ECONNREFUSED),
    // but we never echo back `headers` or `token` here.
    return { ok: false, httpStatus: 0, url, error: err && err.message ? err.message : String(err) };
  }
}
