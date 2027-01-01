// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import OllamaFetchDialog from '../OllamaFetchDialog.vue'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import type { NotifyErrorOptions } from '@renderer/utils/notifyError'
import type { PullPreview } from '@shared/catalog/types'

const { notifyErrorMock, previewMock, pullMock } = vi.hoisted(() => ({
  notifyErrorMock: vi.fn<(opts: NotifyErrorOptions) => void>(),
  previewMock: vi.fn(),
  pullMock: vi.fn()
}))

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notifyErrorMock }))

const preview: PullPreview = {
  name: 'new:1b',
  tier: 'untrusted-community',
  installed: false,
  managed: false,
  decision: { effect: 'allow', code: 'OK', reason: '' },
  disk: { ok: true, managedBytes: 0, evictable: [] },
  diskApplies: true
} as unknown as PullPreview

function bodyText(): string {
  return document.body.textContent ?? ''
}

function buttonByExactText(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text
  )
  if (!found) throw new Error(`No button labelled '${text}'`)
  return found as HTMLButtonElement
}

let wrapper: { unmount: () => void } | null = null

beforeEach(() => {
  notifyErrorMock.mockReset()
  previewMock.mockReset()
  pullMock.mockReset()
  stubWindowApi({
    ollamaCatalogPullPreview: previewMock,
    ollamaPull: pullMock,
    ollamaCatalogList: vi.fn(async () => ({ ok: false, error: { type: 'x', message: 'x' } }))
  })
  previewMock.mockResolvedValue({ ok: true, result: preview })
  pullMock.mockResolvedValue({ ok: true })
  useOllamaCatalog().fetchTarget.value = null
})

afterEach(() => {
  useOllamaCatalog().fetchTarget.value = null
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

async function openDialog(): Promise<void> {
  useOllamaCatalog().fetchTarget.value = 'new:1b'
  await settle(6)
}

describe('OllamaFetchDialog', () => {
  it.each([
    [
      'with a fingerprint',
      { expectedDigest: 'a'.repeat(64) },
      'It checks that the version you get'
    ],
    ['without one', {}, "can't check which version you get"]
  ])('says for a listed model %s what Kleron can check', async (_label, over, claim) => {
    previewMock.mockResolvedValue({
      ok: true,
      result: { ...preview, tier: 'official-library', ...over }
    })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    const text = bodyText().replace(/\s+/g, ' ')
    expect(text).toContain(claim)
    expect(text).toContain("quarantined and can't run until you review it.")
  })

  it('shows that Kleron has not reviewed the model and its size is unknown', async () => {
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    expect(bodyText()).toContain("hasn't reviewed")
    expect(bodyText()).toContain('size is unknown')
    expect(pullMock).not.toHaveBeenCalled()
  })

  it.each([
    ['DAEMON_TOO_OLD', true, false],
    ['OVER_BUDGET', false, true]
  ])('on %s, offers models to remove only when space is the reason', async (code, ok, shown) => {
    previewMock.mockResolvedValue({
      ok: true,
      result: {
        ...preview,
        decision: { effect: 'deny', code, reason: 'No.' },
        disk: { ok, managedBytes: 1, evictable: [{ model: 'spare:7b', sizeBytes: 1024 ** 3 }] }
      }
    })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    expect(bodyText().includes('spare:7b')).toBe(shown)
  })

  it('fetches the model when Fetch is clicked', async () => {
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    buttonByExactText('Fetch').click()
    await settle()
    expect(pullMock).toHaveBeenCalledTimes(1)
    expect(pullMock).toHaveBeenCalledWith('new:1b', undefined)
    expect(useOllamaCatalog().fetchTarget.value).toBeNull()
  })

  it('reports a download that fails after the dialog closed, with a way to check again', async () => {
    pullMock.mockResolvedValue({ ok: false, error: { type: 'x', message: 'The disk is full.' } })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    buttonByExactText('Fetch').click()
    await settle(6)
    expect(notifyErrorMock).toHaveBeenCalledTimes(1)
    const { title, error, actions } = notifyErrorMock.mock.calls[0][0]
    expect(title).toBe("Couldn't fetch new:1b")
    expect((error as Error).message).toBe('The disk is full.')
    void actions![0].onClick()
    expect(useOllamaCatalog().fetchTarget.value).toBe('new:1b')
  })

  it('never fetches when Cancel is clicked', async () => {
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    buttonByExactText('Cancel').click()
    await settle()
    expect(pullMock).not.toHaveBeenCalled()
    expect(useOllamaCatalog().fetchTarget.value).toBeNull()
  })

  it('shows the denial reason, the evictable model and disables Fetch', async () => {
    previewMock.mockResolvedValue({
      ok: true,
      result: {
        name: 'new:1b',
        tier: 'untrusted-community',
        installed: false,
        managed: false,
        decision: { effect: 'deny', code: 'OVER_BUDGET', reason: 'Too big.' },
        disk: {
          ok: false,
          managedBytes: 1,
          evictable: [{ model: 'old:7b', sizeBytes: 4 * 1024 ** 3 }]
        },
        diskApplies: true
      }
    })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    expect(bodyText()).toContain('Too big.')
    expect(bodyText()).toContain('old:7b')
    expect(bodyText()).not.toContain('stays quarantined')
    expect(buttonByExactText('Fetch').disabled).toBe(true)
  })

  it('offers Fetch anyway only for a version refusal, behind a risk confirmation', async () => {
    previewMock.mockResolvedValue({
      ok: true,
      result: {
        name: 'new:1b',
        tier: 'untrusted-community',
        installed: false,
        managed: false,
        daemonVersion: '0.34.0',
        overrideToken: 'token-1',
        decision: {
          effect: 'deny',
          code: 'DAEMON_TOO_OLD',
          reason: 'Ollama 0.34.0 has a known security problem with downloads.'
        },
        disk: { ok: true, managedBytes: 0, evictable: [] },
        diskApplies: true
      }
    })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    buttonByExactText('Fetch anyway').click()
    await settle()
    expect(bodyText()).toContain('writing files outside')
    expect(pullMock).not.toHaveBeenCalled()

    const buttons = Array.from(document.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Fetch anyway'
    )
    buttons.at(-1)?.click()
    await settle()
    expect(pullMock).toHaveBeenCalledWith('new:1b', 'token-1')
  })

  it('offers no Fetch anyway when main gave no go-ahead', async () => {
    const decision = { effect: 'deny', code: 'DAEMON_TOO_OLD', reason: 'Too old.' }
    previewMock.mockResolvedValue({ ok: true, result: { ...preview, decision } })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    expect(() => buttonByExactText('Fetch anyway')).toThrow()
    expect(buttonByExactText('Fetch').disabled).toBe(true)
  })

  it('shows the preview failure and disables Fetch', async () => {
    previewMock.mockResolvedValue({
      ok: false,
      error: { type: 'X', message: 'Ollama is down' }
    })
    wrapper = mountInApp(OllamaFetchDialog).wrapper
    await openDialog()
    expect(bodyText()).toContain('Ollama is down')
    expect(buttonByExactText('Fetch').disabled).toBe(true)
  })
})
