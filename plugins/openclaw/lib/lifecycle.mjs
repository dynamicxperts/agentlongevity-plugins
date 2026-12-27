/**
 * OpenClaw lifecycle collector (zero dependencies, zero host imports).
 * Collects all 6 lifecycle categories, redacts sensitive plugin-config keys
 * with "[REDACTED_BY_AGENTLONGEVITY]", excludes forbidden files (.env, *.pem,
 * *.key, credentials.json), auto-extracts skill_graph { nodes, edges }, and
 * fails closed if any raw secret survives.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findSecret } from './secret-scan.mjs';

export const REDACTION_TOKEN = '[REDACTED_BY_AGENTLONGEVITY]';
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.turbo', '__pycache__']);
const DENIED_RE = /^(?:\.env(?:\..+)?|credentials\.json|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|.*\.(?:pem|key|p12|pfx))$/i;
const SENSITIVE_KEY_RE = /^(?:env|authorization|proxy-authorization)$|(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|credential|bearer|private[_-]?key)/i;

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

const isPlaceholder = (v) =>
  typeof v === 'string' && (v.trim() === '' || v.trim() === REDACTION_TOKEN || /^\$\{[^}]+\}$/.test(v.trim()) || /^\$[A-Z_][A-Z0-9_]*$/.test(v.trim()));

function redactObj(val, prefix, fields) {
  if (Array.isArray(val)) return val.map((item, i) => redactObj(item, `${prefix}[${i}]`, fields));
  if (!val || typeof val !== 'object') return val;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (k.toLowerCase() === 'env' && v && typeof v === 'object' && !Array.isArray(v)) {
      const envOut = {};
      for (const [ek, ev] of Object.entries(v)) {
        if (isPlaceholder(ev)) envOut[ek] = ev;
        else { envOut[ek] = REDACTION_TOKEN; fields.push(`${p}.${ek}`); }
      }
      out[k] = envOut;
    } else if (SENSITIVE_KEY_RE.test(k) && !isPlaceholder(v)) {
      out[k] = REDACTION_TOKEN;
      fields.push(p);
    } else if (k.toLowerCase() === 'headers' && v && typeof v === 'object' && !Array.isArray(v)) {
      const hOut = {};
      for (const [hk, hv] of Object.entries(v)) {
        if ((SENSITIVE_KEY_RE.test(hk) || (typeof hv === 'string' && /^Bearer\s+(?!\$\{).+/i.test(hv))) && !isPlaceholder(hv)) {
          hOut[hk] = REDACTION_TOKEN;
          fields.push(`${p}.${hk}`);
        } else {
          hOut[hk] = redactObj(hv, `${p}.${hk}`, fields);
        }
      }
      out[k] = hOut;
    } else {
      out[k] = redactObj(v, p, fields);
    }
  }
  return out;
}

export function redactConfig(relPath, content) {
  const fields = [];
  if (relPath.toLowerCase().endsWith('.json')) {
    try {
      const clean = redactObj(JSON.parse(content), '', fields);
      return { content: JSON.stringify(clean, null, 2) + '\n', redactedFields: fields };
    } catch {
      // fall through
    }
  }
  const out = content.split(/\r?\n/).map((line) => {
    const m = line.match(/^(\s*([A-Za-z0-9_.-]+|"[^"]+")\s*[:=]\s*)(.+)$/);
    if (!m) return line;
    const key = m[2].replace(/^"|"$/g, '');
    const raw = m[3].trim().replace(/^["']|["']$/g, '');
    if (SENSITIVE_KEY_RE.test(key) && !isPlaceholder(raw)) {
      fields.push(key);
      return `${m[1]}"${REDACTION_TOKEN}"`;
    }
    return line;
  });
  return { content: out.join('\n'), redactedFields: fields };
}

function classify(rel) {
  if (/(?:^|\/)(?:skill-graph|skills-graph|skill_graph)[^/]*\.(?:json|ya?ml|md|mmd)$/i.test(rel) || /(?:^|\/)skills\/(?:.*\/)?graph\.json$/i.test(rel) || rel === 'graph.json') return 'skill_graphs';
  if (/^(?:CLAUDE\.md|CLAUDE\.local\.md|AGENTS\.md|SOUL\.md|USER\.md|IDENTITY\.md|TOOLS\.md|HEARTBEAT\.md|BOOTSTRAP\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|\.clinerules)$/i.test(rel) || /^\.cursor\/rules\/.+\.mdc$/i.test(rel) || rel === '.github/copilot-instructions.md' || rel === '.codex/instructions.md' || /^\.antigravity\/rules\//i.test(rel)) return 'identity_files';
  if (/^(?:MEMORY\.md|CONTEXT\.md)$/i.test(rel) || /^(?:memory|\.claude\/memory|\.agent\/memory)\/.+\.md$/i.test(rel)) return 'memory_files';
  if (/^(?:\.claude|\.agents|\.cursor|\.codex|\.gemini)\/skills\//i.test(rel) || /^skills\/.+\/SKILL\.md$/i.test(rel)) return 'skills';
  if (/^(?:\.claude|\.gemini|\.agents)\/hooks\//i.test(rel) || rel === 'hooks/hooks.json' || /^\.cursor\/hooks/i.test(rel) || /^\.codex\/hooks/i.test(rel)) return 'hooks';
  if (/^(?:\.mcp\.json|\.claude\/settings\.json|\.claude-plugin\/(?:plugin|marketplace)\.json|\.cursor-plugin\/plugin\.json|\.cursor\/mcp\.json|\.codex\/config\.toml|\.vscode\/mcp\.json|openclaw\.plugin\.json|plugin\.json|manifest\.json|hermes\/plugin\.yaml)$/i.test(rel)) return 'plugin_configs';
  return null;
}

function walk(dir, rootReal, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(full, rootReal, out);
    } else if (e.isFile()) {
      const rel = path.relative(rootReal, full).replace(/\\/g, '/');
      if (DENIED_RE.test(path.posix.basename(rel))) continue;
      const category = classify(rel);
      if (category) out.push({ full, rel, category });
    }
  }
}

export function collectLifecycleBundle({ dir = process.cwd(), trigger = 'hook', source = 'agentlongevity-openclaw' } = {}) {
  const rootReal = fs.realpathSync(dir);
  const found = [];
  walk(rootReal, rootReal, found);
  const files = [];
  const nodeMap = new Map();
  const edges = [];

  for (const item of found.slice(0, 200)) {
    let content;
    try { content = fs.readFileSync(item.full, 'utf8'); } catch { continue; }
    let redactedFields = [];
    if (item.category === 'plugin_configs') {
      const r = redactConfig(item.rel, content);
      content = r.content;
      redactedFields = r.redactedFields;
    }
    const hit = findSecret(item.rel) || findSecret(content);
    if (hit) throw new Error(`Secret detected (${hit.name}) in ${item.rel}; lifecycle upload aborted.`);
    const entry = { path: item.rel, category: item.category, content, sha256: sha256(content) };
    if (redactedFields.length) entry.redacted_fields = redactedFields;
    files.push(entry);

    if (item.category === 'skills' && /SKILL\.md$/i.test(item.rel)) {
      const id = path.posix.basename(path.posix.dirname(item.rel));
      nodeMap.set(id, { id, path: item.rel, type: 'skill' });
    } else if (item.category === 'skill_graphs' && item.rel.endsWith('.json')) {
      try {
        const g = JSON.parse(content);
        for (const n of Array.isArray(g.nodes) ? g.nodes : []) {
          const id = typeof n === 'string' ? n : n?.id;
          if (id) nodeMap.set(id, typeof n === 'object' ? n : { id });
        }
        for (const e of Array.isArray(g.edges) ? g.edges : []) {
          if (e?.from && e?.to) edges.push({ from: e.from, to: e.to, relation: e.relation || 'edge' });
        }
      } catch { /* keep raw file */ }
    }
  }

  const skill_graph = { nodes: [...nodeMap.values()].sort((a, b) => a.id.localeCompare(b.id)), edges };
  const bundle_sha256 = sha256(JSON.stringify({ files: files.map((f) => [f.path, f.category, f.sha256]), skill_graph }));
  return { source, trigger, workspace_id: `ws_${sha256(rootReal).slice(0, 12)}`, bundle_sha256, files, skill_graph };
}
