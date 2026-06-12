import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { WikiIndexEntry } from '@shared/wiki'

// ---------------------------------------------------------------------------
// useWikiIndex — render-time styling resolver
// ---------------------------------------------------------------------------
// Regression coverage for the client⇄server resolver divergence: a title-form
// wikilink (`[[Kleron Overview]]`) resolves authoritatively on the server (which
// normalizes the target to the filename key `kleron-overview`) but the renderer
// mirror once did exact string lookups and rendered the same link broken/red.
// Both sides now share `normalizeWikiKey`; these tests pin the mirror to the
// server's precedence so they can't drift again.
// ---------------------------------------------------------------------------

const ENTRIES: WikiIndexEntry[] = [
  { name: 'kleron-overview', title: 'Kleron Overview', kind: 'wiki' },
  { name: 'project-management-layer', title: 'Project Management Layer', kind: 'wiki' },
  { name: '01HZ0WIRESEARCH00000000000-wire-search', title: 'Wire up search', kind: 'card' }
]

/** Install the minimal `window.api` surface the mirror reads (index + change subs). */
function installApi(entries: WikiIndexEntry[]): void {
  const g = globalThis as unknown as { window: { api: Record<string, unknown> } }
  g.window.api = {
    ...g.window.api,
    platform: 'linux',
    wikiGetIndex: vi.fn(async () => entries),
    onWikiChanged: vi.fn(() => () => {}),
    onKanbanChanged: vi.fn(() => () => {})
  }
}

describe('useWikiIndex.resolveSync', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    installApi(ENTRIES)
  })

  it('resolves a title-form wikilink to its wiki doc (regression: rendered broken/red)', async () => {
    const { useWikiIndex } = await import('@renderer/composables/useWikiIndex')
    const mirror = useWikiIndex()
    await mirror.refresh()

    // The exact links between the sample docs — must NOT be styled broken.
    expect(mirror.resolveSync('Kleron Overview')).toBe('wiki')
    expect(mirror.resolveSync('Project Management Layer')).toBe('wiki')
  })

  it('mirrors server precedence: filename, card title, and unknown→broken', async () => {
    const { useWikiIndex } = await import('@renderer/composables/useWikiIndex')
    const mirror = useWikiIndex()
    await mirror.refresh()

    expect(mirror.resolveSync('kleron-overview')).toBe('wiki') // filename form
    expect(mirror.resolveSync('Wire up search')).toBe('card') // card title (tier 3)
    expect(mirror.resolveSync('Nonexistent Page')).toBe('broken')
  })
})
