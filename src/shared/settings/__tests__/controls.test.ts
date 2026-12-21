import { describe, expect, it } from 'vitest'
import {
  SETTINGS_METADATA,
  formatSettingNumber,
  resolveSettingControl,
  type SettingMetadata
} from '@shared/settings'

function metaOf(key: SettingMetadata['key']): SettingMetadata {
  const found = SETTINGS_METADATA.find((m) => m.key === key)
  if (!found) throw new Error(`Missing metadata for ${key}`)
  return found
}

describe('resolveSettingControl (WS64-3 / Q6)', () => {
  it('auto-selects slider for bounded numeric settings (min + max)', () => {
    expect(resolveSettingControl({ valueType: 'number', min: 8, max: 32 })).toBe('slider')
    expect(resolveSettingControl(metaOf('editor.fontSize'))).toBe('slider')
    expect(resolveSettingControl(metaOf('terminal.padding'))).toBe('slider')
    expect(resolveSettingControl(metaOf('familiar.squad.quotaReserve'))).toBe('slider')
  })

  it('auto-selects input for unbounded or one-sided numeric settings', () => {
    expect(resolveSettingControl({ valueType: 'number', min: 1 })).toBe('input')
    expect(resolveSettingControl({ valueType: 'number', max: 10 })).toBe('input')
    expect(resolveSettingControl({ valueType: 'number' })).toBe('input')
    expect(resolveSettingControl(metaOf('familiar.squad.maxDomains'))).toBe('input')
    expect(resolveSettingControl(metaOf('agents.delegator.router.sessionBudgetUsd'))).toBe('input')
  })

  it('auto-selects select for numeric enum settings without min/max', () => {
    expect(resolveSettingControl(metaOf('appearance.uiScale'))).toBe('select')
  })

  it('auto-selects segmented for concise 2–4 option enums', () => {
    expect(resolveSettingControl(metaOf('appearance.colorMode'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('editor.lineNumbers'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('editor.renderLineHighlight'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('chat.density'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('chat.verbosityMode'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('prose.openIn'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('wiki.defaultMode'))).toBe('segmented')
    expect(resolveSettingControl(metaOf('widgets.delegateMaxTier'))).toBe('segmented')
  })

  it('auto-selects select for 5+ option enums or verbose labels', () => {
    expect(resolveSettingControl(metaOf('chat.effortCeiling'))).toBe('select')
    expect(resolveSettingControl(metaOf('notifications.toastPosition'))).toBe('select')
    expect(resolveSettingControl(metaOf('terminal.defaultShell'))).toBe('select')

    // Short enum values in metadata, but long rendered option labels -> falls back to select.
    expect(
      resolveSettingControl({ valueType: 'string', enum: ['a', 'b'] }, [
        { label: 'Very verbose explanation label A', value: 'a' },
        { label: 'Short B', value: 'b' }
      ])
    ).toBe('select')

    // Items with per-option descriptions stay select so descriptions remain visible.
    expect(
      resolveSettingControl({ valueType: 'string', enum: ['a', 'b'] }, [
        { label: 'Alpha', value: 'a', description: 'Detailed description' },
        { label: 'Beta', value: 'b' }
      ])
    ).toBe('select')
  })

  it('never picks segmented for boolean settings', () => {
    expect(resolveSettingControl({ valueType: 'boolean', enum: ['true', 'false'] })).toBe('input')
  })

  it('respects explicit uiControl overrides in metadata', () => {
    expect(resolveSettingControl(metaOf('editor.lineHeight'))).toBe('input')
    expect(resolveSettingControl(metaOf('terminal.scrollback'))).toBe('input')
    expect(resolveSettingControl(metaOf('preview.defaultZoom'))).toBe('select')
    expect(resolveSettingControl(metaOf('chat.tools.autoExpandMode'))).toBe('select')
    expect(resolveSettingControl(metaOf('diagnostics.mode'))).toBe('select')
    expect(
      resolveSettingControl({ valueType: 'string', enum: ['a', 'b'], uiControl: 'segmented' }, [
        { label: 'An explicitly forced segmented label', value: 'a' },
        { label: 'Another forced label', value: 'b' }
      ])
    ).toBe('segmented')
  })
})

describe('formatSettingNumber', () => {
  it('formats compact and spaced units cleanly without float drift', () => {
    expect(formatSettingNumber(14, 'px', 1)).toBe('14px')
    expect(formatSettingNumber(250, 'ms', 50)).toBe('250ms')
    expect(formatSettingNumber(8, 's', 1)).toBe('8s')
    expect(formatSettingNumber(8, 'h', 1)).toBe('8h')
    expect(formatSettingNumber(1.25, '×', 0.25)).toBe('1.25×')
    expect(formatSettingNumber(0.30000000000000004, undefined, 0.1)).toBe('0.3')
    expect(formatSettingNumber(30, 'min', 1)).toBe('30 min')
    expect(formatSettingNumber(2, 'spaces', 1)).toBe('2 spaces')
    expect(formatSettingNumber(10, 'MB', 5)).toBe('10 MB')
    expect(formatSettingNumber(96, 'bars', 1)).toBe('96 bars')
    expect(formatSettingNumber(5, undefined, 1)).toBe('5')
  })
})

describe('SETTINGS_METADATA slider & control governance', () => {
  it('every slider-resolved metadata key has valid bounds and a step-aligned default', () => {
    for (const meta of SETTINGS_METADATA) {
      if (resolveSettingControl(meta) !== 'slider') continue

      expect(meta.valueType, meta.key).toBe('number')
      expect(typeof meta.min, `${meta.key} min`).toBe('number')
      expect(typeof meta.max, `${meta.key} max`).toBe('number')
      expect(meta.min! < meta.max!, `${meta.key}: min < max`).toBe(true)

      const def = meta.default as number
      expect(def >= meta.min! && def <= meta.max!, `${meta.key}: default within bounds`).toBe(true)

      const step = meta.step ?? 1
      expect(step > 0, `${meta.key}: step > 0`).toBe(true)
      const offsetSteps = (def - meta.min!) / step
      const delta = Math.abs(offsetSteps - Math.round(offsetSteps))
      expect(
        delta,
        `${meta.key}: default (${def}) must align to min (${meta.min}) + k * step (${step})`
      ).toBeLessThan(1e-6)
    }
  })
})
