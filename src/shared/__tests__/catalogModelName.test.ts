import { describe, expect, it } from 'vitest'
import { isDigestReference, modelKey, parseModelName } from '../catalog/modelName'

describe('parseModelName accepts model addresses', () => {
  const cases: Array<[string, string, string]> = [
    ['qwen3:8b', 'qwen3:8b', 'qwen3:8b'],
    ['Llama3.2', 'Llama3.2', 'llama3.2:latest'],
    ['someone/model:q4_K_M', 'someone/model:q4_K_M', 'someone/model:q4_k_m'],
    ['hf.co/org/repo:Q4_K_M', 'hf.co/org/repo:Q4_K_M', 'hf.co/org/repo:q4_k_m'],
    ['https://ollama.com/library/llama3.2', 'llama3.2', 'llama3.2:latest'],
    ['https://ollama.com/library/qwen3:8b', 'qwen3:8b', 'qwen3:8b'],
    ['https://ollama.com/someone/model', 'someone/model', 'someone/model:latest']
  ]

  it.each(cases)('parses %s', (input: string, name: string, key: string): void => {
    expect(parseModelName(input)).toMatchObject({ ok: true, name, key })
  })
})

describe('parseModelName rejects bad input', () => {
  const rejects: string[] = [
    '',
    '   ',
    '-rf',
    '--insecure',
    '../../etc/passwd',
    'a/../b',
    'model:..',
    'name with space',
    'a\nb',
    'a@sha256:abc',
    'user:pass@host/ns/model',
    'https://user:pw@ollama.com/library/x',
    'http://ollama.com/library/x',
    'https://evil.example/library/x',
    'https://ollama.com:8443/library/x',
    'https://ollama.com/library/x?y=1',
    'evil.example/ns/model',
    'evil.example/model',
    'localhost:5000/ns/model',
    'a/b/c/d',
    'a%2e%2e',
    'a\\b',
    'a'.repeat(201),
    `qwen3${String.fromCharCode(0x200b)}:8b`
  ]

  it.each(rejects)('refuses %p', (input: string): void => {
    const result = parseModelName(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason.length).toBeGreaterThan(0)
  })
})

describe('aliases share one model key', () => {
  const aliases: string[] = [
    'qwen4',
    'QWEN4',
    'library/qwen4',
    'qwen4:latest',
    'registry.ollama.ai/library/qwen4:latest',
    'ollama.com/library/qwen4',
    'any://registry.ollama.ai/library/qwen4',
    'qwen4:local',
    'qwen4:latest:local',
    ' qwen4: LOCAL '
  ]

  it.each(aliases)('keys %p as qwen4:latest', (input: string): void => {
    expect(modelKey(input)).toBe('qwen4:latest')
  })

  it('keys huggingface.co/o/r like hf.co/o/r', (): void => {
    expect(modelKey('huggingface.co/o/r')).toBe(modelKey('hf.co/o/r'))
  })
})

it('keeps the tag in front of a source suffix', (): void => {
  expect(modelKey('someone/model:8b:local')).toBe('someone/model:8b')
  expect(modelKey('qwen4:35b:cloud')).toBe(modelKey('qwen4:35b-cloud'))
  expect(modelKey('qwen4:cloud')).toBe('qwen4:cloud')
})

describe('isDigestReference', () => {
  const hex = 'ab12'.repeat(16)
  it.each([hex, `sha256:${hex}`, `sha256-${hex}`, hex.slice(0, 12), `mlx:${hex}`, `${hex}:latest`])(
    'spots %s',
    (input: string): void => expect(isDigestReference(input)).toBe(true)
  )

  it.each(['qwen4:8b', 'cafe', 'someone/cafecafecafe', 'model:cafecafecafe'])(
    'leaves the name %s alone',
    (input: string): void => expect(isDigestReference(input)).toBe(false)
  )
})

describe('official', () => {
  it('is true for qwen3:8b and false for someone/model', (): void => {
    expect(parseModelName('qwen3:8b')).toMatchObject({ official: true })
    expect(parseModelName('someone/model')).toMatchObject({ official: false })
  })
})
