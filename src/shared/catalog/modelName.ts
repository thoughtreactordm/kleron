// catalog/modelName - the one grammar for model names, shared by the interface and the pull gate.

export type ModelNameResult =
  { ok: true; name: string; key: string; official: boolean } | { ok: false; reason: string }

const MAX_LENGTH = 200
const SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_])?$/
const TAG = /^[A-Za-z0-9_](?:[A-Za-z0-9._-]*[A-Za-z0-9_])?$/
const HF_HOSTS = new Set(['hf.co', 'huggingface.co'])
const OLLAMA_REGISTRY = 'registry.ollama.ai'
const OLLAMA_SITES = new Set(['ollama.com', 'www.ollama.com'])

function refuse(reason: string): ModelNameResult {
  return { ok: false, reason }
}

/**
 * The identity Kleron tracks a model by. Ollama reads many spellings as one model, so trust must
 * too: `Qwen4`, `library/qwen4`, `ollama.com/library/qwen4`, `qwen4:latest` and `qwen4:local`.
 */
export function modelKey(model: string): string {
  let key = model.trim().toLowerCase()
  key = key.replace(/:\s*local$/, '').replace(/(:[^/:]+):\s*cloud$/, '$1-cloud')
  key = key.replace(/^.*?:\/\//, '').replace(/^(?:registry\.ollama\.ai|ollama\.com)\//, '')
  if (key.startsWith('huggingface.co/')) key = `hf.co/${key.slice('huggingface.co/'.length)}`
  if (key.startsWith('library/')) key = key.slice('library/'.length)
  return key.slice(key.lastIndexOf('/') + 1).includes(':') ? key : `${key}:latest`
}

const DIGEST_REFERENCE =
  /^(?:(?:ggml|mlx|mlxrunner|llama[._-]?cpp):\s*)?(?:sha256[:-])?[0-9a-f]{12,64}(?::latest)?$/

/** Whether Ollama could read this as the digest of an installed model and load it without a name. */
export function isDigestReference(model: string): boolean {
  return DIGEST_REFERENCE.test(modelKey(model))
}

/** An `https://ollama.com/...` address to the name it shows, or null when it names no model. */
function nameFromUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  if (!OLLAMA_SITES.has(url.hostname) || url.search || url.hash) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length !== 2) return null
  return parts[0] === 'library' ? parts[1] : parts.join('/')
}

export function parseModelName(input: string): ModelNameResult {
  const raw = input.trim()
  if (!raw) return refuse('Type a model name, such as qwen3:8b.')
  if (raw.length > MAX_LENGTH) return refuse('That name is too long.')
  if (/[^\x21-\x7E]/.test(raw)) return refuse('A model name has no spaces or special characters.')
  let name = raw
  if (raw.includes('://')) {
    const fromUrl = nameFromUrl(raw)
    if (!fromUrl) return refuse('Only https://ollama.com model addresses work here.')
    name = fromUrl
  }
  if (name.startsWith('-')) return refuse("A model name can't start with a dash.")
  if (name.includes('..') || /[@\\%?#]/.test(name)) {
    return refuse("That isn't a valid model name.")
  }
  const segments = name.split('/')
  const last = segments.pop() as string
  const colon = last.indexOf(':')
  const model = colon === -1 ? last : last.slice(0, colon)
  const tag = colon === -1 ? undefined : last.slice(colon + 1)
  if (tag !== undefined && !TAG.test(tag)) return refuse('The part after the colon is not valid.')
  if (![...segments, model].every((s) => SEGMENT.test(s))) {
    return refuse("That isn't a valid model name.")
  }
  const host = segments.length === 2 ? segments[0].toLowerCase() : undefined
  if (segments.length > 2) return refuse('That name has too many parts.')
  if (host && !HF_HOSTS.has(host) && host !== OLLAMA_REGISTRY) {
    return refuse('Kleron only pulls from Ollama and Hugging Face.')
  }
  if (segments.length === 1 && segments[0].includes('.')) {
    return refuse('Kleron only pulls from Ollama and Hugging Face.')
  }
  const key = modelKey(name)
  return { ok: true, name, key, official: !key.includes('/') }
}
