/**
 * Runtime dependency capabilities.
 *
 * The app surfaces agent brands (Claude, Pi, Cursor, Codex) and bundled speech
 * engines (Piper, Whisper) in the UI. These are only usable when the underlying
 * CLI is on the user's PATH (agents) or the bundled binary extracted correctly
 * (speech). The main process probes for each at startup; the renderer uses the
 * result to disable — never hide — unavailable options with an install hint.
 *
 * Shared across main / preload / renderer.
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
 * Oldest `kiro-cli` that speaks ACP V3 the way Kleron expects — the only
 * version WS28-1 probed (KAS 0.66.22). See the `kiro-cli-acp-integration` spec,
 * locked decision 10.
 */
export const KIRO_MIN_VERSION = '2.27.0'
