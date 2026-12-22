// shared/delegate/agentId.ts — map a Smart Routing delegate id (`<brand>:<model>`)
// to a runnable full-chat `AgentConfig.id` (WS52-4, spec-squad-hardening §3.3).
//
// Electron-free and shared so main's Squad model router and renderer tests use
// the exact same translation rules. Unmappable delegate ids (including
// `antigravity:*`, which runs delegates only on a key/Vertex session rather than
// the subscription chat agent) return null so callers fall through cleanly to
// Familiar / Squad defaults.

export interface AgentCatalogEntry {
  id: string
  brand?: string
  model?: string
}

/** Brands whose full-chat `AgentConfig.id` is literally `<brand>:<model>`. */
const COLON_CHAT_BRANDS = new Set(['openrouter', 'vercel-gateway', 'ollama'])

/** Built-in CLI chat catalog entries (mirrors `PHASE1_AGENTS` in `useAgentConfig.ts`). */
const BUILTIN_CLI_CATALOG: readonly AgentCatalogEntry[] = [
  // Claude Code (`claude` CLI)
  { id: 'claude-opus-5.6', brand: 'claude', model: 'claude-opus-5-6' },
  { id: 'claude-opus-5.5', brand: 'claude', model: 'claude-opus-5-5' },
  { id: 'claude-opus-5', brand: 'claude', model: 'claude-opus-5' },
  { id: 'claude-opus-4.8', brand: 'claude', model: 'claude-opus-4-8' },
  { id: 'claude-opus-4.7', brand: 'claude', model: 'claude-opus-4-7' },
  { id: 'claude-opus-4.6-1m', brand: 'claude', model: 'claude-opus-4-6[1m]' },
  { id: 'claude-opus-4.6', brand: 'claude', model: 'claude-opus-4-6' },
  { id: 'claude-sonnet-5.6', brand: 'claude', model: 'claude-sonnet-5-6' },
  { id: 'claude-sonnet-5.5', brand: 'claude', model: 'claude-sonnet-5-5' },
  { id: 'claude-sonnet-5', brand: 'claude', model: 'claude-sonnet-5' },
  { id: 'claude-sonnet', brand: 'claude', model: 'claude-sonnet-4-6' },
  { id: 'claude-haiku', brand: 'claude', model: 'haiku' },
  { id: 'claude-fable-5.2', brand: 'claude', model: 'claude-fable-5-2' },
  // Codex (`codex` CLI — chat brand is `openai`)
  { id: 'codex-gpt-6.3-astra', brand: 'openai', model: 'gpt-6.3-astra' },
  { id: 'codex-gpt-6.2-astra', brand: 'openai', model: 'gpt-6.2-astra' },
  { id: 'codex-gpt-6-astra', brand: 'openai', model: 'gpt-6-astra' },
  { id: 'codex-gpt-6-astra-pro', brand: 'openai', model: 'gpt-6-astra-pro' },
  { id: 'codex-gpt-6.2-sol', brand: 'openai', model: 'gpt-6.2-sol' },
  { id: 'codex-gpt-6.1-sol', brand: 'openai', model: 'gpt-6.1-sol' },
  { id: 'codex-gpt-6-sol', brand: 'openai', model: 'gpt-6-sol' },
  { id: 'codex-gpt-6.1-terra', brand: 'openai', model: 'gpt-6.1-terra' },
  { id: 'codex-gpt-6-luna', brand: 'openai', model: 'gpt-6-luna' },
  { id: 'codex-gpt-5.6-sol', brand: 'openai', model: 'gpt-5.6-sol' },
  { id: 'codex-gpt-5.6-terra', brand: 'openai', model: 'gpt-5.6-terra' },
  { id: 'codex-gpt-5.6-luna', brand: 'openai', model: 'gpt-5.6-luna' },
  { id: 'codex-gpt-5.5', brand: 'openai', model: 'gpt-5.5' },
  { id: 'codex-gpt-5.4-pro', brand: 'openai', model: 'gpt-5.4-pro' },
  { id: 'codex-gpt-5.4', brand: 'openai', model: 'gpt-5.4' },
  { id: 'codex-gpt-5.4-mini', brand: 'openai', model: 'gpt-5.4-mini' },
  { id: 'codex-gpt-5.3-codex', brand: 'openai', model: 'gpt-5.3-codex' },
  { id: 'codex-gpt-5.2', brand: 'openai', model: 'gpt-5.2' },
  // Cursor (`agent` CLI)
  { id: 'cursor-composer-2.5', brand: 'cursor', model: 'composer-2.5' },
  { id: 'cursor-composer-2', brand: 'cursor', model: 'composer-2' },
  { id: 'cursor-composer-1.5', brand: 'cursor', model: 'composer-1.5' },
  { id: 'cursor-grok-4.7', brand: 'cursor', model: 'grok-4.7' },
  { id: 'cursor-grok-4.6', brand: 'cursor', model: 'grok-4.6' },
  { id: 'cursor-grok-4.5', brand: 'cursor', model: 'grok-4.5' },
  { id: 'cursor-gpt-6.3-astra', brand: 'cursor', model: 'gpt-6.3-astra' },
  { id: 'cursor-gpt-6.2-astra', brand: 'cursor', model: 'gpt-6.2-astra' },
  { id: 'cursor-gpt-6-astra', brand: 'cursor', model: 'gpt-6-astra' },
  { id: 'cursor-gpt-6-astra-pro', brand: 'cursor', model: 'gpt-6-astra-pro' },
  { id: 'cursor-gpt-6.2-sol', brand: 'cursor', model: 'gpt-6.2-sol' },
  { id: 'cursor-gpt-6.1-sol', brand: 'cursor', model: 'gpt-6.1-sol' },
  { id: 'cursor-gpt-6-sol', brand: 'cursor', model: 'gpt-6-sol' },
  { id: 'cursor-gpt-6.1-terra', brand: 'cursor', model: 'gpt-6.1-terra' },
  { id: 'cursor-gpt-6-luna', brand: 'cursor', model: 'gpt-6-luna' },
  { id: 'cursor-gpt-5.5', brand: 'cursor', model: 'gpt-5.5' },
  { id: 'cursor-gpt-5.4-pro', brand: 'cursor', model: 'gpt-5.4-pro' },
  { id: 'cursor-gpt-5.4', brand: 'cursor', model: 'gpt-5.4' },
  { id: 'cursor-gpt-5.4-mini', brand: 'cursor', model: 'gpt-5.4-mini' },
  { id: 'cursor-opus-5.6', brand: 'cursor', model: 'claude-opus-5-6' },
  { id: 'cursor-opus-5.5', brand: 'cursor', model: 'claude-opus-5-5' },
  { id: 'cursor-opus-5', brand: 'cursor', model: 'claude-opus-5' },
  { id: 'cursor-opus-4.8', brand: 'cursor', model: 'claude-opus-4-8' },
  { id: 'cursor-opus-4.7', brand: 'cursor', model: 'claude-opus-4-7' },
  { id: 'cursor-opus-4.6', brand: 'cursor', model: 'claude-opus-4-6' },
  { id: 'cursor-sonnet-5.6', brand: 'cursor', model: 'claude-sonnet-5-6' },
  { id: 'cursor-sonnet-5.5', brand: 'cursor', model: 'claude-sonnet-5-5' },
  { id: 'cursor-sonnet-5', brand: 'cursor', model: 'claude-sonnet-5' },
  { id: 'cursor-sonnet', brand: 'cursor', model: 'claude-sonnet-4-6' },
  { id: 'cursor-fable-5.2', brand: 'cursor', model: 'claude-fable-5-2' }
]

