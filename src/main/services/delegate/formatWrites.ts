// Formats a file a delegate wrote with the project's own Prettier, so its checks judge the work and
// not the line breaks. It holds back wherever formatting would touch text the delegate didn't write.

import { basename, dirname } from 'path'
import { promisify } from 'util'
import { formatWithProjectPrettier, usesPrettier } from '../../formatter/prettierProject'
import { execFile } from '../../platform/process'
import { isGitRepo } from '../../util/workspaceFiles'

const execFileAsync = promisify(execFile)

/** Above this a file isn't tagged with its earlier text, so it is never formatted either. */
const MAX_COMMITTED_BYTES = 1024 * 1024

export interface WrittenFile {
  path: string
  /** Its text before the job's first write; null when the file is new. */
  before: string | null
  /** Its text as the job left it. */
  after: string
}

const toLf = (text: string): string => text.replace(/\r\n/g, '\n')
const isCrlf = (text: string): boolean => /\r\n/.test(text) && !/(^|[^\r])\n/.test(text)

async function format(path: string, source: string): Promise<string | undefined> {
  const result = await formatWithProjectPrettier(source, path)
  return 'ok' in result && result.ok ? result.code : undefined
}

/**
 * The file's formatted text, with the line endings it has now. Undefined when it must stay as it
 * is: Prettier isn't the project's formatter or can't read the file, or the file wasn't formatted
 * before the job.
 */
export async function formatWritten(file: WrittenFile): Promise<string | undefined> {
  const { path, before, after } = file
  if (!usesPrettier(path)) return undefined
  if (before !== null) {
    const formatted = await format(path, before)
    if (formatted === undefined || toLf(formatted) !== toLf(before)) return undefined
  }
  const formatted = await format(path, after)
  if (formatted === undefined) return undefined
  return isCrlf(after) ? toLf(formatted).replace(/\n/g, '\r\n') : formatted
}

/**
 * Whether `text`, a file's content before a job, held changes that aren't committed. Outside a git
 * repository there is no telling, so the answer is no.
 */
export async function hasUncommittedChanges(path: string, text: string): Promise<boolean> {
  const cwd = dirname(path)
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['cat-file', 'blob', `HEAD:./${basename(path)}`],
      { cwd, encoding: 'utf8', maxBuffer: MAX_COMMITTED_BYTES }
    )
    return toLf(stdout) !== toLf(text)
  } catch {
    // not in HEAD (untracked, or no commit yet), or no repository at all
    return isGitRepo(cwd)
  }
}
