// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import ChatPermissionPrompt from '../ChatPermissionPrompt.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import type { PermissionRequest } from '@shared/streamEvents'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

describe('ChatPermissionPrompt', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T12:00:10.000Z'))
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('renders raw unescaped quotes in <pre> for chained shell command, with wrap/overflow classes', async () => {
    const req: PermissionRequest = {
      requestId: 'r1',
      toolName: 'Bash',
      toolInput: { command: 'echo "hello world" && npm run lint && npm run typecheck' }
    }

    ;({ wrapper } = mountInApp(ChatPermissionPrompt, {
      props: { requests: [req], conversationId: null }
    }))
    await nextTick()

    const pre = wrapper.find('pre')
    expect(pre.exists()).toBe(true)
    expect(pre.text()).toContain('"hello world"')
    expect(pre.text()).not.toContain('\\"hello world\\"')
    expect(pre.classes()).toEqual(
      expect.arrayContaining([
        'max-h-48',
        'overflow-y-auto',
        'overflow-x-hidden',
        'whitespace-pre-wrap',
        'wrap-break-word'
      ])
    )
  })

  it('does not render description <p> when it duplicates the command text', async () => {
    const req: PermissionRequest = {
      requestId: 'r2',
      toolName: 'Bash',
      toolInput: { command: 'ls -la' },
      description: 'ls -la'
    }

    ;({ wrapper } = mountInApp(ChatPermissionPrompt, {
      props: { requests: [req], conversationId: null }
    }))
    await nextTick()

    expect(wrapper.find('p').exists()).toBe(false)
    const pre = wrapper.find('pre')
    expect(pre.exists()).toBe(true)
    expect(pre.text()).toBe('ls -la')
    expect(wrapper.text().match(/ls -la/g)).toHaveLength(1)
  })

  it('renders description <p>, surfaces cwd first then timeout, omits empty env, shows raw command in <pre>', async () => {
    const req: PermissionRequest = {
      requestId: 'r3',
      toolName: 'Bash',
      toolInput: {
        command: 'npm run lint',
        cwd: '/repo/app',
        timeout: 5000,
        env: {}
      },
      description: 'Run project verification'
    }

    ;({ wrapper } = mountInApp(ChatPermissionPrompt, {
      props: { requests: [req], conversationId: null }
    }))
    await nextTick()

    const desc = wrapper.find('p')
    expect(desc.exists()).toBe(true)
    expect(desc.text()).toBe('Run project verification')

    const fields = wrapper.findAll('.font-mono.text-xs.text-muted span.wrap-break-word')
    expect(fields).toHaveLength(2)
    expect(fields[0]!.text()).toContain('cwd:')
    expect(fields[0]!.text()).toContain('/repo/app')
    expect(fields[1]!.text()).toContain('timeout:')
    expect(fields[1]!.text()).toContain('5000')
    expect(wrapper.text()).not.toContain('env:')

    const pre = wrapper.find('pre')
    expect(pre.exists()).toBe(true)
    expect(pre.text()).toBe('npm run lint')
  })

  it('renders wrapped <pre> for non-shell tool (JSON) and policyDenied shell (raw command+cwd), with correct classes', async () => {
    const nonShellReq: PermissionRequest = {
      requestId: 'r4',
      toolName: 'Write',
      toolInput: { path: 'a.ts', content: 'x' }
    }
    const policyDeniedReq: PermissionRequest = {
      requestId: 'r5',
      toolName: 'Bash',
      toolInput: { command: 'rm -rf /tmp/x', cwd: '/workspace' },
      policyDenied: { reason: 'Blocked by policy' }
    }

    ;({ wrapper } = mountInApp(ChatPermissionPrompt, {
      props: { requests: [nonShellReq, policyDeniedReq], conversationId: null }
    }))
    await nextTick()

    const pres = wrapper.findAll('pre')
    expect(pres).toHaveLength(2)

    expect(pres[0]!.text()).toContain('"path"')
    expect(pres[0]!.text()).toContain('"content"')
    expect(pres[0]!.text()).toContain('a.ts')
    expect(pres[0]!.text()).toContain('x')
    expect(pres[0]!.classes()).toEqual(expect.arrayContaining(['max-h-48', 'whitespace-pre-wrap']))

    expect(pres[1]!.text()).toBe('rm -rf /tmp/x')
    expect(pres[1]!.classes()).toEqual(expect.arrayContaining(['max-h-48', 'whitespace-pre-wrap']))

    const fields = wrapper.findAll('.font-mono.text-xs.text-muted span.wrap-break-word')
    expect(fields).toHaveLength(1)
    expect(fields[0]!.text()).toContain('cwd:')
    expect(fields[0]!.text()).toContain('/workspace')
  })

  describe('when the session behind the card is gone', () => {
    const CONV = 'conv-1'

    async function answer(req: PermissionRequest, buttons: string[]): Promise<string[]> {
      vi.useRealTimers()
      vi.mocked(notifyError).mockClear()
      stubWindowApi({
        claudeStreamRespondToPermission: async () => ({ delivered: false, needsResume: false })
      })
      const lost: string[] = []
      ;({ wrapper } = mountInApp(ChatPermissionPrompt, {
        props: { requests: [req], conversationId: CONV, onLost: (text: string) => lost.push(text) }
      }))
      useChatStore().ingestPermissionRequest(`stream:${CONV}`, req)
      for (const label of buttons) {
        await wrapper
          .findAll('button')
          .find((b) => b.text() === label)!
          .trigger('click')
      }
      await settle()
      return lost
    }

    it('hands the answers back and reports it, without echoing them as answered', async () => {
      const lost = await answer(
        {
          requestId: 'q1',
          toolName: 'AskUserQuestion',
          toolInput: { questions: [{ question: 'Which stack?', options: [{ label: 'Vue 3' }] }] }
        },
        ['Vue 3', 'Submit']
      )

      expect(lost).toEqual(['Answers to your questions:\n\n**Which stack?**\nVue 3'])
      expect(useChatStore().getMessagesFor(CONV)).toEqual([])
      expect(notifyError).toHaveBeenCalledTimes(1)
    })

    it('hands back a plan decision without showing it as made', async () => {
      const plan = { requestId: 'x1', toolName: 'ExitPlanMode', toolInput: { plan: 'Do X' } }
      expect(await answer(plan, ['Approve'])).toEqual(['Approved — proceed with the plan.'])
      expect(useChatStore().getMessagesFor(CONV)).toEqual([])
    })

    it('does not show a skipped question as dismissed', async () => {
      const toolInput = { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] }
      await answer({ requestId: 'q2', toolName: 'AskUserQuestion', toolInput }, ['Skip'])
      expect(useChatStore().getMessagesFor(CONV)).toEqual([])
    })

    it('reports an allowed tool that never ran', async () => {
      await answer({ requestId: 't1', toolName: 'Bash', toolInput: { command: 'ls' } }, ['Allow'])
      expect(notifyError).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't allow Bash" })
      )
    })

    it('stays quiet when a policy card is dismissed', async () => {
      const policyDenied = { reason: 'Blocked by policy' }
      await answer({ requestId: 'p1', toolName: 'Bash', toolInput: {}, policyDenied }, ['Dismiss'])
      expect(notifyError).not.toHaveBeenCalled()
    })
  })

  describe('a plan decision', () => {
    const CONV = 'conv-1'
    const term = `stream:${CONV}`

    async function approve(result: {
      delivered: boolean
      needsResume: boolean
    }): Promise<string[]> {
      vi.useRealTimers()
      const plan = { plan: 'Do X' }
      const req = { requestId: 'x1', toolName: 'ExitPlanMode', toolInput: plan }
      stubWindowApi({ claudeStreamRespondToPermission: async () => result })
      const resumed: string[] = []
      ;({ wrapper } = mountInApp(ChatPermissionPrompt, {
        props: {
          requests: [req],
          conversationId: CONV,
          onResume: (text: string) => resumed.push(text)
        }
      }))
      const chat = useChatStore()
      chat.startAgentMessage(term, 'Claude', 'i', 'claude-opus-5-5', 'claude')
      chat.appendPart(term, {
        type: 'tool-use',
        callId: 'c1',
        toolName: 'ExitPlanMode',
        summary: 'Exit plan mode',
        toolInput: plan
      })
      chat.ingestPermissionRequest(term, req)
      await wrapper
        .findAll('button')
        .find((b) => b.text() === 'Approve')!
        .trigger('click')
      await settle()
      return resumed
    }

    it('locks the plan as approved once it is delivered', async () => {
      expect(await approve({ delivered: true, needsResume: false })).toEqual([])
      const messages = useChatStore().getMessagesFor(CONV)
      expect(messages.map((m) => m.role)).toEqual(['agent', 'user', 'agent'])
      expect(messages[0].parts).toMatchObject([{ type: 'plan', status: 'approved' }])
    })

    it('travels as a message when the agent stopped waiting for it', async () => {
      const resumed = await approve({ delivered: false, needsResume: true })
      expect(resumed).toEqual(['Approved — proceed with the plan.'])
      expect(useChatStore().getMessagesFor(CONV)).toHaveLength(1)
    })
  })
})
