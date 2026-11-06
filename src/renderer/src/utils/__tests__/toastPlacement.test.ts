import { describe, expect, it } from 'vitest'
import {
  chooseToastPosition,
  rectsIntersect,
  toastPositionCandidates,
  toastRegion
} from '../toastPlacement'

// ---------------------------------------------------------------------------
// Toast corner choice around native views (spec-notifications §3.5, N8).
// ---------------------------------------------------------------------------

const viewport = { width: 1600, height: 900 }

/** A Preview docked in the bottom-right quarter of the window. */
const bottomRight = { x: 800, y: 450, width: 800, height: 450 }
const bottomLeft = { x: 0, y: 450, width: 800, height: 450 }
const topRight = { x: 800, y: 0, width: 800, height: 450 }
const topLeft = { x: 0, y: 0, width: 800, height: 450 }

describe('toastPositionCandidates', () => {
  it('tries preferred, horizontal mirror, vertical mirror, then diagonal', () => {
    expect(toastPositionCandidates('bottom-right')).toEqual([
      'bottom-right',
      'bottom-left',
      'top-right',
      'top-left'
    ])
    expect(toastPositionCandidates('top-left')).toEqual([
      'top-left',
      'top-right',
      'bottom-left',
      'bottom-right'
    ])
  })

  it('gives a centred position only its vertical mirror', () => {
    expect(toastPositionCandidates('bottom-center')).toEqual(['bottom-center', 'top-center'])
  })
})

describe('toastRegion', () => {
  it('spans about 400px by a third of the viewport, anchored to the corner', () => {
    expect(toastRegion('bottom-right', viewport)).toEqual({
      x: 1200,
      y: 600,
      width: 400,
      height: 300
    })
    expect(toastRegion('top-left', viewport)).toEqual({ x: 0, y: 0, width: 400, height: 300 })
    expect(toastRegion('top-center', viewport)).toEqual({ x: 600, y: 0, width: 400, height: 300 })
  })

  it('never runs wider than a narrow window', () => {
    expect(toastRegion('top-right', { width: 300, height: 600 }).width).toBe(300)
  })
})

describe('rectsIntersect', () => {
  it('ignores rectangles that only share an edge', () => {
    expect(rectsIntersect(bottomLeft, bottomRight)).toBe(false)
    expect(rectsIntersect(bottomRight, { x: 799, y: 500, width: 2, height: 2 })).toBe(true)
  })
})

describe('chooseToastPosition', () => {
  it('keeps the preferred corner when nothing covers the window', () => {
    expect(chooseToastPosition('bottom-right', [], viewport)).toBe('bottom-right')
  })

  it('mirrors left when a Preview covers the bottom-right corner', () => {
    expect(chooseToastPosition('bottom-right', [bottomRight], viewport)).toBe('bottom-left')
  })

  it('mirrors vertically when the whole bottom edge is covered', () => {
    expect(chooseToastPosition('bottom-right', [bottomRight, bottomLeft], viewport)).toBe(
      'top-right'
    )
  })

  it('falls through to the diagonal', () => {
    expect(chooseToastPosition('bottom-right', [bottomRight, bottomLeft, topRight], viewport)).toBe(
      'top-left'
    )
  })

  it('stays on the preferred corner when every corner is covered', () => {
    expect(
      chooseToastPosition('bottom-right', [bottomRight, bottomLeft, topRight, topLeft], viewport)
    ).toBe('bottom-right')
  })

  it('moves a centred toaster to the opposite edge', () => {
    const bottomStrip = { x: 0, y: 700, width: 1600, height: 200 }
    expect(chooseToastPosition('bottom-center', [bottomStrip], viewport)).toBe('top-center')
  })
})
