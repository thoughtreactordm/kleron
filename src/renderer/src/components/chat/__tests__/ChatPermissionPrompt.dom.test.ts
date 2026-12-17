// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import ChatPermissionPrompt from '../ChatPermissionPrompt.vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { PermissionRequest } from '@shared/streamEvents'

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
})
