import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useUsageStore } from '../usage'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

describe('usage store & stdoutParser', () => {
  let mock: ApiMock
  let usageStore: ReturnType<typeof useUsageStore>

  beforeEach(() => {
    mock = setupHarness()
    initStdoutParser()
    usageStore = useUsageStore()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('drops stale billing and context without clearing Codex thread totals', () => {
    const id = streamTerminal('codex')
    usageStore.ingest(streamEvent('agent:usage', id, { costUsd: 1 }))
    usageStore.ingest(
      streamEvent('agent:usage', id, {
        usageSource: 'codex',
        inputTokens: 80,
        contextUsedTokens: 40
      })
    )
    expect(usageStore.get(id)).toMatchObject({
      costUsd: undefined,
      contextUsedTokens: 40
    })
    usageStore.ingest(
      streamEvent('agent:usage', id, { usageSource: 'codex', contextCompacted: true })
    )
    expect(usageStore.get(id)).toMatchObject({ contextUsedTokens: undefined, inputTokens: 80 })
  })

  it('a live usage event updates the live snapshot', () => {
    const convId = 'conv-live-1'
    const terminalId = streamTerminal(convId)

    mock.emitParserEvent(
      streamEvent('agent:usage', terminalId, {
        costUsd: 0.05,
        turnCount: 1,
        inputTokens: 500,
        cacheReadTokens: 200
      })
    )

    const snapshot = usageStore.get(terminalId)
    expect(snapshot).not.toBeNull()
    expect(snapshot?.costUsd).toBe(0.05)
    expect(snapshot?.turnCount).toBe(1)
    expect(snapshot?.inputTokens).toBe(500)
    expect(snapshot?.cacheReadTokens).toBe(200)
  })
})
