import { describe, expect, it } from 'vitest'
import { docExcerpt, resolveKleronWidget, snippetSegments } from '../kleronToolWidget'

const summary = {
  taskId: '01ABC',
  title: 'Ship it',
  status: 'in-review',
  priority: 'high',
  labels: ['chat'],
  order: 3
}

describe('resolveKleronWidget', () => {
  it('ignores non-Kleron and non-card tools', () => {
    expect(resolveKleronWidget('Bash', {}, JSON.stringify(summary))).toBeNull()
    expect(resolveKleronWidget('mcp__kleron__kleron_wiki_read', {}, '{}')).toBeNull()
    expect(resolveKleronWidget('kleron_kanban_delete_card', { taskId: 'x' }, '{}')).toBeNull()
  })

  it('resolves namespaced and bare single-card ops from the result', () => {
    for (const name of ['mcp__kleron__kleron_kanban_get_card', 'kleron_kanban_update_card']) {
      expect(resolveKleronWidget(name, {}, JSON.stringify(summary))).toEqual({
        kind: 'card',
        taskId: '01ABC',
        snapshot: {
          title: 'Ship it',
          status: 'in-review',
          priority: 'high',
          labels: ['chat'],
          order: 3
        }
      })
    }
  })

  it('carries move_card previousStatus as from', () => {
    const spec = resolveKleronWidget(
      'kleron_kanban_move_card',
      { taskId: '01ABC', status: 'in-review' },
      JSON.stringify({ ...summary, previousStatus: 'in-progress' })
    )
    expect(spec).toMatchObject({ kind: 'card', taskId: '01ABC', from: 'in-progress' })
  })

  it('resolves zero-arg task tools from the result taskId', () => {
    const spec = resolveKleronWidget(
      'kleron_task_status',
      {},
      JSON.stringify({ bound: true, ...summary })
    )
    expect(spec).toMatchObject({ kind: 'card', taskId: '01ABC' })
    expect(
      resolveKleronWidget('kleron_kanban_unassign', {}, '{"released":true,"taskId":"01ABC"}')
    ).toMatchObject({ kind: 'card', taskId: '01ABC' })
  })

  it('gives unbound and unreleased results no widget', () => {
    expect(
      resolveKleronWidget('kleron_task_status', {}, '{"bound":false,"message":"not linked"}')
    ).toBeNull()
    expect(
      resolveKleronWidget('kleron_kanban_unassign', {}, '{"released":false,"taskId":"01ABC"}')
    ).toBeNull()
  })

  it('falls back to the input taskId when the payload lacks one', () => {
    expect(resolveKleronWidget('kleron_kanban_get_card', { taskId: 'in' }, '{}')).toMatchObject({
      taskId: 'in'
    })
  })

  it('resolves a clipped get_card from the text, without a snapshot', () => {
    const clipped = '{"taskId":"01ABC","title":"Ship it","body":"lorem ipsum dol'
    expect(resolveKleronWidget('kleron_kanban_get_card', {}, clipped, true)).toEqual({
      kind: 'card',
      taskId: '01ABC'
    })
  })

  it('gives plain-text results no widget', () => {
    expect(
      resolveKleronWidget('kleron_kanban_get_card', { taskId: '01ABC' }, 'Declined by user')
    ).toBeNull()
  })

  it('parses past trailing lifecycle and preview nudges', () => {
    const content = `${JSON.stringify(summary)}\n\n[Kleron lifecycle] You're working card X.\n[Kleron preview] A live preview is running.`
    expect(resolveKleronWidget('kleron_kanban_get_card', {}, content)).toMatchObject({
      kind: 'card',
      taskId: '01ABC',
      snapshot: { title: 'Ship it' }
    })
  })
})

