// Splits a `<brand>:<model>` id at the FIRST colon only, so model ids with colons (Ollama's
// `name:tag`, OpenRouter's `:free`) or slashes survive. Purely structural: availability is
// `resolveDelegateModel`'s job. Electron-free: vitest has no electron stub.

/**
 * Antigravity runs over `agy acp`; its ids are `excluded` when Antigravity is off or api-key is
 * selected with no key saved (`setAntigravityDelegateGate`). The provider terms (Dec 2026 Section
 * 6) permit calling it as a subagent (docs/provider-terms-audit.md §2.5).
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
 * `unavailable` is the one non-structural kind: a well-formed id the brand cannot run right now,
 * and its message lists the ids it can run. `excluded` is a brand Kleron refuses to run as a
 * delegate on purpose. `note` is the short form for a ladder row or route trail.
 */
export class DelegateIdError extends Error {
  constructor(
    public readonly kind:
      'malformed' | 'unknown-brand' | 'empty-model' | 'unavailable' | 'excluded',
    message: string,
    public readonly note?: string
  ) {
    super(message)
    this.name = 'DelegateIdError'
  }
}

/** Short form of the Antigravity refusal, for a ladder row badge or a route trail. */
export const ANTIGRAVITY_DELEGATE_NOTE = 'delegates need Antigravity on and a configured sign-in'

function antigravityExcluded(id: string): DelegateIdError {
  return new DelegateIdError(
    'excluded',
    `"${id}" can't run as a delegate. Antigravity delegates need Antigravity turned on and ` +
      'signed in (Google account, Gemini API key, or Vertex): configure it in ' +
      'Settings → Providers → Antigravity, pick a model from another brand, or remove this ' +
      'one from the routing profile in Settings → Routing.',
    ANTIGRAVITY_DELEGATE_NOTE
  )
}

/**
 * Whether Antigravity is enabled with a runnable sign-in. Closed until main
 * wires the real check (`delegate/roster.ts`), so nothing runs Antigravity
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
 * An explicit id wins, else the configured default, else null. `parseDelegateId` validates it
 * (throws `DelegateIdError` on a bad id), and the canonical `<brand>:<model>` form lets padded
 * input match ladder and roster lookups. Pure: `resolveDelegateModel` reads the configured
 * default.
 */
export function pickDelegateId(explicit?: string, configured?: string): string | null {
  const candidate = explicit?.trim() || configured?.trim() || ''
  if (!candidate) return null
  const { brand, model } = parseDelegateId(candidate) // throws DelegateIdError on a bad id
  return `${brand}:${model}`
}
