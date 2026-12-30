import fs from 'fs'
import os from 'os'
import path from 'path'
import { Worker } from 'worker_threads'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readBiomeConfig } from '../biomeWorker'
import { registerFormatterHandlers } from '../formatterHandlers'

// Drives the real worker and the real Biome WASM build through the IPC handler.

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
}))
vi.mock('../../ipc/typedIpc', () => ({
  handleIpc: (channel: string, handler: never) => ipc.handlers.set(channel, handler)
}))

let project: string
vi.mock('../../services/projectState', () => ({ getCurrentProjectPath: () => project }))

registerFormatterHandlers()

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-biome-'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(project, { recursive: true, force: true })
})

function format(): Promise<unknown> {
  return ipc.handlers.get('formatter:biome-format')!(null, {
    source: 'function a() { return 1 }',
    languageId: 'typescript',
    filePath: 'a.ts'
  })
}

const indentedWith = (indent: string): { ok: true; code: string } => ({
  ok: true,
  code: `function a() {\n${indent}return 1;\n}\n`
})

describe('Biome project config', () => {
  it('uses a config that holds a URL and comments', async () => {
    fs.writeFileSync(
      path.join(project, 'biome.json'),
      `{
  "$schema": "https://biomejs.dev/schemas/2.0.0/schema.json", // the usual first line
  "formatter": { "indentStyle": "tab" }
}`
    )
    expect(await format()).toMatchObject(indentedWith('\t'))
  })

  it('follows a switch to another project and an edited config', async () => {
    const config = path.join(project, 'biome.json')
    fs.writeFileSync(config, '{ "formatter": { "indentStyle": "tab" } }')
    expect(await format()).toMatchObject(indentedWith('\t'))

    fs.writeFileSync(config, '{ "formatter": { "indentStyle": "space", "indentWidth": 4 } }')
    fs.utimesSync(config, new Date(), new Date(Date.now() + 5000))
    expect(await format()).toMatchObject(indentedWith('    '))

    const other = path.join(project, 'other')
    fs.mkdirSync(other)
    const first = project
    project = other
    try {
      expect(await format()).toMatchObject(indentedWith('  '))
    } finally {
      project = first
    }
  })

  it('accepts trailing commas, and keeps a comma inside a string', async () => {
    fs.writeFileSync(
      path.join(project, 'biome.jsonc'),
      '{ "$schema": "a,}", "files": { "includes": ["**", ], }, "formatter": { "indentStyle": "tab", }, }'
    )
    expect(readBiomeConfig(project)).toMatchObject({ $schema: 'a,}' })
    expect(await format()).toMatchObject(indentedWith('\t'))
  })

  it('uses the defaults when the config cannot be checked', async () => {
    vi.spyOn(fs, 'statSync').mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' })
    })
    try {
      expect(await format()).toMatchObject(indentedWith('  '))
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe('Biome worker timeout', () => {
  it('replaces a worker that never answers, so the next format works', async () => {
    expect(await format()).toMatchObject({ ok: true })

    const terminate = vi.spyOn(Worker.prototype, 'terminate')
    const post = vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const hung = format()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await hung).toMatchObject({ ok: false })
    expect(terminate).toHaveBeenCalledTimes(1)

    vi.useRealTimers()
    post.mockRestore()
    expect(await format()).toMatchObject({ ok: true })
  })
})
