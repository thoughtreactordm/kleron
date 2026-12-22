import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { CommandPaletteItem } from '@nuxt/ui'
import { useHeldGroups, useStableGroups } from '../usePaletteGroups'

describe('useStableGroups', () => {
  it('keeps its identity while rows are equal, and runs the newest handlers', () => {
    const run = vi.fn()
    const source = ref({ label: 'main', rev: 1 })
    const groups = useStableGroups<CommandPaletteItem>(() => {
      const { label, rev } = source.value
      return [
        {
          id: 'g',
          items: [
            {
              label,
              onSelect: () => run(rev),
              children: [{ label: 'child', onSelect: () => run(`child ${rev}`) }]
            }
          ]
        }
      ]
    })
    const first = groups.value

    source.value = { label: 'main', rev: 2 }
    expect(groups.value).toBe(first)
    first[0].items![0].onSelect!(new Event('select'))
    first[0].items![0].children![0].onSelect!(new Event('select'))
    expect(run.mock.calls).toEqual([[2], ['child 2']])

    source.value = { label: 'other', rev: 3 }
    expect(groups.value).not.toBe(first)
    // A row from the replaced list still runs its own action, not its successor's.
    first[0].items![0].onSelect!(new Event('select'))
    expect(run).toHaveBeenLastCalledWith(2)
  })
})

describe('useHeldGroups', () => {
  it('refreshes on open and on its sources only, and lets ignored fields go stale', async () => {
    const open = ref(false)
    const term = ref('')
    const row = ref({ label: 'a', stamp: 1 })
    const { groups } = useHeldGroups<CommandPaletteItem>({
      open: () => open.value,
      refreshOn: [term],
      build: () => [{ id: 'g', items: [{ ...row.value }] }],
      ignore: ['stamp']
    })
    expect(groups.value).toEqual([])

    open.value = true
    await nextTick()
    const first = groups.value
    expect(first[0].items![0]).toMatchObject({ label: 'a', stamp: 1 })

    row.value = { label: 'b', stamp: 2 }
    await nextTick()
    expect(groups.value).toBe(first)

    row.value = { label: 'a', stamp: 3 }
    term.value = 'x'
    await nextTick()
    expect(groups.value).toBe(first)

    row.value = { label: 'c', stamp: 3 }
    term.value = 'xy'
    await nextTick()
    expect(groups.value[0].items![0].label).toBe('c')

    // Reopening always takes the current rows, ignored fields included.
    open.value = false
    await nextTick()
    row.value = { label: 'c', stamp: 9 }
    open.value = true
    await nextTick()
    expect(groups.value[0].items![0].stamp).toBe(9)
  })
})
