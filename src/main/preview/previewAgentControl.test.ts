import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const broadcast = vi.hoisted(() => vi.fn())
vi.mock('../services/windowBroadcast', () => ({ broadcast }))
vi.mock('./PreviewSessionManager', () => ({ getPreviewSessionManager: vi.fn() }))
vi.mock('./previewTarget', () => ({ getPreviewTargetRoot: vi.fn() }))

import './previewAgentControl'
import {
  PREVIEW_GRANT_IDLE_MS,
  clearPreviewGrants,
  recordPreviewGrant,
  touchPreviewGrant
} from './previewGrants'

const CONV = 'conv-1'

describe('preview agent control', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    broadcast.mockClear()
  })
  afterEach(() => {
    clearPreviewGrants(CONV)
    vi.useRealTimers()
  })

  it('announces that control ended when a grant lapses unused', () => {
    recordPreviewGrant(CONV, 'observe')
    vi.advanceTimersByTime(PREVIEW_GRANT_IDLE_MS - 1)
    touchPreviewGrant(CONV)
    vi.advanceTimersByTime(PREVIEW_GRANT_IDLE_MS - 1)
    expect(broadcast).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(broadcast).toHaveBeenCalledExactlyOnceWith('preview:agent-control', {
      conversationId: CONV,
      active: false,
      tiers: []
    })
  })

  it('stays quiet when the grant was cleared first', () => {
    recordPreviewGrant(CONV, 'observe')
    clearPreviewGrants(CONV)
    vi.advanceTimersByTime(PREVIEW_GRANT_IDLE_MS * 2)
    expect(broadcast).not.toHaveBeenCalled()
  })
})
