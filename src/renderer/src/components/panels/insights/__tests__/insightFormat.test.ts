import { describe, expect, it } from 'vitest'
import type { InsightEvent } from '@shared/preview/insights'
import { insightToContextCard } from '../insightFormat'

describe('insightToContextCard', () => {
  it('says why a request failed', () => {
    const card = insightToContextCard({
      id: 'r1',
      timestamp: 1,
      category: 'network',
      severity: 'error',
      sessionId: 's1',
      summary: 'GET /api net::ERR_CONNECTION_REFUSED',
      detail: {
        category: 'network',
        method: 'GET',
        url: 'http://localhost:3000/api',
        failed: true,
        failureText: 'net::ERR_CONNECTION_REFUSED'
      }
    } as InsightEvent)
    expect(card.title).toBe('GET failed /api')
    expect(card.preview).toBe('GET http://localhost:3000/api\nFailed: net::ERR_CONNECTION_REFUSED')
  })
})
