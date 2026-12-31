/**
 * Types for in-app Ollama model management. There is no in-app catalog: Ollama has no official
 * search API and community alternatives proved unreliable, so users paste a model name or tag.
 * Install, update, delete and list talk to the local Ollama daemon directly.
 */

/**
 * Pull progress for a single model. Mirrors the Whisper InstallProgress shape:
 * `fraction` is in [0, 1] when a byte total is known, or -1 during the
 * manifest/verify phases where Ollama reports no total.
 */
export interface OllamaPullProgress {
  model: string
  status: string
  received: number
  total: number
  fraction: number
}

/** Error payload shape shared with the existing ollama IPC handlers. */
export interface OllamaError {
  type: string
  message: string
  model?: string
}

export type OllamaPullResult = { ok: true; aborted?: boolean } | { ok: false; error: OllamaError }

export type OllamaDeleteResult = { ok: true } | { ok: false; error: OllamaError }

export interface OllamaStatus {
  /** `ollama` binary resolvable on PATH; always true for a remote server. */
  installed: boolean
  /** The configured address is another machine, so there is nothing to install or start here. */
  remote?: boolean
  /** Daemon responded on the configured base URL. */
  running: boolean
  /** Version string from `ollama --version`, when detectable. */
  version?: string
  /** Local models are switched off (`ollama.enabled`), so nothing was probed. */
  disabled?: boolean
}

export interface OllamaInstallCommand {
  /** Shell command to run in a terminal, or null when there's no clean CLI path. */
  command: string | null
  /** Whether the renderer should drop `command` into a terminal tab. */
  opensTerminal: boolean
  /** Human note shown alongside the action (e.g. Homebrew vs .dmg). */
  note?: string
}
