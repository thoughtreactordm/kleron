// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h } from 'vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import type { Segment } from '@renderer/composables/useMessageSegments'
import { useSettingsStore } from '@renderer/stores/settings'
import type { MuseTrustReply } from '@shared/museTrust'
import MessageParts from '../MessageParts.vue'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

const FOLDER = '/work/app'
const trustFolder = vi.fn(async (): Promise<MuseTrustReply> => ({ ok: true, folder: FOLDER }))
let wrapper: VueWrapper

async function show(withAction: boolean): Promise<void> {
  const part = {
    type: 'error' as const,
    text: 'Kleron tools are unavailable in this Muse session.',
    ...(withAction && { action: { kind: 'trust-muse-folder' as const, folder: FOLDER } })
  }
  const segments: Segment[] = [{ kind: 'error', part }]
  const Host = defineComponent({
    setup() {
      provideChatConversation(computed(() => 'c1'))
      return () =>
        h(MessageParts, {
          segments,
          spacingClass: '',
          renderedTextChunks: new Map(),
          isRoundCollapsed: false,
          streaming: false,
          runningThought: null,
          roundSummary: () => '',
          onMarkdownClick: () => {}
        })
    }
  })
  wrapper = mountInApp(Host).wrapper
  await settle()
}

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
async function press(label: string): Promise<void> {
  const found = button(label)
  if (!found) throw new Error(`no button labelled ${label}`)
  found.click()
  await settle(6)
}

beforeEach(() => {
  trustFolder.mockClear()
  notifyError.mockClear()
  stubWindowApi({
    settingsSet: vi.fn(async () => ({ ok: true })),
    museTrustFolder: trustFolder
  })
})

afterEach(() => {
  wrapper.unmount()
  document.body.innerHTML = ''
})

describe('the Muse warning in a chat', () => {
  it('says what trusting does, and asks main only once it is confirmed', async () => {
    await show(true)
    await press('Trust this folder for Muse')
    const text = document.body.textContent ?? ''
    expect(text).toContain(FOLDER)
    expect(text).toContain('--trust-workspace')
    expect(text).toContain('.mcp.json')
    expect(text).toContain("Muse's own settings are not changed")
    expect(trustFolder).not.toHaveBeenCalled()
    await press('Trust folder')
    expect(trustFolder.mock.calls).toEqual([['c1', FOLDER]])
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('does nothing when the question is cancelled', async () => {
    await show(true)
    await press('Trust this folder for Muse')
    await press('Cancel')
    expect(trustFolder).not.toHaveBeenCalled()
  })

  it('shows the folder as trusted once it is, with no button', async () => {
    await show(true)
    await useSettingsStore().set('muse.trustedFolders', [FOLDER])
    await settle()
    expect(button('Trust this folder for Muse')).toBeUndefined()
    expect(document.body.textContent).toContain('This folder is trusted')
  })

  it('has no button when the folder is not the cause', async () => {
    await show(false)
    expect(document.body.textContent).toContain('Kleron tools are unavailable')
    expect(button('Trust this folder for Muse')).toBeUndefined()
  })

  it('reports why main refused', async () => {
    trustFolder.mockResolvedValueOnce({ ok: false, error: 'You told Muse not to trust it.' })
    await show(true)
    await press('Trust this folder for Muse')
    await press('Trust folder')
    expect(notifyError).toHaveBeenCalledWith({
      title: "Couldn't trust this folder for Muse",
      error: new Error('You told Muse not to trust it.')
    })
    expect(button('Trust this folder for Muse')).toBeDefined()
  })
})
