// ---------------------------------------------------------------------------
// Agent CLI memory containment — shared types, presets, and formatters
// ---------------------------------------------------------------------------
// Used by settings schema (`agents.memoryLimit`), the Linux systemd scope
// wrapper in main (`src/main/platform/agentContainment.ts`), and renderer UX
// (`SettingsProviders.vue`, `streamIngest.ts`).
// ---------------------------------------------------------------------------

export const AGENT_MEMORY_LIMIT_VALUES = [
  'auto',
  '2G',
  '4G',
  '8G',
  '12G',
  '16G',
  '24G',
  '32G',
  '48G',
  'off'
] as const

export type AgentMemoryLimit = (typeof AGENT_MEMORY_LIMIT_VALUES)[number]

export interface AgentMemoryLimitOption {
  label: string
  value: AgentMemoryLimit
}

export const AGENT_MEMORY_LIMIT_OPTIONS: readonly AgentMemoryLimitOption[] = [
  { label: 'Auto (25% of RAM)', value: 'auto' },
  { label: '2 GiB', value: '2G' },
  { label: '4 GiB', value: '4G' },
  { label: '8 GiB', value: '8G' },
  { label: '12 GiB', value: '12G' },
  { label: '16 GiB', value: '16G' },
  { label: '24 GiB', value: '24G' },
  { label: '32 GiB', value: '32G' },
  { label: '48 GiB', value: '48G' },
  { label: 'Off (unlimited)', value: 'off' }
]

const KIB = 1024
const MIB = 1024 * KIB
const GIB = 1024 * MIB

/** Auto mode allocates 25% of host RAM, rounded to 512 MiB, within [floor, 32 GiB]. */
const AUTO_FRACTION = 0.25
const AUTO_STEP_BYTES = 512 * MIB
const AUTO_MIN_BYTES = 2 * GIB
const AUTO_MAX_BYTES = 32 * GIB
const ABSOLUTE_MIN_BYTES = 256 * MIB

const SIZE_PATTERN = /^(\d+(?:\.\d+)?)\s*([KMG])(?:i?B)?$/i

function parseMemorySize(raw: string): number | null {
  const match = SIZE_PATTERN.exec(raw.trim())
  if (!match) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unit = match[2].toUpperCase()
  const multiplier = unit === 'G' ? GIB : unit === 'M' ? MIB : KIB
  return Math.round(amount * multiplier)
}

function autoMemoryLimitBytes(totalMemBytes: number): number {
  if (!Number.isFinite(totalMemBytes) || totalMemBytes <= 0) return AUTO_MIN_BYTES
  const quarter = totalMemBytes * AUTO_FRACTION
  const rounded = Math.round(quarter / AUTO_STEP_BYTES) * AUTO_STEP_BYTES
  // On small machines (< 4 GiB), never demand more than half of host RAM.
  const halfStep = Math.floor((totalMemBytes * 0.5) / AUTO_STEP_BYTES) * AUTO_STEP_BYTES
  const floor = Math.min(AUTO_MIN_BYTES, Math.max(ABSOLUTE_MIN_BYTES, halfStep))
  return Math.min(AUTO_MAX_BYTES, Math.max(floor, rounded))
}

/**
 * Resolve `agents.memoryLimit` against total host RAM (in bytes).
 * Returns `null` when containment is turned off (`'off'`). Unknown strings
 * fall back to `'auto'` so a bad settings edit never silently disables the cap.
 */
export function resolveMemoryLimitBytes(
  setting: AgentMemoryLimit | string,
  totalMemBytes: number
): number | null {
  const normalized = typeof setting === 'string' ? setting.trim().toLowerCase() : 'auto'
  if (normalized === 'off') return null
  if (normalized === '' || normalized === 'auto') return autoMemoryLimitBytes(totalMemBytes)
  const parsed = parseMemorySize(normalized)
  return parsed !== null ? parsed : autoMemoryLimitBytes(totalMemBytes)
}

/** Format a byte cap or peak reading for user-facing error messages (e.g. `15 GiB`, `512 MiB`). */
export function formatMemoryLimit(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes >= GIB) {
    const gib = bytes / GIB
    const clean = Number.isInteger(gib) ? String(gib) : Number(gib.toFixed(1)).toString()
    return `${clean} GiB`
  }
  if (bytes >= MIB) {
    const mib = bytes / MIB
    const clean = Number.isInteger(mib) ? String(mib) : Number(mib.toFixed(1)).toString()
    return `${clean} MiB`
  }
  return `${Math.round(bytes / KIB)} KiB`
}

/**
 * Actionable error text shown in chat and delegate results when a contained
 * agent scope is terminated by the kernel cgroup OOM killer (`Result=oom-kill`).
 */
export function formatAgentOomMessage(
  agentLabel: string,
  memoryLimitBytes: number,
  memoryPeakBytes?: number
): string {
  const who = agentLabel.trim() || 'The agent'
  const cap = formatMemoryLimit(memoryLimitBytes)
  const peak =
    memoryPeakBytes && memoryPeakBytes > 0
      ? ` (peaked around ${formatMemoryLimit(memoryPeakBytes)})`
      : ''
  return (
    `${who} was stopped because it exceeded Kleron's ${cap} agent memory limit${peak}. ` +
    'Kleron and your other chats kept running. Raise the limit in Settings → Providers → Agent Memory Limit if this task needs more RAM.'
  )
}
