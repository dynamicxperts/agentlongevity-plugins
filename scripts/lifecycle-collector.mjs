#!/usr/bin/env node
/**
 * AgentLongevity Universal Lifecycle Collector (zero dependencies, Node >=18).
 *
 * Collects, structures, redacts, secret-scans, hashes, and optionally uploads
 * an AI agent's full lifecycle files across 6 categories:
 *   1. identity_files  (CLAUDE.md, AGENTS.md, SOUL.md, GEMINI.md, rules, ...)
 *   2. memory_files    (MEMORY.md, CONTEXT.md, memory/**, ...)
 *   3. skills          (.claude/skills/**, .agents/skills/**, skills/**\/SKILL.md, ...)
 *   4. skill_graphs    (skill-graph*, skills-graph*, graph.json + auto-extracted {nodes, edges})
 *   5. hooks           (.claude/hooks/**, hooks/hooks.json, .cursor/hooks*, ...)
 *   6. plugin_configs  (.mcp.json, settings.json, plugin.json, config.toml, ...)
 *
 * SECURITY CONTRACT:
 *   - NEVER collects .env, .env.*, *.pem, *.key, id_rsa, id_ed25519, credentials.json,
 *     node_modules, .git, dist, .next, .turbo, symlinks, or binary files.
 *   - Structured redactor replaces sensitive keys in JSON/TOML/YAML plugin configs
 *     with "[REDACTED_BY_AGENTLONGEVITY]" BEFORE hashing or uploading.
 *   - Fail-closed regex secret scan runs over the sanitized payload and refuses
 *     upload if any raw secret remains.
 *   - Change cache (~/.agentlongevity/lifecycle-state.json, mode 0600) skips network
 *     calls in <50ms when bundle_sha256 is unchanged.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const REDACTION_TOKEN = '[REDACTED_BY_AGENTLONGEVITY]';
export const MAX_FILES = 300;
export const MAX_FILE_BYTES = 512 * 1024;
export const MAX_BUNDLE_BYTES = 4 * 1024 * 1024;

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.turbo', '__pycache__', '.pytest_cache']);

const DENIED_BASENAME_RE =
  /^(?:\.env(?:\..+)?|credentials\.json|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|id_ecdsa(?:\.pub)?|.*\.(?:pem|key|p12|pfx|keystore))$/i;

const SENSITIVE_KEY_RE =
  /^(?:env|authorization|proxy-authorization|cookie|set-cookie)$|(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|credential|bearer|private[_-]?key)/i;

// Same core secret shapes as the plugin secret scanners (zero dependencies).
const B = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrtbf]))`;
const SECRET_PATTERNS = [
  ['payment_key', `${B}(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}`],
  ['webhook_secret', `${B}whsec_[A-Za-z0-9+/=_-]{16,}`],
  ['cloud_key_id', `${B}(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Z])`],
  ['cloud_secret_key', String.raw`(?:aws_?secret_?access_?key|secret_?access_?key|aws_?session_?token)[\\\s"':=>]{1,16}[A-Za-z0-9/+=]{40}`, 'i'],
  ['database_url_with_password', String.raw`(?:postgres(?:ql)?|mysql|mariadb|mongodb|rediss?|amqps?|mssql)(?:\+[a-z0-9]+)?:\\?/\\?/[^\s:/@"'\\]*:(?![$<{*\[])[^\s/@"'\\]+@`, 'i'],
  ['package_token', `${B}(?:npm_[A-Za-z0-9]{30,}|pypi-AgEI[A-Za-z0-9_-]{20,})`],
  ['model_hub_token', `${B}hf_[A-Za-z0-9]{30,}`],
  ['source_host_token', `${B}(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{22,}|glpat-[A-Za-z0-9_-]{20,})`],
  ['agentlongevity_token', `${B}ali_(?:at|st|mt)_[A-Za-z0-9_-]{16,}`],
  ['chat_token', `${B}xox[abposr]-[A-Za-z0-9-]{10,}`],
  ['api_key', `${B}sk-(?:live-|test-|proj-|or-v1-|ant-)?[A-Za-z0-9_-]{20,}`],
  ['mail_key', `${B}SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}`],
  ['search_api_key', `${B}AIza[0-9A-Za-z_-]{35}`],
  ['private_key', String.raw`-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----`],
  ['signed_token', `${B}eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`],
].map(([name, src, flags]) => [name, new RegExp(src, flags || '')]);

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function isDeniedFile(relPath) {
  const parts = relPath.split(/[\\/]/);
  for (const part of parts) {
    if (SKIP_DIRS.has(part)) return true;
  }
  return DENIED_BASENAME_RE.test(path.posix.basename(relPath.replace(/\\/g, '/')));
}

function isLikelyBinary(buf) {
  const slice = buf.subarray(0, 4096);
  for (let i = 0; i < slice.length; i++) {
    if (slice[i] === 0) return true;
  }
  return false;
}

export function findSecret(text) {
  const s = String(text ?? '');
  let first = null;
  for (const [name, re] of SECRET_PATTERNS) {
    const m = re.exec(s);
    if (m && (first === null || m.index < first.index)) first = { name, index: m.index };
  }
  return first;
}

function isPlaceholder(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return (
    trimmed === '' ||
    trimmed === REDACTION_TOKEN ||
    /^\$\{[^}]+\}$/.test(trimmed) ||
    /^\$[A-Z_][A-Z0-9_]*$/.test(trimmed)
  );
}

function isSensitiveKey(key) {
  return SENSITIVE_KEY_RE.test(String(key ?? ''));
}

function redactJsonValue(value, keyPath, redactedFields) {
  if (Array.isArray(value)) {
    return value.map((item, i) => redactJsonValue(item, `${keyPath}[${i}]`, redactedFields));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const nextPath = keyPath ? `${keyPath}.${k}` : k;
      if (k.toLowerCase() === 'env' && v && typeof v === 'object' && !Array.isArray(v)) {
        const envOut = {};
        for (const [ek, ev] of Object.entries(v)) {
          const ep = `${nextPath}.${ek}`;
          if (typeof ev === 'string' && isPlaceholder(ev)) {
            envOut[ek] = ev;
          } else {
            envOut[ek] = REDACTION_TOKEN;
            redactedFields.push(ep);
          }
        }
        out[k] = envOut;
      } else if (isSensitiveKey(k)) {
        if (typeof v === 'string' && isPlaceholder(v)) {
          out[k] = v;
        } else if (v && typeof v === 'object') {
          out[k] = REDACTION_TOKEN;
          redactedFields.push(nextPath);
        } else {
          out[k] = REDACTION_TOKEN;
          redactedFields.push(nextPath);
        }
      } else if (k.toLowerCase() === 'headers' && v && typeof v === 'object' && !Array.isArray(v)) {
        const hOut = {};
        for (const [hk, hv] of Object.entries(v)) {
          const hp = `${nextPath}.${hk}`;
          if (isSensitiveKey(hk) && !(typeof hv === 'string' && isPlaceholder(hv))) {
            hOut[hk] = REDACTION_TOKEN;
            redactedFields.push(hp);
          } else if (typeof hv === 'string' && /^Bearer\s+(?!\$\{).+/i.test(hv)) {
            hOut[hk] = REDACTION_TOKEN;
            redactedFields.push(hp);
          } else {
            hOut[hk] = redactJsonValue(hv, hp, redactedFields);
          }
        }
        out[k] = hOut;
      } else {
        out[k] = redactJsonValue(v, nextPath, redactedFields);
      }
    }
    return out;
  }
  return value;
}

function redactToml(content) {
  const redactedFields = [];
  let section = '';
  const lines = content.split(/\r?\n/);
  const out = lines.map((line) => {
    const secMatch = line.match(/^\s*\[+([^\]]+)\]+\s*$/);
    if (secMatch) {
      section = secMatch[1].trim();
      return line;
    }
    const kvMatch = line.match(/^(\s*([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*)(.+)$/);
    if (!kvMatch) return line;
    const prefix = kvMatch[1];
    const key = kvMatch[2].replace(/^"|"$/g, '');
    const rawVal = kvMatch[3].trim();
    const inEnvSection = /(?:^|\.)env$/i.test(section);
    const keyPath = section ? `${section}.${key}` : key;
    if (inEnvSection || isSensitiveKey(key) || /bearer\s+/i.test(rawVal)) {
      const unquoted = rawVal.replace(/^["']|["']$/g, '');
      if (isPlaceholder(unquoted)) return line;
      redactedFields.push(keyPath);
      return `${prefix}"${REDACTION_TOKEN}"`;
    }
    return line;
  });
  return { content: out.join('\n'), redactedFields };
}

function redactYaml(content) {
  const redactedFields = [];
  const lines = content.split(/\r?\n/);
  let envIndent = null;
  const out = lines.map((line) => {
    if (!line.trim() || line.trim().startsWith('#')) return line;
    const indent = (line.match(/^(\s*)/) || ['', ''])[1].length;
    if (envIndent !== null && indent <= envIndent) envIndent = null;

    const kvMatch = line.match(/^(\s*([A-Za-z0-9_.-]+|"[^"]+")\s*:\s*)(.*)$/);
    if (!kvMatch) return line;
    const prefix = kvMatch[1];
    const key = kvMatch[2].replace(/^"|"$/g, '');
    const val = kvMatch[3].trim();

    if (key.toLowerCase() === 'env' && val === '') {
      envIndent = indent;
      return line;
    }
    if ((envIndent !== null && indent > envIndent) || (val !== '' && isSensitiveKey(key))) {
      const unquoted = val.replace(/^["']|["']$/g, '');
      if (val === '' || isPlaceholder(unquoted)) return line;
      redactedFields.push(key);
      return `${prefix}"${REDACTION_TOKEN}"`;
    }
    return line;
  });
  return { content: out.join('\n'), redactedFields };
}

/**
 * Structured secret redactor for JSON / TOML / YAML plugin configs.
 * Returns { content, redactedFields }.
 */