describe('resolveKleronWidget lists', () => {
  const listing = (taskId: string, status: string): Record<string, unknown> => ({
    taskId,
    title: `Card ${taskId}`,
    status,
    priority: 'low',
    labels: [],
    order: 0,
    workstream: 'WS10',
    workstreamId: 'WS10-1',
    hasBody: true
  })
  const cards = [listing('A', 'todo'), listing('B', 'in-progress')]

  it('resolves list_cards rows with their snapshots', () => {
    expect(
      resolveKleronWidget('mcp__kleron__kleron_kanban_list_cards', {}, JSON.stringify(cards))
    ).toEqual({
      kind: 'card-list',
      clipped: false,
      rows: [
        {
          taskId: 'A',
          snapshot: {
            title: 'Card A',
            status: 'todo',
            priority: 'low',
            labels: [],
            order: 0,
            workstream: 'WS10'
          }
        },
        {
          taskId: 'B',
          snapshot: {
            title: 'Card B',
            status: 'in-progress',
            priority: 'low',
            labels: [],
            order: 0,
            workstream: 'WS10'
          }
        }
      ]
    })
  })

  it('resolves get_board from its cards, and a missing board to nothing', () => {
    const board = { board: { columns: [{ id: 'todo', title: 'To Do', order: 0 }] }, cards }
    const spec = resolveKleronWidget('kleron_kanban_get_board', {}, JSON.stringify(board))
    expect(spec).toMatchObject({ kind: 'card-list', clipped: false })
    expect(spec?.kind === 'card-list' && spec.rows.map((r) => r.taskId)).toEqual(['A', 'B'])
    expect(resolveKleronWidget('kleron_kanban_get_board', {}, 'null')).toBeNull()
  })

  it('gives an empty list no widget', () => {
    expect(resolveKleronWidget('kleron_kanban_list_cards', {}, '[]')).toBeNull()
  })

  it('extracts every taskId from a clipped list, deduped and in order', () => {
    const full = JSON.stringify([...cards, listing('C', 'done')])
    // Cut mid-way through the third card, after its taskId.
    const clipped = full.slice(0, full.indexOf('"title":"Card C"') + 10)
    expect(resolveKleronWidget('kleron_kanban_list_cards', {}, clipped, true)).toEqual({
      kind: 'card-list',
      clipped: true,
      rows: [{ taskId: 'A' }, { taskId: 'B' }, { taskId: 'C' }]
    })
    const dup = '[{"taskId":"A","dependsOn":[]},{"taskId":"A","title":"x'
    expect(resolveKleronWidget('kleron_kanban_list_cards', {}, dup, true)).toMatchObject({
      rows: [{ taskId: 'A' }]
    })
  })

  it('needs the truncated flag to treat unparseable text as a clipped list', () => {
    expect(resolveKleronWidget('kleron_kanban_list_cards', {}, '[{"taskId":"A"')).toBeNull()
    expect(
      resolveKleronWidget('kleron_kanban_list_cards', {}, 'Kanban is disabled', true)
    ).toBeNull()
  })
})

const doc = {
  name: 'spec-x',
  title: 'Spec X',
  body: '# Spec X\n\nIntro.',
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-02T00:00:00.000Z',
  extra: { tags: ['chat', 'wiki'] }
}

describe('resolveKleronWidget: wiki', () => {
  it('resolves read/create/update to the doc with its body and tags', () => {
    for (const op of ['wiki_read', 'wiki_create', 'wiki_update']) {
      expect(resolveKleronWidget(`mcp__kleron__kleron_${op}`, {}, JSON.stringify(doc))).toEqual({
        kind: 'doc',
        name: 'spec-x',
        snapshot: { title: 'Spec X', body: '# Spec X\n\nIntro.', tags: ['chat', 'wiki'] }
      })
    }
  })

  it('reads string-form tags and keeps an empty body as known-empty', () => {
    const spec = resolveKleronWidget(
      'kleron_wiki_create',
      {},
      JSON.stringify({ ...doc, body: '', extra: { tags: 'a, b' } })
    )
    expect(spec).toMatchObject({ snapshot: { body: '', tags: ['a', 'b'] } })
  })

  it('gives a missing doc no widget', () => {
    expect(resolveKleronWidget('kleron_wiki_read', { name: 'gone' }, 'null')).toBeNull()
  })

  it('resolves a clipped doc from the input name, else the payload', () => {
    const clipped = JSON.stringify(doc).slice(0, 40)
    expect(resolveKleronWidget('kleron_wiki_read', { name: 'spec-x' }, clipped, true)).toEqual({
      kind: 'doc',
      name: 'spec-x'
    })
    expect(resolveKleronWidget('kleron_wiki_create', { title: 'Spec X' }, clipped, true)).toEqual({
      kind: 'doc',
      name: 'spec-x'
    })
    expect(resolveKleronWidget('kleron_wiki_read', { name: 'spec-x' }, clipped)).toBeNull()
  })

  const hits = [
    { name: 'a', title: 'A', score: 9, excerpt: '…alpha…' },
    { name: 'b', title: 'B', score: 4, excerpt: '' }
  ]

  it('resolves search hits in result order', () => {
    expect(resolveKleronWidget('kleron_wiki_search', {}, JSON.stringify(hits))).toEqual({
      kind: 'doc-hits',
      clipped: false,
      hits: [
        { name: 'a', title: 'A', excerpt: '…alpha…' },
        { name: 'b', title: 'B', excerpt: undefined }
      ]
    })
    expect(resolveKleronWidget('kleron_wiki_search', {}, '[]')).toBeNull()
  })

  it('extracts hit names from a clipped search, ignoring names quoted in excerpts', () => {
    const full = JSON.stringify([
      { name: 'a', title: 'A', score: 9, excerpt: 'see {"name":"fake"}' },
      ...hits.slice(1)
    ])
    const clipped = full.slice(0, full.indexOf('"title":"B"'))
    expect(resolveKleronWidget('kleron_wiki_search', {}, clipped, true)).toEqual({
      kind: 'doc-hits',
      clipped: true,
      hits: [{ name: 'a' }, { name: 'b' }]
    })
  })
})

