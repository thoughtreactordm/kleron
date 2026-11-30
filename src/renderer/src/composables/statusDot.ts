/**
 * The one run-time status vocabulary for settings inventories (spec-settings-inventories IN3).
 * Only for live status (a server running, a model loading), never for configuration state.
 */
export const STATUS_DOT_STATES = ['ok', 'busy', 'idle', 'attention', 'failed', 'off'] as const
export type StatusDotState = (typeof STATUS_DOT_STATES)[number]

/** Colour and shape per state. Busy pulses only when the user allows motion. */
export const STATUS_DOT_CLASS: Record<StatusDotState, string> = {
  ok: 'bg-success',
  busy: 'bg-info motion-safe:animate-pulse',
  idle: 'bg-inverted/40',
  attention: 'ring-2 ring-inset ring-warning',
  failed: 'bg-error',
  off: 'ring-2 ring-inset ring-inverted/30'
}

/** The word shown in the tooltip and read as the aria-label. */
export const STATUS_DOT_LABEL: Record<StatusDotState, string> = {
  ok: 'Running',
  busy: 'Working',
  idle: 'Idle',
  attention: 'Needs attention',
  failed: 'Failed',
  off: 'Off'
}
