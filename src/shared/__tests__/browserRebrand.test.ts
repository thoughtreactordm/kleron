import { describe, expect, it } from 'vitest'
import { PANEL_METADATA } from '../panels'
import { COMMAND_SEED, commandPanelId } from '../commands'
import { SETTINGS_SECTIONS } from '../settings/sections'

describe('Browser rebrand (BR1)', () => {
  it('keeps internal preview panel id while displaying Browser', () => {
    const meta = PANEL_METADATA.preview
    expect(meta.id).toBe('preview')
    expect(meta.featureKey).toBe('panels.enabled.preview')
    expect(meta.title).toBe('Browser')
    expect(meta.keywords).toContain('preview')
    expect(meta.keywords).toContain('browser')
  })

  it('seeds Browser commands with legacy Preview aliases and category', () => {
    const byId = new Map(COMMAND_SEED.map((c) => [c.id, c]))

    expect(byId.get('browser:open')).toMatchObject({
      label: 'Browser: Open / Focus',
      category: 'Browser'
    })
    expect(byId.get('browser:open')?.aliases).toContain('Preview: Open')

    expect(byId.get('browser:toggle-docked-insights')).toMatchObject({
      label: 'Browser: Toggle Docked Insights',
      category: 'Browser'
    })
    expect(byId.get('browser:undock-insights')).toMatchObject({
      label: 'Browser: Undock Insights',
      category: 'Browser'
    })

    expect(byId.get('browser:new-tab')).toMatchObject({
      label: 'Browser: New Tab',
      category: 'Browser'
    })
    expect(byId.get('browser:close-tab')).toMatchObject({
      label: 'Browser: Close Tab',
      category: 'Browser'
    })
    expect(byId.get('browser:toggle-annotate-mode')).toMatchObject({
      label: 'Browser: Toggle Annotate Mode (DOM / Text)',
      category: 'Browser'
    })
    expect(byId.get('browser:toggle-review-tray')).toMatchObject({
      label: 'Browser: Toggle Review Tray',
      category: 'Browser'
    })
    expect(byId.get('browser:start-micro-recording-viewport')).toMatchObject({
      label: 'Browser: Start Micro-Recording (Viewport)',
      category: 'Browser'
    })
    expect(byId.get('browser:start-micro-recording-region')).toMatchObject({
      label: 'Browser: Start Micro-Recording (Region)',
      category: 'Browser'
    })

    expect(byId.get('view:preview')?.label).toBe('Browser Panel')
    expect(byId.get('view:preview')?.aliases).toContain('Preview Panel')

    expect(byId.get('panel:focus-preview')?.label).toBe('Focus Browser Panel')
    expect(byId.get('panel:focus-preview')?.aliases).toContain('Focus Preview Panel')

    expect(byId.get('preview:start')).toMatchObject({
      label: 'Browser: Start',
      category: 'Browser'
    })
    expect(byId.get('preview:start')?.aliases).toContain('Start Preview')

    expect(byId.get('preview:reload')).toMatchObject({
      label: 'Browser: Reload',
      category: 'Browser'
    })
    expect(byId.get('preview:reload')?.aliases).toContain('Reload Preview')

    expect(byId.get('preview:hard-reload')).toMatchObject({
      label: 'Browser: Hard Reload',
      category: 'Browser'
    })
    expect(byId.get('preview:toggle-disable-cache')).toMatchObject({
      label: 'Browser: Toggle Disable Cache',
      category: 'Browser'
    })
  })

  it('maps Browser, preview, and Insights commands to their owning panel ids', () => {
    expect(commandPanelId('browser:open')).toBe('preview')
    expect(commandPanelId('browser:new-tab')).toBe('preview')
    expect(commandPanelId('browser:close-tab')).toBe('preview')
    expect(commandPanelId('browser:toggle-annotate-mode')).toBe('preview')
    expect(commandPanelId('browser:toggle-review-tray')).toBe('preview')
    expect(commandPanelId('browser:start-micro-recording-viewport')).toBe('preview')
    expect(commandPanelId('browser:start-micro-recording-region')).toBe('preview')
    expect(commandPanelId('preview:start')).toBe('preview')
    expect(commandPanelId('browser:toggle-docked-insights')).toBe('insights')
    expect(commandPanelId('browser:undock-insights')).toBe('insights')
    expect(commandPanelId('browser:run-a11y-audit')).toBe('insights')
    expect(commandPanelId('insights:show-console')).toBe('insights')
    expect(commandPanelId('insights:show-a11y')).toBe('insights')
  })

  it('seeds Accessibility audit commands (BR5)', () => {
    const byId = new Map(COMMAND_SEED.map((c) => [c.id, c]))
    expect(byId.get('browser:run-a11y-audit')).toMatchObject({
      label: 'Browser: Run Accessibility Audit',
      category: 'Browser'
    })
    expect(byId.get('insights:show-a11y')).toMatchObject({
      label: 'Insights: Show Accessibility',
      category: 'Panels'
    })
  })

  it('rebrands the preview settings section while keeping preview searchable', () => {
    const section = SETTINGS_SECTIONS.find((s) => s.id === 'preview')
    expect(section?.label).toBe('Browser')
    expect(section?.keywords).toContain('preview')
    expect(section?.keywords).toContain('browser')
  })
})
