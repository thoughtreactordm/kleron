import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { KANBAN_CARD_PROPERTIES, KANBAN_CARD_PROPERTY_PRESETS } from '@shared/kanban'
import SettingsKanban from '@renderer/components/settings/SettingsKanban.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('SettingsKanban — Card Properties overhaul', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('renders grouped single-column rows with live count badge and preset feedback', async () => {
    const mounted = mountInApp(SettingsKanban)
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    settings.set('kanban.enabled', true)
    settings.set('kanban.cardProperties', { ...KANBAN_CARD_PROPERTY_PRESETS.default })
    await settle()

    // Grouped into Identity, Workflow, Live Signals
    expect(wrapper.find('[data-card-property-group="identity"]').exists()).toBe(true)
    expect(wrapper.find('[data-card-property-group="workflow"]').exists()).toBe(true)
    expect(wrapper.find('[data-card-property-group="live"]').exists()).toBe(true)

    // All 11 properties rendered as individual rows
    for (const key of KANBAN_CARD_PROPERTIES) {
      expect(wrapper.find(`[data-card-property-row="${key}"]`).exists()).toBe(true)
    }

    // Default preset is active (8 of 11 shown) and Custom badge is hidden
    expect(wrapper.find('[data-card-property-preset="default"]').attributes('aria-pressed')).toBe(
      'true'
    )
    expect(wrapper.find('[data-card-property-custom]').exists()).toBe(false)
    expect(wrapper.find('[data-card-property-count]').text()).toContain(
      `8 of ${KANBAN_CARD_PROPERTIES.length} shown`
    )

    // Switching to Minimal updates preset feedback and live count (3 of 11 shown)
    await wrapper.find('[data-card-property-preset="minimal"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-card-property-preset="minimal"]').attributes('aria-pressed')).toBe(
      'true'
    )
    expect(wrapper.find('[data-card-property-count]').text()).toContain(
      `3 of ${KANBAN_CARD_PROPERTIES.length} shown`
    )

    // Switching to All shows all 11
    await wrapper.find('[data-card-property-preset="all"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-card-property-preset="all"]').attributes('aria-pressed')).toBe(
      'true'
    )
    expect(wrapper.find('[data-card-property-count]').text()).toContain(
      `${KANBAN_CARD_PROPERTIES.length} of ${KANBAN_CARD_PROPERTIES.length} shown`
    )

    // Customizing a single toggle clears active preset and shows Custom badge
    settings.set('kanban.cardProperties', {
      ...KANBAN_CARD_PROPERTY_PRESETS.all,
      excerpt: false
    })
    await settle()
    expect(wrapper.find('[data-card-property-preset="all"]').attributes('aria-pressed')).toBe(
      'false'
    )
    expect(wrapper.find('[data-card-property-custom]').exists()).toBe(true)
    expect(wrapper.find('[data-card-property-count]').text()).toContain(
      `10 of ${KANBAN_CARD_PROPERTIES.length} shown`
    )
  })
})
