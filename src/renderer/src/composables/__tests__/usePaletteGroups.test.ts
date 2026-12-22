import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { CommandPaletteItem } from '@nuxt/ui'
import { usePaletteGroups } from '../usePaletteGroups'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('usePaletteGroups', () => {
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type
  function live() {
    const run = vi.fn()
    const open = ref(true)
    const term = ref('')
    const source = ref({ label: 'main', rev: 1 })
    const palette = usePaletteGroups<CommandPaletteItem>({
      open: () => open.value,
      view: [() => term.value],
      build: () => {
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
      }
    })
    const label = (): string | undefined => palette.groups.value[0]?.items?.[0].label
    return { ...palette, run, open, term, source, label }
  }

  it('keeps its identity while rows are equal, and runs the newest handlers', async () => {
    const { groups, refreshing, source, run } = live()
    const first = groups.value

    source.value = { label: 'main', rev: 2 }
    await nextTick()
    expect(groups.value).toBe(first)
    expect(refreshing.value).toBe(false)
    first[0].items![0].onSelect!(new Event('select'))
    first[0].items![0].children![0].onSelect!(new Event('select'))
    expect(run.mock.calls).toEqual([[2], ['child 2']])

    source.value = { label: 'other', rev: 3 }
    await nextTick()
    // The outgoing row still runs its own action, not its successor's.
    first[0].items![0].onSelect!(new Event('select'))
    expect(run).toHaveBeenLastCalledWith(2)
  })

  it('swaps changed rows behind a short fade, landing on the newest', async () => {
    const { refreshing, listClass, source, label } = live()
    source.value = { label: 'two', rev: 2 }
    await nextTick()
    expect([label(), refreshing.value]).toEqual(['main', true])
    expect(listClass.value).toContain('opacity-20')

    vi.advanceTimersByTime(100)
    source.value = { label: 'three', rev: 3 }
    await nextTick()
    vi.advanceTimersByTime(50)
    expect([label(), refreshing.value]).toEqual(['three', true])
    vi.advanceTimersByTime(80)
    expect(refreshing.value).toBe(false)
    expect(listClass.value).not.toContain('opacity-20')
  })

  it('swaps at once when the user searches or reopens, even mid-fade', async () => {
    const { refreshing, source, term, open, label } = live()
    source.value = { label: 'two', rev: 2 }
    await nextTick()
    term.value = 't'
    await nextTick()
    expect([label(), refreshing.value]).toEqual(['two', false])

    open.value = false
    source.value = { label: 'three', rev: 3 }
    await nextTick()
    expect(label()).toBe('two')
    open.value = true
    await nextTick()
    expect([label(), refreshing.value]).toEqual(['three', false])
  })

  it('holds a snapshot until a named source changes, letting ignored fields go stale', async () => {
    const open = ref(false)
    const loading = ref(true)
    const row = ref({ label: 'a', stamp: 1 })
    const { groups, refreshing } = usePaletteGroups<CommandPaletteItem>({
      open: () => open.value,
      view: [],
      holdUntil: [() => loading.value, () => row.value === null],
      build: () => [{ id: 'g', items: [{ ...row.value }] }],
      ignore: ['stamp']
    })
    expect(groups.value).toEqual([])
    open.value = true
    await nextTick()
    const first = groups.value

    row.value = { label: 'b', stamp: 2 }
    await nextTick()
    expect(refreshing.value).toBe(false)
    row.value = { label: 'a', stamp: 3 }
    loading.value = false
    await nextTick()
    vi.runAllTimers()
    expect(groups.value).toBe(first)

    row.value = { label: 'c', stamp: 3 }
    loading.value = true
    await nextTick()
    vi.runAllTimers()
    expect(groups.value[0].items![0].label).toBe('c')
  })
})
