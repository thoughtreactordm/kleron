import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { resolveLanguage } from '@renderer/utils/shiki'

vi.mock('@renderer/utils/resolveProjectFilePath', () => ({
  findExistingProjectFile: async (path: string) => path
}))

import ChatFileReference from '../ChatFileReference.vue'
import CodePreview from '@renderer/components/shared/CodePreview.vue'

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('ChatFileReference', () => {
  it.each([
    ['src/App.vue', 'vue'],
    ['.github/ci.yml', 'yaml'],
    ['cmd/main.go', 'go'],
    ['src/mount.ts', 'typescript']
  ])('previews %s with the %s grammar', async (filePath, grammar) => {
    stubWindowApi({ fsReadFile: async () => 'content' })
    ;({ wrapper } = mountInApp(ChatFileReference, {
      props: { filePath },
      global: { stubs: { CodePreview: true } }
    }))
    await settle(4)

    const language = wrapper.findComponent(CodePreview).props('language') as string
    expect(resolveLanguage(language)).toBe(grammar)
  })
})
