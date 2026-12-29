import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import WorktreeDiscardDialog from '../WorktreeDiscardDialog.vue'

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('WorktreeDiscardDialog', () => {
  it('stays open on Escape', async () => {
    stubWindowApi()
    const onUpdateOpen = vi.fn()
    ;({ wrapper } = mountInApp(WorktreeDiscardDialog, {
      props: { open: true, branchName: 'feat/x', 'onUpdate:open': onUpdateOpen }
    }))
    await settle(5)

    press('Escape', {}, document.querySelector('[role="dialog"]'))
    await settle()

    expect(onUpdateOpen).not.toHaveBeenCalled()
  })
})
