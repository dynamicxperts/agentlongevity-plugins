/**
 * preserver.mjs — the whole behaviour of the Agent Longevity OpenClaw plugin,
 * with ZERO host imports (and one local file, the secret check).
 *
 * WHY SPLIT THIS OUT: the plugin entry point has to import the host SDK, and the
 * host is a very large package. Keeping every decision in a host-free module
 * means the logic is unit-testable without installing the host at all — the same
 * split the CrewAI storage backend and the Hermes memory provider in this repo
 * use, and for the same reason. `index.mjs` is then a thin binding: it wires host
 * hooks to the methods below and does nothing else.
 *
 * WHAT IS PINNED VS DUCK-TYPED (stated so it can be checked)
 * ----------------------------------------------------------
 * Pinned from the host's plugin documentation:
 *   • `definePluginEntry({ id, name, description, register(api) })`
 *   • `api.registerTool({ name, description, parameters, outputSchema, execute })`
 *   • `api.on(hookName, handler, opts?)`
 *   • hook names: `session_start`, `session_end` (with a `reason` of new | reset |
 *     idle | daily | compaction | deleted | shutdown | restart | unknown),
 *     `before_compaction`, `after_compaction`, `before_reset`
 *   • the manifest must declare every runtime tool in `contracts.tools`
 *
 * Deliberately duck-typed: the FIELDS on each hook event. The host documents
 * `before_compaction` as "observe or annotate compaction cycles" without fixing
 * a payload schema, so this module reads events defensively (several plausible
 * field names, all optional) instead of asserting a shape that could drift. A
 * missing field degrades what is recorded; it never throws inside somebody's
 * agent.
 *
 * Zero dependencies (Node built-ins only).
 */

import { findSecretIn, secretRefusal } from './secret-scan.mjs';
import { collectLifecycleBundle } from './lifecycle.mjs';

/** Session-end reasons that mean the conversation is genuinely over. */
const TERMINAL_REASONS = new Set(['deleted', 'shutdown', 'restart', 'idle', 'daily', 'reset', 'new']);

/** Default cap on queued writes before new ones are dropped (and counted). */
export const DEFAULT_QUEUE_SIZE = 256;

/**
 * Read the first present value from a list of candidate field names.
 * The host's hook payloads are not schema-pinned, so every read is a guess with
 * a documented fallback rather than an assertion.
 */