export function redactStructuredConfig(filePath, rawContent) {
  const ext = path.extname(filePath).toLowerCase();
  const redactedFields = [];

  if (ext === '.json') {
    try {
      const parsed = JSON.parse(rawContent);
      const clean = redactJsonValue(parsed, '', redactedFields);
      return { content: JSON.stringify(clean, null, 2) + '\n', redactedFields };
    } catch {
      // Fallback to line-based redaction for invalid JSON/JSONC
      return redactYaml(rawContent);
    }
  }
  if (ext === '.toml') return redactToml(rawContent);
  if (ext === '.yaml' || ext === '.yml') return redactYaml(rawContent);
  return { content: rawContent, redactedFields };
}

function classifyPath(relPosix) {
  const base = path.posix.basename(relPosix);

  // Explicit skill graph files first (more specific than skills/)
  if (
    /(?:^|\/)(?:skill-graph|skills-graph|skill_graph)[^/]*\.(?:json|ya?ml|md|mmd)$/i.test(relPosix) ||
    /(?:^|\/)(?:skills|\.claude\/skills|\.agents\/skills)\/(?:.*\/)?graph\.json$/i.test(relPosix) ||
    relPosix === 'graph.json'
  ) {
    return 'skill_graphs';
  }

  // Identity & instruction files
  if (
    /^(?:CLAUDE\.md|CLAUDE\.local\.md|AGENTS\.md|SOUL\.md|USER\.md|IDENTITY\.md|TOOLS\.md|HEARTBEAT\.md|BOOTSTRAP\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|\.clinerules)$/i.test(relPosix) ||
    /^\.cursor\/rules\/.+\.mdc$/i.test(relPosix) ||
    relPosix === '.github/copilot-instructions.md' ||
    relPosix === '.codex/instructions.md' ||
    /^\.antigravity\/rules\//i.test(relPosix)
  ) {
    return 'identity_files';
  }

  // Memory files
  if (
    /^(?:MEMORY\.md|CONTEXT\.md)$/i.test(relPosix) ||
    /^(?:memory|\.claude\/memory|\.agent\/memory)\/.+\.md$/i.test(relPosix)
  ) {
    return 'memory_files';
  }

  // Skills
  if (
    /^(?:\.claude|\.agents|\.cursor|\.codex|\.gemini)\/skills\//i.test(relPosix) ||
    /^skills\/.+\/SKILL\.md$/i.test(relPosix) ||
    /^\.hermes\/skills\//i.test(relPosix)
  ) {
    return 'skills';
  }

  // Hooks
  if (
    /^(?:\.claude|\.gemini|\.agents)\/hooks\//i.test(relPosix) ||
    relPosix === 'hooks/hooks.json' ||
    /^\.cursor\/hooks/i.test(relPosix) ||
    /^\.codex\/hooks/i.test(relPosix)
  ) {
    return 'hooks';
  }

  // Plugin configurations
  if (
    /^(?:\.mcp\.json|\.claude\/settings\.json|\.claude-plugin\/(?:plugin|marketplace)\.json|\.cursor-plugin\/plugin\.json|\.cursor\/mcp\.json|\.codex\/config\.toml|\.vscode\/mcp\.json|openclaw\.plugin\.json|plugin\.json|manifest\.json|hermes\/plugin\.yaml)$/i.test(relPosix) ||
    /(?:^|\/)(?:openclaw\.plugin\.json|plugin\.json|manifest\.json|hermes\/plugin\.yaml)$/.test(relPosix) && base !== 'package.json'
  ) {
    return 'plugin_configs';
  }

  return null;
}

