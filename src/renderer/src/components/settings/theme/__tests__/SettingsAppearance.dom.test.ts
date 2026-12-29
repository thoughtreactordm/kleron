import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useToast } from '@nuxt/ui/composables'
import { BUILT_IN_THEMES, TOKEN_GROUPS, type KleronThemeFile } from '@shared/theme'
import SettingsAppearance from '@renderer/components/settings/SettingsAppearance.vue'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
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

async function clickTab(wrapper: VueWrapper, labelPrefix: string): Promise<void> {
  const editor = wrapper.find('[aria-label="Theme tokens"]')
  const tab = editor.findAll('[role="tab"]').find((item) => item.text().startsWith(labelPrefix))
  expect(tab).toBeDefined()
  tab!.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  await tab!.trigger('click')
  await settle()
}

describe('SettingsAppearance — gallery overview and drill-in Theme Studio', () => {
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
    document.body.innerHTML = ''
  })

  it('renders mini-window theme cards for built-in and saved themes, no dropdown, and borderless polish switches', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()

    const mounted = mountInApp(SettingsAppearance, { pinia })
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.text()).not.toContain('Customize tokens…')
    expect(wrapper.find('[data-theme-gallery]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Active theme"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Theme tokens"]').exists()).toBe(false)

    for (const theme of BUILT_IN_THEMES) {
      expect(wrapper.find(`[data-theme-card="builtin:${theme.id}"]`).exists()).toBe(true)
    }
    expect(wrapper.find('[data-theme-card="custom:midnight-amber"]').exists()).toBe(true)

    // Clicking a built-in card switches theme directly.
    await wrapper.find('[data-theme-card="builtin:nocturne"]').trigger('click')
    await settle()
    expect(settings.get('theme.name')).toBe('nocturne')

    // Clicking a saved custom theme card activates it directly.
    await wrapper.find('[data-theme-card="custom:midnight-amber"]').trigger('click')
    await settle()
    expect(settings.get('theme.activeCustomId')).toBe('midnight-amber')

    // Borderless Polish switches on the overview toggle the store directly.
    const switches = wrapper.findAll('button[role="switch"]')
    expect(switches.length).toBeGreaterThanOrEqual(3)
    const depthLabel = wrapper
      .findAll('[data-slot="root"]')
      .find((el) => el.text().includes('Depth') && el.find('button[role="switch"]').exists())
    expect(depthLabel).toBeDefined()
    await depthLabel!.find('button[role="switch"]').trigger('click')
    await settle()
    expect(settings.get('appearance.polish.depth')).toBe(true)
  })

  it('drills into Theme Studio with breadcrumb, 8 token tabs, cross-category search, Yours, and Revert all', async () => {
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

    await wrapper.find('[data-open-theme-editor]').trigger('click')
    await settle()

    const editor = wrapper.find('[aria-label="Theme tokens"]')
    expect(editor.exists()).toBe(true)

    const tabLabels = editor.findAll('[role="tab"]').map((tab) => tab.text().trim())
    for (const group of TOKEN_GROUPS) {
      expect(tabLabels.some((label) => label.startsWith(group.label))).toBe(true)
    }

    // Default tab is `color`; Shape and Motion are hidden until selected.
    expect(editor.find('[data-token-id="color.primary"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(false)

    await clickTab(wrapper, 'Shape')
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="motion.duration"]').exists()).toBe(false)

    await clickTab(wrapper, 'Motion')
    expect(editor.find('[data-token-id="motion.duration"]').exists()).toBe(true)
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(false)

    // Cross-category search finds Shape tokens while Motion is selected.
    const searchInput = editor.find<HTMLInputElement>('input[aria-label="Search theme tokens"]')
    await searchInput.setValue('radius')
    await settle()
    expect(editor.text()).toContain('Showing matches across all categories')
    expect(editor.find('[data-token-id="shape.radius"]').exists()).toBe(true)

    // Clear search and test Yours (2) across categories.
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

    // Clicking the Appearance breadcrumb returns to the gallery overview.
    const backCrumb = wrapper.findAll('button').find((btn) => btn.text().trim() === 'Appearance')
    expect(backCrumb).toBeDefined()
    await backCrumb!.trigger('click')
    await settle()
    expect(wrapper.find('[data-theme-gallery]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Theme tokens"]').exists()).toBe(false)
  })

  it('supports Theme Action Bar Save/Revert/Save As/Import/Export and slim 2-pane Preview with Polish pills', async () => {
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

    // Open Theme Studio via deep-link item navigation (same path as Theme: Open Theme Editor).
    useSettingsNavigationStore().requestItem({ section: 'appearance', item: 'theme-editor' })
    await settle()

    const customThemes = useCustomThemesStore()
    expect(customThemes.activeTheme?.id).toBe(saved.id)
    expect(customThemes.isDirty).toBe(true)

    const themeBar = wrapper.find('[data-theme-bar]')
    expect(themeBar.exists()).toBe(true)
    expect(themeBar.find('[data-theme-dirty]').text()).toContain('Modified')

    const saveBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Save')
    await saveBtn!.trigger('click')
    await settle()
    expect(api.themesSave).toHaveBeenCalledTimes(1)

    await settings.set('theme.overrides', { 'shape.radius': '1rem' })
    await settle()
    const revertBtn = themeBar.findAll('button').find((btn) => btn.text().trim() === 'Revert')
    await revertBtn!.trigger('click')
    await settle()
    expect(settings.get('theme.overrides')).toEqual({ 'shape.radius': '0.75rem' })

    await themeBar
      .findAll('button')
      .find((btn) => btn.text().trim() === 'Import…')!
      .trigger('click')
    await themeBar
      .findAll('button')
      .find((btn) => btn.text().trim() === 'Export')!
      .trigger('click')
    await settle()
    expect(api.themesImport).toHaveBeenCalledTimes(1)
    expect(api.themesExport).toHaveBeenCalledTimes(1)

    await themeBar
      .findAll('button')
      .find((btn) => btn.text().trim() === 'Save As…')!
      .trigger('click')
    await settle()
    const nameInput = document.body.querySelector<HTMLInputElement>(
      '#custom-theme-form input[placeholder="e.g. Midnight Amber"]'
    )
    expect(nameInput).not.toBeNull()
    nameInput!.value = 'Oceanic Slate'
    nameInput!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    document.body
      .querySelector<HTMLFormElement>('#custom-theme-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()
    expect(api.themesSave).toHaveBeenCalledTimes(2)

    // Slim 2-pane preview vignette + polish pills do not collapse the preview.
    const strip = wrapper.find('[data-theme-preview-strip]')
    expect(strip.find('[data-preview-tile="controls"]').exists()).toBe(true)
    expect(strip.find('[data-preview-tile="code"]').exists()).toBe(true)
    expect(strip.find('[data-preview-syntax]').text().trim().split('\n')).toHaveLength(4)

    const toggle = strip.find('[data-preview-toggle]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    for (const [id, key] of [
      ['depth', 'appearance.polish.depth'],
      ['sheen', 'appearance.polish.sheen'],
      ['glass', 'appearance.polish.glass']
    ] as const) {
      await strip.find(`[data-polish-pill="${id}"]`).trigger('click')
      await settle()
      expect(settings.get(key)).toBe(true)
      expect(toggle.attributes('aria-expanded')).toBe('true')
    }

    await toggle.trigger('click')
    await settle()
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    await settle()
    expect(toggle.attributes('aria-expanded')).toBe('true')
  })

  it('renders Glass Window Transparency notes in the description slot instead of under the switch', async () => {
    api.glassWindowState = { seeThrough: true, support: 'compositor' }
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    settings._applyChanged({
      'appearance.polish.glass': true,
      'appearance.polish.glassCanvas': true
    })

    const mounted = mountInApp(SettingsAppearance, { pinia })
    wrapper = mounted.wrapper
    await settle()

    const canvasRow = wrapper
      .findAll('[data-slot="root"]')
      .find(
        (el) =>
          el.text().includes('Glass Window Transparency') &&
          el.find('[data-slot="description"]').exists()
      )
    expect(canvasRow).toBeDefined()
    expect(canvasRow!.find('[data-slot="help"]').exists()).toBe(false)
    expect(canvasRow!.find('[data-slot="description"]').text()).toContain(
      'Window translucency is active'
    )

    await canvasRow!.find('button[role="switch"]').trigger('click')
    await settle()
    expect(settings.get('appearance.polish.glassCanvas')).toBe(false)
    expect(canvasRow!.find('[data-slot="help"]').exists()).toBe(false)
    expect(canvasRow!.find('[data-slot="description"]').text()).toContain(
      'Canvas is solid immediately'
    )
  })

  it('supports Custom CSS kill-switch, inline editing, Edit in CodeMirror, and Reset CSS without losing text on toggle off (WS67-4)', async () => {
    api.themesOpenCssInEditor = vi.fn(async () => ({
      path: '/userData/themes/_draft.custom.css'
    }))

    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()

    const mounted = mountInApp(SettingsAppearance, { pinia })
    wrapper = mounted.wrapper
    await settle()

    const section = wrapper.find('[data-custom-css-section]')
    expect(section.exists()).toBe(true)

    const toggle = section.find('button[role="switch"]')
    expect(settings.get('theme.customCssEnabled')).toBe(false)
    await toggle.trigger('click')
    await settle()
    expect(settings.get('theme.customCssEnabled')).toBe(true)

    const textarea = section.find<HTMLTextAreaElement>('textarea[aria-label="Custom CSS"]')
    await textarea.setValue(':root { --ui-radius: 0.75rem; }')
    await new Promise((r) => setTimeout(r, 350))
    await settle()
    expect(settings.get('theme.customCss')).toBe(':root { --ui-radius: 0.75rem; }')

    // Toggling off disables without deleting CSS text.
    await toggle.trigger('click')
    await settle()
    expect(settings.get('theme.customCssEnabled')).toBe(false)
    expect(settings.get('theme.customCss')).toBe(':root { --ui-radius: 0.75rem; }')
    expect(textarea.element.value).toBe(':root { --ui-radius: 0.75rem; }')

    // Reset CSS clears the CSS text.
    await section.find('[data-reset-custom-css]').trigger('click')
    await settle()
    expect(settings.get('theme.customCss')).toBe('')
    expect(textarea.element.value).toBe('')
  })

  it('keeps Custom CSS, and does not say it was cleared, when Reset CSS could not save', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useSettingsStore()._applyChanged({ 'theme.customCss': 'a { color: red }' })
    wrapper = mountInApp(SettingsAppearance, { pinia }).wrapper
    useToast().clear()
    api.settingsSet = vi.fn(() => Promise.reject(new Error('disk full')))

    await wrapper.find('[data-reset-custom-css]').trigger('click')
    await settle()
    const css = wrapper.find<HTMLTextAreaElement>('textarea[aria-label="Custom CSS"]')
    expect(css.element.value).toBe('a { color: red }')
    expect(useToast().toasts.value.map((t) => t.title)).toEqual(["Couldn't clear Custom CSS"])
  })

  it('does not say tweaks were reverted when the revert could not save', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useSettingsStore()._applyChanged({ 'theme.overrides': { 'shape.radius': '1rem' } })
    wrapper = mountInApp(SettingsAppearance, { pinia }).wrapper
    await settle()
    useSettingsNavigationStore().requestItem({ section: 'appearance', item: 'theme-editor' })
    await settle()
    useToast().clear()
    api.settingsSet = vi.fn(() => Promise.reject(new Error('disk full')))

    const buttons = wrapper.find('[data-theme-bar]').findAll('button')
    await buttons.find((btn) => btn.text().trim() === 'Revert')!.trigger('click')
    await settle()
    expect(useToast().toasts.value).toHaveLength(1)
    expect(useToast().toasts.value[0].title).toMatch(/^Couldn't save/)
  })
})
