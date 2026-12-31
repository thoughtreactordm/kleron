import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { yankPayload, type YankManifest } from '../../../shared/catalog/blocked'

const recordDiagnostic = vi.hoisted(() => vi.fn())
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic }))

vi.mock('../../security/auditLog', () => ({ appendAudit: vi.fn(), auditDecision: vi.fn() }))

import { ollamaLedger } from '../OllamaLedgerService'
import { assertModelLoadable } from '../ollamaPolicy'
import { blockedReason, openBlockedModels, verifyYankManifest } from '../ollamaYankVerify'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string

function signed(key: KeyObject = privateKey): YankManifest {
  const body = {
    version: 1 as const,
    issuedAt: '2026-12-29T00:00:00.000Z',
    entries: [
      { name: 'bad:7b', reason: 'steals keys' },
      { digest: 'f'.repeat(64), reason: 'same content, new name' }
    ]
  }
  const signature = sign(null, Buffer.from(yankPayload(body)), key).toString('base64')
  return { ...body, signature }
}

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yank-'))
})

afterEach(() => {
  openBlockedModels(path.join(dir, 'none'))
  fs.rmSync(dir, { recursive: true, force: true })
  vi.clearAllMocks()
})

const save = (raw: unknown): void =>
  fs.writeFileSync(path.join(dir, 'blocked.json'), JSON.stringify(raw), 'utf8')

describe('blocked-model manifest', () => {
  it('blocks by name and by digest once the signature checks out', () => {
    save(signed())
    openBlockedModels(dir, pem)
    expect(blockedReason('library/bad:7b')).toBe('steals keys')
    expect(blockedReason('renamed:7b', 'f'.repeat(64))).toBe('same content, new name')
    expect(blockedReason('good:7b', 'a'.repeat(64))).toBeUndefined()
    expect(recordDiagnostic).not.toHaveBeenCalled()
  })

  it('does not depend on the field order of the file', () => {
    const { signature, entries, issuedAt, version } = signed()
    const turned = entries.map(({ reason, ...rest }) => ({ reason, ...rest }))
    const raw = { signature, entries: turned, issuedAt, version }
    expect(verifyYankManifest(raw, publicKey)).toHaveLength(2)
  })

  const other = generateKeyPairSync('ed25519').privateKey
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey
  it.each<[string, unknown, string | KeyObject]>([
    ['a removed entry', { ...signed(), entries: [] }, pem],
    ['a changed date', { ...signed(), issuedAt: '2027-01-01T00:00:00.000Z' }, pem],
    ['a signature by another key', signed(other), pem],
    ['no signature', { ...signed(), signature: '' }, pem],
    ['an entry that names nothing', { ...signed(), entries: [{ reason: 'x' }] }, pem],
    ['an unknown version', { ...signed(), version: 2 }, pem],
    ['something else entirely', ['bad:7b'], pem],
    ['a key of the wrong kind', signed(), rsa],
    ['no key in this build', signed(), '']
  ])('refuses %s, reports it and keeps the shipped list', (_name, raw, key) => {
    save(raw)
    openBlockedModels(dir, key)
    expect(blockedReason('bad:7b')).toBeUndefined()
    expect(recordDiagnostic).toHaveBeenCalledTimes(1)
    expect(recordDiagnostic.mock.calls[0][0]).toMatchObject({
      level: 'error',
      tag: 'ollama:catalog'
    })
  })

  it.each([
    ['name', 'bad:7b', 'a'.repeat(64)],
    ['content', 'renamed:7b', 'f'.repeat(64)]
  ])('stops a model installed outside Kleron from loading, by its %s', (_by, name, digest) => {
    save(signed())
    openBlockedModels(dir, pem)
    ollamaLedger.open(dir)
    ollamaLedger.reconcile([{ name, size: 1, digest }])
    expect(() => assertModelLoadable(name)).toThrow(`Kleron blocks ${name}`)
    expect(() => assertModelLoadable('good:7b')).not.toThrow()
  })

  it('says nothing when there is no update', () => {
    openBlockedModels(dir, pem)
    expect(blockedReason('bad:7b')).toBeUndefined()
    expect(recordDiagnostic).not.toHaveBeenCalled()
  })
})
