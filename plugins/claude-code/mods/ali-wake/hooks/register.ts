/**
 * Agent Inbox Phase 4b, wake path 1: the plugin mod.
 *
 * Once a second it looks (a stat, no process) for its session's wake request, which the ali
 * service writes when wakeable mail arrived for this session. On one it asks the ali client to
 * TAKE it (exactly one wake path takes an attempt; every kill switch and, for contact mail, the
 * fence verification is checked there, at that moment), submits the short wake prompt it gets
 * back — the mail ids, never any content — and reports what Claude Code said: submitted, or
 * dropped (the person pressed Esc). The mail itself enters through the UserPromptSubmit hook.
 *
 * Round 1: it takes a wake only while NO turn is running (its own turn.start / turn.complete
 * events), so the wake turn starts at once; when its prompt is about to enter, its prompt.submit
 * hook asks ali again (WakeStart) and drops the prompt if the wake may no longer start (ali paused,
 * a later attempt, the mail already handled). A refused take is retried a few seconds later.
 *
 * `/ali pause` stops uploads, mail and wakes on this machine (`ali resume` in a terminal undoes
 * it); `/ali status` shows today's wakes. When the service finds a wake turn repeating the same
 * tool call and result, it pauses wakes and asks this mod to stop that turn.
 *
 * Everything outside this module is reached through `$`: the ali client runs as a host process
 * (`ali-hook <Event>`, JSON on stdin, one JSON object on stdout) with the session's own hook
 * environment, so the session it acts for is the one Claude Code names, never an input.
 */
import type { Register } from 'claude-code';

type Info = { ok: boolean; cc?: string; spool?: string; abort?: string; blocked?: string | null };
type Req = { wid: string; attempt: number };

export const register: Register = (on, options) => {
  const hookCmd = typeof (options as Record<string, unknown>)?.ali_hook === 'string' && (options as Record<string, string>).ali_hook ? (options as Record<string, string>).ali_hook : 'ali-hook';
  let timer: { cancel: () => void } | null = null;
  let busy = false;
  let info: Info | null = null;
  let infoAt = 0;
  let infoCc: string | null = null;
  let tried = '';
  let retryAt = 0;
  let retryKey = '';
  let turnId: string | null = null;
  let running = 0; // turns of the main loop running now
  let wakeTurn: { turnId: string; wid: string } | null = null;

  const call = async ($: any, event: string, input: unknown): Promise<any> => {
    try {
      const env = await $.process.hookEnv();
      const r = await $.process.run([hookCmd, event], { env, stdin: JSON.stringify(input ?? {}), timeoutMs: 10_000 });
      const line = String(r.stdout ?? '').trim();
      return line.startsWith('{') ? JSON.parse(line) : null;
    } catch {
      return null;
    }
  };

  const tick = async ($: any) => {
    if (busy) return;
    busy = true;
    try {
      const env = await $.process.hookEnv();
      const cc = env.CLAUDE_CODE_SESSION_ID ?? null;
      // where to look (and a heartbeat: the service only spools for a session a path listens for)
      if (!info || Date.now() - infoAt > 30_000 || cc !== infoCc) {
        info = await call($, 'WakeInfo', {});
        infoAt = Date.now();
        infoCc = cc;
      }
      if (!info?.ok || !info.spool) return;
      // the service asked to stop a looping wake turn — only ever the WAKE turn it names
      if (info.abort) {
        let stop: { wid?: string } | null = null;
        try {
          stop = JSON.parse(await $.fs.read(info.abort));
        } catch {
          stop = null;
        }
        if (stop) {
          if (wakeTurn && wakeTurn.wid === stop.wid) {
            try {
              await $.turn.abort({ turnId: wakeTurn.turnId });
            } catch {
              /* the turn already ended */
            }
          }
          await call($, 'WakeCtl', { op: 'abort_done' });
          $.ui?.toast?.('ali paused wakes: a woken turn kept repeating the same step. `ali wakes` shows why.');
        }
      }
      let raw: string;
      try {
        raw = await $.fs.read(info.spool);
      } catch {
        return; // no request
      }
      let req: Req;
      try {
        req = JSON.parse(raw);
      } catch {
        return;
      }
      const key = `${req.wid}~${req.attempt}~${JSON.stringify((req as any).keys ?? [])}~${(req as any).mode}`;
      if (key === tried) return;
      if (key === retryKey && Date.now() < retryAt) return;
      // only an idle session is woken (its turn then starts at once)
      if (running > 0) return;
      const t = await call($, 'WakeTake', { wid: req.wid, attempt: req.attempt, idle: running === 0 });
      if (!t?.ok || typeof t.text !== 'string') {
        // someone else took it / it moved on: done with it; any other refusal: try again shortly
        if (t && (t.reason === 'taken' || t.reason === 'stale')) tried = key;
        else {
          retryKey = key;
          retryAt = Date.now() + 2000;
        }
        return;
      }
      tried = key;
      // waits for the session to be idle; the person's Esc answers {drop}
      const res = await $.prompt.submit(t.as_user === true ? { text: t.text, asUser: true } : { text: t.text });
      await call($, 'WakeReport', { wid: req.wid, attempt: req.attempt, outcome: res && typeof res.drop === 'string' ? 'dropped' : 'submitted' });
    } finally {
      busy = false;
    }
  };

  on('session.start', async ($: any, e: any, next: any) => {
    const r = await next(e);
    try {
      await $.command.register({ name: 'ali', description: 'Agent Inbox wakes: /ali pause stops ali (uploads, mail, wakes); /ali status shows today\'s wakes', argumentHint: 'pause|status' });
    } catch {
      /* already registered */
    }
    if (!timer) timer = $.clock.every(1000, () => void tick($));
    return r;
  });

  on('turn.start', ($: any, e: any, next: any) => {
    if (e.agentId === undefined) {
      turnId = e.turnId;
      running++;
      const m = /\[ali-wake:(wk_[0-9a-f]{24}):\d+\]/.exec(String(e.text ?? ''));
      wakeTurn = m ? { turnId: e.turnId, wid: m[1] } : null;
    }
    return next(e);
  });

  on('turn.complete', ($: any, e: any, next: any) => {
    if (e.agentId === undefined) {
      running = Math.max(0, running - 1);
      if (wakeTurn && wakeTurn.turnId === e.turnId) wakeTurn = null;
    }
    return next(e);
  });

  // this mod's own wake prompt, as it is about to enter: may the wake still start?
  on('prompt.submit', async ($: any, e: any, next: any) => {
    const m = /^\[ali-wake:(wk_[0-9a-f]{24}):(\d+)\]/.exec(String(e.text ?? ''));
    if (!m || e.origin?.kind !== 'plugin') return next(e);
    const r = await call($, 'WakeStart', { wid: m[1], attempt: Number(m[2]) });
    if (!r?.ok) return { drop: `ali: this wake was withdrawn (${String(r?.reason ?? 'unknown').replace(/[^a-z_:]/g, '')})` };
    return next(e);
  });

  on('command.run', { command: 'ali' }, async ($: any, e: any) => {
    const op = String(e.args ?? '').trim().split(/\s+/)[0] || 'status';
    if (op !== 'pause' && op !== 'status') return { text: 'Usage: /ali pause | /ali status' };
    const r = await call($, 'WakeCtl', { op });
    return { text: r?.ok && typeof r.text === 'string' ? r.text : 'ali did not answer (is the ali client installed?).' };
  });
};
