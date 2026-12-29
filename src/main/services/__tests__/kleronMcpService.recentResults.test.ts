import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/kleron-test-userdata' }
}))
vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn() }))

import { KleronMcpService, canonicalMcpArgs } from '../KleronMcpService'

describe('KleronMcpService recent MCP tool result buffer', () => {
  it('matches by (conversationId, tool, args) regardless of key order or agy toolSummary', () => {
    const svc = new KleronMcpService()
    svc.recordRecentToolResult(
      'conv-1',
      'kleron_wiki_read',
      { name: 'spec-hub', space: 'main' },
      { content: '{"title":"Spec: The Hub"}' }
    )
    expect(
      svc.takeRecentToolResult('conv-1', 'kleron_wiki_read', {
        space: 'main',
        name: 'spec-hub',
        toolSummary: 'Read spec-hub'
      })
    ).toEqual({ content: '{"title":"Spec: The Hub"}', isError: false })
    // Consumed once.
    expect(
      svc.takeRecentToolResult('conv-1', 'kleron_wiki_read', { name: 'spec-hub', space: 'main' })
    ).toBeNull()
  })

  it('keeps parallel calls to the same tool with different args correlated out of order', () => {
    const svc = new KleronMcpService()
    svc.recordRecentToolResult(
      'conv-1',
      'kleron_wiki_read',
      { name: 'a' },
      { content: '{"doc":"a"}' }
    )
    svc.recordRecentToolResult(
      'conv-1',
      'kleron_wiki_read',
      { name: 'b' },
      { content: '{"doc":"b"}' }
    )

    // B finishes before A over ACP.
    expect(svc.takeRecentToolResult('conv-1', 'kleron_wiki_read', { name: 'b' })).toEqual({
      content: '{"doc":"b"}',
      isError: false
    })
    expect(svc.takeRecentToolResult('conv-1', 'kleron_wiki_read', { name: 'a' })).toEqual({
      content: '{"doc":"a"}',
      isError: false
    })
  })

  it('falls back to a tool-only match only when a single pending entry exists for that tool', () => {
    const svc = new KleronMcpService()
    svc.recordRecentToolResult(
      'conv-1',
      'kleron_kanban_get_board',
      {},
      { content: '{"columns":[]}' }
    )
    expect(svc.takeRecentToolResult('conv-1', 'kleron_kanban_get_board', { extra: true })).toEqual({
      content: '{"columns":[]}',
      isError: false
    })

    // Ambiguous when two entries exist for the same tool with different args.
    svc.recordRecentToolResult(
      'conv-1',
      'kleron_wiki_read',
      { name: 'x' },
      { content: '{"doc":"x"}' }
    )
    svc.recordRecentToolResult(
      'conv-1',
      'kleron_wiki_read',
      { name: 'y' },
      { content: '{"doc":"y"}' }
    )
    expect(svc.takeRecentToolResult('conv-1', 'kleron_wiki_read', { name: 'z' })).toBeNull()
  })

  it('propagates isError and clears stashed results on revokeByConversation', () => {
    const svc = new KleronMcpService()
    svc.recordRecentToolResult(
      'conv-err',
      'kleron_wiki_read',
      { name: 'missing' },
      { content: 'Not found', isError: true }
    )
    expect(svc.takeRecentToolResult('conv-err', 'kleron_wiki_read', { name: 'missing' })).toEqual({
      content: 'Not found',
      isError: true
    })

    svc.recordRecentToolResult('conv-gone', 'kleron_wiki_list', {}, { content: '[]' })
    svc.revokeByConversation('conv-gone')
    expect(svc.takeRecentToolResult('conv-gone', 'kleron_wiki_list', {})).toBeNull()
  })

  it('normalizes nested objects and omits undefined fields in canonicalMcpArgs', () => {
    expect(
      canonicalMcpArgs({ b: 2, a: { y: 1, x: undefined, z: 3 }, toolSummary: 'ignored' })
    ).toBe('{"a":{"y":1,"z":3},"b":2}')
  })

  it('finds the run that returned a result, unless two different tools returned it', () => {
    const svc = new KleronMcpService()
    const args = { taskId: 'A', column: 'done' }
    svc.recordRecentToolResult('conv-1', 'kleron_kanban_move_card', args, { content: '{"id":"A"}' })
    expect(svc.findRecentToolRun('conv-1', '{"id":"A"}')).toEqual({
      serverName: 'kleron',
      toolName: 'kleron_kanban_move_card',
      args
    })
    expect(svc.findRecentToolRun('conv-1', '')).toBeNull()
    expect(svc.findRecentToolRun('conv-1', '{"id":"B"}')).toBeNull()
    expect(svc.findRecentToolRun('conv-2', '{"id":"A"}')).toBeNull()

    svc.recordRecentToolResult('conv-1', 'kleron_kanban_get_card', {}, { content: '{"id":"A"}' })
    expect(svc.findRecentToolRun('conv-1', '{"id":"A"}')).toBeNull()
  })
})
