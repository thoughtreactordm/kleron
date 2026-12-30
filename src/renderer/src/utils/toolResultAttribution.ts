import { formatElapsedTimer } from '@shared/chat/liveActivity'
import type { ChatMessagePart } from '@shared/chat'

export type ToolResultPartLike = Pick<
  Extract<ChatMessagePart, { type: 'tool-result' }>,
  'content' | 'isError' | 'exitCode' | 'truncated'
> & { taskId?: string; sourceSummary?: string; durationMs?: number }

/** Agents announce a background task at the top; further down it is only a command's output. */
function announcement(content: string): string {
  const lines: string[] = []
  for (let at = 0; lines.length < 3 && at < content.length;) {
    const newline = content.indexOf('\n', at)
    const end = newline === -1 ? content.length : newline
    const line = content.slice(at, end)
    if (line.trim()) lines.push(line)
    at = end + 1
  }
  return lines.join('\n')
}

export function extractBackgroundTaskId(content: string | undefined): string | null {
  if (!content) return null
  const text = announcement(content)
  const m1 = /background task with task id:\s*(task-[\w-]+)/i.exec(text)
  if (m1) return m1[1]
  const m2 = /\btask[_\s-]?id[:=\s]+(task-[\w-]+)/i.exec(text)
  if (m2) return m2[1]
  const m3 = /\bbackground\b[\s\S]{0,80}\b(task-[\w-]+)/i.exec(text)
  if (m3) return m3[1]
  return null
}

export function isBackgroundPendingResult(
  part: Pick<ToolResultPartLike, 'content' | 'isError'> | undefined
): boolean {
  if (!part || part.isError || !part.content) return false
  if (
    /running (?:as a |in the )?background task|background task with task id:/i.test(
      announcement(part.content)
    ) &&
    !/exited with code|exit code \d+|task completed|finished with/i.test(part.content)
  ) {
    return true
  }
  return false
}

export function extractExitCode(
  part: Pick<ToolResultPartLike, 'content' | 'exitCode'> | undefined
): number | undefined {
  if (typeof part?.exitCode === 'number') return part.exitCode
  const content = part?.content ?? ''
  const m1 = /(?:command )?exited with code:?\s*(\d+)/i.exec(content)
  if (m1) return Number(m1[1])
  const m2 = /^Exit code:?\s*(\d+)\s*$/im.exec(content)
  if (m2) return Number(m2[1])
  return undefined
}

export function formatToolResultHeader(
  part: ToolResultPartLike,
  fallbackOrigin?: { summary?: string; taskId?: string; durationMs?: number }
): string {
  const summary = (part.sourceSummary ?? fallbackOrigin?.summary)?.trim()
  const taskId =
    part.taskId ?? fallbackOrigin?.taskId ?? extractBackgroundTaskId(part.content) ?? undefined
  const exitCode = extractExitCode(part)
  const durationMs = part.durationMs ?? fallbackOrigin?.durationMs

  const segments: string[] = []
  segments.push(summary || (part.isError ? 'Error' : 'Result'))
  if (taskId) segments.push(taskId)
  if (exitCode !== undefined) {
    segments.push(`exit ${exitCode}`)
  } else if (summary && part.isError) {
    segments.push('Failed')
  } else if (summary && !part.isError && taskId) {
    segments.push('Done')
  }
  if (typeof durationMs === 'number' && durationMs >= 0) {
    segments.push(formatElapsedTimer(durationMs))
  }

  return segments.join(' · ')
}

export function extractFailureTail(
  content: string | undefined,
  maxLines: number = 8
): string | null {
  if (!content) return null
  const allLines = content.split(/\r?\n/)
  const lines: string[] = []
  for (let i = allLines.length - 1; i >= 0; i--) {
    if (allLines[i].trim() !== '') lines.unshift(allLines[i])
    else if (lines.length > 0) break
  }
  if (lines.length <= maxLines) return null
  const tail = lines.slice(-maxLines)
  return tail.join('\n')
}

const PERMISSION_DENIAL_RE =
  /\b(?:the user doesn['’]t want to proceed|user (?:rejected|declined|denied)|denied by (?:the )?user|rejected at permission|tool use was rejected|action was declined)\b/i

/**
 * True when a tool-result represents a user/policy permission denial rather
 * than an applied execution failure (e.g. Claude "The user doesn't want to
 * proceed with this tool use").
 */
export function isPermissionDenialResult(
  part: Pick<ToolResultPartLike, 'content' | 'isError'> | undefined
): boolean {
  if (!part || !part.isError || !part.content) return false
  return PERMISSION_DENIAL_RE.test(part.content)
}