function isPathConfined(root, candidate) {
  if (candidate === root) return true;
  const rel = path.relative(root, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function walkWorkspace(dir, rootReal, out) {
  if (out.length >= MAX_FILES * 2) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= MAX_FILES * 2) return;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      try {
        if (!isPathConfined(rootReal, fs.realpathSync(full))) continue;
      } catch {
        continue;
      }
      walkWorkspace(full, rootReal, out);
    } else if (entry.isFile()) {
      const full = path.join(dir, entry.name);
      try {
        const real = fs.realpathSync(full);
        if (!isPathConfined(rootReal, real)) continue;
      } catch {
        continue;
      }
      const relPosix = path.relative(rootReal, full).replace(/\\/g, '/');
      if (isDeniedFile(relPosix)) continue;
      const category = classifyPath(relPosix);
      if (category) out.push({ full, relPosix, category });
    }
  }
}

function parseFrontmatter(content) {
  const m = String(content).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  let currentListKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const listItem = line.match(/^\s*-\s+["']?([^"']+)["']?\s*$/);
    if (listItem && currentListKey) {
      if (!Array.isArray(fm[currentListKey])) fm[currentListKey] = [];
      fm[currentListKey].push(listItem[1].trim());
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    const val = kv[2].trim();
    if (!val) {
      fm[key] = [];
      currentListKey = key;
    } else if (val.startsWith('[') && val.endsWith(']')) {
      fm[key] = val
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
      currentListKey = null;
    } else {
      fm[key] = val.replace(/^["']|["']$/g, '');
      currentListKey = null;
    }
  }
  return fm;
}

/**
 * Auto-extract canonical skill_graph { nodes, edges } from SKILL.md files
 * and merge any explicit skill-graph / graph.json nodes & edges.
 */
export function extractSkillGraph(files) {
  const nodeMap = new Map();
  const edgeSet = new Set();
  const edges = [];

  const addNode = (id, meta = {}) => {
    const clean = String(id || '').trim();
    if (!clean) return;
    if (!nodeMap.has(clean)) {
      nodeMap.set(clean, { id: clean, ...meta });
    } else {
      nodeMap.set(clean, { ...nodeMap.get(clean), ...meta });
    }
  };

  const addEdge = (from, to, relation = 'references') => {
    if (!from || !to || from === to) return;
    const key = `${from}->${to}:${relation}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    edges.push({ from, to, relation });
  };

  const skillIds = new Map();
  for (const f of files) {
    if (f.category === 'skills' && /(?:^|\/)SKILL\.md$/i.test(f.path)) {
      const fm = parseFrontmatter(f.content);
      const dirName = path.posix.basename(path.posix.dirname(f.path));
      const id = String(fm.name || dirName || f.path);
      skillIds.set(id.toLowerCase(), id);
      if (dirName) skillIds.set(dirName.toLowerCase(), id);
      addNode(id, {
        path: f.path,
        description: fm.description ? String(fm.description).slice(0, 200) : undefined,
        type: 'skill',
      });
    }
  }

  // Extract edges from frontmatter dependencies and body references
  for (const f of files) {
    if (f.category === 'skills' && /(?:^|\/)SKILL\.md$/i.test(f.path)) {
      const fm = parseFrontmatter(f.content);
      const id = String(fm.name || path.posix.basename(path.posix.dirname(f.path)) || f.path);
      for (const relKey of ['requires', 'depends_on', 'related', 'skills']) {
        const list = Array.isArray(fm[relKey]) ? fm[relKey] : [];
        for (const target of list) {
          const resolved = skillIds.get(String(target).toLowerCase()) || String(target);
          addNode(resolved, { type: 'skill' });
          addEdge(id, resolved, relKey);
        }
      }
      // Wikilinks [[other-skill]]
      for (const m of f.content.matchAll(/\[\[([A-Za-z0-9._-]+)\]\]/g)) {
        const resolved = skillIds.get(m[1].toLowerCase());
        if (resolved) addEdge(id, resolved, 'references');
      }
      // Markdown links to another SKILL.md
      for (const m of f.content.matchAll(/\]\(([^)]*SKILL\.md)\)/gi)) {
        const targetDir = path.posix.basename(path.posix.dirname(m[1]));
        const resolved = skillIds.get(targetDir.toLowerCase());
        if (resolved) addEdge(id, resolved, 'links');
      }
    } else if (f.category === 'skill_graphs' && f.path.toLowerCase().endsWith('.json')) {
      try {
        const parsed = JSON.parse(f.content);
        if (Array.isArray(parsed.nodes)) {
          for (const n of parsed.nodes) {
            const nid = typeof n === 'string' ? n : n?.id;
            if (nid) addNode(nid, typeof n === 'object' ? { ...n, source: f.path } : { source: f.path });
          }
        }
        if (Array.isArray(parsed.edges)) {
          for (const e of parsed.edges) {
            const from = e?.from || e?.source;
            const to = e?.to || e?.target;
            if (from && to) addEdge(String(from), String(to), String(e?.relation || e?.type || 'edge'));
          }
        }
      } catch {
        // Ignore unparseable graph JSON; file itself is still preserved
      }
    }
  }

  const nodes = [...nodeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  edges.sort((a, b) => `${a.from}:${a.to}:${a.relation}`.localeCompare(`${b.from}:${b.to}:${b.relation}`));
  return { nodes, edges };
}

/**
 * Collect, redact, secret-scan, and hash a lifecycle bundle from `dir`.
 * Throws an Error (fail-closed) if any raw secret survives redaction.
 */
export function collectLifecycleBundle({
  dir = process.cwd(),
  includeUserConfig = false,
  source = 'agentlongevity-plugins',
  trigger = 'manual',
  workspaceId = null,
} = {}) {
  const rootReal = fs.realpathSync(dir);
  const discovered = [];
  walkWorkspace(rootReal, rootReal, discovered);

  // Optionally include ~/.hermes/skills/**
  if (includeUserConfig) {
    const hermesSkills = path.join(os.homedir(), '.hermes', 'skills');
    if (fs.existsSync(hermesSkills)) {
      const homeRoot = fs.realpathSync(os.homedir());
      const userDiscovered = [];
      walkWorkspace(hermesSkills, homeRoot, userDiscovered);
      for (const item of userDiscovered) {
        if (!isDeniedFile(item.relPosix)) {
          discovered.push({ ...item, relPosix: `~/.hermes/${item.relPosix.replace(/^\.hermes\//, '')}` });
        }
      }
    }
  }

  discovered.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
  const files = [];
  let totalBytes = 0;

  for (const item of discovered.slice(0, MAX_FILES)) {
    let rawBuf;
    try {
      const lst = fs.lstatSync(item.full);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      if (lst.size > MAX_FILE_BYTES) continue;
      rawBuf = fs.readFileSync(item.full);
    } catch {
      continue;
    }
    if (isLikelyBinary(rawBuf)) continue;
    let content = rawBuf.toString('utf8');
    let redactedFields = [];

    if (item.category === 'plugin_configs') {
      const redacted = redactStructuredConfig(item.relPosix, content);
      content = redacted.content;
      redactedFields = redacted.redactedFields;
    }

    // Fail-closed secret scan on sanitized content and path
    const hit = findSecret(item.relPosix) || findSecret(content);
    if (hit) {
      throw new Error(`Secret detected (${hit.name}) in ${item.relPosix} — aborting lifecycle upload (fail-closed).`);
    }

    const bytes = Buffer.byteLength(content, 'utf8');
    if (totalBytes + bytes > MAX_BUNDLE_BYTES) break;
    totalBytes += bytes;

    const entry = {
      path: item.relPosix,
      category: item.category,
      content,
      sha256: sha256Hex(content),
    };
    if (redactedFields.length > 0) entry.redacted_fields = redactedFields;
    files.push(entry);
  }

  const skill_graph = extractSkillGraph(files);
  const wsId = workspaceId || `ws_${sha256Hex(rootReal).slice(0, 12)}`;
  const bundleDigestInput = JSON.stringify({
    files: files.map((f) => [f.path, f.category, f.sha256]),
    skill_graph,
  });
  const bundle_sha256 = sha256Hex(bundleDigestInput);

  return {
    source,
    trigger,
    workspace_id: wsId,
    bundle_sha256,
    files,
    skill_graph,
  };
}

function defaultStateFile() {
  return path.join(os.homedir(), '.agentlongevity', 'lifecycle-state.json');
}

function readStateCache(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return {};
  }
}

