import { mkdtempSync, rmSync } from 'fs'
import { homedir, tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// WS31-5 / spec-familiar §14.4: a session bound to project B reads and writes
// B's board, wiki, bindings and delegates while the window has project A open,
// and an unbound session still resolves A.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))

const broadcasts = vi.hoisted(() => [] as { channel: string; args: unknown[] }[])
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: (channel: string, ...args: unknown[]) => broadcasts.push({ channel, args }),
  onBroadcast: () => () => {}
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'archive.kanban' ? false : undefined),
    getMode: () => 'advanced'
  }
}))

// better-sqlite3 is built for Electron's ABI, so chat.db runs on node:sqlite
// here — one in-memory db per project path, with the bindings table.
const chat = vi.hoisted(() => ({ searchedPaths: [] as string[] }))
vi.mock('../../services/ChatDatabase', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>()
  return {
    getChatDatabase: (projectPath: string) => {
      let db = dbs.get(projectPath)
      if (!db) {
        db = new DatabaseSync(':memory:')
        db.exec(
          `CREATE TABLE task_worktrees (
             task_id TEXT PRIMARY KEY, worktree_id TEXT,
             conversation_id TEXT, created_at TEXT NOT NULL)`
        )
        dbs.set(projectPath, db)
      }
      return db
    },
    searchMessages: (projectPath: string) => {
      chat.searchedPaths.push(projectPath)
      return []
    },
    hashProjectPath: (projectPath: string) => projectPath
  }
})

const delegateStart = vi.hoisted(() =>
  vi.fn<(params: Record<string, unknown>) => string>(() => 'job-1')
)
vi.mock('../../services/delegate', () => ({
  delegateJobService: { start: delegateStart, clearConversation: () => {} },
  resolveDelegateModel: async () => ({ id: 'ollama:test', source: 'explicit' }),
  previewDelegateRoute: async () => ({})
}))

vi.mock('../../git/WorktreeService', () => ({
  listWorktrees: async () => [],
  isGitWorkTree: async () => false
}))
vi.mock('../../git/gitService', () => ({ createGit: () => ({}) }))
vi.mock('../../preview/PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({ list: () => [], getActive: () => null })
}))
vi.mock('../../services/artifacts/artifactScreenshot', () => ({
  captureArtifactScreenshot: async () => {
    throw new Error('not in tests')
  }
}))

import { showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import { KanbanService, kanbanService } from '../../services/KanbanService'
import { WikiService, wikiService } from '../../services/WikiService'
import { getBindingForConversation } from '../../services/TaskWorktreeService'
import { TASK_BINDINGS_CHANGED_CHANNEL } from '../../../shared/kanban'
import { boundRoot, toolRoot, type KleronToolContext, type KleronTool } from '../core'
import { KLERON_TOOLS } from '../index'
import { exposesKleronTool, toolProfileGate, type KleronToolGateInput } from '../gate'
import { nudgeBlocks } from '../conversation'
import {
  kanbanAssignToMe,
  kanbanCreateCard,
  kanbanGetCard,
  kanbanMoveCard,
  taskInReview,
  taskStatus
} from '../kanban'
import { wikiCreate, wikiSearch } from '../wiki'
import { chatSearch } from '../chat'
import { delegate } from '../delegate'

let root: string
let A: string
let B: string
let seq = 0

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'kleron-binding-'))
  A = join(root, 'project-a')
  B = join(root, 'project-b')
  for (const p of [A, B]) {
    new KanbanService(() => p).init()
    new WikiService(() => p).init()
  }
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeEach(() => {
  showOnlyFolder(A)
  broadcasts.length = 0
  chat.searchedPaths.length = 0
  delegateStart.mockClear()
})

/** A fresh conversation's context; `projectRoot` binds it, its absence leaves it on the window. */
function ctx(
  binding: { projectRoot?: string; spaceRoot?: string; cwd?: string } = {}
): KleronToolContext {
  return {
    conversationId: `conv-${++seq}`,
    brand: 'claude',
    ...binding,
    emit: () => {},
    requestDecision: async () => ({ requestId: 'test', behavior: 'allow' })
  }
}

async function call(
  tool: KleronTool,
  args: Record<string, unknown>,
  c: KleronToolContext
): Promise<ReturnType<typeof JSON.parse>> {
  const result = await tool.handler(args, c)
  expect(result.isError, result.content).toBe(false)
  return JSON.parse(result.content)
}

const titles = (service: KanbanService): string[] => service.listCards().map((c) => c.title)
const boardB = (): KanbanService => new KanbanService(() => B)

