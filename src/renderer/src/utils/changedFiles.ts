import type { ChatMessage } from '@renderer/types'
import { toolCategory } from './toolPartUi'

const slashed = (path: string): string => path.replace(/\\/g, '/')

/**
 * The files `replies` changed, relative to the folder they ran in. A diff card knows what commands
 * changed too; the edit calls cover a turn without one.
 */
export function changedFiles(replies: readonly ChatMessage[], cwd?: string): string[] {
  const files = new Set<string>()
  for (const { parts = [] } of replies) {
    const failed = new Set(
      parts.flatMap((p) => (p.type === 'tool-result' && p.isError && p.callId ? [p.callId] : []))
    )
    const root = parts.find((p) => p.type === 'diff-card')?.cwd ?? cwd
    const prefix = root && `${slashed(root).replace(/\/$/, '')}/`
    for (const part of parts) {
      if (part.type === 'diff-card') {
        for (const { filePath } of part.files) files.add(slashed(filePath))
      } else if (
        part.type === 'tool-use' &&
        part.filePath &&
        toolCategory(part.toolName) === 'write' &&
        !(part.callId && failed.has(part.callId))
      ) {
        const path = slashed(part.filePath)
        files.add(prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path)
      }
    }
  }
  return [...files]
}

const MAX_NAMED = 20

export function nameFiles(files: readonly string[]): string {
  const rest = files.length - MAX_NAMED
  const named = rest > 0 ? [...files.slice(0, MAX_NAMED), `${rest} more`] : [...files]
  const last = named.pop() ?? ''
  return named.length ? `${named.join(', ')} and ${last}` : last
}
