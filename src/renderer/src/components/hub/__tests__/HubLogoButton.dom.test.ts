import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const atHub = ref(false)
const open = ref(false)
const hubColumnExpanded = ref(false)
const attentionElsewhere = ref(false)
const attentionCount = ref(0)

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    atHub,
    open,
    hubColumnExpanded,
    attentionElsewhere,
    attentionCount,
    toggle: () => {
      if (atHub.value) hubColumnExpanded.value = !hubColumnExpanded.value
      else open.value = !open.value
    }
  })
}))

import HubLogoButton from '@renderer/components/hub/HubLogoButton.vue'

describe('HubLogoButton', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
    atHub.value = false
    open.value = false
    hubColumnExpanded.value = false
    attentionElsewhere.value = false
    attentionCount.value = 0
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it.each(['darwin', 'win32', 'linux'] as const)(
    'keeps the 64px (w-16) strip-aligned logo cell on %s',
    async (platform) => {
      stubWindowApi({ platform })
      ;({ wrapper } = mountInApp(HubLogoButton))
      await settle()

      const button = wrapper.find('button[aria-label="Spaces"]')
      const cell = button.element.parentElement as HTMLElement
      expect(cell.classList.contains('w-16')).toBe(true)
      expect(cell.classList.contains('w-13')).toBe(false)
      expect(cell.className).not.toContain('transition-[width]')
    }
  )

  it('does not shift or resize the cell when the Space Strip opens and closes', async () => {
    stubWindowApi({ platform: 'darwin' })
    ;({ wrapper } = mountInApp(HubLogoButton))
    await settle()

    const button = wrapper.find('button[aria-label="Spaces"]')
    const cell = button.element.parentElement as HTMLElement
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(cell.classList.contains('w-16')).toBe(true)

    await button.trigger('click')
    await settle()

    expect(open.value).toBe(true)
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(cell.classList.contains('w-16')).toBe(true)
    expect(cell.classList.contains('w-13')).toBe(false)

    await button.trigger('click')
    await settle()

    expect(open.value).toBe(false)
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(cell.classList.contains('w-16')).toBe(true)
  })
})
