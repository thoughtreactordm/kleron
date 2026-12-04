// familiar/squad/squadReviews.ts — the SquadHost's PR polling (spec-familiar-squad
// R27): each in-review job's pull request is checked for your merge, at most
// every `PR_POLL_MS`, beside the pump rather than in it. Electron-free.

import type { JobPrState } from '../../../shared/familiar/squad'
import type { HostCore } from './squadHostTypes'

/** How often each in-review job's PR is checked for your merge. */
export const PR_POLL_MS = 60_000

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g

/** The last pull request link in `text`. */
export function findPrUrl(text: string): string | null {
  const all = text.match(PR_URL)
  return all ? all[all.length - 1] : null
}

type ReadPr = NonNullable<HostCore['deps']['prState']>

export class SquadReviews {
  /** When each in-review job's PR was last checked. */
  private readonly checked = new Map<string, number>()
  private reviewing: Promise<void> | null = null

  constructor(private readonly core: HostCore) {}

  /**
   * Check the in-review jobs' PRs, each at most every {@link PR_POLL_MS} (R27).
   * A merge ends the job done; a PR closed unmerged ends it too, and leaves its
   * card for you. Quiet when GitHub can't be read: the next pass asks again.
   */
  poll(): Promise<void> {
    const read = this.core.deps.prState
    if (!read) return Promise.resolve()
    if (this.reviewing) return this.reviewing
    // Cleared in `.finally`, which always runs after the assignment: a pass with
    // nothing due finishes synchronously.
    this.reviewing = this.check(read).finally(() => {
      this.reviewing = null
    })
    return this.reviewing
  }

  private async check(read: ReadPr): Promise<void> {
    const { store } = this.core.deps
    for (const job of store.listJobs(['in-review'])) {
      const last = this.checked.get(job.id)
      if (last !== undefined && this.core.now() - last < PR_POLL_MS) continue
      this.checked.set(job.id, this.core.now())
      let state: JobPrState | null
      try {
        state = await read(job)
      } catch (err) {
        console.warn(`[squad] could not read the PR of job ${job.id}:`, err)
        continue
      }
      // It may have moved on while gh answered.
      const now = store.getJob(job.id)
      if (!state || now?.state !== 'in-review') continue
      if (state === 'open') {
        if (now.prState !== 'open') this.core.update(job.id, { prState: 'open' })
        continue
      }
      this.checked.delete(job.id)
      this.core.update(job.id, {
        state: 'done',
        prState: state,
        waitReason: state === 'closed' ? 'Its pull request was closed without merging' : null
      })
    }
  }
}
