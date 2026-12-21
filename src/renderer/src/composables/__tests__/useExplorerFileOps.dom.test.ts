// stagedDelete and copy-transfer hand plain (non-proxy) arrays to IPC even when callers pass reactive selection/clipboard state.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref, isReactive } from 'vue'
import { stagedDelete, transfer, copyFiles, pasteInto, fileClipboard } from '../useExplorerFileOps'
import { notifyError } from '@renderer/utils/notifyError'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

const fsStageDelete = vi.fn()
const fsCopy = vi.fn()
const fsMove = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  vi.stubGlobal('useToast', () => ({ add: vi.fn(() => 'toast-1'), remove: vi.fn() }))
  ;(globalThis as unknown as { window: { api: unknown } }).window.api = {
    platform: 'linux',
    fsStageDelete,
    fsCopy,
    fsMove
  }
  fsStageDelete.mockResolvedValue({ stageId: 'stage-1', paths: ['/proj/a.txt'] })
  fsCopy.mockResolvedValue({
    done: [{ from: '/proj/a.txt', to: '/dest/a.txt' }],
    skipped: [],
    conflicts: []
  })
  fileClipboard.value = null
})

describe('useExplorerFileOps — IPC arguments are plain data', () => {
  it('stagedDelete sends a non-proxy array when given a reactive selection', async () => {
    const selection = ref(['/proj/a.txt'])
    const ok = await stagedDelete(selection.value, 8)
    expect(ok).toBe(true)
    const arg = fsStageDelete.mock.calls[0][0] as string[]
    expect(arg).toEqual(['/proj/a.txt'])
    expect(isReactive(arg)).toBe(false)
    expect(() => structuredClone(arg)).not.toThrow()
  })

  it('stagedDelete sends a plain array for plain input too', async () => {
    const ok = await stagedDelete(['/proj/a.txt'], 8)
    expect(ok).toBe(true)
    const arg = fsStageDelete.mock.calls[0][0] as string[]
    expect(arg).toEqual(['/proj/a.txt'])
    expect(isReactive(arg)).toBe(false)
  })

  it('copy transfer sends a non-proxy array when given a reactive selection', async () => {
    const selection = ref(['/proj/a.txt'])
    const done = await transfer('copy', selection.value, '/dest')
    expect(done).toHaveLength(1)
    const arg = fsCopy.mock.calls[0][0] as string[]
    expect(arg).toEqual(['/proj/a.txt'])
    expect(isReactive(arg)).toBe(false)
    expect(() => structuredClone(arg)).not.toThrow()
  })

  it('copy retry replays the attempted paths, not the live selection', async () => {
    fsCopy.mockRejectedValueOnce(new Error('boom'))
    const selection = ref(['/proj/a.txt'])
    const done = await transfer('copy', selection.value, '/dest')
    expect(done).toBeNull()
    selection.value = ['/proj/a.txt', '/proj/b.txt']
    const opts = vi.mocked(notifyError).mock.calls[0][0] as unknown as {
      actions: { onClick: () => void }[]
    }
    opts.actions[0].onClick()
    await vi.waitFor(() => expect(fsCopy).toHaveBeenCalledTimes(2))
    expect(fsCopy.mock.calls[1][0]).toEqual(['/proj/a.txt'])
  })

  it('pasteInto copy sends a non-proxy array from the clipboard ref', async () => {
    copyFiles(['/proj/a.txt'])
    const done = await pasteInto('/dest')
    expect(done).toHaveLength(1)
    const arg = fsCopy.mock.calls[0][0] as string[]
    expect(arg).toEqual(['/proj/a.txt'])
    expect(isReactive(arg)).toBe(false)
    expect(() => structuredClone(arg)).not.toThrow()
  })
})