describe('docExcerpt', () => {
  it('drops a leading H1 that repeats the title', () => {
    expect(docExcerpt('# Spec X\n\nIntro.', 'spec x')).toBe('Intro.')
    expect(docExcerpt('# Other\n\nIntro.', 'Spec X')).toBe('# Other\n\nIntro.')
  })

  it('keeps whole blocks up to the cap', () => {
    const para = 'x'.repeat(250)
    expect(docExcerpt([para, para, para, para].join('\n\n'))).toBe(`${para}\n\n${para}`)
    expect(docExcerpt('y'.repeat(5000))).toHaveLength(1200)
  })
})

describe('resolveKleronWidget: workstreams', () => {
  const ws = (tag: string, name: string, color?: string): Record<string, unknown> => ({
    tag,
    name,
    ...(color ? { color } : {}),
    order: 0,
    cardCounter: 3,
    dependsOn: ['WX']
  })
  const snapshot = {
    version: 1,
    config: { typeName: 'Workstream', typeInitial: 'W', numberingModel: 'alpha' },
    workstreams: [ws('WA', 'Alpha', 'blue'), ws('WB', 'Beta')],
    projectOverrideActive: false
  }

  it('resolves the list snapshot to a row per stream', () => {
    expect(resolveKleronWidget('kleron_workstream_list', {}, JSON.stringify(snapshot))).toEqual({
      kind: 'workstreams',
      clipped: false,
      rows: [
        { tag: 'WA', snapshot: { name: 'Alpha', color: 'blue' } },
        { tag: 'WB', snapshot: { name: 'Beta', color: undefined } }
      ]
    })
  })

  it('resolves create/update to one row', () => {
    for (const op of ['workstream_create', 'workstream_update']) {
      expect(
        resolveKleronWidget(`mcp__kleron__kleron_${op}`, {}, JSON.stringify(ws('WA', 'Alpha')))
      ).toMatchObject({ kind: 'workstreams', rows: [{ tag: 'WA' }] })
    }
  })

  it('gives an empty registry and plain-text replies no widget', () => {
    const empty = JSON.stringify({ ...snapshot, workstreams: [] })
    expect(resolveKleronWidget('kleron_workstream_list', {}, empty)).toBeNull()
    expect(resolveKleronWidget('kleron_workstream_create', {}, 'Declined', true)).toBeNull()
  })

  it('extracts every tag from a clipped list', () => {
    const full = JSON.stringify(snapshot)
    const clipped = full.slice(0, full.indexOf('"name":"Beta"'))
    expect(resolveKleronWidget('kleron_workstream_list', {}, clipped, true)).toEqual({
      kind: 'workstreams',
      clipped: true,
      rows: [{ tag: 'WA' }, { tag: 'WB' }]
    })
  })
})

