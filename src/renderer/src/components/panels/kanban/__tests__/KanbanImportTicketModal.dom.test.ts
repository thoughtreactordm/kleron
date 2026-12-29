import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import KanbanImportTicketModal from '@renderer/components/panels/kanban/KanbanImportTicketModal.vue'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('KanbanImportTicketModal', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(async () => {
    api = stubWindowApi({
      trackerParseUrl: vi.fn(async (url: string) => ({
        provider: 'linear',
        key: url.split('/').pop(),
        url
      })),
      trackerBindWorkstream: vi.fn(async () => {
        throw new Error('stop here')
      }),
      secretsStatus: vi.fn(async () => ({ configured: { 'trackers.linear.apiKey': true } })),
      trackerTestConnection: vi.fn(async () => ({ ok: false })),
      trackerSearch: vi.fn(async () => ({ items: [] }))
    })
    ;({ wrapper } = mountInApp(KanbanImportTicketModal, { props: { open: true } }))
    await settle()
  })
  afterEach(() => wrapper.unmount())

  function urlField(): HTMLInputElement {
    return document.querySelector<HTMLInputElement>('[role="dialog"] input')!
  }

  function typeUrl(url: string): void {
    urlField().value = url
    urlField().dispatchEvent(new Event('input', { bubbles: true }))
  }

  it('waits for a changed URL to be read before Enter imports it', async () => {
    typeUrl('https://linear.app/x/issue/A-1')
    await vi.waitFor(() => expect(document.body.textContent).toContain('A-1'))

    typeUrl('https://linear.app/x/issue/B-2')
    await settle()
    press('Enter', {}, urlField())
    await settle()
    expect(api.trackerBindWorkstream).not.toHaveBeenCalled()

    await vi.waitFor(() => expect(document.body.textContent).toContain('B-2'))
    press('Enter', {}, urlField())
    await vi.waitFor(() =>
      expect(api.trackerBindWorkstream).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'B-2' })
      )
    )
  })

  it('searches the tracker once when the Search tab opens', async () => {
    const tab = [...document.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes('Search')
    )!
    tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await vi.waitFor(() => expect(api.trackerSearch).toHaveBeenCalled())
    await settle()
    expect(api.trackerSearch).toHaveBeenCalledTimes(1)
    expect(api.trackerSearch).toHaveBeenCalledWith('linear', '')
  })
})
