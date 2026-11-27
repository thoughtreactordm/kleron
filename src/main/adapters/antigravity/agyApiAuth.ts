/**
 * The sign-in the user configured for `agy acp` (`antigravity.apiAuth` + the
 * `antigravity.geminiApiKey` secret). Chat runs on any of them; delegates run
 * on Gemini only on a key or Vertex, never on the Google sign-in, because a
 * Google subscription's terms don't allow them (WS40-3).
 */
import { resolveExecutable } from '../../platform/executable'
import { settingsService } from '../../services/SettingsService'
import { getSecretsService } from '../../services/secretsHost'
import { AGY_COMMAND, type AgyApiSignIn, type AgySignIn } from './agyAcp'
import type { AntigravityTransport } from './chatRouter'

/** `antigravity.chatTransport`: where a new Gemini chat starts (WS40-5). */
export function readAntigravityTransport(): AntigravityTransport {
  try {
    return settingsService.get('antigravity.chatTransport') === 'cascade' ? 'cascade' : 'acp'
  } catch {
    return 'acp'
  }
}

/** True when `agy` resolves on PATH. Filesystem-only: never spawns it. */
export function agyInstalled(): boolean {
  return resolveExecutable(AGY_COMMAND) !== null
}

/** The key or Vertex sign-in, or null for the Google sign-in or a key not yet saved. */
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

/** A chosen sign-in Kleron can't start `agy` with (a key sign-in with no key). */
export class AgySignInMissingError extends Error {}

/**
 * The sign-in a chat (or the model catalog) spawns `agy` with. Throws
 * {@link AgySignInMissingError} when the key sign-in has no key saved.
 */
export function agyChatSignIn(): AgySignIn {
  let auth: unknown = 'google'
  try {
    auth = settingsService.get('antigravity.apiAuth')
  } catch {
    // Unreadable settings: agy's own sign-in, which Kleron never touches.
  }
  if (auth !== 'api-key' && auth !== 'vertex') return { kind: 'google' }
  const api = agyApiSignIn()
  if (!api) {
    throw new AgySignInMissingError(
      'Antigravity is set to sign in with a Gemini API key, but no key is saved. Add one in Settings → Agent runtimes → Antigravity, or switch the sign-in to Google.'
    )
  }
  return api
}
