/** Default local Ollama daemon URL when `ollama.baseUrl` is blank. */
export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434'

/** Configured Ollama daemon URL, falling back to `DEFAULT_OLLAMA_BASE_URL` when unset. */
export function ollamaBaseUrl(setting: unknown): string {
  return typeof setting === 'string' && setting ? setting : DEFAULT_OLLAMA_BASE_URL
}

/** Whether the Ollama at this address runs on this computer. 0.0.0.0 is what OLLAMA_HOST is often set to. */
export function isLoopbackUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return ['localhost', '::1', '0.0.0.0'].includes(host) || /^127\.\d+\.\d+\.\d+$/.test(host)
  } catch {
    return false
  }
}

// The stored value meaning 'send nothing, let Ollama decide'.
export const OLLAMA_KEEP_ALIVE_DEFAULT = 'default'

export const OLLAMA_KEEP_ALIVE_PRESETS: readonly { label: string; value: string }[] = [
  { value: 'default', label: 'Ollama default (5 minutes)' },
  { value: '0', label: 'Unload after each reply' },
  { value: '5m', label: '5 minutes' },
  { value: '15m', label: '15 minutes' },
  { value: '30m', label: '30 minutes' },
  { value: '1h', label: '1 hour' },
  { value: '-1', label: 'Keep loaded' }
]

/**
 * `keep_alive` for `ollama.keepAlive`, or undefined to send nothing. Ollama 0.40 takes a Go
 * duration ('30m') or a number of seconds; a unit-less numeric string ('-1') or other text gets a
 * 400 and fails the request, so numbers go as numbers and unrecognised text is dropped.
 */
export function ollamaKeepAliveValue(setting: unknown): string | number | undefined {
  if (typeof setting === 'number') {
    return Number.isFinite(setting) ? setting : undefined
  }
  if (typeof setting !== 'string') {
    return undefined
  }
  const trimmed = setting.trim()
  if (trimmed === '' || trimmed === OLLAMA_KEEP_ALIVE_DEFAULT) {
    return undefined
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed)
  }
  if (/^-?(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/.test(trimmed)) {
    return trimmed
  }
  return undefined
}
