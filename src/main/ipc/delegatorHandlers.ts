import { geminiDelegateModels, ladderStatus, suggestRouterLadder } from '../services/delegate'
import { TIERS, type TierLadder } from '../../shared/delegate/route'
import { handleIpc } from './typedIpc'

/**
 * Router settings (WS23-11): ladder row status, "Suggest from catalog", and
 * the Gemini key session's models for the ladder picker (WS40-3).
 */
export function registerDelegatorHandlers(): void {
  handleIpc('delegator:ladderStatus', (_event, raw: unknown) => {
    const input = (raw ?? {}) as Partial<Record<string, unknown>>
    const ladder = Object.fromEntries(
      TIERS.map((t) => {
        const ids = input[t]
        return [t, Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []]
      })
    ) as TierLadder
    return ladderStatus(ladder)
  })
  handleIpc('delegator:suggestLadder', () => suggestRouterLadder())
  handleIpc('delegator:geminiModels', () => geminiDelegateModels())
}
