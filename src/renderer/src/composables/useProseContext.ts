import { PROSE_MAX_DOC_BYTES, type ProseDocListing, type ProseRef } from '@shared/prose'
import type { ContextCard } from '@shared/contextCards'
import { errorMessage } from '@shared/errorStrategy'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { notifyError } from '@renderer/utils/notifyError'

/** A navigator doc or folder headed for the chat (WS27-9). Paths are absolute, `/`-separated. */
export interface ProseContextTarget {
  kind: 'file' | 'dir'
  path: string
  ref: ProseRef
  label: string
}

/**
 * Folder listings fetched on pointerdown, so a drag (which must set its payload
 * synchronously) can carry the doc list. Module-wide: every navigator tree shares it.
 */
const prefetched = new Map<string, ProseDocListing>()

function baseCard(target: ProseContextTarget, summary: string, content: string): ContextCard {
  return {
    id: crypto.randomUUID(),
    type: 'file',
    title: target.label,
    summary,
    content,
    source: {
      panelId: 'prose',
      metadata: { filePath: target.path, type: target.kind === 'dir' ? 'directory' : 'file' }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

function docCount(n: number): string {
  return `${n} markdown doc${n === 1 ? '' : 's'}`
}

function folderCard(target: ProseContextTarget, listing: ProseDocListing | undefined): ContextCard {
  if (!listing) {
    // Dragged before the listing arrived: the agent can still walk the folder.
    return baseCard(
      target,
      target.path,
      `Folder of markdown docs: ${target.path}\nList the .md files under it and read them.`
    )
  }
  const lines = [
    `Markdown docs in ${target.path} (${listing.total}). Read these files:`,
    ...listing.paths.map((p) => `- ${p}`)
  ]
  const unlisted = listing.total - listing.paths.length
  if (unlisted > 0) lines.push(`…and ${unlisted} more, not listed.`)
  if (listing.oversized > 0) {
    lines.push(`${docCount(listing.oversized)} over 1 MB left out.`)
  }
  return baseCard(target, docCount(listing.total), lines.join('\n'))
}

/** Toast when a folder card leaves docs out; silent when it lists them all. */
function reportTruncation(target: ProseContextTarget, listing: ProseDocListing | undefined): void {
  if (!listing) return
  const unlisted = listing.total - listing.paths.length
  if (unlisted <= 0 && listing.oversized === 0) return
  const parts: string[] = []
  if (unlisted > 0) parts.push(`Listed the first ${listing.paths.length} of ${listing.total} docs.`)
  if (listing.oversized > 0) {
    const mb = PROSE_MAX_DOC_BYTES / (1024 * 1024)
    parts.push(`Skipped ${docCount(listing.oversized)} over ${mb} MB.`)
  }
  useToast().add({
    title: `${target.label} added to chat context in part`,
    description: `${parts.join(' ')} Pin a smaller folder to attach the rest.`,
    color: 'warning',
    icon: 'i-lucide-alert-triangle'
  })
}

/**
 * Prose docs and folders as chat context cards (WS27-9). A doc is a plain file
 * card, like an Explorer drag; a folder is one file card listing its markdown
 * docs so the agent can read them.
 */
export function useProseContext(): {
  addToChat: (target: ProseContextTarget) => Promise<void>
  prefetch: (target: ProseContextTarget) => void
  dragCard: (target: ProseContextTarget) => ContextCard
  dragEnded: (target: ProseContextTarget, dropEffect: string) => void
} {
  const contextCards = useContextCardsStore()

  /** Attach to the focused chat from a menu. */
  async function addToChat(target: ProseContextTarget): Promise<void> {
    if (target.kind === 'file') {
      contextCards.add(baseCard(target, target.path, target.path))
      return
    }
    let listing: ProseDocListing
    try {
      listing = await window.api.proseListDocs(target.ref)
    } catch (err) {
      notifyError({
        title: `Couldn't add ${target.label} to chat context`,
        description: `${errorMessage(err)} Check the folder still exists, then try again.`,
        error: err,
        actions: [
          { label: 'Retry', icon: 'i-lucide-rotate-cw', onClick: () => void addToChat(target) }
        ]
      })
      return
    }
    contextCards.add(folderCard(target, listing))
    reportTruncation(target, listing)
  }

  function prefetch(target: ProseContextTarget): void {
    if (target.kind !== 'dir') return
    window.api
      .proseListDocs(target.ref)
      .then((listing) => prefetched.set(target.path, listing))
      // A drag that starts anyway falls back to a card naming the folder.
      .catch(() => prefetched.delete(target.path))
  }

  function dragCard(target: ProseContextTarget): ContextCard {
    if (target.kind === 'file') return baseCard(target, target.path, target.path)
    return folderCard(target, prefetched.get(target.path))
  }

  /** A folder dropped on the chat reports what its card left out. */
  function dragEnded(target: ProseContextTarget, dropEffect: string): void {
    if (target.kind !== 'dir') return
    if (dropEffect === 'copy') reportTruncation(target, prefetched.get(target.path))
    prefetched.delete(target.path)
  }

  return { addToChat, prefetch, dragCard, dragEnded }
}