const DELEGATE_TO_CHAT_BRAND: Record<string, string> = {
  claude: 'claude',
  codex: 'openai',
  cursor: 'cursor',
  openrouter: 'openrouter',
  'vercel-gateway': 'vercel-gateway',
  ollama: 'ollama'
}

/**
 * Concrete CLI model ids Kleron's built-in catalog knows for a delegate brand
 * (`codex` → `openai`, `cursor` → `cursor`, `claude` → `claude`). Deduplicated
 * in catalog order so delegate tool hints stay in sync with the chat catalog.
 */
export function builtinCliModelsForDelegateBrand(brand: string): string[] {
  const chatBrand = DELEGATE_TO_CHAT_BRAND[brand]
  if (!chatBrand) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of BUILTIN_CLI_CATALOG) {
    if (entry.brand !== chatBrand || !entry.model || seen.has(entry.model)) continue
    seen.add(entry.model)
    out.push(entry.model)
  }
  return out
}

/** Normalize version separators (`claude-opus-4-8` ↔ `claude-opus-4.8`) for fuzzy lookup. */
function normalizeVersionId(value: string): string {
  return value.toLowerCase().replace(/(\d)-(\d)/g, '$1.$2')
}

function matchPool(
  pool: readonly AgentCatalogEntry[],
  brand: string,
  model: string
): string | null {
  if (pool.length === 0) return null
  const lower = model.toLowerCase()
  const norm = normalizeVersionId(model)

  // 1. Direct id or model match (exact, then case-insensitive, then dot/dash normalized).
  const direct =
    pool.find((a) => a.id === model || a.model === model) ??
    pool.find(
      (a) =>
        a.id.toLowerCase() === lower ||
        a.model?.toLowerCase() === lower ||
        normalizeVersionId(a.id) === norm ||
        (a.model !== undefined && normalizeVersionId(a.model) === norm)
    )
  if (direct) return direct.id

  // 2. Prefix-adjusted id match (`codex:gpt-5.4` → `codex-gpt-5.4`, `cursor:composer-2.5` → `cursor-composer-2.5`).
  const prefix = `${brand}-`
  const bare = lower.startsWith(prefix) ? model.slice(prefix.length) : model
  const prefixed = `${prefix}${bare}`
  const prefixedNorm = normalizeVersionId(prefixed)
  const bareLower = bare.toLowerCase()
  const byPrefix = pool.find(
    (a) =>
      a.id.toLowerCase() === prefixed.toLowerCase() ||
      normalizeVersionId(a.id) === prefixedNorm ||
      a.model?.toLowerCase() === bareLower
  )
  if (byPrefix) return byPrefix.id

  // 3. Claude CLI aliases (`claude:haiku`, `claude:sonnet`, `claude:opus`, plus versioned haiku ids).
  if (brand === 'claude') {
    if (lower === 'haiku' || lower.startsWith('claude-haiku')) {
      return (
        pool.find((a) => a.id === 'claude-haiku')?.id ??
        pool.find((a) => a.id.startsWith('claude-haiku'))?.id ??
        null
      )
    }
    if (lower === 'sonnet') {
      return (
        pool.find((a) => a.id === 'claude-sonnet')?.id ??
        pool.find((a) => a.id.startsWith('claude-sonnet'))?.id ??
        null
      )
    }
    if (lower === 'opus') {
      return pool.find((a) => a.id.startsWith('claude-opus'))?.id ?? null
    }
  }

  // 4. Cursor aliases (`cursor:sonnet` / `cursor:opus`).
  if (brand === 'cursor') {
    if (lower === 'sonnet') {
      return (
        pool.find((a) => a.id === 'cursor-sonnet')?.id ??
        pool.find((a) => a.id.startsWith('cursor-sonnet'))?.id ??
        null
      )
    }
    if (lower === 'opus') {
      return pool.find((a) => a.id.startsWith('cursor-opus'))?.id ?? null
    }
  }

  return null
}

