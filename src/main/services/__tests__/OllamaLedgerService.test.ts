import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { LedgerEntry } from '../../../shared/catalog/types'
import { daemonOrigin, OllamaLedger } from '../OllamaLedgerService'

const appendAudit = vi.hoisted(() => vi.fn())
const recordDiagnostic = vi.hoisted(() => vi.fn())
vi.mock('../../security/auditLog', () => ({ appendAudit }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic }))

const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  model: 'm:1b',
  trust: 'tools',
  tier: 'untrusted-community',
  digest: 'aaa',
  sizeBytes: 10,
  flags: [],
  notes: [],
  pulledAt: '2026-01-01',
  ...over
})

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
  vi.clearAllMocks()
})

const LOCAL = 'http://127.0.0.1:11434'
const OTHER = 'http://192.168.1.5:11434'
const file = (): string => path.join(dir, 'ledger.json')

function openLedger(url = LOCAL): { ledger: OllamaLedger; use: (next: string) => void } {
  const ledger = new OllamaLedger()
  let current = url
  ledger.open(dir, () => current)
  return { ledger, use: (next) => (current = next) }
}

describe('daemonOrigin', () => {
  it.each([
    ['http://localhost:11434', LOCAL],
    ['http://LOCALHOST:11434/', LOCAL],
    ['http://[::1]:11434', LOCAL],
    ['http://0.0.0.0:11434', LOCAL],
    ['http://127.0.1.1:11434', LOCAL],
    ['http://user:pass@192.168.1.5:11434/v1', OTHER],
    ['https://box.example', 'https://box.example:443'],
    ['http://box.example', 'http://box.example:80'],
    ['not a url', 'not a url']
  ])('reads %s as %s', (url, origin) => {
    expect(daemonOrigin(url)).toBe(origin)
  })
})

describe('OllamaLedger, per server', () => {
  it('trusting a model on one server says nothing about the same name on another', (): void => {
    const { ledger, use } = openLedger()
    ledger.put(entry({ model: 'llama3:8b' }))
    use(OTHER)
    expect(ledger.get('llama3:8b')).toBeUndefined()
    ledger.put(entry({ model: 'llama3:8b', trust: 'quarantined', digest: 'other' }))
    use('http://localhost:11434')
    expect(ledger.get('llama3:8b')).toMatchObject({ trust: 'tools', digest: 'aaa' })
    const again = openLedger(OTHER).ledger
    expect(again.get('llama3:8b')).toMatchObject({ trust: 'quarantined', digest: 'other' })
    expect(again.get('llama3:8b', LOCAL)).toMatchObject({ trust: 'tools' })
  })

  it('listing one server leaves the trust of the other alone', (): void => {
    const { ledger } = openLedger()
    ledger.put(entry())
    ledger.reconcile([{ name: 'm:1b', size: 10, digest: 'elsewhere' }], OTHER)
    expect(ledger.get('m:1b')).toEqual(entry())
  })

  it('keeps a pull tied to the server it started on', (): void => {
    const { ledger, use } = openLedger()
    ledger.beginPull('m:1b', 'untrusted-community', '2026-01-01', LOCAL)
    use(OTHER)
    expect(ledger.isPulling('m:1b')).toBe(false)
    expect(ledger.get('m:1b')).toBeUndefined()
    ledger.endPull('m:1b', LOCAL)
    expect(ledger.isPulling('m:1b', LOCAL)).toBe(false)
  })

  it('reads a ledger from before servers were told apart as the default one', (): void => {
    const old = { version: 1, models: { 'm:1b': entry(), 'n:2b': entry({ model: 'n:2b' }) } }
    fs.writeFileSync(file(), JSON.stringify(old), 'utf8')
    const { ledger, use } = openLedger('http://localhost:11434')
    expect(ledger.get('m:1b')).toEqual(entry())
    use(OTHER)
    expect(ledger.get('m:1b')).toBeUndefined()
    ledger.put(entry({ model: 'x:1b' }))
    const again = openLedger().ledger
    expect(again.get('m:1b')).toEqual(entry())
    expect(again.get('n:2b')).toEqual(entry({ model: 'n:2b' }))
    expect(again.get('x:1b', OTHER)).toEqual(entry({ model: 'x:1b' }))
  })
})

