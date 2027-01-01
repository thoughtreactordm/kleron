// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { parseModelName } from '@shared/catalog/modelName'
import type { CatalogList } from '@shared/catalog/types'
import OllamaCatalog from '../OllamaCatalog.vue'

const pullMock = vi.hoisted(() => vi.fn<() => Promise<unknown>>(async () => undefined))

type RowLike = {
  id: string
  tier: string
  inCatalog: boolean
  installed: boolean
  managed: boolean
  trust: string
  sizeBytes: number
  scores: Array<{
    numCtx: number
    band: string
    memoryMiB: { value: number; source: string; basis: string }
    estimatedTps?: { value: number; source: string; basis: string }
  }>
  measuredTps?: { value: number; source: string; basis: string; on?: string }
  expiredTps?: { value: number; source: string; basis: string }
  ledger?: object
}

function row(id: string, over: Partial<RowLike> = {}): RowLike {
  return {
    id,
    tier: 'official-library',
    inCatalog: true,
    installed: false,
    managed: false,
    trust: 'external',
    sizeBytes: 1024 ** 3,
    scores: [
      {
        numCtx: 8192,
        band: 'perfect',
        memoryMiB: { value: 1024, source: 'estimated', basis: 'b' },
        estimatedTps: { value: 50, source: 'estimated', basis: 'b' }
      }
    ],
    ...over
  }
}

function seed(): void {
  useOllamaCatalog().catalog.value = {
    rows: [
      row('alpha:1b'),
      row('beta:70b', {
        scores: [
          {
            numCtx: 8192,
            band: 'too-big',
            memoryMiB: { value: 9, source: 'estimated', basis: 'b' }
          }
        ],
        sizeBytes: 70 * 1024 ** 3
      }),
      row('gamma:7b', {
        installed: true,
        measuredTps: { value: 33, source: 'measured', basis: 'b', on: 'RTX 5080, 2 runs' }
      })
    ],
    warnings: [],
    updatedAt: '',
    manualVram: false,
    disk: { ok: true, managedBytes: 0, evictable: [] },
    diskApplies: true
  } as unknown as CatalogList
}

function bodyRows(): string[] {
  return [...document.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '')
}

const CELLS = { speed: 3, size: 4 }
function cell(at: number, column: keyof typeof CELLS): string {
  const td = document.querySelectorAll('tbody tr')[at].querySelectorAll('td')[CELLS[column]]
  const parts = [...td.childNodes].map((node) => node.textContent?.trim() ?? '')
  return parts.filter(Boolean).join(' ')
}

function button(label: string): HTMLButtonElement {
  const b = [...document.querySelectorAll('button')].find((x) =>
    (x.textContent ?? '').includes(label)
  ) as HTMLButtonElement
  if (!b) throw new Error(`no button labelled ${label}`)
  return b
}

let wrapper: { unmount: () => void } | null = null

