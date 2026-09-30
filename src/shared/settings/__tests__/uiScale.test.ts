import { describe, expect, it } from 'vitest'
import { UI_SCALE_STEPS, stepUiScale } from '@shared/settings/defaults'
import { SETTINGS_METADATA } from '@shared/settings'

describe('UI scale ladder', () => {
  it('steps through 105% between 100% and 110%', () => {
    expect(stepUiScale(1, 'in')).toBe(1.05)
    expect(stepUiScale(1.05, 'in')).toBe(1.1)
    expect(stepUiScale(1.1, 'out')).toBe(1.05)
    expect(stepUiScale(1.05, 'out')).toBe(1)
  })

  it('clamps at both ends', () => {
    expect(stepUiScale(UI_SCALE_STEPS[0], 'out')).toBe(UI_SCALE_STEPS[0])
    const top = UI_SCALE_STEPS[UI_SCALE_STEPS.length - 1]
    expect(stepUiScale(top, 'in')).toBe(top)
  })

  it('keeps the settings.json schema enum on the same ladder', () => {
    const meta = SETTINGS_METADATA.find((m) => m.key === 'appearance.uiScale')
    expect(meta?.enum?.map(Number)).toEqual([...UI_SCALE_STEPS])
  })
})