describe('OllamaLedger, a pulled model whose content changed', () => {
  it('forgets that it read the text of the old version', (): void => {
    const { ledger } = openLedger()
    ledger.put(entry({ digest: 'one', templateHash: 'f00' }))
    ledger.reconcile([{ name: 'm:1b', size: 10, digest: 'two' }])
    expect(ledger.get('m:1b')).toMatchObject({ trust: 'quarantined', digest: 'two' })
    expect(ledger.get('m:1b')?.templateHash).toBeUndefined()
  })
})

describe('OllamaLedger, models Kleron did not pull', () => {
  const list = (digest: string): Array<{ name: string; size: number; digest: string }> => [
    { name: 'mine:7b', size: 10, digest }
  ]

  it('quarantines one that changes outside Kleron, without calling it managed', (): void => {
    openLedger().ledger.reconcile(list('one'))
    const { ledger } = openLedger()
    expect(ledger.get('mine:7b')).toBeUndefined()
    ledger.reconcile(list('two'))
    expect(ledger.get('mine:7b')).toMatchObject({ trust: 'quarantined', digest: 'two' })
    expect(ledger.get('mine:7b')?.notes.join(' ')).toMatch(/changed outside Kleron/)
    expect(ledger.isManaged('mine:7b')).toBe(false)
    ledger.setTrust('mine:7b', 'tools', '2026-01-02')
    ledger.reconcile(list('two'))
    expect(ledger.get('mine:7b')?.trust).toBe('tools')
    ledger.reconcile(list('three'))
    expect(ledger.get('mine:7b')?.trust).toBe('quarantined')
    expect(ledger.isManaged('mine:7b')).toBe(false)
  })

  it('accepts an update the user made in Kleron', (): void => {
    const { ledger } = openLedger()
    ledger.reconcile(list('one'))
    ledger.beginUpdate('mine:7b')
    ledger.reconcile(list('two'))
    expect(ledger.get('mine:7b')).toBeUndefined()
    ledger.acceptUpdate('mine:7b', 'two')
    ledger.endPull('mine:7b')
    ledger.reconcile(list('two'))
    expect(ledger.get('mine:7b')).toBeUndefined()
  })

  it('forgets one that was deleted, so installing it again starts fresh', (): void => {
    const { ledger } = openLedger()
    ledger.reconcile(list('one'))
    ledger.remove('mine:7b')
    ledger.reconcile(list('two'))
    expect(ledger.get('mine:7b')).toBeUndefined()
  })

  it('still lists models when the folder cannot be written, and says so once', (): void => {
    const { ledger } = openLedger()
    ledger.open(path.join(file(), 'nested'), () => LOCAL)
    fs.writeFileSync(file(), '', 'utf8')
    ledger.reconcile(list('one'))
    ledger.reconcile(list('one'))
    expect(recordDiagnostic).toHaveBeenCalledTimes(1)
    expect(recordDiagnostic.mock.calls[0][0]).toMatchObject({ level: 'warn', tag: 'ollama:ledger' })
  })

  it('quarantines a changed model when the folder cannot be written', (): void => {
    const { ledger } = openLedger()
    ledger.put(entry({ model: 'reviewed:7b', digest: 'one' }))
    ledger.reconcile(list('one'))
    fs.rmSync(dir, { recursive: true })
    fs.writeFileSync(dir, '', 'utf8')
    ledger.reconcile([...list('two'), { name: 'reviewed:7b', size: 10, digest: 'two' }])
    expect(ledger.get('mine:7b')).toMatchObject({ trust: 'quarantined', digest: 'two' })
    expect(ledger.get('reviewed:7b')).toMatchObject({ trust: 'quarantined', digest: 'two' })
  })
})

