import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import SettingControl from '@renderer/components/settings/SettingControl.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('SettingControl — declarative bounded settings controls (WS64-3)', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({
      settingsSet: vi.fn(async () => ({ ok: true }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('renders a USlider with an inline bounded numeric input for bounded numeric settings', async () => {
    const mounted = mountInApp(SettingControl, {
      props: { settingKey: 'editor.fontSize' }
    })
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    await settle()

    expect(wrapper.find('[data-setting-control="slider"]').exists()).toBe(true)
    const input = wrapper.find<HTMLInputElement>('input[data-setting-readout]')
    expect(input.exists()).toBe(true)
    expect(input.element.value).toBe('14')
    expect(wrapper.find('[data-setting-unit]').text()).toBe('px')

    const slider = wrapper.findComponent({ name: 'Slider' })
    expect(slider.exists()).toBe(true)
    expect(slider.props('min')).toBe(8)
    expect(slider.props('max')).toBe(32)
    expect(slider.props('step')).toBe(1)

    // Updating the slider updates store optimistically and refreshes the input value.
    slider.vm.$emit('update:modelValue', 20)
    await settle()
    expect(settings.get('editor.fontSize')).toBe(20)
    expect(input.element.value).toBe('20')

    // Clamps out-of-range values to metadata max/min and unwraps single-element arrays.
    slider.vm.$emit('update:modelValue', [999])
    await settle()
    expect(settings.get('editor.fontSize')).toBe(32)
    expect(input.element.value).toBe('32')

    // Typing an exact bounded value updates the slider and store; out-of-range values clamp on commit.
    await input.trigger('focus')
    await input.setValue('18')
    await settle()
    expect(settings.get('editor.fontSize')).toBe(18)

    await input.setValue('999')
    await input.trigger('blur')
    await settle()
    expect(settings.get('editor.fontSize')).toBe(32)
    expect(input.element.value).toBe('32')
  })

  it('saves nothing when a slider box is focused and left unedited', async () => {
    wrapper = mountInApp(SettingControl, { props: { settingKey: 'editor.fontSize' } }).wrapper
    const input = wrapper.find('input[data-setting-readout]')
    await input.trigger('focus')
    await input.trigger('blur')
    await settle()
    expect(window.api.settingsSet).not.toHaveBeenCalled()
  })

  it('puts the old value back on Escape in a slider box', async () => {
    wrapper = mountInApp(SettingControl, { props: { settingKey: 'editor.fontSize' } }).wrapper
    const input = wrapper.find<HTMLInputElement>('input[data-setting-readout]')
    await input.trigger('focus')
    await input.setValue('18')
    await input.trigger('keydown', { key: 'Enter' })
    await input.setValue('20')
    await input.trigger('keydown', { key: 'Escape' })
    await settle()
    expect(useSettingsStore().get('editor.fontSize')).toBe(18)
    expect(input.element.value).toBe('18')
  })

  it('shows the word a formatter gives a value, such as Off for 0', async () => {
    const settingKey = 'agents.delegator.idleTimeoutSeconds'
    const formatValue = (v: number): string => (v === 0 ? 'Off' : `${v}s`)
    wrapper = mountInApp(SettingControl, { props: { settingKey, formatValue } }).wrapper
    void useSettingsStore().set(settingKey, 0)
    await settle()
    expect(wrapper.find('[data-setting-unit]').text()).toBe('Off')
    void useSettingsStore().set(settingKey, 60)
    await settle()
    expect(wrapper.find('[data-setting-unit]').text()).toBe('s')
  })

  it('applies displayScale to the number input: shows GB, stores MiB', async () => {
    const mounted = mountInApp(SettingControl, {
      props: {
        settingKey: 'ollama.diskBudgetMiB',
        control: 'input',
        displayScale: 1 / 1024,
        modelValue: 16384
      }
    })
    wrapper = mounted.wrapper
    await settle()
    const input = wrapper.findComponent({ name: 'InputNumber' })
    expect(input.exists()).toBe(true)
    expect(input.props('modelValue')).toBe(16)
    expect(input.props('max')).toBe(10240)

    input.vm.$emit('update:modelValue', 8)
    await settle()
    expect(wrapper.findComponent(SettingControl).emitted('update:modelValue')?.at(-1)).toEqual([
      8192
    ])
  })

  it('renders a segmented toggle group with ARIA radio semantics and keyboard navigation for concise enums', async () => {
    const mounted = mountInApp(SettingControl, {
      props: {
        settingKey: 'editor.lineNumbers',
        items: [
          { label: 'On', value: 'on' },
          { label: 'Off', value: 'off' },
          { label: 'Relative', value: 'relative' }
        ]
      }
    })
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    await settle()

    const group = wrapper.find('[data-setting-control="segmented"]')
    expect(group.exists()).toBe(true)
    expect(group.attributes('role')).toBe('radiogroup')

    const onBtn = wrapper.find('[data-setting-option="on"]')
    const offBtn = wrapper.find('[data-setting-option="off"]')
    const relBtn = wrapper.find('[data-setting-option="relative"]')
    expect(onBtn.attributes('aria-checked')).toBe('true')
    expect(offBtn.attributes('aria-checked')).toBe('false')

    // Click selects the option and persists to settings store.
    await relBtn.trigger('click')
    await settle()
    expect(settings.get('editor.lineNumbers')).toBe('relative')
    expect(relBtn.attributes('aria-checked')).toBe('true')
    expect(onBtn.attributes('aria-checked')).toBe('false')

    // ArrowRight wraps from last option back to first.
    await relBtn.trigger('keydown', { key: 'ArrowRight' })
    await settle()
    expect(settings.get('editor.lineNumbers')).toBe('on')
    expect(onBtn.attributes('aria-checked')).toBe('true')

    // ArrowLeft wraps back to last option.
    await onBtn.trigger('keydown', { key: 'ArrowLeft' })
    await settle()
    expect(settings.get('editor.lineNumbers')).toBe('relative')
  })

  it('renders USelect for large enums and explicit uiControl: "select" settings', async () => {
    const mounted = mountInApp(SettingControl, {
      props: {
        settingKey: 'chat.effortCeiling',
        items: [
          { label: 'Unlimited', value: 'unlimited' },
          { label: 'Ultracode', value: 'ultracode' },
          { label: 'Max', value: 'max' },
          { label: 'XHigh', value: 'xhigh' },
          { label: 'High', value: 'high' },
          { label: 'Medium', value: 'medium' },
          { label: 'Low', value: 'low' }
        ]
      }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(wrapper.find('[data-setting-control="select"]').exists()).toBe(true)
    expect(wrapper.find('[data-setting-control="segmented"]').exists()).toBe(false)
  })

  it('renders UInputNumber for uiControl: "input" and unbounded numeric keys, clamping and defaulting on clear', async () => {
    const mounted = mountInApp(SettingControl, {
      props: { settingKey: 'terminal.scrollback' }
    })
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    await settle()

    expect(wrapper.find('[data-setting-control="input"]').exists()).toBe(true)
    expect(wrapper.find('[data-setting-control="slider"]').exists()).toBe(false)

    const inputNum = wrapper.findComponent({ name: 'InputNumber' })
    expect(inputNum.exists()).toBe(true)
    expect(inputNum.props('min')).toBe(100)
    expect(inputNum.props('max')).toBe(100000)

    inputNum.vm.$emit('update:modelValue', 999_999)
    await settle()
    expect(settings.get('terminal.scrollback')).toBe(100_000)

    // Clearing the field restores the metadata default (5000).
    inputNum.vm.$emit('update:modelValue', null)
    await settle()
    expect(settings.get('terminal.scrollback')).toBe(5000)
  })

  it('shows a size stored in MiB as GB and keeps it when the field is only visited', async () => {
    const mounted = mountInApp(SettingControl, {
      props: { settingKey: 'ollama.diskBudgetMiB', control: 'input', displayScale: 1 / 1024 }
    })
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    await settings.set('ollama.diskBudgetMiB', 10_000)
    await settle()

    const input = wrapper.find<HTMLInputElement>('input')
    expect(input.element.value).toBe('9.766')
    await input.trigger('focus')
    await input.trigger('blur')
    await settle()
    expect(settings.get('ollama.diskBudgetMiB')).toBe(10_000)

    // Half a gigabyte is a fair thing to ask for, and what is stored stays a whole number.
    await input.setValue('1.55')
    await input.trigger('blur')
    await settle()
    expect(settings.get('ollama.diskBudgetMiB')).toBe(1587)
  })

  it('supports displayScale and controlled v-model mode without mutating store', async () => {
    const onUpdate = vi.fn()
    const mounted = mountInApp(SettingControl, {
      props: {
        settingKey: 'antigravity.turnTimeoutMs',
        modelValue: 120_000,
        displayScale: 0.001,
        unit: 's',
        'onUpdate:modelValue': onUpdate
      }
    })
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    await settle()

    const input = wrapper.find<HTMLInputElement>('input[data-setting-readout]')
    expect(input.element.value).toBe('120')
    expect(wrapper.find('[data-setting-unit]').text()).toBe('s')

    // Typing seconds converts back to stored milliseconds via displayScale.
    await input.trigger('focus')
    await input.setValue('90')
    await input.trigger('blur')
    await settle()
    expect(onUpdate).toHaveBeenCalledWith(90_000)

    const slider = wrapper.findComponent({ name: 'Slider' })
    slider.vm.$emit('update:modelValue', 180_000)
    await settle()

    expect(onUpdate).toHaveBeenCalledWith(180_000)
    // Store remains at its default because controlled mode delegates persistence to parent.
    expect(settings.get('antigravity.turnTimeoutMs')).toBe(120_000)
  })
})