describe('bound board writes', () => {
  it('creates, moves and hands a card to review in B, leaving A untouched', async () => {
    const before = titles(kanbanService)
    const c = ctx({ projectRoot: B })

    const card = await call(kanbanCreateCard, { title: 'Bound card', status: 'todo' }, c)
    await call(kanbanMoveCard, { taskId: card.taskId, status: 'in-progress' }, c)
    await call(kanbanAssignToMe, { taskId: card.taskId }, c)
    await call(taskInReview, {}, c)

    expect(boardB().getCard(card.taskId)?.status).toBe('in-review')
    expect(kanbanService.getCard(card.taskId)).toBeNull()
    expect(titles(kanbanService)).toEqual(before)
  })
})

describe('a chat pinned to its space (WS35-9)', () => {
  it('acts on the visible space, unbound, while its own space is on screen', async () => {
    const c = ctx({ spaceRoot: A })
    expect(boundRoot(c)).toBeUndefined()
    const card = await call(kanbanCreateCard, { title: 'Visible chat card', status: 'todo' }, c)
    expect(kanbanService.getCard(card.taskId)).not.toBeNull()
  })

  it('writes its own board while another space is visible', async () => {
    const c = ctx({ spaceRoot: B }) // B's chat; A is the visible space
    expect(boundRoot(c)).toBe(B)
    expect(toolRoot(c)).toBe(B)
    const before = titles(kanbanService)
    const card = await call(kanbanCreateCard, { title: 'Hidden chat card', status: 'todo' }, c)
    expect(boardB().getCard(card.taskId)?.title).toBe('Hidden chat card')
    expect(titles(kanbanService)).toEqual(before)
  })

  it("a run's projectRoot still wins over a space pin", () => {
    expect(boundRoot(ctx({ projectRoot: B, spaceRoot: A }))).toBe(B)
  })
})

describe('bound wiki', () => {
  it('writes and searches B while the window singleton still resolves A only', async () => {
    // Warm the singleton's link-index cache on A first: a re-pointed singleton
    // would serve B's docs from it (the cache trap).
    wikiService.search('anything')
    const c = ctx({ projectRoot: B })

    await call(wikiCreate, { title: 'Bound Doc Zebra', body: 'zebra notes' }, c)
    const hits = await call(wikiSearch, { query: 'zebra' }, c)

    expect(hits.map((h: { title: string }) => h.title)).toContain('Bound Doc Zebra')
    expect(new WikiService(() => B).read('bound-doc-zebra')).not.toBeNull()
    expect(wikiService.read('bound-doc-zebra')).toBeNull()
    expect(wikiService.search('zebra')).toEqual([])
  })
})

describe('bound bindings', () => {
  it("assign_to_me writes B's chat.db and broadcasts nothing while A is open", async () => {
    const c = ctx({ projectRoot: B })
    const card = await call(kanbanCreateCard, { title: 'Bind me' }, c)

    await call(kanbanAssignToMe, { taskId: card.taskId }, c)

    expect(getBindingForConversation(B, c.conversationId)?.taskId).toBe(card.taskId)
    expect(getBindingForConversation(A, c.conversationId)).toBeNull()
    expect(broadcasts.filter((b) => b.channel === TASK_BINDINGS_CHANGED_CHANNEL)).toEqual([])
  })

  it("searches B's chat history", async () => {
    const result = await chatSearch.handler({ query: 'anything' }, ctx({ projectRoot: B }))

    expect(result.isError).toBe(false)
    expect(chat.searchedPaths).toEqual([B])
  })

  it('still broadcasts for the open project', async () => {
    const c = ctx()
    const card = await call(kanbanCreateCard, { title: 'Window card' }, c)

    await call(kanbanAssignToMe, { taskId: card.taskId }, c)

    expect(getBindingForConversation(A, c.conversationId)?.taskId).toBe(card.taskId)
    expect(broadcasts.some((b) => b.channel === TASK_BINDINGS_CHANGED_CHANNEL)).toBe(true)
  })
})

describe('bound nudge', () => {
  it("reads the bound card from B's board", async () => {
    const c = ctx({ projectRoot: B })
    const card = await call(kanbanCreateCard, { title: 'Nudge source' }, c)
    await call(kanbanAssignToMe, { taskId: card.taskId }, c)

    const blocks = nudgeBlocks(kanbanGetCard, c)

    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toContain('Nudge source')
    expect((await call(taskStatus, {}, c)).bound).toBe(true)
  })
})

