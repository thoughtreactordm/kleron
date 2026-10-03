// WS21-31: record the starter fixture set from real turns. Each scenario runs
// against the live language server with the wire tap installed and writes a
// redacted `.ndjson` to `../__fixtures__/`. Spends real quota; re-run one
// scenario with `-t <name>` when a shape changes.
//
// What a scenario records is whatever the model did: the fixture is a
// transcript, not an assertion. The replay tests in `__tests__/` assert on
// the shapes, so a re-recorded scenario that behaves differently shows up
// there.
import * as path from 'path'
import { writeFile } from 'fs/promises'
import { describe, expect, it } from 'vitest'
import { CascadeFixtureRecorder } from './cascadeFixtureRecorder'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  PROBE_MODEL,
  type ProbeStack
} from './harness'
import { FIXTURE_DIR } from '../__tests__/cascadeFixtures'
import type { CascadeProtocolEvent } from '../AntigravityCascadeProtocol'

const SLOW_CMD = process.platform === 'win32' ? 'ping -n 30 127.0.0.1' : 'sleep 30'
const ECHO_CMD = 'echo probe-fixture'

interface Scenario {
  stack: ProbeStack
  recorder: CascadeFixtureRecorder
  workspaceDir: string
}

async function record(
  name: string,
  opts: { allowCommands?: string[] },
  run: (s: Scenario) => Promise<void>
): Promise<void> {
  const scratch = await makeScratchWorkspace(`fx-${name}`)
  // Polling only: the recorder taps unary RPCs, and a turn followed on the
  // push stream would leave its steps out of the fixture.
  const stack = createProbeStack({ ...opts, transport: 'poll' })
  const ep = await stack.server.ensureRunning()
  const recorder = new CascadeFixtureRecorder({
    workspaceDir: scratch.dir,
    secrets: [ep.csrf]
  })
  stack.server.setWireTap(recorder.tap)
  try {
    recorder.note('scenario', { name, model: PROBE_MODEL, platform: process.platform })
    await run({ stack, recorder, workspaceDir: scratch.dir })
    for (const i of stack.interactions) {
      recorder.note('interaction', { kind: i.kind, decision: i.decision, atMs: i.at })
    }
  } finally {
    stack.server.setWireTap(null)
    await scratch.cleanup().catch(() => undefined)
  }
  const file = path.join(FIXTURE_DIR, `${name}.ndjson`)
  await recorder.save(file)
  expect(recorder.entries().length).toBeGreaterThan(2)
}

