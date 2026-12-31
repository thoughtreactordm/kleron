import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as os from 'node:os'
import * as path from 'node:path'
import { ollamaDiskFreeBytes, ollamaModelsDir } from '../ollamaDisk'

const OWN = path.join(os.homedir(), '.ollama', 'models')
const SERVICE = path.join('/usr/share/ollama', '.ollama', 'models')
const realPlatform = process.platform

function onPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

describe('ollamaModelsDir', () => {
  beforeEach(() => {
    vi.stubEnv('OLLAMA_MODELS', '')
    onPlatform('linux')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    onPlatform(realPlatform)
  })

  it('goes by OLLAMA_MODELS first', () => {
    vi.stubEnv('OLLAMA_MODELS', '/data/models')
    expect(ollamaModelsDir(() => true)).toBe('/data/models')
  })

  it("prefers the user's own folder over the service's", () => {
    expect(ollamaModelsDir(() => true)).toBe(OWN)
  })

  it('finds the Linux service, also when its models folder is closed to this user', () => {
    expect(ollamaModelsDir((dir) => dir === '/usr/share/ollama')).toBe(SERVICE)
  })

  it('stays with the own folder when there is neither, and off Linux', () => {
    expect(ollamaModelsDir(() => false)).toBe(OWN)
    onPlatform('darwin')
    expect(ollamaModelsDir((dir) => dir === '/usr/share/ollama')).toBe(OWN)
  })
})

describe('ollamaDiskFreeBytes', () => {
  it('measures the nearest folder that exists', async () => {
    const free = await ollamaDiskFreeBytes(path.join(os.tmpdir(), 'not', 'there', 'yet'))
    expect(free).toBeGreaterThan(0)
  })
})
