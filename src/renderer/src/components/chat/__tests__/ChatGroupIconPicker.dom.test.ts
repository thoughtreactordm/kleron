import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import ChatGroupIconPicker from '../ChatGroupIconPicker.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper | null = null

beforeEach(() => {
  stubWindowApi()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('ChatGroupIconPicker', () => {
  it('opens the popover, filters Lucide icons, and emits select on icon click', async () => {
    ;({ wrapper } = mountInApp(ChatGroupIconPicker, {
      props: {
        iconKind: 'lucide',
        iconValue: 'i-lucide-folder',
        color: 'emerald'
      }
    }))
    await settle()

    const trigger = wrapper.find('[data-chat-group-icon-trigger]')
    expect(trigger.attributes('aria-label')).toBe('Choose group icon and color')
    await trigger.trigger('click')
    await settle()

    const popover = document.body.querySelector('[data-chat-group-icon-popover]')
    expect(popover).not.toBeNull()

    const listbox = popover!.querySelector('[role="listbox"][aria-label="Icons"]')
    expect(listbox).not.toBeNull()

    const selectedFolder = popover!.querySelector('[data-chat-group-icon-option="i-lucide-folder"]')
    expect(selectedFolder?.getAttribute('aria-selected')).toBe('true')

    const searchInput = popover!.querySelector<HTMLInputElement>(
      '[data-chat-group-icon-search] input, input[aria-label="Search icons"]'
    )
    expect(searchInput).not.toBeNull()
    searchInput!.value = 'rocket'
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const visibleOptions = popover!.querySelectorAll('[data-chat-group-icon-option]')
    expect(visibleOptions.length).toBe(1)

    const rocketBtn = popover!.querySelector<HTMLButtonElement>(
      '[data-chat-group-icon-option="i-lucide-rocket"]'
    )
    expect(rocketBtn).not.toBeNull()
    rocketBtn!.click()
    await settle()

    const picker = wrapper.findComponent(ChatGroupIconPicker)
    expect(picker.emitted('select')?.[0]).toEqual([
      { iconKind: 'lucide', iconValue: 'i-lucide-rocket', color: 'emerald' }
    ])
  })

  it('switches to Emoji tab, selects curated emoji, and supports free-input emoji', async () => {
    ;({ wrapper } = mountInApp(ChatGroupIconPicker, {
      props: {
        iconKind: 'lucide',
        iconValue: 'i-lucide-folder',
        color: null,
        open: true
      }
    }))
    await settle()

    const tabs = [...document.body.querySelectorAll<HTMLElement>('[role="tab"]')]
    const emojiTab = tabs.find((t) => t.textContent?.includes('Emoji'))
    expect(emojiTab).toBeDefined()
    emojiTab!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    emojiTab!.click()
    await settle()

    const emojiPanel = document.body.querySelector('[data-chat-group-emoji-panel]')
    expect(emojiPanel).not.toBeNull()

    const rocketEmoji = emojiPanel!.querySelector<HTMLButtonElement>(
      '[data-chat-group-emoji-option="🚀"]'
    )
    expect(rocketEmoji?.getAttribute('role')).toBe('option')
    rocketEmoji!.click()
    await settle()

    const input = emojiPanel!.querySelector<HTMLInputElement>(
      '[data-chat-group-emoji-input] input, input[aria-label="Custom emoji"]'
    )
    expect(input).not.toBeNull()
    input!.value = '🦊 extra'
    input!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const applyBtn = emojiPanel!.querySelector<HTMLButtonElement>('[data-chat-group-emoji-apply]')
    expect(applyBtn?.disabled).toBe(false)
    applyBtn!.click()
    await settle()

    const emitted = wrapper.findComponent(ChatGroupIconPicker).emitted('select')
    expect(emitted).toEqual([
      [{ iconKind: 'emoji', iconValue: '🚀', color: null }],
      [{ iconKind: 'emoji', iconValue: '🦊', color: null }]
    ])
  })

  it('exposes accessible radiogroup for semantic color swatches and emits selected color', async () => {
    ;({ wrapper } = mountInApp(ChatGroupIconPicker, {
      props: {
        iconKind: 'lucide',
        iconValue: 'i-lucide-bug',
        color: 'rose',
        open: true
      }
    }))
    await settle()

    const radiogroup = document.body.querySelector('[role="radiogroup"][aria-label="Group color"]')
    expect(radiogroup).not.toBeNull()

    const roseSwatch = radiogroup!.querySelector<HTMLButtonElement>(
      '[data-chat-group-color="rose"]'
    )
    expect(roseSwatch?.getAttribute('role')).toBe('radio')
    expect(roseSwatch?.getAttribute('aria-checked')).toBe('true')

    const skySwatch = radiogroup!.querySelector<HTMLButtonElement>('[data-chat-group-color="sky"]')
    skySwatch!.click()
    await settle()

    const noneSwatch = radiogroup!.querySelector<HTMLButtonElement>(
      '[data-chat-group-color="none"]'
    )
    noneSwatch!.click()
    await settle()

    const emitted = wrapper.findComponent(ChatGroupIconPicker).emitted('select')
    expect(emitted).toEqual([
      [{ iconKind: 'lucide', iconValue: 'i-lucide-bug', color: 'sky' }],
      [{ iconKind: 'lucide', iconValue: 'i-lucide-bug', color: null }]
    ])
  })
})
