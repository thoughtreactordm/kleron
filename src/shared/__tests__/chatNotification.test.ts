import { describe, expect, it } from 'vitest'
import { chatNotifyRequest, type ChatNotificationContext } from '../chatNotification'

const ctx: ChatNotificationContext = {
  conversationId: 'c1',
  chatTitle: 'Fix src/secret-plans.ts login bug',
  agentName: 'Claude Opus 5.5',
  brandLabel: 'Claude',
  projectName: 'kleron'
}

describe('chatNotifyRequest', () => {
  it('targets the owning conversation', () => {
    const req = chatNotifyRequest({ type: 'turnComplete' }, ctx)
    expect(req.target).toEqual({ kind: 'conversation', conversationId: 'c1' })
  })

  it('names the chat and the ask in the OS half', () => {
    expect(chatNotifyRequest({ type: 'attention', toolName: 'Bash' }, ctx)).toMatchObject({
      type: 'attention',
      title: 'Claude Opus 5.5 needs you',
      body: 'Fix src/secret-plans.ts login bug: wants to use Bash'
    })
    expect(
      chatNotifyRequest({ type: 'attention', toolName: 'mcp__kleron__kleron_ask_user' }, ctx).body
    ).toMatch(/has a question$/)
  })

  it('keeps chat titles, output and file names out of the push half (N7)', () => {
    const events = [
      { type: 'attention', toolName: 'Edit' },
      { type: 'turnComplete' },
      { type: 'turnError', message: 'ENOENT: src/secret-plans.ts' }
    ] as const
    for (const event of events) {
      const push = chatNotifyRequest(event, ctx).push!
      const text = `${push.title} ${push.message}`
      expect(text).not.toMatch(/secret-plans|login bug|ENOENT|Edit/)
      expect(push.message).toBe('Claude · kleron')
    }
  })

  it('clips a long error into the body', () => {
    const req = chatNotifyRequest({ type: 'turnError', message: 'x'.repeat(500) }, ctx)
    expect(req.body!.length).toBeLessThanOrEqual(160)
    expect(req.body!.endsWith('…')).toBe(true)
  })
})
