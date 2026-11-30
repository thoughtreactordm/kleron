// delegateId.ts — parse a brand-qualified delegate id into a runner target.
//
// A delegate is addressed as `<brand>:<model>` — e.g. `ollama:qwen3:8b`,
// `claude:haiku` or `openrouter:anthropic/claude-haiku-5.5`. Only the FIRST colon
// splits brand from model, so model ids that themselves contain colons (Ollama's
// `name:tag`, OpenRouter's `:free` variants) or slashes survive intact.
//
// This module is PURELY structural: it validates the brand prefix and that a
// non-empty model remains. Whether that model is actually installed / a valid
// Claude tier is availability validation — WS7-3's `resolveDelegateModel` owns
// that. Kept electron-import-free so the harness stays unit-testable (vitest has
// no electron stub). See [[delegator-design]] (Q1).

/**
 * Brands a delegate can run on. The HTTP-agentic ones (`ollama`, `openrouter`,
 * `vercel-gateway`) share the KRA runner; `claude`, `codex` and `cursor` are
 * one-shot CLI runners; `antigravity` is the `agy acp` runner. Kimi joins once
 * its provider is wired.
 *
 * Antigravity runs only on a Gemini API key or Vertex sign-in (WS40-3): a
 * delegate is an agent loop, and Antigravity's terms (Section 6) bar that on a
 * Google subscription whatever the transport. See
 * `docs/provider-terms-audit.md` §2.5. Without one, its ids are `excluded`
 * (`setAntigravityDelegateGate`), and the runner refuses a session that comes
 * back on a subscription anyway.
 */
export const DELEGATE_BRANDS = [
  'ollama',
  'openrouter',
  'vercel-gateway',
  'claude',
  'codex',
  'cursor',
  'antigravity'
] as const
export type DelegateBrand = (typeof DELEGATE_BRANDS)[number]

export interface DelegateTarget {
  brand: DelegateBrand
  /** The model id with the brand prefix stripped (may contain colons). */
  model: string
}

/**
 * A structured, surfaced id failure — the tool turns this into a helpful
 * error. `unavailable` is the one non-structural kind: a well-formed id whose
 * model the brand cannot run right now (not installed, not in the live
 * catalog); its message lists what the brand can run so the caller retries
 * with a real id. `excluded` is a brand Kleron refuses to run as a delegate
 * on purpose; `note` is its short form for a ladder row or route trail.
 */
export class DelegateIdError extends Error {
  constructor(
    public readonly kind:
      | 'malformed'
      | 'unknown-brand'
      | 'empty-model'
      | 'unavailable'
      | 'excluded',
    message: string,
    public readonly note?: string
  ) {
    super(message)
    this.name = 'DelegateIdError'
  }
}

/** Short form of the Antigravity refusal, for a ladder row badge or a route trail. */
export const ANTIGRAVITY_DELEGATE_NOTE =
  'delegates need Antigravity on and a Gemini API key or Vertex'

function antigravityExcluded(id: string): DelegateIdError {
  return new DelegateIdError(
    'excluded',
    `"${id}" can't run as a delegate. Gemini delegates need Antigravity turned on and a ` +
      "Gemini API key or Vertex sign-in (Antigravity's terms don't allow an agent to drive a " +
      'Google subscription): set both up in Settings → Agent runtimes → Antigravity, pick a ' +
      'model from another brand, or remove this one from the routing profile in Settings → Routing.',
    ANTIGRAVITY_DELEGATE_NOTE
  )
}

/**
 * Whether a Gemini API key or Vertex sign-in is configured. Closed until main
 * wires the real check (`delegate/index.ts`), so nothing runs Gemini
 * delegates by default.
 */
let antigravityDelegateGate: () => boolean = () => false

export function setAntigravityDelegateGate(gate: () => boolean): void {
  antigravityDelegateGate = gate
}

function isDelegateBrand(value: string): value is DelegateBrand {
  return (DELEGATE_BRANDS as readonly string[]).includes(value)
}

/**
 * Parse `<brand>:<model>` → {brand, model}. Throws `DelegateIdError` on a
 * missing colon, an unknown or excluded brand, or an empty model — never
 * returns a partial.
 */
export function parseDelegateId(id: string): DelegateTarget {
  const trimmed = id.trim()
  const colon = trimmed.indexOf(':')
  if (colon <= 0) {
    throw new DelegateIdError(
      'malformed',
      `Delegate id "${id}" must be "<brand>:<model>" (e.g. "ollama:qwen3:8b" or "claude:haiku").`
    )
  }
  const brand = trimmed.slice(0, colon).trim()
  const model = trimmed.slice(colon + 1).trim()
  if (brand === 'antigravity' && !antigravityDelegateGate()) throw antigravityExcluded(trimmed)
  if (!isDelegateBrand(brand)) {
    throw new DelegateIdError(
      'unknown-brand',
      `Unknown delegate brand "${brand}". Supported: ${DELEGATE_BRANDS.join(', ')}.`
    )
  }
  if (!model) {
    throw new DelegateIdError(
      'empty-model',
      `Delegate id "${id}" is missing a model after "${brand}:".`
    )
  }
  return { brand, model }
}

/**
 * Precedence + structural validation for a call's delegate model: an explicit
 * per-call id wins, else the configured default, else null. The chosen id is
 * validated via `parseDelegateId` (throws `DelegateIdError` on a
 * malformed/unknown id) and returned in canonical `<brand>:<model>` form, so
 * ladder and roster lookups that compare ids by string match a padded input.
 * Pure — the electron-bound `resolveDelegateModel` reads the configured
 * default from settings and delegates here. See [[delegator-design]] (Q6).
 */
export function pickDelegateId(explicit?: string, configured?: string): string | null {
  const candidate = explicit?.trim() || configured?.trim() || ''
  if (!candidate) return null
  const { brand, model } = parseDelegateId(candidate) // throws DelegateIdError on a bad id
  return `${brand}:${model}`
}
