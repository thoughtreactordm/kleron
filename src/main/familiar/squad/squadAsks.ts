// familiar/squad/squadAsks.ts — what a job's hand-back names, read into what a
// click on it does (spec-familiar-squad §6.2, R14). A `post` ask's target
// becomes a `gh` command that Send runs with the draft. A `delete` ask's
// target becomes the branch, card, doc or file that Delete removes. The host
// does the running (`SquadHost.actOnAsk`); this file only reads. Electron-free.

import path from 'path'
import { SQUAD_DELETE_TARGETS } from '../../../shared/familiar/squad'

/** Where a post goes. `by-hand` is anything Kleron can't send itself: you copy the draft. */
export type PostTarget =
  | { kind: 'comment'; on: 'pr' | 'issue'; number: string; repo?: string }
  | { kind: 'new-issue'; repo?: string }
  | { kind: 'by-hand'; text: string }

export type DeleteTarget =
  | { kind: 'branch'; name: string }
  | { kind: 'card'; id: string }
  | { kind: 'doc'; name: string }
  | { kind: 'file'; path: string }

const GITHUB_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/(\d+)\b/i
const NUMBERED = /^(pr|pull|issue)\s*#?(\d+)$/i

/** Read a post ask's target. Never fails: what it can't place goes by hand. */
export function parsePostTarget(target: string): PostTarget {
  const text = target.trim()
  const url = GITHUB_URL.exec(text)
  if (url) {
    return { kind: 'comment', on: url[2] === 'pull' ? 'pr' : 'issue', number: url[3], repo: url[1] }
  }
  const numbered = NUMBERED.exec(text)
  if (numbered) {
    return {
      kind: 'comment',
      on: /^issue/i.test(numbered[1]) ? 'issue' : 'pr',
      number: numbered[2]
    }
  }
  if (/^#\d+$/.test(text)) return { kind: 'comment', on: 'issue', number: text.slice(1) }
  if (/^new issue$/i.test(text)) return { kind: 'new-issue' }
  return { kind: 'by-hand', text }
}

/** Read a delete ask's target, or why it can't be read. */
export function parseDeleteTarget(target: string): DeleteTarget | { error: string } {
  const m = /^(branch|card|doc|file)\s+(.+)$/i.exec(target.trim())
  const bad = { error: `Name what to delete as ${SQUAD_DELETE_TARGETS}` }
  if (!m) return bad
  const kind = m[1].toLowerCase()
  const ref = m[2].trim()
  if (kind === 'branch') {
    const name = ref.replace(/^refs\/heads\//, '').replace(/^origin\//, '')
    return /^[\w./-]+$/.test(name) && !name.startsWith('-') ? { kind, name } : bad
  }
  if (kind === 'card') return { kind, id: ref }
  if (kind === 'doc') return { kind, name: ref.replace(/\.md$/i, '') }
  if (!path.isAbsolute(ref)) return { error: `"file" takes an absolute path, not ${ref}.` }
  return { kind: 'file', path: path.resolve(ref) }
}

/** The `gh` command Send runs; the body goes on stdin. Null for a target sent by hand. */
export function postCommand(
  target: PostTarget,
  draft: string
): { argv: string[]; stdin: string } | null {
  const repo = (r?: string): string[] => (r ? ['--repo', r] : [])
  if (target.kind === 'comment') {
    return {
      argv: [target.on, 'comment', target.number, ...repo(target.repo), '--body-file', '-'],
      stdin: draft
    }
  }
  if (target.kind === 'new-issue') {
    const [first, ...rest] = draft.trim().split('\n')
    const title = first.replace(/^#+\s*/, '').trim()
    const body = rest.join('\n').trim()
    return {
      argv: ['issue', 'create', '--title', title, ...repo(target.repo), '--body-file', '-'],
      stdin: body || title
    }
  }
  return null
}
