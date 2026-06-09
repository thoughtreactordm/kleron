/**
 * Types for in-app Ollama model management.
 *
 * Ollama has no official model-search API and community alternatives proved
 * unreliable, so there is no in-app catalog: users install by pasting a model
 * name/tag (from ollama.com), and manage/update/delete what's installed.
 * Install/update/delete/list all talk to the local Ollama daemon directly.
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

/** Result of probing the local machine for the Ollama binary + daemon. */
export interface OllamaStatus {
  /** `ollama` binary resolvable on PATH. */
  installed: boolean
  /** Daemon responded on the configured base URL. */
  running: boolean
  /** Version string from `ollama --version`, when detectable. */
  version?: string
}

/** Platform-appropriate way to install Ollama itself on a fresh machine. */
export interface OllamaInstallCommand {
  /** Shell command to run in a terminal, or null when there's no clean CLI path. */
  command: string | null
  /** Whether the renderer should drop `command` into a terminal tab. */
  opensTerminal: boolean
  /** Human note shown alongside the action (e.g. Homebrew vs .dmg). */
  note?: string
}
