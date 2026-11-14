import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { useCodeStore, PRIMARY_EDITOR_INSTANCE_ID } from '../code'
import { PANEL_METADATA } from '@shared/panels'

// ---------------------------------------------------------------------------
// Integration tests: editor multi-instance panels.
//
// What IS tested here (pure store logic, runs in Node):
//   • Panel metadata invariants (multiInstance: true)
//   • Instance lifecycle — ensure / get / remove
//   • Per-instance tab isolation
//   • Cross-instance file dedup
//   • Backward-compatible sugar delegates to active instance
//   • Tab movement between instances
//   • Active-instance tracking through setActive / setActiveDiff
//   • clearSpace resets all instances
//
// What is NOT tested here (requires DOM + Dockview + CodeMirror):
//   • EditorPanel component receiving instanceId from Dockview params
//   • Editor view registration / reveal / font options
//   • Drag-to-move UI interactions
// ---------------------------------------------------------------------------

describe('editor multi-instance — panel metadata', () => {
  it('editor panel supports multi-instance', () => {
    expect(PANEL_METADATA.editor.multiInstance).toBe(true)
  })
})

describe('editor multi-instance — instance lifecycle', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
  })

  it('ensureInstance creates a new instance on first call', () => {
    const inst = code.ensureInstance('editor-2')
    expect(inst.id).toBe('editor-2')
    expect(inst.tabs).toEqual([])
    expect(inst.diffTabs).toEqual([])
    expect(inst.activeTabId).toBeNull()
  })

  it('ensureInstance returns existing instance on repeat call', () => {
    code.ensureInstance('editor-2')
    code.openFile('/a.ts', 'content', 'typescript', { instanceId: 'editor-2' })
    const inst = code.ensureInstance('editor-2')
    expect(inst.tabs).toHaveLength(1)
  })

  it('getInstance returns undefined for unknown id', () => {
    expect(code.getInstance('editor-99')).toBeUndefined()
  })

  it('removeInstance cleans up and falls back to primary', () => {
    code.ensureInstance('editor-2')
    code.setActiveInstance('editor-2')
    expect(code.activeInstanceId).toBe('editor-2')

    code.removeInstance('editor-2')
    expect(code.getInstance('editor-2')).toBeUndefined()
    expect(code.activeInstanceId).toBe(PRIMARY_EDITOR_INSTANCE_ID)
  })

  it('removeInstance is a no-op for unknown id', () => {
    expect(() => code.removeInstance('editor-99')).not.toThrow()
  })
})

describe('editor multi-instance — per-instance tab isolation', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('openFile targets the specified instance', () => {
    code.openFile('/a.ts', 'a', 'typescript', { instanceId: PRIMARY_EDITOR_INSTANCE_ID })
    code.openFile('/b.ts', 'b', 'typescript', { instanceId: 'editor-2' })

    const primary = code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!
    const second = code.getInstance('editor-2')!

    expect(primary.tabs).toHaveLength(1)
    expect(primary.tabs[0].filepath).toBe('/a.ts')
    expect(second.tabs).toHaveLength(1)
    expect(second.tabs[0].filepath).toBe('/b.ts')
  })

  it('closeTab only affects the owning instance', () => {
    const idA = code.openFile('/a.ts', 'a', 'typescript', {
      instanceId: PRIMARY_EDITOR_INSTANCE_ID
    })
    code.openFile('/b.ts', 'b', 'typescript', { instanceId: 'editor-2' })

    code.closeTab(idA)

    expect(code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.tabs).toHaveLength(0)
    expect(code.getInstance('editor-2')!.tabs).toHaveLength(1)
  })

  it('openDiff targets the specified instance', () => {
    code.openDiff('/c.ts', 'old', 'new', { instanceId: 'editor-2' })
    expect(code.getInstance('editor-2')!.diffTabs).toHaveLength(1)
    expect(code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.diffTabs).toHaveLength(0)
  })
})

