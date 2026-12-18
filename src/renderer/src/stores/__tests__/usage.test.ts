import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useUsageStore } from '../usage'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

describe('usage store & stdoutParser replay gating (F14)', () => {
  let mock: ApiMock
  let usageStore: ReturnType<typeof useUsageStore>
  let chatStore: ReturnType<typeof useChatStore>

  beforeEach(() => {
    mock = setupHarness()
    initStdoutParser()
    usageStore = useUsageStore()
    chatStore = useChatStore()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('drops stale billing and context without clearing Codex thread totals', () => {
    const id = streamTerminal('codex')
    usageStore.ingest(streamEvent('agent:usage', id, { costUsd: 1, turnInputTokens: 32 }))
    usageStore.ingest(
      streamEvent('agent:usage', id, {
        usageSource: 'codex',
        inputTokens: 80,
        contextUsedTokens: 40
      })
    )
    expect(usageStore.get(id)).toMatchObject({
      costUsd: undefined,
      turnInputTokens: undefined,
      contextUsedTokens: 40
    })
    usageStore.ingest(
      streamEvent('agent:usage', id, { usageSource: 'codex', contextCompacted: true })
    )
    expect(usageStore.get(id)).toMatchObject({ contextUsedTokens: undefined, inputTokens: 80 })
  })

  it('a replay usage event does not change the live snapshot', () => {
    const convId = 'conv-replay-1'
    const terminalId = streamTerminal(convId)

    // Mark history replay active for this conversation
    chatStore.beginReplay(terminalId)

    // Emit an agent:usage event during history replay
    mock.emitParserEvent(
      streamEvent('agent:usage', terminalId, {
        costUsd: 0.1234,
        turnCount: 3,
        inputTokens: 1500,
        cacheReadTokens: 1000
      })
    )

    // Live snapshot must NOT be stamped or mutated by replay events
    expect(usageStore.get(terminalId)).toBeNull()

    // Replay cost figure receives the reconstruction metrics
    const replayCost = usageStore.getReplayCost(convId)
    expect(replayCost).not.toBeNull()
    expect(replayCost?.costUsd).toBe(0.1234)
    expect(replayCost?.turnCount).toBe(3)
    expect(replayCost?.terminalId).toBe(terminalId)
  })

  it('a live usage event still updates the live snapshot', () => {
    const convId = 'conv-live-1'
    const terminalId = streamTerminal(convId)

    // Ensure replay is inactive
    chatStore.endReplay()

    // Emit live usage event
    mock.emitParserEvent(
      streamEvent('agent:usage', terminalId, {
        costUsd: 0.05,
        turnCount: 1,
        inputTokens: 500,
        cacheReadTokens: 200
      })
    )

    // Live snapshot is updated as normal
    const snapshot = usageStore.get(terminalId)
    expect(snapshot).not.toBeNull()
    expect(snapshot?.costUsd).toBe(0.05)
    expect(snapshot?.turnCount).toBe(1)
    expect(snapshot?.inputTokens).toBe(500)
    expect(snapshot?.cacheReadTokens).toBe(200)

    // Replay cost remains null for normal turns
    expect(usageStore.getReplayCost(convId)).toBeNull()
  })

  it('replay cost is counted once and preserved separately from post-replay live usage', () => {
    const convId = 'conv-isolation-1'
    const terminalId = streamTerminal(convId)

    // Phase 1: History replay pass
    chatStore.beginReplay(terminalId)

    mock.emitParserEvent(
      streamEvent('agent:usage', terminalId, {
        costUsd: 0.5,
        turnCount: 10
      })
    )

    expect(usageStore.get(terminalId)).toBeNull()
    expect(usageStore.getReplayCost(convId)?.costUsd).toBe(0.5)
    expect(usageStore.getReplayCost(convId)?.turnCount).toBe(10)

    // Phase 2: Replay completes, user sends new message
    chatStore.endReplay()

    // The CLI process reports cumulative total (0.50 replay + 0.05 live) and turnCount 11
    mock.emitParserEvent(
      streamEvent('agent:usage', terminalId, {
        costUsd: 0.55,
        turnCount: 11,
        inputTokens: 2000
      })
    )

    // Live snapshot receives the process cumulative snapshot
    const snap = usageStore.get(terminalId)
    expect(snap?.costUsd).toBe(0.55)
    expect(snap?.turnCount).toBe(11)

    // Replay reconstruction metrics remain intact and isolated
    const replay = usageStore.getReplayCost(convId)
    expect(replay?.costUsd).toBe(0.5)
    expect(replay?.turnCount).toBe(10)

    // Net session cost excluding reconstruction is 0.05 (counted once, not twice)
    const netCost = (snap?.costUsd ?? 0) - (replay?.costUsd ?? 0)
    expect(netCost).toBeCloseTo(0.05)

    // Net session turns excluding replay is 1 (not inflated to 11)
    const netTurns = (snap?.turnCount ?? 0) - (replay?.turnCount ?? 0)
    expect(netTurns).toBe(1)
  })

  it('resets replay cost on agent:started for a fresh replay session', () => {
    const convId = 'conv-reset-1'
    const terminalId = streamTerminal(convId)

    chatStore.beginReplay(terminalId)

    // Seed prior replay cost
    usageStore.ingestReplayCost(terminalId, 0.25, 2)
    expect(usageStore.getReplayCost(convId)?.costUsd).toBe(0.25)

    // Fresh session started resets previous replay cost
    mock.emitParserEvent(streamEvent('agent:started', terminalId))
    expect(usageStore.getReplayCost(convId)).toBeNull()
  })
})
