import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { injectPlanPart } from '../../utils/chatPostProcess'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import type { ChatMessage, ChatMessagePart } from '@renderer/types'

type PlanPart = Extract<ChatMessagePart, { type: 'plan' }>

const EXIT_PLAN: ChatMessagePart = {
  type: 'tool-use',
  toolName: 'ExitPlanMode',
  callId: 'c1',
  summary: '',
  toolInput: { plan: 'Do X' }
}

function agentMessage(id: string, parts: ChatMessagePart[]): ChatMessage {
  return { id, role: 'agent', content: '', parts } as unknown as ChatMessage
}

function userMessage(id: string, text: string): ChatMessage {
  return { id, role: 'user', content: text } as unknown as ChatMessage
}

const isPlan = (p: ChatMessagePart): p is PlanPart => p.type === 'plan'
const isExitPlan = (p: ChatMessagePart): boolean =>
  p.type === 'tool-use' && p.toolName === 'ExitPlanMode'

describe('injectPlanPart', () => {
  it('leaves an errored ExitPlanMode as a raw tool call instead of a plan card', () => {
    const msg = agentMessage('m1', [
      { type: 'text', text: 'Here is the plan' },
      { ...EXIT_PLAN },
      {
        type: 'tool-result',
        callId: 'c1',
        content: 'a blocking interaction is already awaiting the user',
        isError: true
      }
    ])

    injectPlanPart(msg)

    expect(msg.parts?.some(isPlan)).toBe(false)
    expect(msg.parts?.some(isExitPlan)).toBe(true)
  })

  it('turns an unanswered ExitPlanMode into a pending plan card', () => {
    const msg = agentMessage('m1', [{ type: 'text', text: 'Here is the plan' }, { ...EXIT_PLAN }])

    injectPlanPart(msg)

    const plan = msg.parts?.find(isPlan)
    expect(plan?.status).toBe('pending')
    expect(plan?.content).toBe('Do X')
    expect(msg.parts?.some(isExitPlan)).toBe(false)
  })

  it('locks the card with the decision when approval was handled live', () => {
    const msg = agentMessage('m1', [{ type: 'text', text: 'Here is the plan' }, { ...EXIT_PLAN }])

    injectPlanPart(msg, true, 'approved')

    expect(msg.parts?.find(isPlan)?.status).toBe('approved')
  })
})

describe('chat store — isPlanPartLive', () => {
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  function addPlanMessage(id: string): PlanPart {
    chat.addMessage(
      agentMessage(id, [
        { type: 'text', text: 'Plan' },
        { type: 'plan', content: 'Do X', status: 'pending' }
      ])
    )
    // Read the part back through the store so it is the same reactive object
    // the transcript renders and passes to the card.
    const stored = chat.getMessagesFor(null).find((m) => m.id === id)
    const plan = stored?.parts?.find(isPlan)
    if (!plan) throw new Error('plan part missing')
    return plan
  }

  it('is live when the plan sits in the last message and that message is the agent reply', () => {
    const plan = addPlanMessage('m1')
    expect(chat.isPlanPartLive(null, plan)).toBe(true)
  })

  it('is no longer live once a user message follows it', () => {
    const plan = addPlanMessage('m1')
    chat.addMessage(userMessage('u1', 'Approved — proceed with the plan.'))
    expect(chat.isPlanPartLive(null, plan)).toBe(false)
  })

  it('is no longer live once a later agent reply follows it', () => {
    const plan = addPlanMessage('m1')
    chat.addMessage(agentMessage('m2', [{ type: 'text', text: 'Done' }]))
    expect(chat.isPlanPartLive(null, plan)).toBe(false)
  })

  it('is not live for a part that is not in the transcript', () => {
    addPlanMessage('m1')
    const stray: PlanPart = { type: 'plan', content: 'Do X', status: 'pending' }
    expect(chat.isPlanPartLive(null, stray)).toBe(false)
  })
})