describe('delegate roots', () => {
  it("starts the job confined to the session's cwd and logged against its project", async () => {
    const worktree = join(B, '.worktrees', 'run-1')
    await call(
      delegate,
      { prompt: 'summarize', model: 'ollama:test' },
      ctx({ projectRoot: B, cwd: worktree })
    )

    expect(delegateStart).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: worktree, projectRoot: B })
    )
  })

  it("freezes a visible-space chat's job on its space, so a later switch can't move it", async () => {
    // The chat's own space is on screen, so nothing binds it (WS35-9)...
    const c = ctx({ spaceRoot: A })
    expect(boundRoot(c)).toBeUndefined()
    await call(delegate, { prompt: 'summarize', model: 'ollama:test' }, c)
    // ...but the job carries A anyway. A queued job or a retry runs later, and
    // its files, wiki reads and cost log must not follow the user to B.
    showOnlyFolder(B)
    expect(delegateStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: A, projectRoot: A }))
  })

  it("keeps an unbound session's worktree as the job's cwd", async () => {
    const worktree = join(A, '.worktrees', 'chat-1')
    await call(delegate, { prompt: 'summarize', model: 'ollama:test' }, ctx({ cwd: worktree }))

    expect(delegateStart).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: worktree, projectRoot: A })
    )
  })

  it('runs in the project when the session only has the home-directory fallback', async () => {
    await call(delegate, { prompt: 'summarize', model: 'ollama:test' }, ctx({ cwd: homedir() }))

    expect(delegateStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: A, projectRoot: A }))
  })
})