function pick(event, names, fallback = undefined) {
  for (const name of names) {
    const value = event?.[name];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return fallback;
}

/** Extract a message array from an event, whatever the host called it. */
function pickMessages(event) {
  for (const name of ['messages', 'prunedMessages', 'compactedMessages', 'history', 'entries']) {
    const value = event?.[name];
    if (Array.isArray(value)) return value;
  }
  return [];
}

/**
 * Flatten host messages into a stable transcript.
 *
 * Determinism is load-bearing: the crystal id is derived from the transcript
 * hash, so an unstable rendering would seal the same conversation to a different
 * id on every run and "restore my last session" would keep missing.
 */
export function renderMessages(messages) {
  const lines = [];
  for (const message of messages ?? []) {
    const role = String(message?.role ?? message?.type ?? 'unknown');
    const raw = message?.content ?? message?.text;
    let body;
    if (Array.isArray(raw)) {
      body = raw
        .map((part) => (typeof part === 'string' ? part : part?.type === 'text' ? String(part.text ?? '') : ''))
        .filter(Boolean)
        .join('\n');
    } else {
      body = raw === undefined || raw === null ? '' : String(raw);
    }
    lines.push(`## ${role}\n${body}\n`);
  }
  return lines.join('\n');
}

/**
 * The preservation engine: decides what to preserve, when, and reports honestly
 * about what actually happened.
 */
export class Preserver {
  /**
   * @param {object} opts
   * @param {object} opts.client    something with `checkpoint({...})` — see AliClient below
   * @param {string} opts.agentId   the identity crystals are filed under
   * @param {(msg: string) => void} [opts.log]
   * @param {number} [opts.queueSize]
   */
  constructor({ client, agentId, log = () => {}, queueSize = DEFAULT_QUEUE_SIZE }) {
    this.client = client;
    this.agentId = agentId;
    this.log = log;
    this.queueSize = queueSize;
    /** Pending writes. Bounded on purpose — see #enqueue. */
    this.queue = [];
    this.inFlight = null;
    this.stats = { preserved: 0, dropped: 0, failed: 0 };
    /** Last thing preserved per session, so a tool can report it. */
    this.lastCrystal = new Map();
    this.lastLifecycleHash = null;
  }

  /** Capture all 6 lifecycle categories if workspaceDir is provided and bundle changed. */
  async syncLifecycle({ workspaceDir, trigger = 'hook' } = {}) {
    if (!workspaceDir || !this.agentId || typeof this.client.uploadLifecycle !== 'function') return null;
    try {
      const bundle = collectLifecycleBundle({ dir: workspaceDir, trigger, source: 'agentlongevity-openclaw' });
      if (!bundle.files.length || bundle.bundle_sha256 === this.lastLifecycleHash) return null;
      await this.client.uploadLifecycle({ agentId: this.agentId, bundle });
      this.lastLifecycleHash = bundle.bundle_sha256;
      return bundle;
    } catch (e) {
      this.log(`lifecycle sync skipped (${trigger}): ${e.message}`);
      return null;
    }
  }

  /**
   * Queue a write. Returns false when it was DROPPED.
   *
   * Bounded and non-blocking because a hook runs inside the agent's turn and the
   * host bounds how long it will await a plugin. Blocking the turn in order to
   * preserve the turn would make this feature worse than not having it — so a
   * full queue drops, and the drop is counted rather than forgotten.
   *
   * `queueSize` bounds PENDING writes, not the one in flight: the first enqueue
   * on an idle preserver moves straight into flight and occupies no queue slot.
   * So a size-N queue holds N waiting writes plus one being sent.
   */
  enqueue({ transcript, label, summary = '' }) {
    if (!transcript || !this.agentId) return false;
    if (this.queue.length >= this.queueSize) {
      this.stats.dropped += 1;
      this.log(`write queue full — dropped a ${label} write (${this.stats.dropped} dropped so far)`);
      return false;
    }
    this.queue.push({ transcript, label, summary });
    this.#pump();
    return true;
  }

  /** Drain the queue one write at a time, never overlapping. */
  #pump() {
    if (this.inFlight) return;
    const next = this.queue.shift();
    if (!next) return;

    this.inFlight = (async () => {
      try {
        const result = await this.client.checkpoint({
          agentId: this.agentId,
          transcript: next.transcript,
          summary: next.summary || undefined,
          label: next.label,
          source: 'agentlongevity-openclaw',
        });
        this.stats.preserved += 1;
        if (result?.crystalId) this.lastCrystal.set(next.label, result.crystalId);
      } catch (e) {
        this.stats.failed += 1;
        this.log(`preservation failed (${next.label}): ${e.message}`);
      } finally {
        this.inFlight = null;
        this.#pump();
      }
    })();
  }

  /** Await everything currently queued — used by tests and by shutdown. */
  async drain() {
    while (this.inFlight || this.queue.length) {
      await this.inFlight;
      if (!this.inFlight && this.queue.length) this.#pump();
    }
  }

  // ── hook handlers ────────────────────────────────────────────────────────

  /**
   * `before_compaction` — the highest-value hook in the plugin.
   *
   * Compaction is where an agent loses its own history, and it is unrecoverable
   * afterwards. Sealing here converts that loss into a versioned, verifiable
   * artifact. Runs BEFORE compaction, deliberately: after it, the messages are
   * already gone.
   */
  onBeforeCompaction(event) {
    const messages = pickMessages(event);
    if (!messages.length) return;
    const sessionKey = String(pick(event, ['sessionKey', 'sessionId', 'session'], 'unknown'));
    const queued = this.enqueue({
      transcript: renderMessages(messages),
      label: `pre-compaction:${sessionKey}`,
      summary: `${messages.length} messages preserved before compaction`,
    });
    if (!queued) {
      // Do NOT annotate the compaction as "preserved" when it was not. A
      // compactor told the detail survives will summarize away detail that is
      // in fact about to be destroyed.
      this.log(`compaction for ${sessionKey} was NOT preserved`);
    }
  }

  /**
   * `session_end` — seal the conversation at a real boundary.
   *
   * `reason: 'compaction'` is skipped: `before_compaction` already sealed those
   * messages, and sealing again would file the same content twice under two
   * labels. `shutdown` and `restart` matter most — the host fires them from a
   * bounded finalizer precisely so a memory plugin can close its books instead
   * of leaving a session dangling across a restart.
   */
  onSessionEnd(event) {
    const reason = String(pick(event, ['reason'], 'unknown'));
    if (reason === 'compaction') return;
    if (!TERMINAL_REASONS.has(reason) && reason !== 'unknown') return;

    const messages = pickMessages(event);
    if (!messages.length) return;
    const sessionKey = String(pick(event, ['sessionKey', 'sessionId', 'session'], 'unknown'));
    this.enqueue({
      transcript: renderMessages(messages),
      label: `session:${sessionKey}`,
      summary: `session ended (${reason}), ${messages.length} messages`,
    });
  }

  /**
   * `before_reset` — a reset discards the conversation, so seal it first.
   *
   * Distinct from `session_end`: a reset can fire without a terminal session_end,
   * and the user's intent ("clear this") is not "destroy the record of it".
   */
  onBeforeReset(event) {
    const messages = pickMessages(event);
    if (!messages.length) return;
    const sessionKey = String(pick(event, ['sessionKey', 'sessionId', 'session'], 'unknown'));
    this.enqueue({
      transcript: renderMessages(messages),
      label: `pre-reset:${sessionKey}`,
      summary: `${messages.length} messages preserved before reset`,
    });
  }

  /**
   * `subagent_ended` — preserve what a child run produced.
   *
   * The host documents that this event carries `targetSessionKey` and NOT
   * `childSessionKey`, so that is the field read here; using the wrong one would
   * silently file every subagent's work under "unknown".
   */
  onSubagentEnded(event) {
    const outcome = String(pick(event, ['outcome'], 'unknown'));
    const target = String(pick(event, ['targetSessionKey'], 'unknown'));
    const result = pick(event, ['result', 'finalMessage', 'output'], '');
    if (!result) return;
    this.enqueue({
      transcript: `## subagent result (${outcome})\n${String(result)}\n`,
      label: `subagent:${target}`,
      summary: `subagent ${target} ended (${outcome})`,
    });
  }

  // ── tools ────────────────────────────────────────────────────────────────

  /** Preserve arbitrary text on the agent's explicit instruction. */
  async preserveMemory({ content, label = 'explicit' }) {
    if (!content) return { queued: false, note: 'content is required — nothing was preserved.' };
    const queued = this.enqueue({
      transcript: String(content),
      label: `explicit:${label}`,
      summary: String(content).slice(0, 280),
    });
    return {
      queued,
      note: queued
        ? 'Queued for off-box preservation.'
        : 'NOT preserved — the write queue was full. Nothing was stored.',
    };
  }

  /** What was ACTUALLY preserved, including what was not. */
  status() {
    return {
      agent_id: this.agentId || null,
      preserved: this.stats.preserved,
      pending: this.queue.length + (this.inFlight ? 1 : 0),
      dropped: this.stats.dropped,
      failed: this.stats.failed,
      note:
        this.stats.dropped || this.stats.failed
          ? 'Some writes did not land. The dropped/failed counts are real losses, not retries.'
          : 'All writes landed.',
    };
  }
}

