import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatWithBiome, initBiome } from '../biomeWorker'

// Drives the real worker and the real Biome WASM build.

let project: string

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-biome-'))
})

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true })
})

async function format(): Promise<string | undefined> {
  const result = await formatWithBiome({
    source: 'function a() { return 1 }',
    filePath: 'a.ts',
    ext: '.ts'
  })
  return result.code
}

describe('Biome project config', () => {
  it('uses a config that holds a URL and comments', async () => {
    fs.writeFileSync(
      path.join(project, 'biome.json'),
      `{
  "$schema": "https://biomejs.dev/schemas/2.0.0/schema.json", // the usual first line
  "formatter": { "indentStyle": "tab" }
}`
    )
    await initBiome(project)
    expect(await format()).toBe('function a() {\n\treturn 1;\n}\n')
  })
})
