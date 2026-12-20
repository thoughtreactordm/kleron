import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { TOKEN_GROUPS, type KleronThemeFile } from '@shared/theme'
import SettingsAppearance from '@renderer/components/settings/SettingsAppearance.vue'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

function makeCustomTheme(overrides: Partial<KleronThemeFile> = {}): KleronThemeFile {
  return {
    schemaVersion: 1,
    id: 'midnight-amber',
    name: 'Midnight Amber',
    author: 'Tester',
    description: 'Warm dark workspace',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    baseTheme: 'kleron',
    colorMode: 'dark',
    darkSurface: 'default',
    tokens: {
      'shape.radius': '0.5rem'
    },
    polish: {
      depth: false,
      sheen: false,
      glass: false,
      glassCanvas: true,
      glassCanvasOpacity: 70
    },
    ...overrides
  }
}

describe('SettingsAppearance — inline theme workspace (WS67-3)', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(() => {
    const saved = makeCustomTheme()
    api = stubWindowApi({
      glassWindowState: { seeThrough: false, support: 'unsupported' },
      settingsSet: vi.fn(async () => ({ ok: true })),
      themesList: vi.fn(async () => [saved]),
      themesSave: vi.fn(async ({ theme }: { theme: KleronThemeFile }) => ({ ok: true, theme })),
      themesDelete: vi.fn(async () => ({ ok: true })),
      themesImport: vi.fn(async () => ({ cancelled: true })),
      themesExport: vi.fn(async () => ({ cancelled: true }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('renders the token editor inline with all 8 TOKEN_GROUPS tabs and no modal trigger', async () => {
    const mounted = mountInApp(SettingsAppearance)
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.text()).not.toContain('Customize tokens…')
    expect(wrapper.find('#appearance-theme-editor').exists()).toBe(true)

    const editor = wrapper.find('[aria-label="Theme tokens"]')
    expect(editor.exists()).toBe(true)

    const tabLabels = editor.findAll('[role="tab"]').map((tab) => tab.text().trim())
    for (const group of TOKEN_GROUPS) {
      expect(tabLabels.some((label) => label.startsWith(group.label))).toBe(true)
    }
  })

  it('switches categories and filters across all categories for search, Yours, and Revert all', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    settings._applyChanged({
      'theme.overrides': {
        'shape.radius': '0.5rem',
        'motion.duration': '120ms'
      }
    })

    const mounted = mountInApp(SettingsAppearance, { pinia })
    wrapper = mounted.wrapper
    await settle()

    const editor = wrapper.find('[aria-label="Theme tokens"]')
    // Default tab is the first group (`color`), so `shape.radius` is not shown yet.
    expect(editor.find('[data-token-id="color.primary"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(false)

    // Switch to Shape tab.
    const shapeTab = editor.findAll('[role="tab"]').find((tab) => tab.text().startsWith('Shape'))
    expect(shapeTab).toBeDefined()
    shapeTab!.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    await shapeTab!.trigger('click')
    await settle()
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="motion.duration"]').exists()).toBe(false)

    // Switch to Motion tab.
    const motionTab = editor.findAll('[role="tab"]').find((tab) => tab.text().startsWith('Motion'))
    expect(motionTab).toBeDefined()
    motionTab!.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    await motionTab!.trigger('click')
    await settle()
    expect(editor.find('[data-token-id="motion.duration"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(false)

    // Search spans all categories even while Motion is active.
    const searchInput = editor.find<HTMLInputElement>('input[aria-label="Search theme tokens"]')
    await searchInput.setValue('radius')
    await settle()
    expect(editor.text()).toContain('Showing matches across all categories')
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(true)

    // Clear search and test Yours (2) filter across categories.
    await searchInput.setValue('')
    await settle()
    const yoursBtn = editor.findAll('button').find((btn) => btn.text().includes('Yours (2)'))
    expect(yoursBtn).toBeDefined()
    await yoursBtn!.trigger('click')
    await settle()
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="motion.duration"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="color.primary"]').exists()).toBe(false)

    // Revert all clears every override immediately.
    const revertAllBtn = editor
      .findAll('button')
      .find((btn) => btn.text().includes('Revert all (2)'))
    expect(revertAllBtn).toBeDefined()
    await revertAllBtn!.trigger('click')
    await settle()
    expect(settings.get('theme.overrides')).toEqual({})
  })

  it('shows dirty state and invokes Save, Revert, Save As, Import, and Export in ThemeBar', async () => {
    const saved = makeCustomTheme()
    api.themesList = vi.fn(async () => [saved])

    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    settings._applyChanged({
      'theme.activeCustomId': saved.id,
      'theme.name': 'kleron',
      'appearance.colorMode': 'dark',
      'theme.darkSurface': 'default',
      'theme.overrides': {
        'shape.radius': '0.75rem'
      }
    })

    const mounted = mountInApp(SettingsAppearance, { pinia })
    wrapper = mounted.wrapper
    await settle()

    const customThemes = useCustomThemesStore()
    expect(customThemes.activeTheme?.id).toBe(saved.id)
    expect(customThemes.isDirty).toBe(true)

    const themeBar = wrapper.find('[data-theme-bar]')
    expect(themeBar.find('[data-theme-dirty]').text()).toContain('Modified')

    // Trigger Save.
    const saveBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Save')
    expect(saveBtn).toBeDefined()
    await saveBtn!.trigger('click')
    await settle()
    expect(api.themesSave).toHaveBeenCalledTimes(1)

    // Dirty again so Revert is shown.
    await settings.set('theme.overrides', { 'shape.radius': '1rem' })
    await settle()
    const revertBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Revert')
    expect(revertBtn).toBeDefined()
    await revertBtn!.trigger('click')
    await settle()
    expect(settings.get('theme.overrides')).toEqual({ 'shape.radius': '0.75rem' })

    // Trigger Import & Export.
    const importBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Import…')
    const exportBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Export')
    await importBtn!.trigger('click')
    await exportBtn!.trigger('click')
    await settle()
    expect(api.themesImport).toHaveBeenCalledTimes(1)
    expect(api.themesExport).toHaveBeenCalledTimes(1)

    // Open Save As modal and submit a new portable theme.
    const saveAsBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Save As…')
    await saveAsBtn!.trigger('click')
    await settle()
    const nameInput = document.body.querySelector<HTMLInputElement>(
      '#custom-theme-form input[placeholder="e.g. Midnight Amber"]'
    )
    expect(nameInput).not.toBeNull()
    nameInput!.value = 'Oceanic Slate'
    nameInput!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    const form = document.body.querySelector<HTMLFormElement>('#custom-theme-form')
    expect(form).not.toBeNull()
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()
    expect(api.themesSave).toHaveBeenCalledTimes(2)
  })

  it('toggles Depth, Sheen, and Glass in ThemePolishStrip and updates preview badges', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()

    const mounted = mountInApp(SettingsAppearance, { pinia })
    wrapper = mounted.wrapper
    await settle()

    const polishStrip = wrapper.find('[data-theme-polish-strip]')
    const previewStrip = wrapper.find('[data-theme-preview-strip]')
    expect(previewStrip.text()).toContain('Flat')

    for (const [id, key, label] of [
      ['depth', 'appearance.polish.depth', 'Depth'],
      ['sheen', 'appearance.polish.sheen', 'Sheen'],
      ['glass', 'appearance.polish.glass', 'Glass']
    ] as const) {
      const card = polishStrip.find(`[data-polish-card="${id}"]`)
      expect(card.exists()).toBe(true)
      const toggle = card.find('button[role="switch"]')
      expect(toggle.exists()).toBe(true)
      await toggle.trigger('click')
      await settle()
      expect(settings.get(key)).toBe(true)
      expect(previewStrip.find('[data-preview-toggle]').text()).toContain(label)
    }
  })

  it('renders the ThemePreviewStrip tiles and collapses/expands via its toggle', async () => {
    const mounted = mountInApp(SettingsAppearance)
    wrapper = mounted.wrapper
    await settle()

    const strip = wrapper.find('[data-theme-preview-strip]')
    expect(strip.find('[data-preview-tile="controls"]').exists()).toBe(true)
    expect(strip.find('[data-preview-tile="chat"]').exists()).toBe(true)
    expect(strip.find('[data-preview-tile="code"]').exists()).toBe(true)

    const syntaxLines = strip.find('[data-preview-syntax]').text().trim().split('\n')
    expect(syntaxLines).toHaveLength(4)

    const toggle = strip.find('[data-preview-toggle]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    await settle()
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    await settle()
    expect(toggle.attributes('aria-expanded')).toBe('true')
  })
})
