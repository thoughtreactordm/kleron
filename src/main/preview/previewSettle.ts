// =============================================================================
// previewSettle — "has the page caught up?" for the agent preview tools (WS18-13).
// =============================================================================
// The old settle waited for `did-finish-load` or a fixed timeout. A single-page
// app never fires a load on a route change, so every SPA click burned the whole
// budget (1.5 s) and every screenshot 600 ms. This settles on whichever comes
// first:
//
//   - the page loaded (`did-finish-load`), or
//   - the current document's DOM went quiet, a frame painted, and no request is
//     still in flight (the networkAlmostIdle part, read from readback's buffer).
//
// The quiet-and-painted check is a small in-page probe (MutationObserver + two
// rAFs) run over Runtime.evaluate. It is internal plumbing, not the gated
// evaluate tool. A cross-document navigation discards any probe of the old
// document, and the new one is probed once it reaches dom-ready, so a click that
// navigates is not reported as settled on the page it just left.
//
// Electron-free: the manager adapts its WebContents events and debugger to
// `SettleSource`, so the state machine is unit tested (previewSettle.test.ts).
// =============================================================================

/** Events a settle listens for. `commit` = new content to probe (dom-ready or an in-page navigation). */
export type SettleEvent = 'load' | 'fail' | 'navStart' | 'commit'

export interface SettleSource {
  /** Subscribe to `event`; returns the unsubscribe. */
  on(event: SettleEvent, listener: () => void): () => void
  /**
   * Resolve once the current document's DOM has been quiet for `quietMs` and a
   * frame has painted. Rejects if the document goes away mid-probe.
   */
  probe(quietMs: number): Promise<unknown>
  /** True while the page still has requests in flight. Omitted → never busy. */
  busy?: () => boolean
}

export interface SettleOptions {
  /** Hard cap: resolve `settledBy: 'timeout'` after this long. */
  timeoutMs: number
  /** How long the DOM must go without a mutation to count as quiet. */
  quietMs?: number
  /** The trigger starts a navigation: don't probe the old document. */
  expectNavigation?: boolean
}

export type SettledBy = 'load' | 'quiet' | 'error' | 'timeout'

export interface SettleOutcome {
  /** The page loaded or went quiet and painted. False on timeout or a failed load. */
  ready: boolean
  /** The main-frame load failed. */
  errored: boolean
  settledBy: SettledBy
  settleMs: number
}

/** Default DOM-quiet window: long enough to cover a framework's batched re-render. */
export const DEFAULT_QUIET_MS = 100
/** Re-check interval while requests are still in flight. */
const BUSY_RETRY_MS = 50
/** The in-page probe gives up on quiet after this long (a page that animates forever). */
const PROBE_CAP_MS = 3000
/** rAF never fires in a hidden view; don't let that hang the probe. */
const PAINT_FALLBACK_MS = 250

/**
 * Run `trigger`, then resolve once the page has settled (see the file header)
 * or `timeoutMs` passes. Never rejects.
 */
export function settleOn(
  source: SettleSource,
  trigger: () => void,
  opts: SettleOptions,
  now: () => number = Date.now
): Promise<SettleOutcome> {
  return new Promise((resolve) => {
    const startedAt = now()
    const quietMs = opts.quietMs ?? DEFAULT_QUIET_MS
    let done = false
    let navPending = !!opts.expectNavigation
    // Bumped by every navigation or new probe, so a stale probe can't settle.
    let generation = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const offs: Array<() => void> = []

    const finish = (settledBy: SettledBy): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(retry)
      for (const off of offs) off()
      resolve({
        ready: settledBy === 'load' || settledBy === 'quiet',
        errored: settledBy === 'error',
        settledBy,
        settleMs: now() - startedAt
      })
    }

    const probe = (): void => {
      clearTimeout(retry)
      const mine = ++generation
      source.probe(quietMs).then(
        () => {
          if (done || mine !== generation || navPending) return
          if (source.busy?.()) {
            retry = setTimeout(probe, BUSY_RETRY_MS)
            return
          }
          finish('quiet')
        },
        // The document went away (a navigation) or the debugger is gone: the
        // load / commit events or the timeout decide instead.
        () => undefined
      )
    }

    const timer = setTimeout(() => finish('timeout'), Math.max(0, opts.timeoutMs))
    offs.push(source.on('load', () => finish('load')))
    offs.push(source.on('fail', () => finish('error')))
    offs.push(
      source.on('navStart', () => {
        navPending = true
        generation++
        clearTimeout(retry)
      })
    )
    offs.push(
      source.on('commit', () => {
        navPending = false
        probe()
      })
    )
    trigger()
    if (!navPending && !done) probe()
  })
}

