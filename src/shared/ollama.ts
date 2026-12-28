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
