import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'

export interface CommitRef {
  fullHash: string
  message: string
  date: string
}

/** Build a pinnable context card for a commit. */
export function buildCommitContextCard(commit: CommitRef, panelId: string): ContextCard {
  const short = commit.fullHash.slice(0, 7)
  return {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${short} — ${commit.message}`,
    summary: `Commit ${commit.fullHash}`,
    content: `${short} ${commit.message}`,
    source: {
      panelId,
      metadata: { commitHash: commit.fullHash, commitMessage: commit.message, date: commit.date }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

/** Load a commit onto a drag so it can be dropped into chat as a context card. */
export function setCommitDragData(event: DragEvent, commit: CommitRef, panelId: string): void {
  if (!event.dataTransfer) return
  const card = buildCommitContextCard(commit, panelId)
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', `${commit.fullHash.slice(0, 7)} ${commit.message}`)
  event.dataTransfer.effectAllowed = 'copy'
}
