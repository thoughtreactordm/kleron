// familiar/upkeep/templates/staleBranches.ts — the stale-branches upkeep
// template (WS31-20, `collect`): local and remote branches merged into the
// default branch, or with no commits in `staleDays`. It skips the default
// branch, the checked-out branch and `wt/*` branches a run or chat holds. It
// only reports; it never deletes anything. Electron-free.

import { createGit } from '../../../git/gitService'
import type { UpkeepFinding } from '../../../../shared/familiar/types'
import { defaultBranch } from '../../worktree'
import type { UpkeepTemplate } from '../types'

export const STALE_BRANCHES_ID = 'stale-branches'

const DAY = 24 * 60 * 60_000

export interface StaleBranchesDeps {
  /** Local `wt/*` branch names (`wt/familiar-x`) a live run or chat is bound to. */
  heldBranches(projectRoot: string): Set<string>
}

/** One branch ref, as `for-each-ref` lists it. */
export interface BranchRef {
  /** `refs/heads/feat/x` or `refs/remotes/origin/feat/x`. */
  ref: string
  /** `feat/x` or `origin/feat/x`. */
  short: string
  /** Last commit time, ms. */
  committedAt: number
  subject: string
  /** Set for `origin/HEAD`. */
  symref: string
}

export interface StaleSelection {
  defaultName: string
  current: string
  held: Set<string>
  merged: Set<string>
  staleDays: number
  now: number
}

/** The branches to report, and why. Pure, so the rules test without a repo. */
export function selectStale(
  refs: BranchRef[],
  sel: StaleSelection
): { ref: BranchRef; reason: 'merged' | 'inactive' }[] {
  const out: { ref: BranchRef; reason: 'merged' | 'inactive' }[] = []
  for (const r of refs) {
    if (r.symref) continue
    const local = r.ref.startsWith('refs/heads/')
    // A remote branch's name without its remote: `origin/feat/x` → `feat/x`.
    const name = local ? r.short : r.short.slice(r.short.indexOf('/') + 1)
    if (name === sel.defaultName || name === 'HEAD') continue
    if (local && (name === sel.current || sel.held.has(name))) continue
    if (sel.merged.has(r.ref)) out.push({ ref: r, reason: 'merged' })
    else if (sel.now - r.committedAt > sel.staleDays * DAY) out.push({ ref: r, reason: 'inactive' })
  }
  return out
}

const FIELDS = [
  '%(refname)',
  '%(refname:short)',
  '%(committerdate:unix)',
  '%(symref)',
  '%(contents:subject)'
]

function parseRefs(out: string): BranchRef[] {
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, short, unix, symref, subject] = line.split('\0')
      return {
        ref,
        short,
        committedAt: Number(unix) * 1000,
        symref: symref ?? '',
        subject: subject ?? ''
      }
    })
}

function finding(
  r: BranchRef,
  reason: 'merged' | 'inactive',
  defaultName: string,
  now: number
): UpkeepFinding {
  const remote = r.ref.startsWith('refs/remotes/')
  const days = Math.floor((now - r.committedAt) / DAY)
  const why =
    reason === 'merged'
      ? `merged into ${defaultName}`
      : `no commits in ${days} day${days === 1 ? '' : 's'}`
  return {
    key: `branch:${r.ref}`,
    // An unmerged branch nobody touches may hold work worth saving; a merged one is just clutter.
    severity: reason === 'merged' ? 'info' : 'warn',
    title: `Stale ${remote ? 'remote ' : ''}branch ${r.short} (${why})`,
    body: [
      `- Ref: ${r.ref}`,
      `- Last commit: ${new Date(r.committedAt).toISOString().slice(0, 10)}, ${days} day(s) ago`,
      `- Last commit subject: ${r.subject}`,
      `- Why: ${why}`,
      reason === 'merged'
        ? `- To clean up: ${remote ? `git push ${r.short.split('/')[0]} --delete ${r.short.slice(r.short.indexOf('/') + 1)}` : `git branch -d ${r.short}`}`
        : '- Check for unmerged work before deleting it.'
    ].join('\n')
  }
}

export function staleBranchesTemplate(deps: StaleBranchesDeps): UpkeepTemplate {
  return {
    id: STALE_BRANCHES_ID,
    title: 'Stale branches',
    // A repo can have hundreds: one card lists them all.
    grouped: true,
    description:
      'Reports local and remote branches merged into the default branch, or with no recent ' +
      'commits. Never deletes anything.',
    defaultCadence: { weekdays: [1], times: ['09:00'] },
    options: [
      {
        key: 'staleDays',
        label: 'Days without commits',
        description: 'An unmerged branch with no commits for this long is reported.',
        default: 30,
        min: 1,
        max: 3650
      }
    ],
    async collect(ctx) {
      const root = ctx.projectRoot
      const git = createGit(root)
      const def = await defaultBranch(root)
      if (!def) {
        ctx.note(
          'No default branch (origin/HEAD, main or master) was found, so nothing was checked.'
        )
        return []
      }
      const format = FIELDS.join('%00')
      const [listed, mergedOut, current] = await Promise.all([
        git.raw(['for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes']),
        git.raw([
          'for-each-ref',
          '--merged',
          def.ref,
          '--format=%(refname)',
          'refs/heads',
          'refs/remotes'
        ]),
        git.raw(['branch', '--show-current']).catch(() => '') // detached or unreadable: no current branch to protect
      ])
      const picked = selectStale(parseRefs(listed), {
        defaultName: def.name,
        current: current.trim(),
        held: deps.heldBranches(root),
        merged: new Set(mergedOut.split('\n').filter(Boolean)),
        staleDays: ctx.options.staleDays,
        now: ctx.now
      })
      return picked.map(({ ref, reason }) => finding(ref, reason, def.name, ctx.now))
    }
  }
}
