/**
 * The Gemini API sign-in the user configured for `agy acp`
 * (`antigravity.apiAuth` + the `antigravity.geminiApiKey` secret), or null when
 * there is none. Delegates run on Gemini only when this is non-null: a Google
 * subscription is never a delegate sign-in (WS40-3).
 */
import { settingsService } from '../../services/SettingsService'
import { getSecretsService } from '../../services/secretsHost'
import type { AgyApiSignIn } from './agyAcp'

export function agyApiSignIn(): AgyApiSignIn | null {
  let auth: unknown
  try {
    auth = settingsService.get('antigravity.apiAuth')
  } catch {
    return null
  }
  if (auth === 'vertex') return { kind: 'vertex' }
  if (auth !== 'api-key') return null
  const apiKey = getSecretsService().get('antigravity.geminiApiKey').trim()
  return apiKey ? { kind: 'api-key', apiKey } : null
}
