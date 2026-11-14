// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A conversation writes to the chat.db it was created in, not whichever PM root
// is live at call time. Writing to the live one put messages in a db without
// the conversation row, where the FK check silently skipped them.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  current: null as string | null,
  roots: [] as string[],
  writes: [] as Array<{ op: string; project: string; id: string }>
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
vi.mock('../../services/projectState', () => ({ getWorkspaceRoots: () => h.roots }))
vi.mock('../../services/ChatDatabase', () => {
  const record =
    (op: string) =>
    (project: string, id: string): void => {
      h.writes.push({ op, project, id })
    }
  return {
    createConversation: (project: string, input: { id: string }) => {
      h.writes.push({ op: 'createConversation', project, id: input.id })
      return { id: input.id }
    },
    getConversation: (_project: string, id: string) => ({ id }),
    getAllConversations: () => [],
    getConversationSummaries: () => [{ id: 'listed' }],
    updateConversation: record('updateConversation'),
    deleteConversation: record('deleteConversation'),
    pruneConversations: () => 0,
    createMessage: record('addMessage'),
    getMessagesByConversation: () => [],
    deleteMessage: record('deleteMessage'),
    searchMessages: () => [],
    upsertAgentRun: (project: string, input: { conversationId: string }) =>
      h.writes.push({ op: 'upsertAgentRun', project, id: input.conversationId }),
    deleteAgentRun: record('deleteAgentRun'),
    getAllAgentRuns: () => [],
    upsertSubagentRun: (project: string, input: { conversationId: string }) =>
      h.writes.push({ op: 'upsertSubagentRun', project, id: input.conversationId }),
    getSubagentRuns: () => [],
    countSubagentRuns: () => ({})
  }
})

import { registerChatDbHandlers } from '../chatDbHandlers'

const SCRATCH = '<welcome-scratch>'
const A = '/projects/a'
const B = '/projects/b'

function invoke(channel: string, ...args: unknown[]): unknown {
  const fn = h.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return fn({}, ...args)
}

function open(project: string | null, roots: string[] = project ? [project] : []): void {
  h.current = project
  h.roots = roots
}

const addMessage = (conversationId: string): unknown =>
  invoke('chat:addMessage', { conversationId, input: {} })

describe('chat db routing', () => {
  beforeEach(() => {
    h.handlers.clear()
    h.writes = []
    open(null)
    registerChatDbHandlers(() => h.current)
  })

  it('a conversation created under A keeps writing to A after the PM root moves to B', () => {
    open(A, [A, B])
    invoke('chat:createConversation', { id: 'c1' })
    open(B, [A, B]) // multi-root workspace: A is still one of this window's folders

    addMessage('c1')
    invoke('chat:updateConversation', { id: 'c1', input: {} })
    invoke('chat:upsertAgentRun', { conversationId: 'c1' })

    expect(h.writes.filter((w) => w.op !== 'createConversation')).toEqual([
      { op: 'addMessage', project: A, id: 'c1' },
      { op: 'updateConversation', project: A, id: 'c1' },
      { op: 'upsertAgentRun', project: A, id: 'c1' }
    ])
  })

  it("a message delete goes to its conversation's db, the same one its insert went to", () => {
    open(A, [A, B])
    invoke('chat:createConversation', { id: 'c1' })
    open(B, [A, B])

    addMessage('c1')
    invoke('chat:deleteMessage', { conversationId: 'c1', messageId: 'm1' })

    expect(h.writes.filter((w) => w.op !== 'createConversation')).toEqual([
      { op: 'addMessage', project: A, id: 'c1' },
      { op: 'deleteMessage', project: A, id: 'm1' }
    ])
  })

  it('drops a late message delete whose project is no longer open', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(B)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    invoke('chat:deleteMessage', { conversationId: 'c1', messageId: 'm1' })
    expect(h.writes.filter((w) => w.op === 'deleteMessage')).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('deleteMessage dropped'))
    warn.mockRestore()
  })

  it('drops a late write whose project is no longer open instead of writing into the new one', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(B) // a real switch: A was released

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(addMessage('c1')).toBeNull()
    expect(h.writes.filter((w) => w.op === 'addMessage')).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('addMessage dropped'))
    warn.mockRestore()
  })

  it('pins conversations learned from the list to the db they were listed from', () => {
    open(A, [A, B])
    invoke('chat:listConversationSummaries')
    open(B, [A, B])
    addMessage('listed')
    expect(h.writes).toEqual([{ op: 'addMessage', project: A, id: 'listed' }])
  })

  it('a Hub chat writes to the Hub db with a space open, and stays there when one opens', () => {
    invoke('chat:createConversation', { id: 'w1' }, 'hub')
    open(A)
    invoke('chat:createConversation', { id: 'h1' }, 'hub')
    addMessage('w1')
    addMessage('h1')

    expect(h.writes).toEqual([
      { op: 'createConversation', project: SCRATCH, id: 'w1' },
      { op: 'createConversation', project: SCRATCH, id: 'h1' },
      { op: 'addMessage', project: SCRATCH, id: 'w1' },
      { op: 'addMessage', project: SCRATCH, id: 'h1' }
    ])
  })

  it('the Hub list reads the Hub db and pins what it lists there', () => {
    open(A)
    invoke('chat:listConversationSummaries', 'hub')
    addMessage('listed')
    expect(h.writes).toEqual([{ op: 'addMessage', project: SCRATCH, id: 'listed' }])
  })

  it('an unscoped create goes to the open project', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    expect(h.writes).toEqual([{ op: 'createConversation', project: A, id: 'c1' }])
  })

  it('an unknown conversation uses the open project, as before', () => {
    open(A)
    addMessage('unknown')
    expect(h.writes).toEqual([{ op: 'addMessage', project: A, id: 'unknown' }])
  })
})
