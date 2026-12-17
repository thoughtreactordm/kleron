import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import KeyboardShortcutsSettings from '@renderer/components/KeyboardShortcutsSettings.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('KeyboardShortcutsSettings (WS56-8)', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({ platform: 'darwin' })
  })

  afterEach(() => {
    vi.useRealTimers()
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('renders macOS keycaps (⌘, ⌃, ⌥, ⇧) including raw_ctrl_` for Terminal Toggle', async () => {
    ;({ wrapper } = mountInApp(KeyboardShortcutsSettings))
    await settle()

    const text = wrapper.text()
    expect(text).toContain('⌘')
    expect(text).toContain('⌃')
    expect(text).toContain('⌥')
    expect(text).toContain('⇧')

    const terminalRow = wrapper
      .findAll('tbody tr')
      .find((tr) => tr.text().includes('Terminal: Toggle'))
    expect(terminalRow).toBeDefined()
    expect(terminalRow!.text()).toContain('⌃')
    expect(terminalRow!.text()).toContain('`')
  })

  it('records macOS Cmd+key as primary ctrl_* and physical Control+key as raw_ctrl_*', async () => {
    ;({ wrapper } = mountInApp(KeyboardShortcutsSettings))
    const settings = useSettingsStore()
    await settle()

    vi.useFakeTimers()

    // Click the binding button for git.pull (unbound by default)
    const gitPullRow = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('Git: Pull'))
    expect(gitPullRow).toBeDefined()
    await gitPullRow!.find('button').trigger('click')
    await nextTick()

    // Press Cmd+Shift+U on macOS -> should record as ctrl_shift_u (not meta_shift_u)
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'U',
        code: 'KeyU',
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    vi.advanceTimersByTime(2100)
    await nextTick()

    expect((settings.get('shortcuts') as Record<string, string>)['git.pull']).toBe('ctrl_shift_u')

    // Click binding button for git.push and press physical Control+` -> should record raw_ctrl_`
    const gitPushRow = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('Git: Push'))
    await gitPushRow!.find('button').trigger('click')
    await nextTick()

    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '`',
        code: 'Backquote',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    vi.advanceTimersByTime(2100)
    vi.useRealTimers()
    await settle()

    // Conflict modal opens because terminal.toggle defaults to raw_ctrl_` on darwin
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Binding conflict')
    expect(dialog?.textContent).toContain('Terminal: Toggle')
  })

  it('shows inline conflict badges for same-scope duplicates and filters on click', async () => {
    ;({ wrapper } = mountInApp(KeyboardShortcutsSettings))
    const settings = useSettingsStore()
    // Seed a same-scope conflict directly (e.g. from persisted settings)
    settings.set('shortcuts', {
      'git.pull': 'ctrl_alt_shift_u',
      'git.push': 'ctrl_alt_shift_u'
    })
    await settle()

    const conflictBtn = wrapper.find('button[aria-label*="Filter conflicting bindings"]')
    expect(conflictBtn.exists()).toBe(true)
    expect(conflictBtn.text()).toContain('Conflict')

    await conflictBtn.trigger('click')
    await settle()

    const visibleRows = wrapper.findAll('tbody tr')
    expect(visibleRows).toHaveLength(2)
    expect(wrapper.text()).toContain('Git: Pull')
    expect(wrapper.text()).toContain('Git: Push')
  })

  it('resets all overrides via Reset to platform defaults confirmation modal', async () => {
    ;({ wrapper } = mountInApp(KeyboardShortcutsSettings))
    const settings = useSettingsStore()
    settings.set('shortcuts', { 'git.pull': 'ctrl_alt_u' })
    await settle()

    const resetBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('Reset to platform defaults'))
    expect(resetBtn).toBeDefined()
    expect(resetBtn!.attributes('disabled')).toBeUndefined()

    await resetBtn!.trigger('click')
    await settle()

    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Reset to platform defaults?')
    expect(dialog?.textContent).toContain('macOS')

    const confirmBtn = [...dialog!.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Reset to platform defaults')
    )
    expect(confirmBtn).toBeDefined()
    confirmBtn!.click()
    await settle()

    expect(settings.get('shortcuts')).toEqual({})
  })

  it('lists CodeMirror editor commands in the main rebindable table with shadowed-by-global hints', async () => {
    ;({ wrapper } = mountInApp(KeyboardShortcutsSettings))
    const settings = useSettingsStore()
    await settle()

    // No separate read-only Editor Commands section anymore
    expect(wrapper.text()).not.toContain('Not rebindable yet')

    const toggleCommentRow = wrapper
      .findAll('tbody tr')
      .find((tr) => tr.text().includes('Editor: Toggle Comment'))
    expect(toggleCommentRow).toBeDefined()
    expect(toggleCommentRow!.text()).toContain('Editor')

    vi.useFakeTimers()
    await toggleCommentRow!.find('button').trigger('click')
    await nextTick()

    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '/',
        code: 'Slash',
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    vi.advanceTimersByTime(2100)
    vi.useRealTimers()
    await settle()

    expect((settings.get('shortcuts') as Record<string, string>)['editor.toggleComment']).toBe(
      'ctrl_shift_/'
    )

    // Editor: Fold defaults to ctrl_alt_[ on macOS, shadowed by global Panel: Previous Group
    const shadowBtn = wrapper.find('button[aria-label*="Filter shadowed binding"]')
    expect(shadowBtn.exists()).toBe(true)
    expect(shadowBtn.text()).toContain('Shadowed by')
  })
})
