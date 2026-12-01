import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

// The macOS path swaps chokidar for one native recursive fs.watch per tree,
// because chokidar holds a descriptor per watched file there. Recursive
// fs.watch also works on Windows, so stubbing the platform before import drives
// that path on any Windows or macOS runner.
const broadcast = vi.fn()
vi.mock('../windowBroadcast', () => ({ broadcast: (...args: unknown[]) => broadcast(...args) }))
vi.mock('chokidar', () => ({
  default: {
    watch: () => {
      throw new Error('chokidar must not be used on macOS')
    }
  }
}))

const realPlatform = process.platform
const nativeRecursive = realPlatform === 'win32' || realPlatform === 'darwin'

const waitFor = async (predicate: () => boolean, timeoutMs = 3000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for watcher event')
    await new Promise((r) => setTimeout(r, 25))
  }
}

describe.skipIf(!nativeRecursive)('FileWatcherService on macOS', () => {
  let root: string
  let service: { start(roots: string[]): void; stop(): void }

  beforeAll(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-watch-')))
    fs.mkdirSync(path.join(root, 'src'))
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    fs.mkdirSync(path.join(root, '.git', 'refs', 'heads'), { recursive: true })
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')

    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const { FileWatcherService } = await import('../FileWatcherService')
    Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })

    service = new FileWatcherService()
    service.start([root])
    // Let the native watchers arm before the first write.
    await new Promise((r) => setTimeout(r, 200))
  })

  afterAll(() => {
    service?.stop()
    fs.rmSync(root, { recursive: true, force: true })
  })

  const fsChangedDirs = (): string[] =>
    broadcast.mock.calls
      .filter(([channel]) => channel === 'fs:changed')
      .flatMap(([, payload]) => (payload as { dirs: string[] }).dirs)

  it('broadcasts a working-tree change for its directory', async () => {
    broadcast.mockClear()
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export {}\n')

    await waitFor(() => fsChangedDirs().includes(path.join(root, 'src')))
  })

  it('drops changes under ignored directories', async () => {
    broadcast.mockClear()
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), '')
    fs.writeFileSync(path.join(root, 'src', 'b.ts'), 'export {}\n')

    await waitFor(() => fsChangedDirs().includes(path.join(root, 'src')))
    expect(fsChangedDirs().some((dir) => dir.includes('node_modules'))).toBe(false)
  })

  it('reports a ref move as a commit-graph change', async () => {
    broadcast.mockClear()
    fs.writeFileSync(path.join(root, '.git', 'refs', 'heads', 'main'), 'abc123\n')

    await waitFor(() =>
      broadcast.mock.calls.some(
        ([channel, payload]) =>
          channel === 'git:changed' && (payload as { refs: boolean }).refs === true
      )
    )
  })
})