describe('editor multi-instance — cross-instance file dedup', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('opening a file already open in another instance focuses it there', () => {
    code.openFile('/shared.ts', 'content', 'typescript', {
      instanceId: PRIMARY_EDITOR_INSTANCE_ID
    })
    code.setActiveInstance('editor-2')

    const tabId = code.openFile('/shared.ts', 'content', 'typescript', { instanceId: 'editor-2' })

    expect(code.activeInstanceId).toBe(PRIMARY_EDITOR_INSTANCE_ID)
    expect(code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.activeTabId).toBe(tabId)
    expect(code.getInstance('editor-2')!.tabs).toHaveLength(0)
  })

  it('findTabAcrossInstances locates a tab in any instance', () => {
    code.openFile('/find-me.ts', 'content', 'typescript', { instanceId: 'editor-2' })
    const result = code.findTabAcrossInstances('/find-me.ts')
    expect(result).not.toBeNull()
    expect(result!.instance.id).toBe('editor-2')
    expect(result!.tab.filepath).toBe('/find-me.ts')
  })

  it('findTabAcrossInstances returns null when file is not open', () => {
    expect(code.findTabAcrossInstances('/nope.ts')).toBeNull()
  })
})

describe('editor multi-instance — backward-compatible sugar', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('sugar properties delegate to the active instance', () => {
    code.openFile('/a.ts', 'a', 'typescript', { instanceId: PRIMARY_EDITOR_INSTANCE_ID })
    code.openFile('/b.ts', 'b', 'typescript', { instanceId: 'editor-2' })

    code.setActiveInstance(PRIMARY_EDITOR_INSTANCE_ID)
    expect(code.tabs).toHaveLength(1)
    expect(code.tabs[0].filepath).toBe('/a.ts')
    expect(code.activeTab?.filepath).toBe('/a.ts')

    code.setActiveInstance('editor-2')
    expect(code.tabs).toHaveLength(1)
    expect(code.tabs[0].filepath).toBe('/b.ts')
    expect(code.activeTab?.filepath).toBe('/b.ts')
  })

  it('activeTabKind defaults to editor when instance has no tabs', () => {
    code.setActiveInstance('editor-2')
    expect(code.activeTabKind).toBe('editor')
    expect(code.activeTabId).toBeNull()
  })
})

describe('editor multi-instance — tab movement', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('moveTabToInstance moves a code tab between instances', () => {
    const tabId = code.openFile('/move-me.ts', 'content', 'typescript', {
      instanceId: PRIMARY_EDITOR_INSTANCE_ID
    })
    code.moveTabToInstance(tabId, 'editor-2')

    expect(code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.tabs).toHaveLength(0)
    expect(code.getInstance('editor-2')!.tabs).toHaveLength(1)
    expect(code.getInstance('editor-2')!.tabs[0].filepath).toBe('/move-me.ts')
    expect(code.getInstance('editor-2')!.activeTabId).toBe(tabId)
  })

  it('moveTabToInstance is a no-op when source and target are the same', () => {
    const tabId = code.openFile('/stay.ts', 'content', 'typescript', {
      instanceId: PRIMARY_EDITOR_INSTANCE_ID
    })
    code.moveTabToInstance(tabId, PRIMARY_EDITOR_INSTANCE_ID)
    expect(code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.tabs).toHaveLength(1)
  })

  it('moveTabToInstance moves a diff tab between instances', () => {
    const tabId = code.openDiff('/diff.ts', 'old', 'new', {
      instanceId: PRIMARY_EDITOR_INSTANCE_ID
    })
    code.moveTabToInstance(tabId, 'editor-2')

    expect(code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.diffTabs).toHaveLength(0)
    expect(code.getInstance('editor-2')!.diffTabs).toHaveLength(1)
    expect(code.getInstance('editor-2')!.activeTabId).toBe(tabId)
  })
})

describe('editor multi-instance — active instance tracking', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('setActive switches activeInstanceId to the tab owner', () => {
    const tabId = code.openFile('/b.ts', 'b', 'typescript', { instanceId: 'editor-2' })
    code.setActiveInstance(PRIMARY_EDITOR_INSTANCE_ID)

    code.setActive(tabId)
    expect(code.activeInstanceId).toBe('editor-2')
  })

  it('setActiveDiff switches activeInstanceId to the tab owner', () => {
    const tabId = code.openDiff('/d.ts', 'old', 'new', { instanceId: 'editor-2' })
    code.setActiveInstance(PRIMARY_EDITOR_INSTANCE_ID)

    code.setActiveDiff(tabId)
    expect(code.activeInstanceId).toBe('editor-2')
  })
})

