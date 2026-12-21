import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import UModal from '@nuxt/ui/components/Modal.vue'
import USlideover from '@nuxt/ui/components/Slideover.vue'
import UDrawer from '@nuxt/ui/components/Drawer.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('polish fx-scrim overlay classes', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    document.body.innerHTML = ''
  })

  it('adds fx-scrim while preserving bg-elevated/75 on UModal with overlay enabled', async () => {
    ;({ wrapper } = mountInApp(UModal, {
      props: { open: true, title: 'Test modal' }
    }))
    await settle()

    const overlay = document.querySelector('[data-slot="overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay!.classList.contains('fx-scrim')).toBe(true)
    expect(overlay!.classList.contains('bg-elevated/75')).toBe(true)
  })

  it('does not add fx-scrim on scrollable UModal when overlay is false', async () => {
    ;({ wrapper } = mountInApp(UModal, {
      props: { open: true, overlay: false, scrollable: true, title: 'No scrim' }
    }))
    await settle()

    const overlay = document.querySelector('[data-slot="overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay!.classList.contains('fx-scrim')).toBe(false)
  })

  it('adds fx-scrim while preserving bg-elevated/75 on USlideover', async () => {
    ;({ wrapper } = mountInApp(USlideover, {
      props: { open: true, title: 'Test slideover' }
    }))
    await settle()

    const overlay = document.querySelector('[data-slot="overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay!.classList.contains('fx-scrim')).toBe(true)
    expect(overlay!.classList.contains('bg-elevated/75')).toBe(true)
  })

  it('adds fx-scrim while preserving bg-elevated/75 on UDrawer', async () => {
    ;({ wrapper } = mountInApp(UDrawer, {
      props: { open: true, title: 'Test drawer' }
    }))
    await settle()

    const overlay = document.querySelector('[data-slot="overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay!.classList.contains('fx-scrim')).toBe(true)
    expect(overlay!.classList.contains('bg-elevated/75')).toBe(true)
  })
})
