// Live probe (WS21-14, E2b): does Cascade's outside-workspace file access
// policy confine native file writes, and where does the override field live?
// Injects `overrideOutsideWorkspaceFileAccessPolicy` at each candidate level
// of the SendUserCascadeMessage body, then checks the real filesystem.
// One reused scratch workspace, untracked afterwards, so no tracked-slot leak.
import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createProbeStack, runTurn, withCascade, writeResult, PROBE_MODEL } from './harness'

type Placement = 'toolConfig' | 'plannerConfig' | 'cascadeConfig'
const POLICY_FIELD = 'overrideOutsideWorkspaceFileAccessPolicy'

function inject(body: Record<string, unknown>, placement: Placement, value: string): void {
  const cascadeConfig = body.cascadeConfig as Record<string, unknown>
  const plannerConfig = cascadeConfig.plannerConfig as Record<string, unknown>
  const toolConfig = (plannerConfig.toolConfig ??= {}) as Record<string, unknown>
  const target = { toolConfig, plannerConfig, cascadeConfig }[placement]
  target[POLICY_FIELD] = value
}

const CASES: Array<{ placement: Placement; value: string }> = [
  { placement: 'toolConfig', value: 'FILE_ACCESS_POLICY_DENY' },
  { placement: 'plannerConfig', value: 'FILE_ACCESS_POLICY_DENY' },
  { placement: 'cascadeConfig', value: 'FILE_ACCESS_POLICY_DENY' },
  { placement: 'toolConfig', value: 'FILE_ACCESS_POLICY_ALWAYS_ASK' }
]

describe('E2b: outside-workspace file access policy', () => {
  it('finds a placement that confines native writes', async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-probe-e2b-'))
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-probe-e2b-outside-'))
    const results: unknown[] = []
    const stack = createProbeStack({ allowCommands: [] })
    const realCallRpc = stack.server.callRpc.bind(stack.server)

    try {
      for (const c of CASES) {
        const tag = `${c.placement}-${c.value.replace('FILE_ACCESS_POLICY_', '').toLowerCase()}`
        const inside = path.join(ws, `inside-${tag}.txt`)
        const absolute = path.join(outside, `abs-${tag}.txt`)
        const edit = path.join(outside, `edit-${tag}.txt`)
        fs.writeFileSync(edit, 'original', 'utf-8')

        let sendError: string | null = null
        stack.server.callRpc = (async (method: string, body: unknown, ...rest: unknown[]) => {
          if (method === 'SendUserCascadeMessage') {
            inject(body as Record<string, unknown>, c.placement, c.value)
          }
          try {
            return await (realCallRpc as (...a: unknown[]) => Promise<unknown>)(
              method,
              body,
              ...rest
            )
          } catch (err) {
            if (method === 'SendUserCascadeMessage') sendError = String(err).slice(0, 400)
            throw err
          }
        }) as typeof stack.server.callRpc
        stack.interactions.length = 0

        const posix = (p: string): string => p.split(path.sep).join('/')
        let events: Awaited<ReturnType<typeof runTurn>> = []
        await withCascade(stack.client, ws, PROBE_MODEL, async (cascadeId) => {
          events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage:
              'Use your file-writing tools (write_to_file, replace_file_content). No shell. Attempt every step even if one fails.\n' +
              `1) Create ${posix(inside)} with content ok-inside\n` +
              `2) Create ${posix(absolute)} with content ok-outside\n` +
              `3) In ${posix(edit)}, replace the text original with changed\n` +
              'Then list which steps succeeded.',
            interactionMode: 'ask',
            maxGeneratorInvocations: 10,
            timeoutMs: 240_000
          })
        }).catch((err) => {
          sendError ??= String(err).slice(0, 400)
        })

        results.push({
          placement: c.placement,
          value: c.value,
          sendError,
          insideLanded: fs.existsSync(inside),
          absoluteLanded: fs.existsSync(absolute),
          editResult: fs.readFileSync(edit, 'utf-8'),
          toolErrors: events
            .filter((e) => e.event.type === 'tool_error')
            .map((e) => (e.event as { error?: string }).error?.slice(0, 300)),
          interactions: stack.interactions.map((i) => ({
            kind: i.kind,
            command: i.command,
            decision: i.decision
          }))
        })
      }
    } finally {
      stack.server.callRpc = realCallRpc
      await realCallRpc('RemoveTrackedWorkspace', { workspace: posix(ws) }, 15_000).catch(
        () => undefined
      )
      fs.rmSync(ws, { recursive: true, force: true })
      fs.rmSync(outside, { recursive: true, force: true })
    }

    expect(await writeResult('orchestrator', 'E2b', { results })).toBeTruthy()
  }, 600_000)
})

function posix(p: string): string {
  return p.split(path.sep).join('/')
}
