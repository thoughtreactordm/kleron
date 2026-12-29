// @vitest-environment happy-dom

import { expect, it, vi } from 'vitest'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import CodePreview from '../CodePreview.vue'

vi.mock('@renderer/utils/shiki', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/utils/shiki')>()),
  getHighlighter: () => Promise.reject(new Error('no wasm'))
}))

it('shows the plain code when highlighting fails', async () => {
  stubWindowApi()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { wrapper } = mountInApp(CodePreview, { props: { code: 'const a = 1', language: 'ts' } })
  await settle()
  expect(wrapper.find('.code-preview').text()).toBe('const a = 1')
  wrapper.unmount()
})
