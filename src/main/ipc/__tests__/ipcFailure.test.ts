// ipcFailure tests — family-tag refusal records, folding, and payload passthrough.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => ({
  records: [] as Array<{
    level: string
    tag: string
    msg: string
    data?: Record<string, unknown>
  }>
}))
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: (typeof diag.records)[number]) => {
    diag.records.push(r)
    return true
  }
}))

import { ipcRefused, IPC_REFUSAL_REPEAT_WINDOW_MS, recordIpcRefusal } from '../ipcFailure'

describe('recordIpcRefusal / ipcRefused', () => {
  beforeEach(() => {
    diag.records.length = 0
  })

  it('records once under the family tag with ids in data, and returns the payload unchanged', () => {
    const payload = { ok: false as const }
    const out = ipcRefused('workspace', 'workspace:setPmRoot', payload, 'folder not found', {
      folderId: 'f1'
    })
    expect(out).toBe(payload)
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'warn',
        tag: 'workspace:refused',
        data: expect.objectContaining({ channel: 'workspace:setPmRoot', folderId: 'f1' })
      })
    ])
    expect(diag.records[0].msg).toContain('workspace:setPmRoot')
  })

  it('folds repeats of one cause and reports the count after the window', () => {
    const realNow = Date.now
    const t0 = realNow()
    try {
      let now = t0
      Date.now = () => now
      recordIpcRefusal('lsp', 'lsp:addUserServer', 'Open a project to use its .kleron/lsp.json.')
      recordIpcRefusal('lsp', 'lsp:addUserServer', 'Open a project to use its .kleron/lsp.json.')
      expect(diag.records).toHaveLength(1)
      now = t0 + IPC_REFUSAL_REPEAT_WINDOW_MS + 1
      recordIpcRefusal('lsp', 'lsp:addUserServer', 'Open a project to use its .kleron/lsp.json.')
      expect(diag.records).toHaveLength(2)
      expect(diag.records[1].data).toEqual(expect.objectContaining({ repeats: 1 }))
    } finally {
      Date.now = realNow
    }
  })

  it('serializes Error causes and honours an explicit level', () => {
    recordIpcRefusal(
      'fs',
      'fs:exists',
      new Error('outside workspace'),
      { reason: 'outside' },
      'debug'
    )
    expect(diag.records[0]).toEqual(
      expect.objectContaining({
        level: 'debug',
        tag: 'fs:refused',
        data: expect.objectContaining({
          reason: 'outside',
          error: expect.objectContaining({ message: 'outside workspace' })
        })
      })
    )
  })
})
