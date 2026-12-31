import type { ContextCard } from '@shared/contextCards'

/**
 * A pinned `file` card that points at a path on disk rather than carrying its
 * contents: the agent reads the file itself. Explorer pins, Prose docs and the
 * composer's attach picker all pin this shape.
 */
export function pathContextCard(opts: {
  path: string
  label: string
  panelId: string
  kind?: 'file' | 'dir'
  /** Defaults to the path. */
  summary?: string
  /** Defaults to the path. */
  content?: string
  /** Optional extra metadata merged onto `source.metadata`. */
  metadata?: Record<string, unknown>
}): ContextCard {
  return {
    id: crypto.randomUUID(),
    type: 'file',
    title: opts.label,
    summary: opts.summary ?? opts.path,
    content: opts.content ?? opts.path,
    source: {
      panelId: opts.panelId,
      metadata: {
        ...opts.metadata,
        filePath: opts.path,
        type: opts.kind === 'dir' ? 'directory' : 'file'
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
}
