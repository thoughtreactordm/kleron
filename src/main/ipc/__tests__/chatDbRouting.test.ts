// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A conversation writes to the chat.db it was created in, not whichever PM root
// is visible at call time. Writing to the visible one put messages in a db
// without the conversation row, where the FK check silently skipped them. With
// live spaces (WS35-9) that holds for every live space, visible or hidden.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  current: null as string | null,
  roots: [] as string[],
  /** Live root → its space's PM root, for roots that aren't a PM root themselves. */
  pmOf: {} as Record<string, string>,
  writes: [] as Array<{ op: string; project: string; id: string }>
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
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
import { createChatDbRouter, type ChatDbRouter } from '../../services/chatDbRouting'

const SCRATCH = '<welcome-scratch>'
const A = '/projects/a'
const B = '/projects/b'

function invoke(channel: string, ...args: unknown[]): unknown {
  const fn = h.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return fn({}, ...args)
}

/** `project` visible; `roots` every root a live space owns (the visible one's by default). */
function open(project: string | null, roots: string[] = project ? [project] : []): void {
  h.current = project
  h.roots = roots
}

let router: ChatDbRouter

function fresh(): void {
  h.handlers.clear()
  h.writes = []
  h.pmOf = {}
  open(null)
  router = createChatDbRouter({
    visibleProject: () => h.current,
    liveRoots: () => h.roots,
    pmRootOf: (root) => (h.roots.includes(root) ? (h.pmOf[root] ?? root) : null)
  })
  registerChatDbHandlers(router)
}

const addMessage = (conversationId: string): unknown =>
  invoke('chat:addMessage', { conversationId, input: {} })

describe('chat db routing', () => {
  beforeEach(fresh)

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

  it('returns null and warns across all seven write handlers when the pinned project is closed', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(B)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(invoke('chat:updateConversation', { id: 'c1', input: { title: 't' } })).toBeNull()
    expect(invoke('chat:deleteConversation', 'c1')).toBeNull()
    expect(addMessage('c1')).toBeNull()
    expect(invoke('chat:deleteMessage', { conversationId: 'c1', messageId: 'm1' })).toBeNull()
    expect(invoke('chat:upsertAgentRun', { conversationId: 'c1', model: 'sonnet' })).toBeNull()
    expect(invoke('chat:deleteAgentRun', 'c1', 'sonnet')).toBeNull()
    expect(invoke('chat:upsertSubagentRun', { conversationId: 'c1', id: 's1' })).toBeNull()

    expect(h.writes.filter((w) => w.op !== 'createConversation')).toEqual([])
    for (const op of [
      'updateConversation',
      'deleteConversation',
      'addMessage',
      'deleteMessage',
      'upsertAgentRun',
      'deleteAgentRun',
      'upsertSubagentRun'
    ]) {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${op} dropped`))
    }
    warn.mockRestore()
  })

  it('resumes routing writes to the pinned db once its project is open again', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(B)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(addMessage('c1')).toBeNull()
    warn.mockRestore()

    open(A)
    expect(addMessage('c1')).toBeUndefined()
    expect(h.writes.filter((w) => w.op === 'addMessage')).toEqual([
      { op: 'addMessage', project: A, id: 'c1' }
    ])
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

  it('a conversation in a hidden live space keeps writing to its own db', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(B, [B, A]) // B shown, A hidden but still live

    addMessage('c1')
    invoke('chat:upsertSubagentRun', { conversationId: 'c1' })
    invoke('chat:deleteConversation', 'c1')

    expect(h.writes.filter((w) => w.op !== 'createConversation')).toEqual([
      { op: 'addMessage', project: A, id: 'c1' },
      { op: 'upsertSubagentRun', project: A, id: 'c1' },
      { op: 'deleteConversation', project: A, id: 'c1' }
    ])
  })

  it('writes for a hidden space with nothing visible (the Hub) still land in it', () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(null, [A])
    addMessage('c1')
    expect(h.writes.filter((w) => w.op === 'addMessage')).toEqual([
      { op: 'addMessage', project: A, id: 'c1' }
    ])
  })
})

describe('the session root a chat pins (spaceRootOf)', () => {
  beforeEach(fresh)

  it("pins the conversation's own space, even while another one is visible", () => {
    open(A)
    invoke('chat:createConversation', { id: 'c1' })
    open(B, [B, A])
    expect(router.spaceRootOf('c1')).toBe(A)
  })

  it('maps a conversation homed in a non-PM folder to its space’s PM root', () => {
    open(A, [A, B])
    invoke('chat:createConversation', { id: 'c1' })
    open(B, [A, B]) // the PM root moved to B
    h.pmOf = { [A]: B }
    expect(router.spaceRootOf('c1')).toBe(B)
  })

  it('pins nothing for a Hub chat, which follows the visible space', () => {
    open(A)
    invoke('chat:createConversation', { id: 'h1' }, 'hub')
    expect(router.spaceRootOf('h1')).toBeUndefined()
  })

  it('pins the visible space for a conversation it has not seen yet', () => {
    open(A)
    expect(router.spaceRootOf('unknown')).toBe(A)
    open(null)
    expect(router.spaceRootOf('unknown')).toBeUndefined()
  })
})
