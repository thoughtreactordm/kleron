import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawn, type ChildProcess } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as readline from 'readline'
import { createMockHost } from '@kleron/widget-testing'
import { validateWidgetManifest } from '@shared/widgetPolicy'
// @ts-expect-error -- pure JS browser module imported directly for unit tests
import {
  addCompanionNote,
  draftStandupInChat,
  loadPulseSnapshot,
  runPulseDigest,
  wirePulseCommands
} from '../logic.js'

const WIDGET_DIR = path.resolve(__dirname, '..')
const MANIFEST_PATH = path.join(WIDGET_DIR, 'manifest.json')
const BACKEND_PATH = path.join(WIDGET_DIR, 'backend.cjs')

const cleanupFns: Array<() => void> = []
afterEach(() => {
  while (cleanupFns.length > 0) cleanupFns.pop()?.()
})

function createJsonRpcClient(child: ChildProcess): {
  call: (method: string, params?: unknown) => Promise<Record<string, unknown>>
  notifications: Array<{ method: string; params: unknown }>
  close: () => Promise<void>
} {
  const pending = new Map<number, (msg: Record<string, unknown>) => void>()
  const notifications: Array<{ method: string; params: unknown }> = []
  let nextId = 1

  const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity })
  rl.on('line', (line) => {
    if (!line.trim()) return
    const msg = JSON.parse(line) as Record<string, unknown>
    if (typeof msg.id === 'number') {
      const resolve = pending.get(msg.id)
      if (resolve) {
        pending.delete(msg.id)
        resolve(msg)
      }
    } else if (typeof msg.method === 'string') {
      notifications.push({ method: msg.method, params: msg.params })
    }
  })

  return {
    call(method, params) {
      const id = nextId++
      return new Promise((resolve) => {
        pending.set(id, resolve)
        child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      })
    },
    notifications,
    close: () =>
      new Promise<void>((resolve) => {
        rl.close()
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve()
          return
        }
        child.once('exit', () => resolve())
        child.stdin?.end()
        child.kill()
      })
  }
}