beforeEach(() => {
  pullMock.mockClear()
  useOllamaCatalog().fetchTarget.value = null
  useOllamaCatalog().shownModel.value = null
  stubWindowApi({ ollamaPull: pullMock })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('OllamaCatalog', () => {
  it('shows three rows with estimated and measured speeds', async () => {
    seed()
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    expect(bodyRows()).toHaveLength(3)
    expect(cell(0, 'speed')).toBe('50 tok/s estimated')
    expect(cell(1, 'speed')).toBe('Not known')
    expect(cell(2, 'speed')).toBe('33 tok/s measured')
  })

  it('says when a speed is only an old measurement', async () => {
    seed()
    const old = { value: 12, source: 'measured', basis: 'b' }
    const list = useOllamaCatalog().catalog.value as unknown as { rows: RowLike[] }
    list.rows = [row('old:1b', { scores: [], expiredTps: old })]
    wrapper = mountInApp(OllamaCatalog).wrapper
    await settle()
    expect(cell(0, 'speed')).toBe('12 tok/s old measurement')
  })

  it('sorts by speed, fastest first, with unknown speeds last', async () => {
    seed()
    wrapper = mountInApp(OllamaCatalog).wrapper
    await settle()
    button('Speed').click()
    await settle()
    expect(document.querySelector('[aria-label="Sort by speed, now fastest first"]')).toBeTruthy()
    expect([0, 1, 2].map((i) => cell(i, 'speed').split(' ')[0])).toEqual(['50', '33', 'Not'])
  })

  it('shows a model another surface asked for, whatever was filtered before', async () => {
    seed()
    wrapper = mountInApp(OllamaCatalog).wrapper
    await settle()
    button('Installed').click()
    await settle()
    expect(bodyRows()).toHaveLength(1)
    useOllamaCatalog().shownModel.value = { id: 'alpha:1b' }
    await settle()
    expect(document.querySelector('[aria-label="Hide details for alpha:1b"]')).toBeTruthy()
    const marked = document.querySelectorAll('tbody tr.bg-primary\\/10')
    expect([...marked].some((tr) => tr.textContent?.includes('alpha:1b'))).toBe(true)
    expect(document.body.textContent).toContain('beta:70b')
    button('Fetch this model').click()
    expect(useOllamaCatalog().fetchTarget.value).toBe('alpha:1b')
    expect(pullMock).not.toHaveBeenCalled()
  })

  it('keeps each size on one line', async () => {
    seed()
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    const sizes = [...document.querySelectorAll('tbody td span')].filter((el) =>
      / GB$/.test(el.textContent ?? '')
    )
    expect(sizes.map((el) => el.textContent)).toEqual(['1.0 GB', '70.0 GB', '1.0 GB'])
    expect(sizes.every((el) => el.classList.contains('whitespace-nowrap'))).toBe(true)
  })

  it('filters rows by the search box', async () => {
    seed()
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    const search = document.querySelector(
      'input[aria-label="Search the catalog"]'
    ) as HTMLInputElement
    search.value = 'beta'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(bodyRows()).toHaveLength(1)
  })

  it('toggles the Fits this GPU filter', async () => {
    seed()
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    button('Fits this GPU').click()
    await settle()
    expect(bodyRows().some((t) => t.includes('beta:70b'))).toBe(false)
    button('Fits this GPU').click()
    await settle()
    expect(bodyRows().some((t) => t.includes('beta:70b'))).toBe(true)
  })

  it('Fetch sets fetchTarget without pulling', async () => {
    seed()
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    button('Fetch').click()
    await settle()
    expect(useOllamaCatalog().fetchTarget.value).toBe('alpha:1b')
    expect(pullMock).not.toHaveBeenCalled()
    expect(button('Fetch')).toBeTruthy()
    expect(bodyRows()[2]).not.toContain('Fetch')
  })

  it('says which model a row button fetches, and which way each column is sorted', async () => {
    seed()
    wrapper = mountInApp(OllamaCatalog).wrapper
    await settle()
    const named = (name: string): HTMLElement | null =>
      document.querySelector(`button[aria-label="${name}"]`)
    expect(named('Fetch alpha:1b')).toBeTruthy()
    expect(named('Fetch beta:70b')).toBeTruthy()
    expect(document.querySelector('[role="group"][aria-label="Filter the catalog"]')).toBeTruthy()

    named('Sort by size')!.click()
    await settle()
    expect(named('Sort by size, now smallest first')).toBeTruthy()
    named('Sort by size, now smallest first')!.click()
    await settle()
    expect(named('Sort by size, now largest first')).toBeTruthy()
    expect(bodyRows()[0]).toContain('beta:70b')
  })

  it('shows a fetch under way instead of offering it again', async () => {
    seed()
    pullMock.mockReturnValue(new Promise(() => {}))
    wrapper = mountInApp(OllamaCatalog).wrapper
    await settle()
    void useOllamaModels().pull('alpha:1b')
    await settle()
    expect(bodyRows()[0]).toContain('Fetching…')
    expect(button('Fetching…').disabled).toBe(true)
    useOllamaModels().abortPull('alpha:1b')
  })

  it('keeps every column whole in a 600px panel', async () => {
    seed()
    wrapper = mountInApp(OllamaCatalog).wrapper
    await settle()
    const [, name, , speed, size] = document.querySelectorAll('tbody tr:first-child td')
    expect(name.className).toContain('break-words')
    expect(speed.querySelector('span')?.className).toContain('whitespace-nowrap')
    expect(size.querySelector('span')?.className).toContain('whitespace-nowrap')
  })

  it('puts a trusted model Kleron fetched back in quarantine from its details', async () => {
    const trust = vi.fn(async () => ({ ok: true }))
    stubWindowApi({
      ollamaLedgerTrust: trust,
      ollamaCatalogList: vi.fn(async () => ({ ok: false, error: { type: 'X', message: 'x' } })),
      ollamaListModels: vi.fn(async () => ({ ok: true, result: [] }))
    })
    seed()
    const list = useOllamaCatalog().catalog.value as unknown as { rows: RowLike[] }
    list.rows = [
      row('mine:7b', { installed: true }),
      row('fetched:3b', { installed: true, managed: true, trust: 'tools', ledger: {} })
    ]
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    const details = (id: string): HTMLButtonElement =>
      document.querySelector(`button[aria-label="Show details for ${id}"]`) as HTMLButtonElement
    details('mine:7b').click()
    await settle()
    expect(document.body.textContent).not.toContain('Quarantine again')
    details('fetched:3b').click()
    await settle()
    button('Quarantine again').click()
    await settle()
    expect(trust).toHaveBeenCalledWith('fetched:3b', 'quarantined', undefined)
  })

  it('rejects an invalid fetch name', async () => {
    seed()
    const res = mountInApp(OllamaCatalog)
    wrapper = res.wrapper
    await settle()
    const input = document.querySelector('input[aria-label="Model to fetch"]') as HTMLInputElement
    input.value = '../x'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    press('Enter', {}, input)
    await settle()
    expect(useOllamaCatalog().fetchTarget.value).toBeNull()
    const parsed = parseModelName('../x')
    expect(parsed.ok).toBe(false)
    expect(document.body.textContent).toContain(parsed.ok ? '' : parsed.reason)
  })
})
