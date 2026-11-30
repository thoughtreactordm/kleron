// familiar/tags.ts — the git side of the `release` event source
// (spec-familiar-p3 §4.4): fetch the remote's tags, list them, and read the
// commits a tag adds since the one before it. Each runs in the access's
// project with a timeout and no credential prompt. Electron-free.

import { execFile } from 'child_process'

const GIT_TIMEOUT_MS = 30_000

/** Most commits a tag's log reads; the agent runs `git log` itself for more. */
const LOG_MAX_COMMITS = 300

/** One tag in the project, with when git says it was made. */
export interface ProjectTag {
  name: string
  /** The tagger date for an annotated tag, the commit date for a lightweight one. */
  createdAt: number
}

/** The commits a tag adds, since the nearest earlier tag. */
export interface TagLog {
  /** The nearest tag reachable from the tag's parent; null for the first tag. */
  previous: string | null
  /** `abc1234 feat(x): subject`, oldest first. */
  commits: string[]
}

function git(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout)))
    )
  })
}

/**
 * The project's tags after `git fetch --tags`. A failed fetch (offline, no
 * remote) still lists the local tags; a failed list throws.
 */
export async function listProjectTags(projectRoot: string): Promise<ProjectTag[]> {
  // offline or no remote: the local tags still list below
  await git(['fetch', '--tags', '--quiet', '--no-recurse-submodules'], projectRoot).catch(() => '')
  const out = await git(
    ['for-each-ref', 'refs/tags', '--format=%(creatordate:unix)%09%(refname:strip=2)'],
    projectRoot
  )
  return out
    .split('\n')
    .filter((line) => line.includes('\t'))
    .map((line) => {
      const [unix, name] = line.split('\t')
      return { name, createdAt: Number(unix) * 1000 || 0 }
    })
}

/** The commits `tag` adds since the nearest earlier tag, merges left out. */
export async function readTagLog(projectRoot: string, tag: string): Promise<TagLog> {
  const ref = `refs/tags/${tag}`
  // the first tag has no earlier one to describe: previous is null
  const previous =
    (
      await git(['describe', '--tags', '--abbrev=0', `${ref}^`], projectRoot).catch(() => '')
    ).trim() || null
  const out = await git(
    [
      'log',
      '--no-merges',
      `--max-count=${LOG_MAX_COMMITS}`,
      '--format=%h %s',
      previous ? `refs/tags/${previous}..${ref}` : ref
    ],
    projectRoot
  )
  return { previous, commits: out.split('\n').filter(Boolean).reverse() }
}
