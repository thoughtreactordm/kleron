import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { on: () => {} }, webContents: { getAllWebContents: () => [] } }))
vi.mock('../../SettingsService', () => ({ settingsService: { get: () => true } }))

import {
  WIDGET_LOG_CAP,
  WIDGET_LOG_MESSAGE_MAX,
  clearWidgetLogs,
  readWidgetLogs,
  recordWidgetBackendLog,
  recordWidgetLog,
  reloadWidgetFrames,
  sourceOf,
  widgetIdOfOrigin,
  widgetLogCursor
} from '../widgetDevLog'
import { formatLogEntry } from '../../../kleron-tools/widgets'

describe('widgetDevLog', () => {
  beforeEach(() => {
    clearWidgetLogs('demo')
    clearWidgetLogs('other')
  })

  it('reads the widget id from a frame origin', () => {
    expect(widgetIdOfOrigin('kleron-widget://demo')).toBe('demo')
    expect(widgetIdOfOrigin('kleron-widget://demo/')).toBe('demo')
    expect(widgetIdOfOrigin('http://localhost:5173')).toBeNull()
    expect(widgetIdOfOrigin('kleron-artifact://x')).toBeNull()
    expect(widgetIdOfOrigin(undefined)).toBeNull()
  })

  it('keeps each widget its own log, oldest first, tagged by ui or backend source', () => {
    recordWidgetLog('demo', { level: 'info', message: 'one' })
    recordWidgetLog('other', { level: 'error', message: 'x' })
    recordWidgetLog('demo', { level: 'error', message: 'two', location: '/app.js:3' })
    recordWidgetBackendLog('demo', 'warning', 'three')
    const demoLogs = readWidgetLogs('demo')
    expect(demoLogs.map((e) => ({ source: e.source, message: e.message }))).toEqual([
      { source: 'ui', message: 'one' },
      { source: 'ui', message: 'two' },
      { source: 'backend', message: 'three' }
    ])
    expect(readWidgetLogs('other')).toHaveLength(1)
  })

  it('reads only what came after a cursor', () => {
    recordWidgetLog('demo', { level: 'info', message: 'before' })
    const cursor = widgetLogCursor()
    recordWidgetLog('demo', { level: 'info', message: 'after' })
    expect(readWidgetLogs('demo', cursor).map((e) => e.message)).toEqual(['after'])
  })

  it('drops the oldest entries past the cap and cuts long messages', () => {
    for (let i = 0; i < WIDGET_LOG_CAP + 5; i++) {
      recordWidgetLog('demo', { level: 'info', message: String(i) })
    }
    const all = readWidgetLogs('demo')
    expect(all).toHaveLength(WIDGET_LOG_CAP)
    expect(all[0].message).toBe('5')
    const long = recordWidgetLog('demo', {
      level: 'info',
      message: 'x'.repeat(WIDGET_LOG_MESSAGE_MAX + 10)
    })
    expect(long.message.endsWith('… (+10 chars)')).toBe(true)
  })

  it('formats ui and backend entries for the logs tool', () => {
    const uiEntry = recordWidgetLog('demo', {
      level: 'error',
      source: 'ui',
      message: 'Uncaught TypeError: x is undefined',
      location: '/app.js:12',
      ts: Date.UTC(2026, 11, 6, 12, 4, 31, 207)
    })
    expect(formatLogEntry(uiEntry)).toBe(
      '12:04:31.207 [ui] error Uncaught TypeError: x is undefined (/app.js:12)'
    )
    const backendEntry = recordWidgetLog('demo', {
      level: 'warning',
      source: 'backend',
      message: 'companion stderr line',
      ts: Date.UTC(2026, 11, 6, 12, 4, 32, 100)
    })
    expect(formatLogEntry(backendEntry)).toBe(
      '12:04:32.100 [backend] warning companion stderr line'
    )
  })

  it('names the widget file a line came from, but not the SDK wrapper', () => {
    expect(sourceOf('kleron-widget://demo/index.js', 3)).toBe('/index.js:3')
    expect(sourceOf('kleron-widget://demo/__kleron.js', 159)).toBeUndefined()
    expect(sourceOf('', 0)).toBeUndefined()
  })

  it('reloads nothing when no window shows the widget', () => {
    expect(reloadWidgetFrames('demo')).toBe(0)
  })
})
