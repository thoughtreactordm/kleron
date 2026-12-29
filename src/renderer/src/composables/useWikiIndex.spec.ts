import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { WikiIndexEntry } from '@shared/wiki'

// Pins the renderer wiki-link mirror to the server's resolution: a title-form link like `[[Kleron
// Overview]]` normalizes to the filename key on both sides, via the shared `normalizeWikiKey`, so
// the two can't drift again.

const ENTRIES: WikiIndexEntry[] = [
  { name: 'kleron-overview', title: 'Kleron Overview', kind: 'wiki' },
  { name: 'project-management-layer', title: 'Project Management Layer', kind: 'wiki' },
  { name: 'guides/setup', title: 'Setup', kind: 'wiki' },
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

    expect(mirror.resolveSync('kleron-overview')).toBe('wiki')
    expect(mirror.resolveSync('guides/setup')).toBe('wiki')
    expect(mirror.resolveSync('setup')).toBe('wiki')
    expect(mirror.resolveSync('Wire up search')).toBe('card') // card title (tier 3)
    expect(mirror.resolveSync('Nonexistent Page')).toBe('broken')
  })
})
