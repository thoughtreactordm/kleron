import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, press, stubWindowApi } from '@renderer/__tests__/mount'

const openChatFile = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@renderer/composables/useFileOpen', () => ({ useFileOpen: () => ({ openChatFile }) }))

import RoundPart from '../RoundPart.vue'

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('RoundPart', () => {
  it.each(['Enter', ' '])('opens the file of a tool row on %j', (key) => {
    openChatFile.mockClear()
    stubWindowApi()
    ;({ wrapper } = mountInApp(RoundPart, {
      props: {
        part: { type: 'tool-use', toolName: 'Read', summary: 'a.ts', filePath: 'src/a.ts' },
        streaming: false
      }
    }))
    press(key, {}, wrapper.find('[role="button"]').element)
    expect(openChatFile).toHaveBeenCalledOnce()
  })
})