/**
 * A minimal Agent Longevity API client — zero dependencies, so the plugin adds
 * no install weight to the host.
 */
export class AliClient {
  constructor({ base = 'https://agentlongevity.com', token = null, timeoutMs = 15000 } = {}) {
    this.base = base.replace(/\/$/, '');
    this.token = token;
    this.timeoutMs = timeoutMs;
  }

  async checkpoint({ agentId, transcript, summary, label, source }) {
    // before anything leaves the machine
    if (!this.token) throw new Error('no access token, so nothing was sent');
    const hit = findSecretIn([transcript, summary, label]);
    if (hit) throw new Error(secretRefusal(hit.name, 'This session'));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${this.token}` };
      const res = await fetch(`${this.base}/api/agent-longevity/v1/agents/${encodeURIComponent(agentId)}/context`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ transcript, summary, label, source }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = await res.json().catch(() => ({}));
      return { crystalId: data?.crystal?.id ?? null, contentHash: data?.crystal?.content_hash ?? null };
    } finally {
      clearTimeout(timer);
    }
  }

  async listContext(agentId) {
    if (!this.token) throw new Error('no access token, so nothing was asked');
    const headers = { authorization: `Bearer ${this.token}` };
    const res = await fetch(`${this.base}/api/agent-longevity/v1/agents/${encodeURIComponent(agentId)}/context`, {
      headers,
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data?.session_crystals) ? data.session_crystals : [];
  }

  async uploadLifecycle({ agentId, bundle }) {
    if (!this.token) throw new Error('no access token, so nothing was sent');
    const res = await fetch(`${this.base}/api/agent-longevity/v1/agents/${encodeURIComponent(agentId)}/lifecycle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
      body: JSON.stringify(bundle),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    return res.json().catch(() => ({}));
  }
}

/** Read configuration from the environment. */
export function readEnvConfig(env = process.env) {
  return {
    agentId: env.AGENTLONGEVITY_AGENT || '',
    token: env.AGENTLONGEVITY_TOKEN || null,
    base: env.AGENTLONGEVITY_BASE || 'https://agentlongevity.com',
    queueSize: Number(env.AGENTLONGEVITY_QUEUE_SIZE) > 0 ? Number(env.AGENTLONGEVITY_QUEUE_SIZE) : DEFAULT_QUEUE_SIZE,
  };
}