describe('resolveKleronWidget: preview console/network', () => {
  const consoleRead = {
    running: true,
    errorCount: 1,
    warningCount: 1,
    totalCount: 3,
    droppedCount: 0,
    entries: [
      { level: 'log', text: 'booted', at: 1 },
      { level: 'warn', text: 'deprecated', at: 2 },
      { level: 'error', text: 'boom', source: 'http://x/src/main.ts?t=1', line: 12, at: 3 }
    ]
  }

  it('puts errors, then warnings, ahead of other lines', () => {
    const spec = resolveKleronWidget('kleron_preview_console', {}, JSON.stringify(consoleRead))
    expect(spec).toMatchObject({ kind: 'console', running: true, errors: 1, warnings: 1, total: 3 })
    expect(spec?.kind === 'console' && spec.rows.map((r) => r.text)).toEqual([
      'boom',
      'deprecated',
      'booted'
    ])
  })

  it('carries the not-running note', () => {
    const note = 'No live preview is running'
    expect(
      resolveKleronWidget('kleron_preview_console', {}, JSON.stringify({ running: false, note }))
    ).toMatchObject({ kind: 'console', running: false, note, rows: [] })
  })

  it('salvages complete lines and counts from a clipped read', () => {
    const full = JSON.stringify(consoleRead)
    const clipped = full.slice(0, full.indexOf('"text":"boom"'))
    expect(resolveKleronWidget('kleron_preview_console', {}, clipped, true)).toMatchObject({
      kind: 'console',
      clipped: true,
      errors: 1,
      total: 3,
      rows: [{ text: 'deprecated' }, { text: 'booted' }]
    })
  })

  it('leaves a declined (plain-text) read alone', () => {
    expect(resolveKleronWidget('kleron_preview_console', {}, 'Declined by user')).toBeNull()
  })

  it('puts failed requests first, nested headers and all', () => {
    const read = {
      running: true,
      failedCount: 1,
      totalCount: 2,
      droppedCount: 0,
      entries: [
        { requestId: '1', method: 'GET', url: 'http://x/a', status: 200, failed: false, at: 1 },
        {
          requestId: '2',
          method: 'POST',
          url: 'http://x/b',
          status: 500,
          failed: false,
          requestHeaders: { accept: '{}' },
          at: 2
        }
      ]
    }
    const spec = resolveKleronWidget('kleron_preview_network', {}, JSON.stringify(read))
    expect(spec).toMatchObject({ kind: 'network', failed: 1, total: 2 })
    expect(spec?.kind === 'network' && spec.rows.map((r) => r.url)).toEqual([
      'http://x/b',
      'http://x/a'
    ])
  })
})

describe('resolveKleronWidget: chat_search', () => {
  const hit = (n: number): Record<string, unknown> => ({
    messageId: `m${n}`,
    conversationId: 'c1',
    conversationTitle: 'Chat',
    snippet: 'a <mark>hit</mark>',
    timestamp: '2026-10-11T00:00:00.000Z',
    role: 'agent'
  })

  it('resolves hits', () => {
    expect(resolveKleronWidget('kleron_chat_search', {}, JSON.stringify([hit(1)]))).toEqual({
      kind: 'chat-hits',
      clipped: false,
      hits: [
        {
          conversationId: 'c1',
          messageId: 'm1',
          title: 'Chat',
          snippet: 'a <mark>hit</mark>',
          role: 'agent',
          timestamp: '2026-10-11T00:00:00.000Z'
        }
      ]
    })
  })

  it('keeps the no-match text and salvages a clipped list', () => {
    expect(resolveKleronWidget('kleron_chat_search', {}, 'No chat messages match "x".')).toBeNull()
    const full = JSON.stringify([hit(1), hit(2)])
    const clipped = full.slice(0, full.lastIndexOf('"snippet"'))
    expect(resolveKleronWidget('kleron_chat_search', {}, clipped, true)).toMatchObject({
      kind: 'chat-hits',
      clipped: true,
      hits: [{ messageId: 'm1' }]
    })
  })
})

describe('snippetSegments', () => {
  it('flags the marked matches', () => {
    expect(snippetSegments('<mark>foo</mark> and <mark>bar</mark>…')).toEqual([
      { text: 'foo', match: true },
      { text: ' and ', match: false },
      { text: 'bar', match: true },
      { text: '…', match: false }
    ])
  })
})

describe('resolveKleronWidget: workspace, progress, settings', () => {
  it('summarises workspace folders', () => {
    const info = {
      workspace: 'kleron',
      pmRoot: '/a',
      activeRepo: { kind: 'worktree', path: '/a/wt/x', branch: 'wt/x' },
      folders: [
        {
          path: '/a',
          name: 'a',
          available: true,
          isPmRoot: true,
          isActiveRepo: false,
          git: { branch: 'main', dirty: true },
          worktrees: [{ path: '/a/wt/x', branch: 'wt/x' }]
        },
        {
          path: '/b',
          name: 'b',
          available: false,
          isPmRoot: false,
          isActiveRepo: false,
          git: null,
          worktrees: []
        }
      ]
    }
    expect(resolveKleronWidget('kleron_workspace_info', {}, JSON.stringify(info))).toEqual({
      kind: 'workspace',
      name: 'kleron',
      worktree: { path: '/a/wt/x', branch: 'wt/x' },
      folders: [
        {
          name: 'a',
          path: '/a',
          available: true,
          isPmRoot: true,
          isActiveRepo: false,
          branch: 'main',
          dirty: true,
          worktrees: 1
        },
        {
          name: 'b',
          path: '/b',
          available: false,
          isPmRoot: false,
          isActiveRepo: false,
          branch: undefined,
          dirty: undefined,
          worktrees: 0
        }
      ]
    })
    expect(
      resolveKleronWidget('kleron_workspace_info', {}, 'No workspace is open in Kleron.')
    ).toBeNull()
  })

  it('shows a progress note only when the header cuts it', () => {
    const ok = JSON.stringify({ ok: true })
    expect(resolveKleronWidget('kleron_report_progress', { message: 'Short' }, ok)).toBeNull()
    const message = 'x'.repeat(81)
    expect(resolveKleronWidget('kleron_report_progress', { message }, ok)).toEqual({
      kind: 'progress',
      message
    })
  })

  it('lists applied settings', () => {
    const result = JSON.stringify({ applied: { 'editor.fontSize': 14 }, note: 'n' })
    expect(resolveKleronWidget('kleron_change_settings', {}, result)).toEqual({
      kind: 'settings',
      changes: [{ key: 'editor.fontSize', value: 14 }],
      note: 'n'
    })
    expect(resolveKleronWidget('kleron_change_settings', {}, 'Declined')).toBeNull()
  })
})

