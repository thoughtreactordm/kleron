/**
 * Whether agent CLIs and bundled speech engines are usable. The main process probes at startup;
 * the renderer disables, never hides, unavailable options and shows an install hint. Shared across
 * main, preload and renderer.
 */

export type CapabilityId =
  | 'cli.claude'
  | 'cli.cursor'
  | 'cli.codex'
  | 'cli.kiro'
  | 'cli.muse'
  | 'speech.piper'
  | 'speech.whisper'

export interface CapabilityResult {
  id: CapabilityId
  available: boolean
  /** Resolved path or failure reason — diagnostics only, not shown in the picker. */
  detail?: string
  /** Version reported by the probe, when the capability parses one. */
  version?: string
  /**
   * Remedy for this specific result, overriding `CAPABILITY_META[id].hint` —
   * e.g. "installed but too old" needs an update, not an install. Read it via
   * {@link capabilityHint}.
   */
  hint?: string
  /** Epoch ms of the probe that produced this result. */
  checkedAt: number
}

export type CapabilityMap = Record<CapabilityId, CapabilityResult>

/**
 * `AgentConfig.brand` → the capability that gates it. `ollama` is intentionally
 * absent: it is already gated by `chatStore.ollamaModels.length`.
 */
export const BRAND_CAPABILITY: Record<
  'claude' | 'cursor' | 'openai' | 'kiro' | 'muse',
  CapabilityId
> = {
  claude: 'cli.claude',
  cursor: 'cli.cursor',
  openai: 'cli.codex',
  kiro: 'cli.kiro',
  muse: 'cli.muse'
}

/** Human-facing label + install hint shown in the disabled-state tooltip. */
export const CAPABILITY_META: Record<CapabilityId, { label: string; hint: string }> = {
  'cli.claude': { label: 'Claude Code', hint: 'Requires the `claude` CLI on your PATH.' },
  'cli.cursor': { label: 'Cursor', hint: 'Requires the Cursor `agent` CLI on your PATH.' },
  'cli.codex': { label: 'Codex', hint: 'Requires the `codex` CLI on your PATH.' },
  'cli.kiro': {
    label: 'Kiro',
    hint: 'Requires the `kiro-cli` CLI on your PATH, signed in with `kiro-cli login`.'
  },
  'cli.muse': {
    label: 'Muse',
    hint: "Requires the `muse` CLI (Windows install: `irm https://dev.meta.ai/install.ps1 | iex`), signed in with `muse login`. Kleron also checks Muse's default install folder when PATH misses it."
  },
  'speech.piper': { label: 'Piper TTS', hint: 'Bundled Piper binary not found.' },
  'speech.whisper': { label: 'Whisper STT', hint: 'Bundled whisper-cli binary not found.' }
}

/** The remedy to show for `id`: the probe's own hint when it set one, else the static install hint. */
export function capabilityHint(id: CapabilityId, result?: CapabilityResult): string {
  return result?.hint ?? CAPABILITY_META[id].hint
}

/**
 * Oldest `kiro-cli` that speaks ACP V3 the way Kleron expects, and the only version probed (KAS
 * 0.66.22).
 */
export const KIRO_MIN_VERSION = '2.27.0'
