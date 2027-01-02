import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import SettingsField from '@renderer/components/settings/SettingsField.vue'
import SettingsBanner from '@renderer/components/settings/SettingsBanner.vue'
import SettingsStatusSlot from '@renderer/components/settings/SettingsStatusSlot.vue'
import { settingLabel } from '@renderer/composables/useSettingsFields'
import { mountInApp, settle } from '@renderer/__tests__/mount'

describe('SettingsField', () => {
  const activeWrappers: Array<{ unmount: () => void }> = []

  afterEach(() => {
    while (activeWrappers.length > 0) activeWrappers.pop()?.unmount()
    document.body.innerHTML = ''
  })

  it('derives label and (?) help tooltip from settingKey without rendering inline description', async () => {
    const { wrapper } = mountInApp(SettingsField, {
      props: { settingKey: 'startup.reopenLastProject' },
      slots: { default: () => h('input', { type: 'checkbox' }) }
    })
    activeWrappers.push(wrapper)
    await settle()

    const expectedLabel = settingLabel('startup.reopenLastProject')
    const label = wrapper.find('[data-slot="label"]')
    expect(label.exists()).toBe(true)
    expect(label.text()).toBe(expectedLabel)

    // No inline description rendered by default
    expect(wrapper.find('[data-slot="description"]').exists()).toBe(false)

    // Keyboard-accessible (?) trigger outside <label> with aria-label and aria-describedby
    const helpBtn = wrapper.find('button[data-setting-help-trigger]')
    expect(helpBtn.exists()).toBe(true)
    expect(label.find('button').exists()).toBe(false)
    expect(helpBtn.attributes('aria-label')).toBe(`Help: ${expectedLabel}`)
    const describedBy = helpBtn.attributes('aria-describedby')
    expect(describedBy).toBeTruthy()
    const srText = wrapper.find(`#${CSS.escape(describedBy!)}`)
    expect(srText.exists()).toBe(true)
    expect(srText.text().trim().length).toBeGreaterThan(0)

    // Hidden at rest on hover-capable devices, revealed on row hover/focus and while open
    expect(helpBtn.classes()).toContain('group-hover/setting-row:opacity-100')
    expect(helpBtn.classes()).toContain('group-focus-within/setting-row:opacity-100')

    // Clicking (?) opens a full, non-truncated help popover card and keeps trigger visible
    await helpBtn.trigger('click')
    await settle()
    expect(helpBtn.classes()).toContain('opacity-100')
    const content = document.body.querySelector('[data-setting-help-content]')
    expect(content).not.toBeNull()
    expect(content?.textContent?.trim()).toBe(srText.text().trim())
    expect(content?.className).toContain('whitespace-normal')
    expect(content?.className).not.toContain('truncate')
  })

  it('omits the (?) trigger when help is false or absent', async () => {
    const { wrapper } = mountInApp(SettingsField, {
      props: { settingKey: 'startup.reopenLastProject', help: false },
      slots: { default: () => h('input') }
    })
    activeWrappers.push(wrapper)
    await settle()

    expect(wrapper.find('button[data-setting-help-trigger]').exists()).toBe(false)
  })

  it('renders opt-in inlineHint as UFormField description and forwards error', async () => {
    const { wrapper } = mountInApp(SettingsField, {
      props: {
        label: 'API URL',
        help: 'Base endpoint for requests.',
        inlineHint: 'Format: https://example.com',
        error: 'Must start with https://'
      },
      slots: { default: () => h('input') }
    })
    activeWrappers.push(wrapper)
    await settle()

    expect(wrapper.find('[data-slot="description"]').text()).toBe('Format: https://example.com')
    expect(wrapper.find('[data-slot="error"]').text()).toBe('Must start with https://')
    expect(wrapper.find('button[data-setting-help-trigger]').exists()).toBe(true)
  })

  it('uses a popover when #help slot is provided for links or interactive details', async () => {
    const { wrapper } = mountInApp(SettingsField, {
      props: { label: 'Token' },
      slots: {
        help: () => h('a', { href: '#docs' }, 'Read setup guide'),
        default: () => h('input')
      }
    })
    activeWrappers.push(wrapper)
    await settle()

    const helpBtn = wrapper.find('button[data-setting-help-trigger]')
    expect(helpBtn.exists()).toBe(true)
    await helpBtn.trigger('click')
    await settle()
    expect(document.body.textContent).toContain('Read setup guide')
  })
})

describe('SettingsBanner', () => {
  const activeWrappers: Array<{ unmount: () => void }> = []

  afterEach(() => {
    while (activeWrappers.length > 0) activeWrappers.pop()?.unmount()
    document.body.innerHTML = ''
  })

  it('applies canonical ARIA roles per tone and emits retry when enabled', async () => {
    const onRetry = vi.fn()
    const { wrapper } = mountInApp(SettingsBanner, {
      props: {
        tone: 'error',
        title: 'Load failed',
        description: 'Could not read config.',
        retry: true,
        onRetry
      }
    })
    activeWrappers.push(wrapper)
    await settle()

    const alert = wrapper.find('[role="alert"]')
    expect(alert.exists()).toBe(true)
    expect(wrapper.text()).toContain('Load failed')
    expect(wrapper.text()).toContain('Could not read config.')

    const retryBtn = wrapper.findAll('button').find((b) => b.text().includes('Retry'))
    expect(retryBtn).toBeDefined()
    await retryBtn!.trigger('click')
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('supports neutral/warning/info tones with role="status" and toggles visibility via show', async () => {
    const show = ref(false)
    const Host = defineComponent({
      setup: () => () =>
        h(SettingsBanner, {
          show: show.value,
          tone: 'neutral',
          title: 'Feature is off'
        })
    })
    const { wrapper } = mountInApp(Host)
    activeWrappers.push(wrapper)
    await settle()

    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    show.value = true
    await settle()
    expect(wrapper.find('[role="status"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Feature is off')
  })

  it('toggles collapsible details inside an info banner', async () => {
    const { wrapper } = mountInApp(SettingsBanner, {
      props: {
        tone: 'info',
        title: 'Account notice',
        description: 'Short summary.',
        detail: 'Full legal disclosure copy.',
        detailLabel: 'Terms'
      }
    })
    activeWrappers.push(wrapper)
    await settle()

    expect(wrapper.find('[data-banner-detail]').exists()).toBe(false)
    const toggle = wrapper.find('[data-banner-detail-toggle]')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    await settle()
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-banner-detail]').text()).toContain('Full legal disclosure copy.')
  })
})

describe('SettingsStatusSlot', () => {
  const activeWrappers: Array<{ unmount: () => void }> = []

  afterEach(() => {
    while (activeWrappers.length > 0) activeWrappers.pop()?.unmount()
    document.body.innerHTML = ''
  })

  it('reserves inline space when empty and announces ok/error results', async () => {
    const ok = ref(true)
    const message = ref<string | null>(null)
    const Host = defineComponent({
      setup: () => () => h(SettingsStatusSlot, { ok: ok.value, message: message.value })
    })
    const { wrapper } = mountInApp(Host)
    activeWrappers.push(wrapper)
    await settle()

    const slot = wrapper.find('[data-settings-status-slot]')
    expect(slot.exists()).toBe(true)
    expect(slot.attributes('aria-live')).toBe('polite')
    expect(slot.find('[role="status"]').exists()).toBe(false)

    ok.value = false
    message.value = 'Auth failed'
    await settle()
    expect(slot.find('[role="alert"]').text()).toContain('Auth failed')

    ok.value = true
    message.value = 'Connected'
    await settle()
    expect(slot.find('[role="status"]').text()).toContain('Connected')
  })
})
