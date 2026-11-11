import * as os from 'os'
import * as path from 'path'
import { mkdtemp, writeFile, rm, mkdir } from 'fs/promises'
import { AntigravityServerManager, type AntigravityEndpoint } from '../AntigravityServerManager'
import {
  AntigravityCascadeClient,
  type CascadeStep,
  type CascadeUserInteractionDecision
} from '../AntigravityCascadeClient'
import {
  AntigravityCascadeProtocol,
  type CascadeTurnParams,
  type CascadeProtocolEvent,
  type CascadeInteractionRequest
} from '../AntigravityCascadeProtocol'

export const PROBE_MODEL = 'gemini-3.8-flash-high'

export async function makeScratchWorkspace(
  label: string
): Promise<{ dir: string; cleanup(): Promise<void> }> {
  const prefix = path.join(os.tmpdir(), `kleron-probe-${label}-`)
  const dir = await mkdtemp(prefix)
  await writeFile(path.join(dir, 'README.md'), 'probe workspace', 'utf-8')
  await writeFile(path.join(dir, 'notes.txt'), 'seed', 'utf-8')
  return {
    dir,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

export interface ProbeStack {
  server: AntigravityServerManager
  client: AntigravityCascadeClient
  protocol: AntigravityCascadeProtocol
  interactions: Array<{
    at: number
    kind: string | null
    command: string | null
    decision: 'allow' | 'deny' | 'declined'
  }>
}

/**
 * `CASCADE_PROBE_ENDPOINT="<httpsPort>|<csrf>[|<pid>]"` aims the battery at
 * one language server instead of whichever hub discovery finds first. A hub
 * started before an Antigravity update keeps running the previous build
 * ([LIVE 2026-11-11]: a 2.29.0 process under a 2.31.0 install), so a probe of
 * a new version has to name a server known to be on it. `ensureRunning()`
 * keeps a healthy endpoint, which is all this relies on.
 */
function pinProbeEndpoint(server: AntigravityServerManager): void {
  const [port, csrf, pid] = (process.env.CASCADE_PROBE_ENDPOINT ?? '').split('|')
  if (!port || !csrf) return
  const endpoint: AntigravityEndpoint = {
    httpsPort: Number(port),
    csrf,
    owned: false,
    ...(pid ? { pid: Number(pid) } : {})
  }
  ;(server as unknown as { endpoint: AntigravityEndpoint | null }).endpoint = endpoint
}

export function createProbeStack(opts?: {
  allowCommands?: string[]
  /**
   * 'poll' keeps every step on the tapped unary reads, which the fixture
   * recorder needs; the default 'auto' exercises the push feed (WS21-30).
   */
  transport?: 'auto' | 'poll'
}): ProbeStack {
  const server = AntigravityServerManager.shared()
  pinProbeEndpoint(server)
  const client = new AntigravityCascadeClient(server)
  const interactions: ProbeStack['interactions'] = []

  const interactionHandler = async (
    request: CascadeInteractionRequest
  ): Promise<CascadeUserInteractionDecision | null> => {
    const at = Date.now()
    if (request.kind === 'permission') {
      const requested = request.requestedInteraction as {
        permission?: { resource?: { target?: unknown } }
      } | null
      const rawTarget = requested?.permission?.resource?.target
      const command = typeof rawTarget === 'string' ? rawTarget : null
      const isAllowed = command !== null && (opts?.allowCommands?.includes(command) ?? false)

      if (isAllowed) {
        interactions.push({ at, kind: request.kind, command, decision: 'allow' })
        return { permission: { allow: true } }
      } else {
        interactions.push({ at, kind: request.kind, command, decision: 'deny' })
        return {
          permission: {
            allow: false,
            userDenyInstruction: 'Denied by probe harness.'
          }
        }
      }
    }

    interactions.push({ at, kind: request.kind, command: null, decision: 'declined' })
    return null
  }

  const protocol = new AntigravityCascadeProtocol({
    cascadeClient: client,
    interactionHandler,
    transport: opts?.transport ?? 'auto'
  })

  return {
    server,
    client,
    protocol,
    interactions
  }
}

export interface TimedEvent {
  at: number
  event: CascadeProtocolEvent
}

export async function runTurn(
  protocol: AntigravityCascadeProtocol,
  params: CascadeTurnParams
): Promise<TimedEvent[]> {
  const events: TimedEvent[] = []
  for await (const event of protocol.run({ interactionMode: 'ask', ...params })) {
    events.push({ at: Date.now(), event })
  }
  return events
}

export async function withCascade<T>(
  client: AntigravityCascadeClient,
  workspaceDir: string,
  model: string,
  fn: (cascadeId: string) => Promise<T>
): Promise<T> {
  const { cascadeId } = await client.startCascade(workspaceDir, model)
  try {
    return await fn(cascadeId)
  } finally {
    try {
      await client.cancelInvocation(cascadeId, true)
    } catch {
      // Ignore errors per contract
    }
    // Every probe workspace is a fresh temp dir. Untrack it so the battery
    // cannot exhaust the server's tracked-workspace cap (TRACKED_WORKSPACE_LIMIT).
    await client.untrackWorkspace(workspaceDir).catch(() => undefined)
  }
}

export async function pollForStepType(
  client: AntigravityCascadeClient,
  cascadeId: string,
  fromOffset: number,
  stepType: string,
  timeoutMs: number
): Promise<number | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await client.getCascadeTrajectorySteps(cascadeId, fromOffset)
      const steps = (res?.steps ?? []) as CascadeStep[]
      if (steps.some((s) => s.type === stepType)) {
        return Date.now()
      }
    } catch {
      // Ignore transient errors while polling
    }
    const elapsed = Date.now() - start
    const remaining = timeoutMs - elapsed
    if (remaining <= 0) break
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, remaining)))
  }
  return null
}

export async function writeResult(
  candidate: string,
  probe: string,
  data: unknown
): Promise<string> {
  const dir = path.join(process.cwd(), 'docs', 'plans', 'cascade-probe-results')
  await mkdir(dir, { recursive: true })
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const fileName = `${candidate}-${probe}-${timestamp}.json`
  const filePath = path.join(dir, fileName)
  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8')
  return filePath
}