describe('resolveKleronWidget: Familiar hand-offs', () => {
  it('shows the request a hand-off opened, and the one a result read', () => {
    const handoff = JSON.stringify({ requestId: 'request:r1', note: 'Familiar has it.' })
    expect(
      resolveKleronWidget(
        'mcp__kleron__kleron_familiar_handoff',
        { text: 'Research CRDTs' },
        handoff
      )
    ).toEqual({ kind: 'familiar-request', requestId: 'request:r1', ask: 'Research CRDTs' })
    const result = JSON.stringify({ requestId: 'request:r1', state: 'done', headline: 'Found it' })
    expect(resolveKleronWidget('kleron_familiar_result', { requestId: 'r1' }, result)).toEqual({
      kind: 'familiar-request',
      requestId: 'request:r1'
    })
    expect(
      resolveKleronWidget('kleron_familiar_handoff', { text: 'x' }, 'Familiar is not running')
    ).toBeNull()
  })
})

describe('resolveKleronWidget: Hub dispatch (WS35-25)', () => {
  it('shows the chat a dispatch started, with its space and prompt', () => {
    const out = JSON.stringify({ chatId: 'c1', space: 'Alpha', spaceId: 's1', agent: 'Claude' })
    expect(
      resolveKleronWidget(
        'mcp__kleron__kleron_space_dispatch',
        { space: 'alpha', prompt: 'Fix the test' },
        out
      )
    ).toEqual({
      kind: 'dispatch',
      chatId: 'c1',
      spaceId: 's1',
      space: 'Alpha',
      prompt: 'Fix the test'
    })
    // A result from before the space id was returned still resolves, by name.
    expect(
      resolveKleronWidget(
        'kleron_space_dispatch',
        { space: 'Alpha' },
        JSON.stringify({ chatId: 'c1' })
      )
    ).toEqual({ kind: 'dispatch', chatId: 'c1', space: 'Alpha' })
    expect(resolveKleronWidget('kleron_space_dispatch', {}, 'not json')).toBeNull()
  })
})

describe('resolveKleronWidget: squad hand-off (WS37-7)', () => {
  it('shows the card a job filed, and nothing when it became an ask', () => {
    const out = JSON.stringify({
      taskId: 't1',
      ref: 'WS9-8',
      title: 'Acceptance criteria',
      spaceId: 's1',
      status: 'agent-todo'
    })
    expect(resolveKleronWidget('mcp__kleron__kleron_squad_file_card', {}, out)).toEqual({
      kind: 'handoff',
      taskId: 't1',
      ref: 'WS9-8',
      title: 'Acceptance criteria'
    })
    expect(
      resolveKleronWidget('kleron_squad_file_card', {}, 'Not filed yet: hand-offs go one deep.')
    ).toBeNull()
  })

  it('shows a hand-back the job filed into Needs you, and nothing when it failed (WS37-13)', () => {
    const filed =
      'Filed for the owner (ask 01ABC): it is in Needs you, and they act on it. ' +
      "Don't wait for it. Carry on with the rest of the job, and list it in your final report."
    expect(
      resolveKleronWidget(
        'mcp__kleron__kleron_squad_ask',
        { kind: 'post', target: 'pr 409', draft: 'LGTM' },
        filed
      )
    ).toEqual({ kind: 'handback', askId: '01ABC', askKind: 'post', subject: 'pr 409' })
    expect(
      resolveKleronWidget('kleron_squad_ask', { kind: 'spend', why: 'A long eval' }, filed)
    ).toEqual({ kind: 'handback', askId: '01ABC', askKind: 'spend', subject: 'A long eval' })
    expect(
      resolveKleronWidget('kleron_squad_ask', { kind: 'post' }, 'The ask was not filed: …')
    ).toBeNull()
  })
})
