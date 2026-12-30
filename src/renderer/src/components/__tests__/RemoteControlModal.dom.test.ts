import { expect, it, vi } from 'vitest'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import RemoteControlModal from '../RemoteControlModal.vue'

vi.mock('@renderer/utils/clipboard', () => ({ copyToClipboard: async () => false }))

it('says so when the URL could not be copied', async () => {
  stubWindowApi()
  const { wrapper } = mountInApp(RemoteControlModal, {
    props: { open: true, url: 'https://claude.ai/code/x' }
  })
  await settle()
  document.querySelector<HTMLButtonElement>('button[aria-label="Copy URL"]')!.click()
  await vi.waitFor(() => expect(document.body.textContent).toContain("Couldn't copy the URL"))
  wrapper.unmount()
})
