import { describe, expect, it } from 'vitest'
import { facingSide, pickHandleIds } from './handleRouting'

describe('handleRouting', () => {
  it('picks right→left for a forward horizontal edge', () => {
    expect(pickHandleIds({ x: 0, y: 0 }, { x: 300, y: 0 })).toEqual({
      sourceHandle: 'h-right',
      targetHandle: 'h-left'
    })
  })

  it('picks left→right for a loop-back to the left', () => {
    expect(pickHandleIds({ x: 300, y: 0 }, { x: 0, y: 0 })).toEqual({
      sourceHandle: 'h-left',
      targetHandle: 'h-right'
    })
  })

  it('picks bottom→top when the target is mostly below', () => {
    expect(pickHandleIds({ x: 0, y: 0 }, { x: 20, y: 200 })).toEqual({
      sourceHandle: 'h-bottom',
      targetHandle: 'h-top'
    })
  })

  it('facingSide uses the dominant axis', () => {
    expect(facingSide({ x: 0, y: 0 }, { x: 10, y: 100 })).toBe('bottom')
    expect(facingSide({ x: 0, y: 0 }, { x: -100, y: 10 })).toBe('left')
  })
})
