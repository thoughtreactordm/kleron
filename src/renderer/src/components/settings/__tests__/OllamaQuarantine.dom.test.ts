// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useSettingsStore } from '@renderer/stores/settings'
import type { CatalogList, CatalogRow } from '@shared/catalog/types'
import OllamaQuarantine from '../OllamaQuarantine.vue'

const trustMock = vi.fn(async () => ({ ok: true, result: {} }))
const deleteMock = vi.fn(async () => ({ ok: true }))

const row = {
  id: 'new:1b',
  tier: 'untrusted-community',
  inCatalog: false,
  installed: true,
  managed: true,
  trust: 'quarantined',
  digest: 'abcdef1234567890',
  sizeBytes: 1024 ** 3,
  scores: [],
  ledger: {
    model: 'new:1b',
    flags: [{ code: 'link', label: 'Contains a web link', excerpt: 'https://x.example' }],
    notes: ['A note.']
  }
} as unknown as CatalogRow

let wrapper: VueWrapper | null = null

async function show(over: Partial<CatalogRow> = {}): Promise<void> {
  useOllamaCatalog().catalog.value = { rows: [{ ...row, ...over }] } as unknown as CatalogList
  wrapper = mountInApp(OllamaQuarantine).wrapper
  await settle()
}

function text(): string {
  return document.body.textContent ?? ''
}

async function click(label: string): Promise<void> {
  const found = [...document.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label
  )
  if (!found) throw new Error(`no button labelled ${label}`)
  found.click()
  await settle()
}

async function openMenu(): Promise<HTMLElement[]> {
  const trigger = document.querySelector<HTMLElement>('button[aria-label^="Allow… for"]')!
  trigger.focus()
  press('Enter', {}, trigger)
  await settle()
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
}

async function choose(label: string): Promise<void> {
  const item = (await openMenu()).find((el) => el.textContent?.includes(label))
  if (!item) throw new Error(`no choice labelled ${label}`)
  item.click()
  await settle(6)
}

beforeEach(() => {
  stubWindowApi({
    ollamaLedgerTrust: trustMock,
    ollamaDelete: deleteMock,
    ollamaCatalogList: vi.fn(async () => ({ ok: false, error: { type: 'x', message: 'x' } }))
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  useOllamaCatalog().catalog.value = null
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('OllamaQuarantine', () => {
  it('shows what to review, and that other programs can still run it', async () => {
    await show()
    expect(text()).toContain('new:1b')
    expect(text()).toContain('Contains a web link')
    expect(text()).toContain('https://x.example')
    expect(text()).toContain('A note.')
    expect(text()).toContain('Other programs')
  })

  it.each([
    ['Chat only', 'load-only'],
    ['Chat and tools', 'tools']
  ])('%s trusts the version on screen as %s', async (label, level) => {
    await show()
    await choose(label)
    expect(trustMock.mock.calls).toEqual([['new:1b', level, 'abcdef1234567890']])
  })

  it('offers no way to trust a blocked model', async () => {
    await show({ trust: 'blocked' })
    expect(text()).toContain('Blocked')
    expect(text()).not.toContain('Allow…')
  })

  it('deletes only after the dialog is confirmed', async () => {
    await show()
    await click('Delete…')
    expect(text()).toContain('Frees up to 1.0 GB')
    expect(deleteMock).not.toHaveBeenCalled()
    await click('Delete')
    expect(deleteMock.mock.calls).toEqual([['new:1b']])
  })

  it.each<Partial<CatalogRow>>([{ trust: 'tools' }, { trust: 'external', ledger: undefined }])(
    'shows nothing for %o',
    async (over) => {
      await show(over)
      expect(text()).not.toContain('Needs your review')
    }
  )

  it('also asks about a model Kleron did not fetch, once its content changed', async () => {
    await show({ managed: false, trust: 'quarantined' })
    expect(text()).toContain('Needs your review')
    expect(text()).toContain('A note.')
  })

  it('explains each choice, and turns off the one that already holds', async () => {
    await show({ trust: 'load-only' })
    expect(text()).toContain('Allowed to chat, not to use tools')
    expect(text()).not.toContain('Needs your review')
    const items = await openMenu()
    expect(items.map((el) => el.hasAttribute('data-disabled'))).toEqual([true, false, false])
    expect(items[0].textContent).toContain("can't touch files or run commands")
    expect(items[1].textContent).toContain('run commands in your project')
    expect(items[2].textContent).toContain("Kleron won't run it")
  })

  it('separates quarantined and chat-only models when both exist', async () => {
    useOllamaCatalog().catalog.value = {
      rows: [row, { ...row, id: 'chat:1b', trust: 'load-only' }]
    } as unknown as CatalogList
    wrapper = mountInApp(OllamaQuarantine).wrapper
    await settle()
    const body = text()
    expect(body.indexOf('Needs your review')).toBeGreaterThanOrEqual(0)
    expect(body.indexOf('Needs your review')).toBeLessThan(body.indexOf('new:1b'))
    expect(body.indexOf('Allowed to chat')).toBeLessThan(body.indexOf('chat:1b'))
    expect(body.indexOf('new:1b')).toBeLessThan(body.indexOf('Allowed to chat'))
  })

  it('names the model on every action', async () => {
    await show()
    const names = [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Allow… for new:1b', 'Delete… new:1b'])
  })

  it('keeps keyboard focus on the model when it changes group', async () => {
    trustMock.mockImplementationOnce(async () => {
      useOllamaCatalog().catalog.value = {
        rows: [{ ...row, trust: 'load-only' }]
      } as unknown as CatalogList
      return { ok: true, result: {} }
    })
    await show()
    await useSettingsStore().set('ollama.enabled', true)
    await choose('Chat only')
    expect(document.activeElement?.textContent).toContain('new:1b')
    expect(document.activeElement?.tagName).toBe('LI')
  })

  it('never calls a model safe', async () => {
    await show({
      ledger: {
        ...row.ledger,
        flags: [],
        notes: [],
        templateHash: 'f00'
      } as unknown as CatalogRow['ledger']
    })
    expect(text()).toContain("doesn't mean it is harmless")
    expect(text().toLowerCase()).not.toContain('safe')
  })

  it('says so when it never read the text', async () => {
    await show({
      ledger: { ...row.ledger, flags: [] } as unknown as CatalogRow['ledger']
    })
    expect(text()).toContain("Kleron hasn't read this model's text yet.")
    expect(text()).not.toContain('no known warning signs')
  })
})