describe('editor multi-instance — clearSpace', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
  })

  it('clearSpace removes all instances and resets activeInstanceId', () => {
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
    code.openFile('/a.ts', 'a', 'typescript', { instanceId: PRIMARY_EDITOR_INSTANCE_ID })
    code.openFile('/b.ts', 'b', 'typescript', { instanceId: 'editor-2' })
    code.setActiveInstance('editor-2')

    code.clearSpace(null)

    expect(code.instances).toHaveLength(0)
    expect(code.activeInstanceId).toBe(PRIMARY_EDITOR_INSTANCE_ID)
    expect(code.tabs).toHaveLength(0)
  })
})

describe('editor multi-instance — saveAllDirty across instances', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('markDirty / getTab work across instances', () => {
    const tabId = code.openFile('/x.ts', 'original', 'typescript', { instanceId: 'editor-2' })
    code.markDirty(tabId, 'modified')

    const tab = code.getTab(tabId)
    expect(tab).not.toBeNull()
    expect(tab!.isDirty).toBe(true)
    expect(tab!.content).toBe('modified')
  })
})

describe('editor — adopting a write made behind an open editor (WS15-5)', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    code.ensureInstance('editor-2')
  })

  it('refreshes a clean tab so it cannot save the stale text back', () => {
    // The bug this exists for: apply a reverted diff, then type one character
    // in the still-open editor and watch the revert get overwritten.
    const tabId = code.openFile('/a.ts', 'before', 'typescript')

    const result = code.adoptExternalWrite('/a.ts', 'after')

    expect(result.updated).toBe(1)
    expect(result.conflicted).toHaveLength(0)
    const tab = code.getTab(tabId)!
    expect(tab.content).toBe('after')
    // Baseline moves too, or the tab would show as dirty against the old text.
    expect(tab.savedContent).toBe('after')
    expect(tab.isDirty).toBe(false)
  })

  it('leaves a dirty tab alone and reports it', () => {
    const tabId = code.openFile('/a.ts', 'before', 'typescript')
    code.markDirty(tabId, 'my unsaved work')

    const result = code.adoptExternalWrite('/a.ts', 'after')

    expect(result.updated).toBe(0)
    expect(result.conflicted.map((t) => t.id)).toEqual([tabId])
    // Discarding the user's typing would trade one data loss for another.
    expect(code.getTab(tabId)!.content).toBe('my unsaved work')
  })

  it('reaches tabs in every instance, not just the active one', () => {
    const first = code.openFile('/a.ts', 'before', 'typescript')
    // Cross-instance dedup focuses the existing tab rather than opening a
    // second, so the two instances need different files to both hold one.
    const second = code.openFile('/b.ts', 'before', 'typescript', { instanceId: 'editor-2' })

    expect(code.adoptExternalWrite('/b.ts', 'after').updated).toBe(1)
    expect(code.getTab(second)!.content).toBe('after')
    expect(code.getTab(first)!.content).toBe('before')
  })

  it('matches paths that differ only by separator', () => {
    const tabId = code.openFile('C:/src/a.ts', 'before', 'typescript')

    expect(code.adoptExternalWrite('C:\\src\\a.ts', 'after').updated).toBe(1)
    expect(code.getTab(tabId)!.content).toBe('after')
  })

  it('is a no-op when the buffer already matches', () => {
    code.openFile('/a.ts', 'same', 'typescript')

    const result = code.adoptExternalWrite('/a.ts', 'same')

    expect(result.updated).toBe(0)
    expect(result.conflicted).toHaveLength(0)
  })
})

