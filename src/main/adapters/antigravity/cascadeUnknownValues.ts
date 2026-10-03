/**
 * One rule for step types, statuses and interaction kinds Kleron has not
 * seen before (WS21-28). Antigravity adds values with releases, and each
 * used to be handled case by case after something broke (`QUEUED` counted
 * as settled; typed steps where `generic` was expected).
 *
 * The rule, after ACP's "tolerate the unknown" and avenor's
 * `unsupported_step_type` diagnostic:
 * - an unknown step TYPE never ends the turn. With a tool call on it, it
 *   renders through the ordinary tool-card path like any typed step; without
 *   one it is skipped;
 * - an unknown step STATUS is "not finished": it holds the batch the way
 *   RUNNING does, and the server's idle signal (WS21-29) or the pending
 *   budget ends the turn if it never settles;
 * - an unknown interaction KIND on a WAITING step is reported to the handler
 *   as `kind: null`, which the session declines and the turn ends with a
 *   message naming it (a neutral card with Stop is a renderer follow-up);
 * - every unknown value is logged ONCE per cascade as
 *   `antigravity:unknown-value` with its raw name, the step index and the
 *   server version, so a new release shows in diagnostics before it shows
 *   as a bug.
 *
 * The known sets below mirror the constants in `AntigravityCascadeProtocol.ts`
 * and the published schema (`CortexStepType`, `CortexStepStatus`); a value
 * the protocol maps must be here, and a value here need not be mapped.
 */

export const KNOWN_STEP_TYPES: ReadonlySet<string> = new Set([
  'CORTEX_STEP_TYPE_USER_INPUT',
  'CORTEX_STEP_TYPE_ERROR_MESSAGE',
  'CORTEX_STEP_TYPE_LIST_DIRECTORY',
  'CORTEX_STEP_TYPE_VIEW_FILE',
  'CORTEX_STEP_TYPE_FIND',
  'CORTEX_STEP_TYPE_CODE_ACTION',
  'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
  'CORTEX_STEP_TYPE_GENERIC',
  'CORTEX_STEP_TYPE_RUN_COMMAND',
  'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
  'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE',
  'CORTEX_STEP_TYPE_WAIT',
  'CORTEX_STEP_TYPE_FINISH',
  'CORTEX_STEP_TYPE_INVOKE_SUBAGENT',
  // Seen on the wire but intentionally unmapped (tool cards cover them via toolCall).
  // ASK_QUESTION: live 2026-10-02, the typed step behind the askQuestion interaction.
  'CORTEX_STEP_TYPE_ASK_QUESTION',
  'CORTEX_STEP_TYPE_GREP_SEARCH',
  'CORTEX_STEP_TYPE_SEARCH_WEB',
  'CORTEX_STEP_TYPE_READ_URL_CONTENT',
  'CORTEX_STEP_TYPE_BROWSER_SUBAGENT',
  'CORTEX_STEP_TYPE_MCP_TOOL',
  'CORTEX_STEP_TYPE_CHECKPOINT',
  'CORTEX_STEP_TYPE_NOTIFY_USER'
])

export const KNOWN_STEP_STATUSES: ReadonlySet<string> = new Set([
  'CORTEX_STEP_STATUS_UNSPECIFIED',
  'CORTEX_STEP_STATUS_QUEUED',
  'CORTEX_STEP_STATUS_PENDING',
  'CORTEX_STEP_STATUS_GENERATING',
  'CORTEX_STEP_STATUS_RUNNING',
  'CORTEX_STEP_STATUS_WAITING',
  'CORTEX_STEP_STATUS_DONE',
  'CORTEX_STEP_STATUS_ERROR',
  'CORTEX_STEP_STATUS_CANCELED',
  'CORTEX_STEP_STATUS_INVALID',
  'CORTEX_STEP_STATUS_CLEARED',
  'CORTEX_STEP_STATUS_INTERRUPTED'
])

export type UnknownValueKind = 'step-type' | 'step-status' | 'interaction-kind'

export interface UnknownValueEntry {
  kind: UnknownValueKind
  value: string
  cascadeId: string
  stepIndex: number | null
  serverVersion: string | null
}

/**
 * Remembers which (cascade, kind, value) triples were already reported so
 * each is logged once. One instance per protocol; cheap enough to keep for
 * the process lifetime, since the set only grows with genuinely new values.
 */
export class UnknownValueLog {
  private readonly seen = new Set<string>()

  constructor(
    private readonly sink: (entry: UnknownValueEntry) => void,
    private readonly serverVersion: () => string | null = () => null
  ) {}

  /** Report `value` if it is not in `known` and was not reported for this cascade yet. Returns true when it logged. */
  note(
    kind: UnknownValueKind,
    value: string | undefined | null,
    known: ReadonlySet<string> | null,
    ctx: { cascadeId: string; stepIndex?: number }
  ): boolean {
    if (!value) return false
    if (known && known.has(value)) return false
    const key = `${ctx.cascadeId}\u0000${kind}\u0000${value}`
    if (this.seen.has(key)) return false
    this.seen.add(key)
    this.sink({
      kind,
      value,
      cascadeId: ctx.cascadeId,
      stepIndex: ctx.stepIndex ?? null,
      serverVersion: this.serverVersion()
    })
    return true
  }
}