/**
 * Translate a Smart Routing delegate id (`<brand>:<model>`, e.g. `claude:haiku`,
 * `codex:gpt-5.4`, `openrouter:anthropic/claude-sonnet-5.5`, `ollama:gemma4:latest`)
 * into a runnable full-chat `AgentConfig.id`.
 *
 * Returns `null` when the id is malformed, belongs to a brand without a safe
 * full-chat mapping (such as `antigravity:*`), or does not match a known/available
 * chat agent — allowing callers to fall through to Familiar / Squad defaults.
 */
export function delegateIdToAgentId(
  delegateId: string | null | undefined,
  availableAgents?: readonly AgentCatalogEntry[]
): string | null {
  const raw = delegateId?.trim()
  if (!raw) return null
  const colon = raw.indexOf(':')
  if (colon <= 0) return null
  const brand = raw.slice(0, colon).trim().toLowerCase()
  const model = raw.slice(colon + 1).trim()
  if (!brand || !model) return null

  const chatBrand = DELEGATE_TO_CHAT_BRAND[brand]
  if (!chatBrand) return null

  if (COLON_CHAT_BRANDS.has(brand)) {
    const canonical = `${brand}:${model}`
    if (!availableAgents) return canonical
    const pool = availableAgents.filter((a) => (a.brand ?? 'claude') === chatBrand)
    const lower = canonical.toLowerCase()
    const modelLower = model.toLowerCase()
    return (
      pool.find((a) => a.id === canonical || a.model === model)?.id ??
      pool.find((a) => a.id.toLowerCase() === lower || a.model?.toLowerCase() === modelLower)?.id ??
      null
    )
  }

  const catalog = availableAgents ?? BUILTIN_CLI_CATALOG
  const pool = catalog.filter((a) => (a.brand ?? 'claude') === chatBrand)
  return matchPool(pool, brand, model)
}