describe('tool profiles', () => {
  const base: KleronToolGateInput = {
    modeSelected: true,
    nativeInteractionTools: false,
    transport: 'stream-session',
    planFlow: 'emulated',
    taskSource: 'mcp',
    planFlowEnabled: true,
    kanbanEnabled: true,
    workstreamsEnabled: true,
    wikiEnabled: true,
    delegatorEnabled: true,
    routerEnabled: true,
    routePreviewToolEnabled: true,
    artifactsEnabled: true,
    previewEnabled: true,
    previewControlEnabled: true,
    previewAllowEvaluate: true,
    previewAllowInput: true
  }
  const exposed = (g: KleronToolGateInput): Set<string> =>
    new Set(KLERON_TOOLS.filter((t) => exposesKleronTool(t, g)).map((t) => t.name))
  const windowTools = (names: Set<string>): string[] =>
    [...names].filter(
      (n) =>
        n.startsWith('kleron_preview_') ||
        n.startsWith('kleron_open_') ||
        [
          'kleron_create_project',
          'kleron_change_settings',
          'kleron_workspace_info',
          'kleron_screenshot_artifact'
        ].includes(n)
    )
  const projectTools = (names: Set<string>): string[] =>
    [...names].filter(
      (n) =>
        /^kleron_(kanban|wiki|workstream)_/.test(n) ||
        /^kleron_task_(status|in_review|blocked)$/.test(n) ||
        [
          'kleron_create_artifact',
          'kleron_screenshot_artifact',
          'kleron_chat_search',
          // Upkeep findings file project triage cards (WS31-20).
          'kleron_familiar_findings'
        ].includes(n)
    )

  it('familiar drops exactly the window tools', () => {
    const all = exposed(base)
    const familiar = exposed({ ...base, familiar: true })

    const dropped = [...all].filter((n) => !familiar.has(n)).sort()
    expect(dropped).toEqual(windowTools(all).sort())
    expect(dropped).toContain('kleron_open_project')
    expect(dropped).toContain('kleron_preview_navigate')
    expect(familiar.has('kleron_kanban_create_card')).toBe(true)
    expect(familiar.has('kleron_delegate')).toBe(true)
  })

  it('personal also drops the project tools', () => {
    const familiar = exposed({ ...base, familiar: true })
    const personal = exposed({ ...base, personal: true })

    const dropped = [...familiar].filter((n) => !personal.has(n)).sort()
    expect(dropped).toEqual(projectTools(familiar).sort())
    expect(personal.has('kleron_delegate')).toBe(true)
    expect(personal.has('kleron_report_progress')).toBe(true)
  })

  it('adds the kleron_familiar_* tools to Familiar sessions only (WS31-10)', () => {
    const all = exposed(base)
    const familiar = exposed({ ...base, ...toolProfileGate('familiar') })
    const personal = exposed({ ...base, ...toolProfileGate('personal') })
    const own = [
      'kleron_familiar_brief',
      'kleron_familiar_findings',
      'kleron_familiar_remember',
      'kleron_familiar_report',
      'kleron_familiar_request'
    ]

    expect([...familiar].filter((n) => !all.has(n)).sort()).toEqual(own)
    // Upkeep findings are project work, so the personal access doesn't get them (WS31-20).
    expect(own.filter((n) => personal.has(n))).toEqual(
      own.filter((n) => n !== 'kleron_familiar_findings')
    )
    expect(toolProfileGate(undefined)).toEqual({})
  })

  it("gives a supervisor turn the run tools in place of a run's own, and nothing that grants", () => {
    const familiar = exposed({ ...base, ...toolProfileGate('familiar') })
    const personal = exposed({ ...base, ...toolProfileGate('personal') })
    const supervisor = exposed({ ...base, ...toolProfileGate('supervisor') })
    const personalSupervisor = exposed({ ...base, ...toolProfileGate('personal-supervisor') })
    const runTools = [
      'kleron_familiar_chain_control',
      'kleron_familiar_chain_note',
      'kleron_familiar_chain_reprioritize',
      'kleron_familiar_chain_skip_card',
      'kleron_familiar_file',
      'kleron_familiar_override',
      'kleron_familiar_propose',
      'kleron_familiar_run_budget',
      'kleron_familiar_run_control',
      'kleron_familiar_runs',
      'kleron_familiar_schedule',
      'kleron_familiar_start',
      'kleron_familiar_steer'
    ]

    const runOwn = ['kleron_familiar_remember', 'kleron_familiar_report', 'kleron_familiar_request']

    // On a project access: the familiar set, project tools included, with the
    // run tools in place of a run's own and of the tools for a run's own card.
    expect([...supervisor].filter((n) => !familiar.has(n)).sort()).toEqual(runTools)
    expect([...familiar].filter((n) => !supervisor.has(n)).sort()).toEqual(
      [
        ...runOwn,
        'kleron_familiar_findings',
        'kleron_task_blocked',
        'kleron_task_in_review',
        'kleron_task_status'
      ].sort()
    )
    expect(supervisor.has('kleron_kanban_move_card')).toBe(true)
    expect(supervisor.has('kleron_wiki_update')).toBe(true)
    expect(supervisor.has('kleron_familiar_brief')).toBe(true)
    // Still no window, settings or preview tools.
    expect(supervisor.has('kleron_change_settings')).toBe(false)
    expect(supervisor.has('kleron_open_card')).toBe(false)
    expect(supervisor.has('kleron_preview_navigate')).toBe(false)

    // On the personal access, which has no project: the personal set the same way.
    expect([...personalSupervisor].filter((n) => !personal.has(n)).sort()).toEqual(runTools)
    expect([...personal].filter((n) => !personalSupervisor.has(n)).sort()).toEqual(runOwn)
    expect(personalSupervisor.has('kleron_kanban_move_card')).toBe(false)

    // Nor do runs ever see the run tools, and a coordinator keeps only its chain tools.
    expect(runTools.filter((n) => familiar.has(n) || personal.has(n))).toEqual([])
    expect(
      exposed({ ...base, ...toolProfileGate('coordinator') }).has('kleron_familiar_brief')
    ).toBe(false)
  })

  it('never gives a chat the old Familiar hand-off tools: the squad replaced them (WS37-15)', () => {
    const bridge = ['kleron_familiar_handoff', 'kleron_familiar_result']
    const on = { ...base, familiarEnabled: true }
    const has = (g: KleronToolGateInput): string[] => bridge.filter((n) => exposed(g).has(n))

    expect(has(base)).toEqual([])
    expect(has(on)).toEqual([])
  })

  it('gives a familiar session nothing before a mode is picked', () => {
    expect(exposed({ ...base, modeSelected: false, familiar: true }).size).toBe(0)
    expect(exposed({ ...base, modeSelected: false })).toEqual(
      new Set(['kleron_change_settings', 'kleron_workspace_info'])
    )
  })
})

describe('unbound regression', () => {
  it('resolves every bound-capable tool against the open project', async () => {
    const c = ctx()
    const card = await call(kanbanCreateCard, { title: 'Unbound card' }, c)
    await call(kanbanAssignToMe, { taskId: card.taskId }, c)
    expect(nudgeBlocks(kanbanGetCard, c)).toEqual([expect.stringContaining('Unbound card')])
    await call(taskInReview, {}, c)
    await call(wikiCreate, { title: 'Unbound Doc Quokka' }, c)
    await chatSearch.handler({ query: 'anything' }, c)

    expect(kanbanService.getCard(card.taskId)?.status).toBe('in-review')
    expect(boardB().getCard(card.taskId)).toBeNull()
    expect(new WikiService(() => A).read('unbound-doc-quokka')).not.toBeNull()
    expect(new WikiService(() => B).read('unbound-doc-quokka')).toBeNull()
    expect(chat.searchedPaths).toEqual([A])
  })
})
