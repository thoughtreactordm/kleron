import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))
vi.mock('@renderer/utils/clipboard', () => ({ copyToClipboard: async () => false }))

import BugDiagnosisForkModal from '../bugReport/BugDiagnosisForkModal.vue'
import SubagentDetail from '../SubagentDetail.vue'

let wrapper: VueWrapper

beforeEach(() => {
  notifyError.mockClear()
})

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

async function clickCopy(selector: string): Promise<void> {
  document.querySelector<HTMLElement>(selector)!.click()
  await settle()
}

describe('a copy the clipboard refuses', () => {
  it('is reported for a delegate prompt', async () => {
    stubWindowApi()
    ;({ wrapper } = mountInApp(SubagentDetail, { props: { fallbackPrompt: 'Fix the bug' } }))
    await clickCopy('[aria-label="Copy prompt"]')
    expect(notifyError).toHaveBeenCalledOnce()
  })

  it('is reported for a code block in a delegate result', async () => {
    stubWindowApi()
    ;({ wrapper } = mountInApp(SubagentDetail, {
      props: {
        task: { status: 'completed', subagent: { result: '```ts\nconst a = 1\n```' } }
      }
    }))
    await clickCopy('.code-copy-btn')
    expect(notifyError).toHaveBeenCalledOnce()
  })

  it('is reported for the gh sign-in command', async () => {
    stubWindowApi({
      bugReportInspectEnv: async () => ({
        plannedForkClonePath: '/tmp/issue-1',
        ghAuth: { available: true, authenticated: false }
      })
    })
    const open = ref(false)
    const Host = defineComponent(
      () => () =>
        h(BugDiagnosisForkModal, {
          conversationId: 'conv-1',
          repo: 'owner/repo',
          detectedIssueNumber: 1,
          open: open.value
        })
    )
    ;({ wrapper } = mountInApp(Host))
    // The environment check runs when the dialog opens, not on mount.
    open.value = true
    await settle(5)
    notifyError.mockClear()
    const copy = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Copy')
    )!
    copy.click()
    await settle()
    expect(notifyError).toHaveBeenCalledOnce()
  })
})