describe('editor — diffing against an unsaved buffer (WS15-5)', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
  })

  it('prefers an open editor’s unsaved text over the disk read', () => {
    const tabId = code.openFile('/a.ts', 'on disk', 'typescript')
    code.markDirty(tabId, 'unsaved work')

    const diffId = code.openDiff('/a.ts', 'at HEAD', 'on disk', { modifiedFromDisk: true })

    const diff = code.getDiffTab(diffId)!
    expect(diff.modified).toBe('unsaved work')
    expect(diff.modifiedFromBuffer).toBe(true)
  })

  it('leaves an agent proposal alone — it is not a picture of the file', () => {
    const tabId = code.openFile('/a.ts', 'on disk', 'typescript')
    code.markDirty(tabId, 'unsaved work')

    // No `modifiedFromDisk`: substituting here would replace what the agent
    // proposed with what the user happens to have typed.
    const diffId = code.openDiff('/a.ts', 'at HEAD', 'agent proposal')

    const diff = code.getDiffTab(diffId)!
    expect(diff.modified).toBe('agent proposal')
    expect(diff.modifiedFromBuffer).toBe(false)
  })

  it('uses the disk read when the open editor is clean', () => {
    code.openFile('/a.ts', 'on disk', 'typescript')

    const diffId = code.openDiff('/a.ts', 'at HEAD', 'on disk', { modifiedFromDisk: true })

    expect(code.getDiffTab(diffId)!.modifiedFromBuffer).toBe(false)
  })

  it('re-resolves the buffer when an existing diff tab is reopened', () => {
    const tabId = code.openFile('/a.ts', 'on disk', 'typescript')
    const diffId = code.openDiff('/a.ts', 'at HEAD', 'on disk', { modifiedFromDisk: true })
    expect(code.getDiffTab(diffId)!.modifiedFromBuffer).toBe(false)

    code.markDirty(tabId, 'typed since')
    code.openDiff('/a.ts', 'at HEAD', 'on disk', { modifiedFromDisk: true })

    expect(code.getDiffTab(diffId)!.modified).toBe('typed since')
    expect(code.getDiffTab(diffId)!.modifiedFromBuffer).toBe(true)
  })

  it('treats applying a buffer-seeded diff as that tab’s save, not a conflict', () => {
    const tabId = code.openFile('/a.ts', 'on disk', 'typescript')
    code.markDirty(tabId, 'unsaved work')

    // The diff was seeded from this buffer and applied unchanged, so the write
    // is exactly what the tab already holds.
    const result = code.adoptExternalWrite('/a.ts', 'unsaved work')

    expect(result.conflicted).toHaveLength(0)
    expect(result.updated).toBe(1)
    expect(code.getTab(tabId)!.isDirty).toBe(false)
  })
})

describe('editor — review an outside change in place', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
  })

  it('swaps the editor tab for a diff in the same slot', () => {
    code.openFile('/a.ts', 'a', 'typescript')
    const tabId = code.openFile('/b.ts', 'before', 'typescript')
    code.openFile('/c.ts', 'c', 'typescript')

    const diffId = code.reviewInPlace(tabId, 'before', 'after', 'after')!

    const inst = code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!
    // No editor copy of the file is left to save the stale text back.
    expect(inst.tabs.map((t) => t.filepath)).toEqual(['/a.ts', '/c.ts'])
    expect(code.getDiffTab(diffId)!.review).toEqual({ savedContent: 'after', slot: 1 })
    expect(inst.activeTabId).toBe(diffId)
    // Opening the file again lands on the review, not a second editor.
    expect(code.openFile('/b.ts', 'after', 'typescript')).toBe(diffId)
  })

  it('swaps back on close, dirty only when the right side differs from disk', () => {
    code.openFile('/a.ts', 'a', 'typescript')
    const tabId = code.openFile('/b.ts', 'before', 'typescript')
    const diffId = code.reviewInPlace(tabId, 'before', 'after', 'after')!
    code.updateDiffModified(diffId, 'before') // reviewer reverted the change

    code.closeDiffTab(diffId)

    const inst = code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!
    const restored = inst.tabs[1]
    expect(restored.filepath).toBe('/b.ts')
    expect(restored.content).toBe('before')
    expect(restored.isDirty).toBe(true)
    expect(inst.activeTabId).toBe(restored.id)
    expect(code.findReviewDiff('/b.ts')).toBeNull()
  })

  it('keeps the restored tab clean after an apply moved disk to the right side', () => {
    const tabId = code.openFile('/b.ts', 'mine', 'typescript')
    code.markDirty(tabId, 'mine, edited')
    const diffId = code.reviewInPlace(tabId, 'theirs', 'mine, edited', 'theirs')!
    expect(code.getDiffTab(diffId)!.modifiedFromBuffer).toBe(true)

    code.adoptExternalWrite('/b.ts', 'mine, edited') // DiffTab apply
    code.closeDiffTab(diffId)

    const restored = code.getInstance(PRIMARY_EDITOR_INSTANCE_ID)!.tabs[0]
    expect(restored.content).toBe('mine, edited')
    expect(restored.isDirty).toBe(false)
  })
})
