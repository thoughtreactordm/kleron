import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { InsightEvent } from '@shared/preview/insights'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import ConsoleTab from '../ConsoleTab.vue'

const ROW = 30
const VIEW = 300

let wrapper: VueWrapper
let feed: ReturnType<typeof useInsightsFeedStore>
let logged = 0

async function log(count: number): Promise<void> {
  feed.applyBatch(
    Array.from({ length: count }, () => {
      const id = `log-${++logged}`
      const event = {
        id,
        timestamp: logged,
        category: 'console',
        severity: 'info',
        sessionId: 's1',
        summary: id,
        detail: { category: 'console', level: 'log', args: [id] }
      } as InsightEvent
      return { kind: 'event' as const, event }
    })
  )
  await settle()
}

const feedEl = (): HTMLElement => document.querySelector<HTMLElement>('.overflow-y-auto')!

beforeEach(async () => {
  stubWindowApi()
  // happy-dom has no layout: each row in the DOM is ROW tall.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.children.length * ROW
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  feed = useInsightsFeedStore()
  ;({ wrapper } = mountInApp(ConsoleTab, { pinia, props: { activeSessionId: 's1' } }))
  await log(20)
})
afterEach(() => {
  wrapper.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ConsoleTab feed', () => {
  it('keeps following when one batch adds several rows', async () => {
    feedEl().scrollTop = 20 * ROW - VIEW
    await log(5)
    expect(feedEl().scrollTop).toBe(25 * ROW)
  })

  it('stays put when the user has scrolled up', async () => {
    feedEl().scrollTop = 0
    await log(5)
    expect(feedEl().scrollTop).toBe(0)
  })

  it('Clear leaves the network tab alone', async () => {
    feed.applyBatch([
      {
        kind: 'event',
        event: {
          id: 'net',
          timestamp: 1,
          category: 'network',
          severity: 'info',
          sessionId: 's1',
          summary: 'net',
          detail: { category: 'network' }
        } as unknown as InsightEvent
      }
    ])
    await settle()
    document.querySelector<HTMLButtonElement>('[aria-label="Clear console"]')!.click()
    await settle()
    expect(feed.events.map((e) => e.id)).toEqual(['net'])
  })

  it('shows undefined for an expression without a value', async () => {
    vi.stubGlobal('kleron', { preview: { evaluate: async () => ({ result: undefined }) } })
    const input = wrapper.find('[aria-label="Evaluate in console"]')
    await input.setValue('void 0')
    await input.trigger('keydown', { key: 'Enter' })
    await settle()
    expect(feed.events.at(-1)?.detail).toMatchObject({ args: ['undefined'] })
    vi.unstubAllGlobals()
  })
})