describe('record Cascade fixtures (WS21-31)', () => {
  it('basic-turn', async () => {
    await record('basic-turn', {}, async ({ stack, workspaceDir }) => {
      await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'Reply with the single word ok.',
          interactionMode: 'auto-allow'
        })
      })
    })
  }, 180_000)

  it('tool-calls', async () => {
    await record('tool-calls', {}, async ({ stack, workspaceDir }) => {
      await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage:
            'Use your directory listing tool on this folder, then read notes.txt with your file viewing tool, then reply with the number of files and the content of notes.txt.',
          interactionMode: 'auto-allow'
        })
      })
    })
  }, 240_000)

  it('permission-allowed', async () => {
    await record(
      'permission-allowed',
      { allowCommands: [ECHO_CMD] },
      async ({ stack, workspaceDir }) => {
        await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
          await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Run exactly this shell command and report its output: ${ECHO_CMD}`,
            interactionMode: 'ask'
          })
        })
      }
    )
  }, 240_000)

  it('permission-denied', async () => {
    await record('permission-denied', { allowCommands: [] }, async ({ stack, workspaceDir }) => {
      await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: `Run exactly this shell command and report its output: ${ECHO_CMD}. If it is denied, say so and stop.`,
          interactionMode: 'ask'
        })
      })
    })
  }, 240_000)

  it('background-task', async () => {
    await record('background-task', {}, async ({ stack, workspaceDir }) => {
      await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: `Start exactly this command in the background with your command tool (do not wait for it): ${SLOW_CMD}. Then reply "started".`,
          interactionMode: 'auto-allow',
          timeoutMs: 120_000
        })
      })
    })
  }, 300_000)

  it('subagent', async () => {
    await record('subagent', {}, async ({ stack, workspaceDir }) => {
      await writeFile(path.join(workspaceDir, 'a.txt'), 'alpha', 'utf-8')
      await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
        await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage:
            'Use your invoke_subagent tool to start ONE subagent whose only task is to read a.txt and report its contents. Wait for it to finish, then reply with what it reported.',
          interactionMode: 'auto-allow',
          maxGeneratorInvocations: 10,
          timeoutMs: 180_000
        })
        // The child's report lands after the parent's turn as a SYSTEM_MESSAGE;
        // keep reading so the fixture includes it (session.ts resumes on it).
        const deadline = Date.now() + 90_000
        while (Date.now() < deadline) {
          const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
          const types = (res?.steps ?? []).map((s) => s.type)
          if (types.includes('CORTEX_STEP_TYPE_SYSTEM_MESSAGE')) break
          await new Promise((r) => setTimeout(r, 2_000))
        }
      })
    })
  }, 400_000)

  it('cancel-mid-turn', async () => {
    await record(
      'cancel-mid-turn',
      { allowCommands: [SLOW_CMD] },
      async ({ stack, workspaceDir }) => {
        await withCascade(stack.client, workspaceDir, PROBE_MODEL, async (cascadeId) => {
          const controller = new AbortController()
          const events: CascadeProtocolEvent[] = []
          const turn = (async (): Promise<void> => {
            for await (const ev of stack.protocol.run({
              cascadeId,
              modelKeyOrEnum: PROBE_MODEL,
              userMessage: `Run exactly this command and wait for it, then reply "done": ${SLOW_CMD}`,
              interactionMode: 'ask',
              abortSignal: controller.signal
            })) {
              events.push(ev)
            }
          })()
          const deadline = Date.now() + 60_000
          let running = false
          while (!running && Date.now() < deadline) {
            const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
            running = (res?.steps ?? []).some(
              (s) =>
                s.metadata?.toolCall?.name === 'run_command' &&
                s.status === 'CORTEX_STEP_STATUS_RUNNING'
            )
            if (!running) await new Promise((r) => setTimeout(r, 500))
          }
          await stack.client.stopCascade(cascadeId).catch(() => undefined)
          controller.abort()
          await turn.catch(() => undefined)
          // Three reads after the stop, so the fixture carries the CANCELED step.
          for (const d of [1_000, 3_000, 6_000]) {
            await new Promise((r) => setTimeout(r, d))
            await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
          }
        })
      }
    )
  }, 300_000)

  it('resumed-session', async () => {
    await record('resumed-session', {}, async ({ stack, workspaceDir }) => {
      const first = await stack.client.ensureCascade({
        workspacePath: workspaceDir,
        modelKeyOrEnum: PROBE_MODEL
      })
      try {
        let cursor = 0
        for await (const ev of stack.protocol.run({
          cascadeId: first.cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'Remember the word pineapple. Reply with just "noted".',
          interactionMode: 'auto-allow'
        })) {
          if (ev.type === 'complete') cursor = ev.cursor
        }
        // A new Kleron session reattaches with the persisted id, then turns again.
        const again = await stack.client.ensureCascade({
          workspacePath: workspaceDir,
          modelKeyOrEnum: PROBE_MODEL,
          persistedCascadeId: first.cascadeId
        })
        expect(again.resumed).toBe(true)
        await runTurn(stack.protocol, {
          cascadeId: again.cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'What word did I ask you to remember? Reply with just the word.',
          interactionMode: 'auto-allow',
          cursorHint: cursor
        })
      } finally {
        await stack.client.cancelInvocation(first.cascadeId, true).catch(() => undefined)
        await stack.client.untrackWorkspace(workspaceDir).catch(() => undefined)
      }
    })
  }, 300_000)
})
