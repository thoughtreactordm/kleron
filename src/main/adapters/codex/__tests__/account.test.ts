import { it, expect, vi } from 'vitest'
import { watchAccount } from '../account'
import { ProviderUsageService } from '../../../services/usage/ProviderUsageService'
import { accountSnapshot } from '../telemetry'

vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: () => true } }))
vi.mock('../../../services/usage/providerUsageHost', () => ({
  getProviderUsageService: () => service
}))
const limits = { primary: { usedPercent: 50, windowDurationMins: 300 } }
const service = new ProviderUsageService({
  fetchers: [{ brand: 'openai', fetch: async () => accountSnapshot('chatgpt', limits) }]
})

it('ignores late account reads, polls and limit pushes after idle logout', async () => {
  let finish!: (result: unknown) => void
  const request = vi
    .fn()
    .mockResolvedValueOnce({ account: { type: 'chatgpt', planType: 'plus' } })
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
  const notify = watchAccount({ request }, () => false)
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  const poll = service.refresh('openai')
  notify('account/updated', { authMode: null })
  notify('account/rateLimits/updated', { rateLimits: limits })
  finish({ rateLimits: limits })
  expect(await poll).toMatchObject({ signedOut: true, windows: [] })
  expect(await service.get('openai')).toMatchObject({
    signedOut: true,
    windows: [],
    planName: null
  })
  service.dispose()
})
