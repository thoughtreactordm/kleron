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
 * The `keep_alive` value to send for an `ollama.keepAlive` setting, or undefined
 * to send nothing. Ollama (0.40) takes a Go duration string ('30m') or a number
 * of seconds, and answers 400 to a unit-less numeric string ('-1', '600') or
 * any other text, which fails the whole request. So bare numbers go out as
 * numbers and anything unrecognised is dropped.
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
