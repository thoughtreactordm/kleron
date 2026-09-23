import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { touchMru, useLayoutStore } from '../layout'

describe('touchMru', () => {
  it('moves the id to the front without duplicating it', () => {
    expect(touchMru(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
    expect(touchMru(['a', 'b'], 'x')).toEqual(['x', 'a', 'b'])
  })

  it('returns the same list when the id is already newest', () => {
    const list = ['a', 'b']
    expect(touchMru(list, 'a')).toBe(list)
  })

  it('caps the list, dropping the oldest', () => {
    expect(touchMru(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b'])
    const long = Array.from({ length: 60 }, (_, i) => `p${i}`)
    const capped = touchMru(long, 'new')
    expect(capped).toHaveLength(50)
    expect(capped[0]).toBe('new')
  })
})

describe('layout store — panelMru', () => {
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    setupHarness()
    layout = useLayoutStore()
  })

  it('records activations newest-first and ignores a null active panel', () => {
    layout.setActivePanel('terminal')
    layout.setActivePanel('editor-2')
    layout.setActivePanel(null)
    layout.setActivePanel('terminal')
    expect(layout.panelMru).toEqual(['terminal', 'editor-2'])
  })

  it('prunes removed panels', () => {
    layout.setActivePanel('terminal')
    layout.setActivePanel('editor-2')
    layout.forgetPanel('terminal')
    layout.forgetPanel('never-seen')
    expect(layout.panelMru).toEqual(['editor-2'])
  })
})
