/**
 * WS31-3/WS31-18: only the Muse delta of stale-model recovery stays here —
 * the stale id and a literal `'auto'` are never sent to Muse (unlike Kiro,
 * which sends then corrects), the fallback lands on the first offered
 * model, and a late-arriving model list still never sends the stale id.
 * Generic warn-once/log-once/happy-path coverage lives once in
 * KiroAcpSession.test.ts ('model and effort'). Session/fake wiring comes
 * from the shared `sessionHarness.ts`.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { FixtureEntry } from '../../kiro/__tests__/fixtures'
import {
  CWD,
  createMuseHarness,
  entry,
  initializeEntries,
  promptExchange,
  SESSION_ID,
  until,
  update,
  type MuseHarness
} from './sessionHarness'

const MODELS = ['muse-ember-1.1', 'muse-wonder-1.0']

function selectOption(id: string, values: string[], currentValue: string): Record<string, unknown> {
  return {
    id,
    name: id,
    type: 'select',
    currentValue,
    options: values.map((value) => ({ value, name: value }))
  }
}

interface Scenario {
  /** Standard ACP `models.currentModelId` on session/new, when sent. */
  currentModelId?: string
  /** Advertise the model choices only via a later config_option_update. */
  lateModels?: boolean
}

function entries({ currentModelId, lateModels = false }: Scenario = {}): FixtureEntry[] {
  const modeOpt = selectOption('mode', ['onRequest', 'allowAll'], 'onRequest')
  const modelOpt = selectOption('model', MODELS, currentModelId ?? MODELS[0] ?? 'auto')
  return [
    ...initializeEntries({
      protocolVersion: 1,
      agentCapabilities: { loadSession: true }
    }),
    entry(
      'client',
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'session/new',
        params: { cwd: CWD, mcpServers: [] }
      },
      0
    ),
    entry(
      'agent',
      {
        id: 2,
        jsonrpc: '2.0',
        result: {
          sessionId: SESSION_ID,
          ...(currentModelId !== undefined && {
            models: {
              availableModels: MODELS.map((modelId) => ({ modelId })),
              currentModelId
            }
          }),
          configOptions: lateModels ? [modeOpt] : [modelOpt, modeOpt]
        }
      },
      0
    ),
    ...promptExchange(
      3,
      lateModels
        ? [
            update(SESSION_ID, {
              sessionUpdate: 'config_option_update',
              configOptions: [modelOpt, modeOpt]
            })
          ]
        : []
    )
  ]
}

let current: MuseHarness | null = null
afterEach(async () => {
  current?.session.stopAll()
  await current?.session.whenIdle()
  current = null
})

describe('Muse stale-model delta (WS31-18)', () => {
  it('never sends the stale id or a literal auto to Muse; falls back to the first offered model', async () => {
    // No catalog default dep and no models.currentModelId: the preference
    // chain reaches 'auto', which models.includes('auto') rejects (Muse
    // never offers a model id `auto`), so the first offered model wins.
    // Generic warn-once/log-once coverage lives in KiroAcpSession.test.ts.
    const h = (current = createMuseHarness(entries({})))
    await h.session.start({
      conversationId: 'c4',
      cwd: CWD,
      model: 'muse-gone-9.9'
    })
    expect(h.session.sendUser('c4', 'ping')).toBe(true)
    await until(() => h.turnEnds('c4') === 1)

    expect(h.unavailable()).toEqual([{ model: 'muse-gone-9.9', fallback: 'muse-ember-1.1' }])
    expect(h.sentConfigValues('model')).not.toContain('muse-gone-9.9')
    expect(h.sentConfigValues('model')).not.toContain('auto')
    expect(h.warnings('c4')[0]).toMatchObject({
      message: expect.stringContaining('uses "muse-ember-1.1"')
    })
    expect(h.logs).not.toContainEqual(expect.objectContaining({ event: 'config-failed' }))
  })

  it('fires when the model list arrives late via config_option_update, still never sending the stale id', async () => {
    const h = (current = createMuseHarness(entries({ lateModels: true })))
    await h.session.start({
      conversationId: 'c3',
      cwd: CWD,
      model: 'muse-gone-9.9'
    })
    expect(h.unavailable()).toEqual([])
    expect(h.session.sendUser('c3', 'ping')).toBe(true)
    await until(() => h.turnEnds('c3') === 1 && h.warnings('c3').length === 1)

    expect(h.unavailable()).toEqual([{ model: 'muse-gone-9.9', fallback: 'muse-ember-1.1' }])
    expect(h.sentConfigValues('model')).not.toContain('muse-gone-9.9')
  })
})
