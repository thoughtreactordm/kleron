import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { useWikiStore, PRIMARY_WIKI_INSTANCE_ID } from '../wiki'
import { PANEL_METADATA } from '@shared/panels'

// ---------------------------------------------------------------------------
// Integration tests: wiki multi-instance panels.
//
// What IS tested here (pure store logic, runs in Node):
//   • Panel metadata invariants (multiInstance: true)
//   • Instance lifecycle — ensure / get / remove
//   • Per-instance tab isolation
//   • Cross-instance doc dedup on open
//   • Backward-compatible sugar delegates to active instance
//   • Tab movement between instances
//   • Active-instance tracking through setActive
//   • clearAll resets all instances
//
// What is NOT tested here (requires DOM + Dockview):
//   • WikiPanel component receiving instanceId from Dockview params
//   • Dirty-navigation guard UI
//   • Drag-to-move UI interactions
// ---------------------------------------------------------------------------

describe('wiki multi-instance — panel metadata', () => {
  it('wiki panel supports multi-instance', () => {
    expect(PANEL_METADATA.wiki.multiInstance).toBe(true)
  })
})

describe('wiki multi-instance — instance lifecycle', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
  })

  it('ensureInstance creates a new instance on first call', () => {
    const inst = wiki.ensureInstance('wiki-2')
    expect(inst.id).toBe('wiki-2')
    expect(inst.tabs).toEqual([])
    expect(inst.activeTabId).toBeNull()
  })

  it('ensureInstance returns existing instance on repeat call', () => {
    wiki.ensureInstance('wiki-2')
    wiki.openTab({ path: '/a.md' }, 'wiki-2')
    const inst = wiki.ensureInstance('wiki-2')
    expect(inst.tabs).toHaveLength(1)
  })

  it('getInstance returns undefined for unknown id', () => {
    expect(wiki.getInstance('wiki-99')).toBeUndefined()
  })

  it('removeInstance cleans up and falls back to primary', () => {
    wiki.ensureInstance('wiki-2')
    wiki.setActiveInstance('wiki-2')
    expect(wiki.activeInstanceId).toBe('wiki-2')

    wiki.removeInstance('wiki-2')
    expect(wiki.getInstance('wiki-2')).toBeUndefined()
    expect(wiki.activeInstanceId).toBe(PRIMARY_WIKI_INSTANCE_ID)
  })

  it('removeInstance is a no-op for unknown id', () => {
    expect(() => wiki.removeInstance('wiki-99')).not.toThrow()
  })
})

