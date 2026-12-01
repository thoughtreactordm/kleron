import { describe, expect, it } from 'vitest'
import { groupOf, moveInGroups, removeFromGroups } from '../orderedGroups'
import { useOrderedGroups } from '@renderer/composables/useOrderedGroups'
import type { DropdownMenuItem } from '@nuxt/ui'

type G = 'a' | 'b'
const base = (): Record<G, string[]> => ({ a: ['x', 'y', 'z'], b: ['p'] })

describe('moveInGroups', () => {
  it('moves down within a group, reading the index before the move', () => {
    expect(moveInGroups(base(), 'x', 'a', 2).a).toEqual(['y', 'x', 'z'])
    expect(moveInGroups(base(), 'x', 'a', null).a).toEqual(['y', 'z', 'x'])
  })

  it('moves up within a group', () => {
    expect(moveInGroups(base(), 'z', 'a', 0).a).toEqual(['z', 'x', 'y'])
  })

  it('moves between groups, before a row or appended', () => {
    expect(moveInGroups(base(), 'y', 'b', 0)).toEqual({ a: ['x', 'z'], b: ['y', 'p'] })
    expect(moveInGroups(base(), 'y', 'b', null)).toEqual({ a: ['x', 'z'], b: ['p', 'y'] })
  })

  it('leaves the input alone and ignores unknown ids', () => {
    const g = base()
    expect(moveInGroups(g, 'nope', 'b', 0)).toEqual(base())
    moveInGroups(g, 'x', 'b', 0)
    expect(g).toEqual(base())
  })

  it('removes and finds', () => {
    expect(removeFromGroups(base(), 'y')).toEqual({ a: ['x', 'z'], b: ['p'] })
    expect(groupOf(base(), 'p')).toBe('b')
    expect(groupOf(base(), 'q')).toBeUndefined()
  })
})

describe('useOrderedGroups row menu', () => {
  function setup(accepts?: (id: string, g: G) => boolean): {
    c: ReturnType<typeof useOrderedGroups<G>>
    item: (g: G, i: number, label: string) => DropdownMenuItem
    get: () => Record<G, string[]>
  } {
    let state = base()
    const c = useOrderedGroups<G>({
      groups: () => state,
      save: (next) => (state = next),
      groupLabel: (g) => g.toUpperCase(),
      accepts
    })
    const item = (g: G, i: number, label: string): DropdownMenuItem =>
      c
        .rowMenu(g, i)
        .flat()
        .find((m) => m.label === label)!
    return { c, item, get: () => state }
  }

  it('moves up, down, to another group and removes', () => {
    const { item, get } = setup()
    expect(item('a', 0, 'Move up').disabled).toBe(true)
    item('a', 0, 'Move down').onSelect!(new Event('select'))
    expect(get().a).toEqual(['y', 'x', 'z'])
    item('a', 2, 'Move up').onSelect!(new Event('select'))
    expect(get().a).toEqual(['y', 'z', 'x'])
    const to = item('a', 0, 'Move to').children as Array<{ label: string; onSelect: () => void }>
    expect(to.map((t) => t.label)).toEqual(['B'])
    to[0].onSelect()
    expect(get()).toEqual({ a: ['z', 'x'], b: ['p', 'y'] })
    item('b', 0, 'Remove').onSelect!(new Event('select'))
    expect(get().b).toEqual(['y'])
  })

  it('refuses a group that does not accept the item', () => {
    const { c, item, get } = setup((id, g) => g !== 'b' || id === 'p')
    const to = item('a', 0, 'Move to').children as Array<{ disabled: boolean }>
    expect(to[0].disabled).toBe(true)
    c.moveTo('x', 'b', null)
    expect(get()).toEqual(base())
  })
})