describe('OllamaLedger', () => {
  it('creates no files and reads an empty folder', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    expect(fs.readdirSync(dir)).toEqual([])
    expect(ledger.isReadable()).toBe(true)
    expect(ledger.get('m:1b')).toBeUndefined()
  })

  it('keeps entries across a restart', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.put(entry())
    const again = new OllamaLedger()
    again.open(dir)
    expect(again.get('m:1b')).toEqual(entry())
  })

  it('finds entries by alias', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.put(entry())
    expect(ledger.get('M:1B')).toEqual(entry())
    expect(ledger.get('library/m:1b')).toEqual(entry())
  })

  it('quarantines a model at once when a pull begins', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.beginPull('m:1b', 'untrusted-community', '2026-01-01')
    const again = new OllamaLedger()
    again.open(dir)
    const seen = again.get('m:1b')
    expect(seen?.trust).toBe('quarantined')
  })

  it('moves a changed model back to quarantine and ignores the same digest', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.put(entry())
    ledger.reconcile([{ name: 'm:1b', size: 10, digest: 'bbb' }])
    const moved = ledger.get('m:1b')
    expect(moved?.trust).toBe('quarantined')
    expect(moved?.digest).toBe('bbb')
    expect(moved?.notes.join(' ')).toMatch(/changed/)
    ledger.reconcile([{ name: 'm:1b', size: 10, digest: 'bbb' }])
    expect(ledger.get('m:1b')).toEqual(moved)
  })

  it('ignores pulls, creates nothing for unknown models and keeps unlisted entries', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.put(entry({ model: 'old:7b' }))
    ledger.beginPull('new:3b', 'untrusted-community', '2026-01-01')
    const listed = [
      { name: 'new:3b', size: 10, digest: 'ccc' },
      { name: 'unknown:1b', size: 10, digest: 'ddd' }
    ]
    ledger.reconcile(listed)
    expect(ledger.get('new:3b')?.digest).toBeUndefined()
    expect(ledger.get('unknown:1b')).toBeUndefined()
    expect(ledger.get('old:7b')).toEqual(entry({ model: 'old:7b' }))
    ledger.endPull('new:3b')
    ledger.reconcile(listed)
    expect(ledger.get('new:3b')).toMatchObject({ trust: 'quarantined', digest: 'ccc' })
    expect(ledger.get('new:3b')?.notes.join(' ')).toMatch(/interrupted/)
    expect(ledger.get('unknown:1b')).toBeUndefined()
  })

  it('falls back to the .bak copy, then refuses writes when both are damaged', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.put(entry())
    fs.writeFileSync(path.join(dir, 'ledger.json'), '{damaged', 'utf8')
    expect(ledger.get('m:1b')).toEqual(entry())
    fs.writeFileSync(path.join(dir, 'ledger.json.bak'), '{damaged', 'utf8')
    const broken = new OllamaLedger()
    broken.open(dir)
    expect(broken.isReadable()).toBe(false)
    expect(() => broken.put(entry())).toThrow()
    const files = [path.join(dir, 'ledger.json'), path.join(dir, 'ledger.json.bak')]
    expect(files.map((file: string): string => fs.readFileSync(file, 'utf8'))).toEqual([
      '{damaged',
      '{damaged'
    ])
  })

  it('is unreadable when an entry has an unknown trust level in both files', (): void => {
    const damaged = JSON.stringify({
      version: 1,
      models: { 'm:1b': { ...entry(), trust: 'everything' } }
    })
    const ledger = new OllamaLedger()
    ledger.open(dir)
    fs.writeFileSync(path.join(dir, 'ledger.json'), damaged, 'utf8')
    fs.writeFileSync(path.join(dir, 'ledger.json.bak'), damaged, 'utf8')
    expect(ledger.isReadable()).toBe(false)
  })

  it('returns a copy from get(): changing it changes nothing', (): void => {
    const ledger = new OllamaLedger()
    ledger.open(dir)
    ledger.put(entry())
    const copied = ledger.get('m:1b') as LedgerEntry
    copied.trust = 'quarantined'
    copied.notes.push('tampered')
    expect(ledger.get('m:1b')).toEqual(entry())
  })
})