/**
 * The in-page probe for `SettleSource.probe`: a promise that resolves once no
 * DOM mutation has happened for `quietMs` (or after the cap), then after the
 * next painted frame.
 */
export function settleProbeExpression(quietMs: number): string {
  return `new Promise((resolve) => {
  const quiet = ${Math.max(0, Math.round(quietMs))}, cap = ${PROBE_CAP_MS};
  const start = performance.now();
  let last = start;
  const mo = new MutationObserver(() => { last = performance.now(); });
  mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const painted = () => {
    let fired = false;
    const go = () => { if (!fired) { fired = true; resolve(true); } };
    requestAnimationFrame(() => requestAnimationFrame(go));
    setTimeout(go, ${PAINT_FALLBACK_MS});
  };
  const tick = () => {
    const t = performance.now();
    if (t - last >= quiet || t - start >= cap) { mo.disconnect(); painted(); }
    else setTimeout(tick, Math.min(25, quiet));
  };
  setTimeout(tick, Math.min(25, quiet));
})`
}

// ── kleron_preview_wait_for ──────────────────────────────────────────────────

export interface WaitCondition {
  /** CSS selector that must match a visible element. */
  selector?: string
  /** Text that must be visible on the page (or inside `selector`'s match). */
  text?: string
  /** Wait for the selector / text to disappear instead. */
  gone?: boolean
}

/** What the wait condition's page check reports. */
export type WaitCheck = { met: boolean } | { invalid: string }

/**
 * Page-side check for a wait condition. `selector` alone → a visible match;
 * `text` alone → visible page text contains it; both → a visible match whose
 * text contains it. `gone` inverts the result. An invalid selector reports
 * `invalid` so the wait fails fast instead of timing out.
 */
export function waitConditionExpression(c: WaitCondition): string {
  return `(() => {
  const sel = ${JSON.stringify(c.selector ?? null)}, text = ${JSON.stringify(c.text ?? null)};
  const visible = (el) => typeof el.checkVisibility === 'function'
    ? el.checkVisibility()
    : !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  let els;
  if (sel !== null) {
    try { els = Array.from(document.querySelectorAll(sel)); }
    catch (e) { /* surfaced: invalid selector is reported to the caller */ return { invalid: String((e && e.message) || e) }; }
  } else {
    els = document.body ? [document.body] : [];
  }
  const hit = els.some((el) => visible(el) && (text === null || (el.innerText || el.textContent || '').includes(text)));
  return { met: ${c.gone ? '!hit' : 'hit'} };
})()`
}

export interface WaitUntilResult<T> {
  met: boolean
  waitedMs: number
  /** The last value `check` returned, for a timeout message that says what was missing. */
  last: T | null
}

/** Thrown by a `waitUntil` check to end the wait immediately (e.g. an invalid selector). */
export class FatalWaitError extends Error {}

/**
 * Poll `check` every `intervalMs` until it reports done or `timeoutMs` passes.
 * A check that throws counts as not done (the page may be mid-navigation),
 * except a `FatalWaitError`, which rejects the wait.
 */
export async function waitUntil<T>(
  check: () => Promise<{ done: boolean; value: T }>,
  opts: { timeoutMs: number; intervalMs: number },
  now: () => number = Date.now
): Promise<WaitUntilResult<T>> {
  const startedAt = now()
  let last: T | null = null
  for (;;) {
    try {
      const res = await check()
      last = res.value
      if (res.done) return { met: true, waitedMs: now() - startedAt, last }
    } catch (e) {
      if (e instanceof FatalWaitError) throw e
    }
    const remaining = opts.timeoutMs - (now() - startedAt)
    if (remaining <= 0) return { met: false, waitedMs: now() - startedAt, last }
    await new Promise((resolve) => setTimeout(resolve, Math.min(opts.intervalMs, remaining)))
  }
}
