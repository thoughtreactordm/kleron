import { effectScope, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { useCatalogModels, useCatalogSync } from '../useCatalogModels'

it('loads only configured catalogs and drops a late reply after key removal', async () => {
  const enabled = { configured: { 'openrouter.apiKey': true, 'vercelGateway.apiKey': false } }
  const disabled = { configured: { 'openrouter.apiKey': false, 'vercelGateway.apiKey': false } }
  const onSecretsChanged = vi.fn()
  const reply = { ok: true, result: [{ id: 'model', label: 'Model' }] }
  const httpAgenticListModels = vi.fn(async () => reply)
  const scope = effectScope()
  vi.stubGlobal('window', {
    api: { onSecretsChanged, secretsStatus: async () => enabled, httpAgenticListModels }
  })
  try {
    scope.run(useCatalogSync)
    expect(httpAgenticListModels).not.toHaveBeenCalled()
    const catalog = useCatalogModels('openrouter')
    await vi.waitFor(() => expect(catalog.models.value).toEqual(reply.result))
    expect(httpAgenticListModels.mock.calls).toEqual([['openrouter', false]])

    const changed = onSecretsChanged.mock.calls[0][0]
    changed(disabled)
    await nextTick()
    expect(catalog.models.value).toEqual([])
    let resolve!: (value: typeof reply) => void
    httpAgenticListModels.mockReturnValueOnce(new Promise((done) => (resolve = done)))
    changed(enabled)
    await nextTick()
    expect(catalog.loading.value).toBe(true)
    changed(disabled)
    await nextTick()
    resolve(reply)
    await nextTick()
    expect(catalog.models.value).toEqual([])
    expect(httpAgenticListModels).toHaveBeenCalledTimes(2)
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})