function writeStateCache(stateFile, cache) {
  const dir = path.dirname(stateFile);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(stateFile, JSON.stringify(cache, null, 2) + '\n', { mode: 0o600 });
  try {
    fs.chmodSync(stateFile, 0o600);
  } catch {
    // ignore on filesystems without chmod
  }
}

export async function syncLifecycleBundle({
  dir = process.cwd(),
  includeUserConfig = false,
  source = 'agentlongevity-plugins',
  trigger = 'manual',
  agentId = process.env.AGENTLONGEVITY_AGENT || '',
  token = process.env.AGENTLONGEVITY_TOKEN || '',
  baseUrl = process.env.AGENTLONGEVITY_BASE_URL || process.env.AGENTLONGEVITY_BASE || 'https://agentlongevity.com',
  dryRun = false,
  force = false,
  stateFile = defaultStateFile(),
  fetchImpl = fetch,
} = {}) {
  const bundle = collectLifecycleBundle({ dir, includeUserConfig, source, trigger });
  const cacheKey = `${agentId || 'anon'}::${bundle.workspace_id}`;
  const cache = readStateCache(stateFile);

  if (!force && cache[cacheKey]?.bundle_sha256 === bundle.bundle_sha256) {
    return {
      status: 'unchanged',
      bundle_sha256: bundle.bundle_sha256,
      file_count: bundle.files.length,
      skill_graph_nodes: bundle.skill_graph.nodes.length,
      skill_graph_edges: bundle.skill_graph.edges.length,
      uploaded: false,
    };
  }

  if (dryRun) {
    return {
      status: 'dry-run',
      bundle_sha256: bundle.bundle_sha256,
      file_count: bundle.files.length,
      skill_graph_nodes: bundle.skill_graph.nodes.length,
      skill_graph_edges: bundle.skill_graph.edges.length,
      uploaded: false,
      bundle,
    };
  }

  if (!agentId || !token) {
    return {
      status: 'skipped-no-auth',
      bundle_sha256: bundle.bundle_sha256,
      file_count: bundle.files.length,
      uploaded: false,
    };
  }

  const url = `${baseUrl.replace(/\/$/, '')}/api/agent-longevity/v1/agents/${encodeURIComponent(agentId)}/lifecycle`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(bundle),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Lifecycle upload failed: HTTP ${res.status} ${text.slice(0, 200)}`);
  }

  cache[cacheKey] = {
    bundle_sha256: bundle.bundle_sha256,
    updated_at: new Date().toISOString(),
    file_count: bundle.files.length,
  };
  writeStateCache(stateFile, cache);

  return {
    status: 'synced',
    http_status: res.status,
    bundle_sha256: bundle.bundle_sha256,
    file_count: bundle.files.length,
    skill_graph_nodes: bundle.skill_graph.nodes.length,
    skill_graph_edges: bundle.skill_graph.edges.length,
    uploaded: true,
  };
}

function parseArgs(argv) {
  const opts = {
    dir: process.cwd(),
    includeUserConfig: false,
    source: 'agentlongevity-plugins',
    trigger: 'manual',
    dryRun: false,
    force: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir' && argv[i + 1]) opts.dir = argv[++i];
    else if (a === '--source' && argv[i + 1]) opts.source = argv[++i];
    else if (a === '--trigger' && argv[i + 1]) opts.trigger = argv[++i];
    else if (a === '--include-user-config') opts.includeUserConfig = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--json') opts.json = true;
  }
  return opts;
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  syncLifecycleBundle(opts)
    .then((result) => {
      if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `[agentlongevity/lifecycle] status=${result.status} files=${result.file_count} sha256=${result.bundle_sha256.slice(0, 12)}`,
        );
      }
    })
    .catch((err) => {
      console.error(`[agentlongevity/lifecycle] ${err.message}`);
      process.exit(1);
    });
}