describe('wiki multi-instance — per-instance tab isolation', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
  })

  it('openTab targets the specified instance (skipping cross-instance dedup for different paths)', () => {
    wiki.openTab({ path: '/a.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.openTab({ path: '/b.md' }, 'wiki-2')

    const primary = wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!
    const second = wiki.getInstance('wiki-2')!

    expect(primary.tabs).toHaveLength(1)
    expect(wiki.currentPath(primary.tabs[0])).toBe('/a.md')
    expect(second.tabs).toHaveLength(1)
    expect(wiki.currentPath(second.tabs[0])).toBe('/b.md')
  })

  it('closeTab only affects the owning instance', () => {
    const idA = wiki.openTab({ path: '/a.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.openTab({ path: '/b.md' }, 'wiki-2')

    wiki.closeTab(idA)

    expect(wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.tabs).toHaveLength(0)
    expect(wiki.getInstance('wiki-2')!.tabs).toHaveLength(1)
  })

  it('newDoc targets the specified instance', () => {
    wiki.newDoc(PRIMARY_WIKI_INSTANCE_ID)
    wiki.newDoc('wiki-2')
    wiki.newDoc('wiki-2')

    expect(wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.tabs).toHaveLength(1)
    expect(wiki.getInstance('wiki-2')!.tabs).toHaveLength(2)
  })
})

describe('wiki multi-instance — cross-instance doc dedup', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
  })

  it('opening a doc already open in another instance focuses it there', () => {
    wiki.openTab({ path: '/shared.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.setActiveInstance('wiki-2')

    const tabId = wiki.openTab({ path: '/shared.md' }, 'wiki-2')

    expect(wiki.activeInstanceId).toBe(PRIMARY_WIKI_INSTANCE_ID)
    expect(wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.activeTabId).toBe(tabId)
    expect(wiki.getInstance('wiki-2')!.tabs).toHaveLength(0)
  })

  it('findTabAcrossInstances locates a tab in any instance', () => {
    wiki.openTab({ path: '/find-me.md' }, 'wiki-2')
    const result = wiki.findTabAcrossInstances('/find-me.md')
    expect(result).not.toBeNull()
    expect(result!.instance.id).toBe('wiki-2')
    expect(wiki.currentPath(result!.tab)).toBe('/find-me.md')
  })

  it('findTabAcrossInstances returns null when doc is not open', () => {
    expect(wiki.findTabAcrossInstances('/nope.md')).toBeNull()
  })

  it('openInNewTab bypasses dedup and creates in target instance', () => {
    wiki.openTab({ path: '/shared.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.openInNewTab({ path: '/shared.md' }, 'wiki-2')

    expect(wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.tabs).toHaveLength(1)
    expect(wiki.getInstance('wiki-2')!.tabs).toHaveLength(1)
  })
})

describe('wiki multi-instance — backward-compatible sugar', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
  })

  it('sugar properties delegate to the active instance', () => {
    wiki.openTab({ path: '/a.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.openTab({ path: '/b.md' }, 'wiki-2')

    wiki.setActiveInstance(PRIMARY_WIKI_INSTANCE_ID)
    expect(wiki.tabs).toHaveLength(1)
    expect(wiki.currentPath(wiki.tabs[0])).toBe('/a.md')

    wiki.setActiveInstance('wiki-2')
    expect(wiki.tabs).toHaveLength(1)
    expect(wiki.currentPath(wiki.tabs[0])).toBe('/b.md')
  })

  it('activeTabId is null when instance has no tabs', () => {
    wiki.setActiveInstance('wiki-2')
    expect(wiki.activeTabId).toBeNull()
    expect(wiki.activeTab).toBeNull()
  })
})

describe('wiki multi-instance — tab movement', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
  })

  it('moveTabToInstance moves a wiki tab between instances', () => {
    const tabId = wiki.openTab({ path: '/move-me.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.moveTabToInstance(tabId, 'wiki-2')

    expect(wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.tabs).toHaveLength(0)
    expect(wiki.getInstance('wiki-2')!.tabs).toHaveLength(1)
    expect(wiki.currentPath(wiki.getInstance('wiki-2')!.tabs[0])).toBe('/move-me.md')
    expect(wiki.getInstance('wiki-2')!.activeTabId).toBe(tabId)
  })

  it('moveTabToInstance is a no-op when source and target are the same', () => {
    wiki.openTab({ path: '/stay.md' }, PRIMARY_WIKI_INSTANCE_ID)
    const tabId = wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.tabs[0].id
    wiki.moveTabToInstance(tabId, PRIMARY_WIKI_INSTANCE_ID)
    expect(wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!.tabs).toHaveLength(1)
  })

  it('moveTabToInstance updates source activeTabId when moving active tab', () => {
    wiki.openTab({ path: '/first.md' }, PRIMARY_WIKI_INSTANCE_ID)
    const secondId = wiki.openTab({ path: '/second.md' }, PRIMARY_WIKI_INSTANCE_ID)

    wiki.moveTabToInstance(secondId, 'wiki-2')

    const primary = wiki.getInstance(PRIMARY_WIKI_INSTANCE_ID)!
    expect(primary.tabs).toHaveLength(1)
    expect(primary.activeTabId).toBe(primary.tabs[0].id)
  })
})

describe('wiki multi-instance — active instance tracking', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
  })

  it('setActive switches activeInstanceId to the tab owner', () => {
    const tabId = wiki.openTab({ path: '/b.md' }, 'wiki-2')
    wiki.setActiveInstance(PRIMARY_WIKI_INSTANCE_ID)

    wiki.setActive(tabId)
    expect(wiki.activeInstanceId).toBe('wiki-2')
  })
})

describe('wiki multi-instance — clearAll', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
  })

  it('clearAll removes all instances and resets activeInstanceId', () => {
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
    wiki.openTab({ path: '/a.md' }, PRIMARY_WIKI_INSTANCE_ID)
    wiki.openTab({ path: '/b.md' }, 'wiki-2')
    wiki.setActiveInstance('wiki-2')

    wiki.clearAll()

    expect(wiki.instances).toHaveLength(0)
    expect(wiki.activeInstanceId).toBe(PRIMARY_WIKI_INSTANCE_ID)
    expect(wiki.tabs).toHaveLength(0)
  })
})

describe('wiki multi-instance — hasDirtyTabs spans all instances', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    wiki = useWikiStore()
    wiki.ensureInstance(PRIMARY_WIKI_INSTANCE_ID)
    wiki.ensureInstance('wiki-2')
  })

  it('hasDirtyTabs detects dirty tabs in any instance', () => {
    const tabId = wiki.openTab({ path: '/dirty.md' }, 'wiki-2')
    expect(wiki.hasDirtyTabs).toBe(false)

    wiki.setDirty(tabId, true)
    expect(wiki.hasDirtyTabs).toBe(true)
  })
})
