import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { useSubagentDrawer } from '../useSubagentDrawer'
import type { BackgroundTask } from '@shared/streamEvents'

function subagent(id: string, overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    id,
    taskType: 'subagent',
    label: id,
    startedAt: 1_000,
    status: 'running',
    subagent: { source: 'claude-native', role: id },
    ...overrides
  }
}

describe('useSubagentDrawer', () => {
  it('starts closed with nothing selected', () => {
    const d = useSubagentDrawer(() => [])
    expect(d.open.value).toBe(false)
    expect(d.selectedTaskId.value).toBeNull()
  })

  it('show() opens on a task, and isActive tracks it', () => {
    const d = useSubagentDrawer(() => [subagent('a'), subagent('b')])
    d.show('a')
    expect(d.open.value).toBe(true)
    expect(d.selectedTaskId.value).toBe('a')
    expect(d.isActive('a')).toBe(true)
    expect(d.isActive('b')).toBe(false)
  })

  it('select() switches tabs without closing', () => {
    const d = useSubagentDrawer(() => [subagent('a'), subagent('b')])
    d.show('a')
    d.select('b')
    expect(d.open.value).toBe(true)
    expect(d.selectedTaskId.value).toBe('b')
  })

  // Minimise is "fold it away, I'll be back"; close is "I'm done with this one".
  it('minimize() folds away but remembers the task; close() forgets it', () => {
    const d = useSubagentDrawer(() => [subagent('a')])

    d.show('a')
    d.minimize()
    expect(d.open.value).toBe(false)
    expect(d.selectedTaskId.value).toBe('a')

    d.show('a')
    d.close()
    expect(d.open.value).toBe(false)
    expect(d.selectedTaskId.value).toBeNull()
  })

  it('isActive is false while minimized, even though the task is still selected', () => {
    const d = useSubagentDrawer(() => [subagent('a')])
    d.show('a')
    d.minimize()
    expect(d.selectedTaskId.value).toBe('a')
    expect(d.isActive('a')).toBe(false)
  })

  it('toggle() on the open task folds it away; on another task it switches and opens', () => {
    const d = useSubagentDrawer(() => [subagent('a'), subagent('b')])

    d.toggle('a')
    expect(d.isActive('a')).toBe(true)

    d.toggle('a')
    expect(d.open.value).toBe(false)
    expect(d.selectedTaskId.value).toBe('a')

    d.toggle('b')
    expect(d.open.value).toBe(true)
    expect(d.selectedTaskId.value).toBe('b')
  })

  it('re-toggling a minimized task reopens it rather than staying shut', () => {
    const d = useSubagentDrawer(() => [subagent('a')])
    d.toggle('a')
    d.toggle('a')
    expect(d.open.value).toBe(false)
    d.toggle('a')
    expect(d.open.value).toBe(true)
  })

  // The whole reason tabs read the retained registry: a drawer left open on a
  // finished subagent must keep its own tab, or the user is stranded.
  it('keeps the selected task in tabs after it finishes', () => {
    const tasks = ref<BackgroundTask[]>([subagent('a'), subagent('b')])
    const d = useSubagentDrawer(() => tasks.value)
    d.show('a')

    tasks.value = [subagent('a', { status: 'done', finishedAt: 2_000 }), subagent('b')]

    expect(d.tabs.value.map((t) => t.id)).toEqual(['a', 'b'])
    expect(d.selectedTaskId.value).toBe('a')
    expect(d.isActive('a')).toBe(true)
  })

  it('reflects newly spawned siblings in tabs while open', () => {
    const tasks = ref<BackgroundTask[]>([subagent('a')])
    const d = useSubagentDrawer(() => tasks.value)
    d.show('a')
    expect(d.tabs.value).toHaveLength(1)

    tasks.value = [subagent('a'), subagent('b')]
    expect(d.tabs.value.map((t) => t.id)).toEqual(['a', 'b'])
  })
})
