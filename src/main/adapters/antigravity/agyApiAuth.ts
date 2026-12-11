/**
 * The sign-in the user configured for `agy acp` (`antigravity.apiAuth` + the
 * `antigravity.geminiApiKey` secret). Chat and delegates run on any configured
 * sign-in (Google subscription, Gemini API key, or Vertex); Familiars stay on
 * a key or Vertex because unattended work isn't allowed on a Google
 * subscription (WS40-10).
 */
import { resolveExecutable } from '../../platform/executable'
import { settingsService } from '../../services/SettingsService'
import { getSecretsService } from '../../services/secretsHost'
import { AGY_COMMAND, type AgyApiSignIn, type AgySignIn } from './agyAcp'

/** The `antigravity.enabled` opt-in (WS40-2); unreadable settings count as off. */
export function readAntigravityEnabled(): boolean {
  try {
    return settingsService.get('antigravity.enabled') === true
  } catch {
    // settings not readable yet (early boot): the opt-in counts as off
    return false
  }
}

/** True when `agy` resolves on PATH. Filesystem-only: never spawns it. */
export function agyInstalled(): boolean {
  return resolveExecutable(AGY_COMMAND) !== null
}

/**
 * The `antigravity.apiAuth` choice, without the key. Unreadable or unknown
 * settings count as `google`: agy's own sign-in, which Kleron never touches.
 */
export function readAgyAuthKind(): AgySignIn['kind'] {
  let auth: unknown
  try {
    auth = settingsService.get('antigravity.apiAuth')
  } catch {
    // settings not readable: fall back to agy's own Google sign-in, which Kleron never touches
    return 'google'
  }
  return auth === 'api-key' || auth === 'vertex' ? auth : 'google'
}

/** The key or Vertex sign-in, or null for the Google sign-in or a key not yet saved. */
export function agyApiSignIn(): AgyApiSignIn | null {
  const kind = readAgyAuthKind()
  if (kind === 'vertex') return { kind: 'vertex' }
  if (kind !== 'api-key') return null
  const apiKey = getSecretsService().get('antigravity.geminiApiKey').trim()
  return apiKey ? { kind: 'api-key', apiKey } : null
}

/**
 * The sign-in Antigravity delegates run on: any configured sign-in (Google
 * subscription, Gemini API key, or Vertex), only while `antigravity.enabled`
 * is on. Off means no Antigravity through agy anywhere, so delegates are
 * refused and drop out of the roster like chat does. Returns null when
 * `api-key` is selected with no key saved yet.
 */
export function agyDelegateSignIn(): AgySignIn | null {
  if (!readAntigravityEnabled()) return null
  if (readAgyAuthKind() === 'google') return { kind: 'google' }
  return agyApiSignIn()
}

/** A chosen sign-in Kleron can't start `agy` with (a key sign-in with no key). */
export class AgySignInMissingError extends Error {}

/**
 * The sign-in a chat (or the model catalog) spawns `agy` with. Throws
 * {@link AgySignInMissingError} when the key sign-in has no key saved.
 */
export function agyChatSignIn(): AgySignIn {
  if (readAgyAuthKind() === 'google') return { kind: 'google' }
  const api = agyApiSignIn()
  if (!api) {
    throw new AgySignInMissingError(
      'Antigravity is set to sign in with a Gemini API key, but no key is saved. Add one in Settings → Providers → Antigravity, or switch the sign-in to Google.'
    )
  }
  return api
}
