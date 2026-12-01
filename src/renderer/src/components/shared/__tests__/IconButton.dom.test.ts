import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

// IconButton's root is a (lazy) tooltip, so a ref's `$el` is a fragment
// anchor, not the button: callers that measure the trigger (useTabJoin in
// PanelTabAdd) read the exposed `el` instead. Reading `$el` threw
// "button?.getAttribute is not a function" when the Add panel popover opened.

describe('IconButton', () => {
  beforeEach(() => {
    stubWindowApi()
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  for (const tooltip of [true, false]) {
    it(`exposes its <button> as el (tooltip: ${tooltip})`, async () => {
      const trigger = ref<{ el: HTMLElement | null } | null>(null)
      const Host = defineComponent({
        setup: () => () =>
          h(IconButton, { ref: trigger, label: 'Add panel', icon: 'i-lucide-plus', tooltip })
      })
      const { wrapper } = mountInApp(Host)
      await settle()
      const el = trigger.value?.el
      expect(el).toBeInstanceOf(HTMLButtonElement)
      expect(el?.getAttribute('aria-label')).toBe('Add panel')
      wrapper.unmount()
    })
  }
})