describe('workspace-pulse reference widget (apiVersion 3)', () => {
  it('ships a valid apiVersion 3 manifest', () => {
    const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
    const result = validateWidgetManifest(raw, 'workspace-pulse')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.manifest.apiVersion).toBe(3)
      expect(result.manifest.commands?.map((c) => c.id)).toEqual(['refresh-pulse', 'draft-standup'])
      expect(result.manifest.backend).toMatchObject({
        entry: 'backend.cjs',
        runtime: 'node',
        mcp: true
      })
    }
  })

  it('counts the cards of every page', async () => {
    const cards = Array.from({ length: 450 }, (_, i) => ({
      taskId: `c${i}`,
      title: `Card ${i}`,
      status: i < 250 ? 'todo' : 'done'
    }))
    const host = createMockHost({
      widgetId: 'workspace-pulse',
      apiVersion: 3,
      permissions: { 'model.read': ['kleron.card'], 'usage.read': true, 'backend.process': true },
      model: {
        types: [{ id: 'kleron.card', label: 'Kanban cards', idField: 'taskId' }],
        records: { 'kleron.card': cards }
      },
      backend: { handlers: { 'pulse.snapshot': () => ({ notes: [] }) } }
    })
    cleanupFns.push(host.install())
    const snapshot = await loadPulseSnapshot()
    expect(snapshot.cardTotal).toBe(450)
    expect(snapshot.byStatus).toEqual({ todo: 250, done: 200 })
  })

  it('loads cards, usage, and companion notes, runs a bounded delegate, and drafts into chat', async () => {
    const savedNotes: Array<{ id: string; text: string }> = [
      { id: 'n1', text: 'Verify WS55-8 release checklist' }
    ]
    const host = createMockHost({
      widgetId: 'workspace-pulse',
      apiVersion: 3,
      space: { id: 'sp-1', name: 'Kleron Core' },
      permissions: {
        'model.read': ['kleron.card'],
        'usage.read': true,
        'chat.draft': true,
        'delegate.run': { maxTier: 'cheap', readOnly: true },
        'backend.process': true
      },
      model: {
        types: [{ id: 'kleron.card', label: 'Kanban cards', idField: 'taskId' }],
        records: {
          'kleron.card': [
            { taskId: 'c1', title: 'Ship SDK v3 docs', status: 'in-progress' },
            { taskId: 'c2', title: 'Add mock host tests', status: 'done' },
            { taskId: 'c3', title: 'Review companion MCP', status: 'in-progress' }
          ]
        }
      },
      usage: {
        claude: {
          brand: 'claude',
          available: true,
          limitsAvailable: true,
          planName: 'Max',
          windows: [
            {
              id: 'five_hour',
              label: 'Session',
              percentUsed: 35,
              resetsAt: null,
              windowMinutes: 300
            }
          ],
          credits: [],
          source: 'oauth-api',
          error: null,
          updatedAt: Date.now(),
          statusUrl: null
        }
      },
      delegate: {
        handler: async (ctx) => ({
          result: `- 2 cards in-progress, 1 done\n- Claude session at 35% (${ctx.maxTier})`,
          model: 'mock:cheap'
        })
      },
      backend: {
        handlers: {
          'pulse.snapshot': () => ({ notes: savedNotes }),
          'pulse.addNote': (args) => {
            const note = { id: `n${savedNotes.length + 1}`, text: String(args.text) }
            savedNotes.unshift(note)
            return note
          }
        }
      }
    })
    cleanupFns.push(host.install())

    const snapshot = await loadPulseSnapshot()
    expect(snapshot.cardTotal).toBe(3)
    expect(snapshot.byStatus).toEqual({ 'in-progress': 2, done: 1 })
    expect(snapshot.providers).toHaveLength(1)
    expect(snapshot.providers[0]).toMatchObject({ brand: 'claude', peakPercent: 35 })
    expect(snapshot.notes).toHaveLength(1)
    expect(host.data).toMatchObject({ cardCount: 3, noteCount: 1, backendState: 'running' })

    const added = await addCompanionNote('Cut v0.29 beta')
    expect(added).toMatchObject({ text: 'Cut v0.29 beta' })
    expect(host.backendCalls.map((c) => c.method)).toEqual(['pulse.snapshot', 'pulse.addNote'])

    const digest = await runPulseDigest(snapshot)
    expect(digest.success).toBe(true)
    expect(digest.result).toContain('2 cards in-progress')
    expect(host.delegateRuns[0]).toMatchObject({ taskClass: 'read-digest', maxTier: 'cheap' })

    await draftStandupInChat(snapshot, digest.result)
    expect(host.chatDrafts).toHaveLength(1)
    expect(host.chatDrafts[0].contextCards?.[0].title).toBe('Workspace Pulse Snapshot')
    expect(host.chatDrafts[0].contextCards?.[0].content).toContain('AI Digest')

    // Palette commands and companion backend events/status
    const onRefresh = vi.fn()
    const onDraftStandup = vi.fn()
    const onBackendEvent = vi.fn()
    const onBackendStatus = vi.fn()
    const unwire = wirePulseCommands({
      onRefresh,
      onDraftStandup,
      onBackendEvent,
      onBackendStatus
    })
    host.triggerCommand('refresh-pulse')
    host.triggerCommand('draft-standup')
    host.emitBackendEvent('pulse:note-added', { id: 'n3', text: 'Event note' })
    host.setBackendStatus({ state: 'crashed', error: 'exit 1' })
    unwire()

    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onDraftStandup).toHaveBeenCalledTimes(1)
    expect(onBackendEvent).toHaveBeenCalledWith('pulse:note-added', {
      id: 'n3',
      text: 'Event note'
    })
    expect(onBackendStatus).toHaveBeenLastCalledWith({ state: 'crashed', error: 'exit 1' })
  })

  it('runs backend.cjs over both stdio JSON-RPC and --mcp channels', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-pulse-test-'))
    cleanupFns.push(() => fs.rmSync(tmpDir, { recursive: true, force: true }))

    // Channel 1: stdio JSON-RPC for widget UI
    const rpcProc = spawn(process.execPath, [BACKEND_PATH], {
      env: {
        PATH: process.env.PATH || '',
        KLERON_WIDGET_ID: 'workspace-pulse',
        KLERON_WIDGET_DATA_DIR: tmpDir,
        KLERON_BACKEND_MODE: 'rpc'
      },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const rpc = createJsonRpcClient(rpcProc)
    try {
      const added = await rpc.call('pulse.addNote', { text: 'Ship Widget SDK v3' })
      expect((added.result as { text: string }).text).toBe('Ship Widget SDK v3')
      const snap = await rpc.call('pulse.snapshot', { spaceName: 'Kleron' })
      expect((snap.result as { noteCount: number; spaceName: string }).noteCount).toBe(1)
      expect((snap.result as { spaceName: string }).spaceName).toBe('Kleron')
      expect(rpc.notifications).toContainEqual(
        expect.objectContaining({ method: 'pulse:note-added' })
      )
    } finally {
      await rpc.close()
    }

    // Channel 2: stdio MCP (--mcp) reading the same persisted companion data
    const mcpProc = spawn(process.execPath, [BACKEND_PATH, '--mcp'], {
      env: {
        PATH: process.env.PATH || '',
        KLERON_WIDGET_ID: 'workspace-pulse',
        KLERON_WIDGET_DATA_DIR: tmpDir,
        KLERON_BACKEND_MODE: 'mcp'
      },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const mcp = createJsonRpcClient(mcpProc)
    try {
      const init = await mcp.call('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0.0' }
      })
      expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe(
        'workspace-pulse'
      )

      const toolsList = await mcp.call('tools/list', {})
      const toolNames = (toolsList.result as { tools: Array<{ name: string }> }).tools.map(
        (t) => t.name
      )
      expect(toolNames).toEqual(['workspace_pulse_summary', 'workspace_pulse_list_notes'])

      const callRes = await mcp.call('tools/call', {
        name: 'workspace_pulse_list_notes',
        arguments: { limit: 10 }
      })
      const text = (callRes.result as { content: Array<{ text: string }> }).content[0].text
      const parsed = JSON.parse(text) as { notes: Array<{ text: string }> }
      expect(parsed.notes).toHaveLength(1)
      expect(parsed.notes[0].text).toBe('Ship Widget SDK v3')
    } finally {
      await mcp.close()
    }
  })
})
