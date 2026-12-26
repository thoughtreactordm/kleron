import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  categoryOfEntry,
  classifyChatDbs,
  measureUserData,
  pathSize,
  type KnownSpace
} from '../storageLayout'
import { formatDiskSize, type StorageCategoryUsage } from '../../../../shared/storage'
import { hashProjectPath } from '../../ChatDatabase'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))

/** The same hash `ChatDatabase.hashProjectPath` uses (that module needs electron). */
const hash = (p: string): string => crypto.createHash('sha256').update(p).digest('hex').slice(0, 16)

const HUB = '<welcome-scratch>'

function space(id: string, pmRoot: string | null, live = false): KnownSpace {
  return { id, name: `Space ${id}`, pmRoot, live }
}

describe('classifyChatDbs', () => {
  it('uses the same hash as the chat db path', () => {
    expect(hash('/home/me/project')).toBe(hashProjectPath('/home/me/project'))
  })

  it('names each folder by the space whose PM root hashes to it', () => {
    const owners = classifyChatDbs(
      [hash('/a'), hash('/b')],
      [space('a', '/a', true), space('b', '/b')],
      HUB,
      hash
    )
    expect(owners.get(hash('/a'))).toMatchObject({
      owner: 'space',
      name: 'Space a',
      spaceId: 'a',
      live: true
    })
    expect(owners.get(hash('/b'))).toMatchObject({ owner: 'space', spaceId: 'b', live: false })
  })

  it('marks the Hub db and never calls it orphaned', () => {
    const owners = classifyChatDbs([hash(HUB)], [], HUB, hash)
    expect(owners.get(hash(HUB))).toMatchObject({ owner: 'hub', name: 'Hub' })
  })

  it('marks a folder matching no space as orphaned', () => {
    const gone = hash('/removed')
    const owners = classifyChatDbs([gone], [space('a', '/a'), space('ssh', null)], HUB, hash)
    expect(owners.get(gone)).toMatchObject({ owner: 'orphan', name: gone, spaceId: null })
  })

  it('never orphans a db that is open, even with no space', () => {
    const open = hash('/open')
    const owners = classifyChatDbs([open], [], HUB, hash, new Set([open]))
    expect(owners.get(open)?.owner).toBe('space')
    expect(owners.get(open)?.live).toBe(true)
  })

  it('prefers the live space when two share a PM root', () => {
    const owners = classifyChatDbs(
      [hash('/shared')],
      [space('ws', '/shared'), space('proj', '/shared', true)],
      HUB,
      hash
    )
    expect(owners.get(hash('/shared'))?.spaceId).toBe('proj')
  })
})

describe('categoryOfEntry', () => {
  it('sorts top-level userData entries into rows', () => {
    expect(categoryOfEntry('Cache')).toBe('cache')
    expect(categoryOfEntry('Code Cache')).toBe('cache')
    expect(categoryOfEntry('GPUCache')).toBe('cache')
    expect(categoryOfEntry('speech')).toBe('speech')
    expect(categoryOfEntry('cursor-delegate')).toBe('delegate')
    expect(categoryOfEntry('chat')).toBe('chat')
    expect(categoryOfEntry('logs')).toBe('logs')
    expect(categoryOfEntry('settings.json')).toBe('config')
    expect(categoryOfEntry('IndexedDB')).toBe('other')
  })
})

describe('measureUserData', () => {
  let root: string

  function write(rel: string, bytes: number): void {
    const file = path.join(root, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.alloc(bytes))
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-storage-'))
  })
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('sizes every row, its reclaimable part, and the chat dbs by space', async () => {
    write('Cache/data_0', 1000)
    write('GPUCache/index', 200)
    write('speech/whisper-models/ggml-base.bin', 500)
    write('speech/whisper-models/ggml-small.bin.ab12.part', 50)
    write('cursor-delegate/bash-on/cli-config.json', 10)
    write('cursor-delegate/bash-on/chats/x/store.db', 300)
    write(`chat/${hash('/a')}/chat.db`, 400)
    write(`chat/${hash('/a')}/chat.db-wal`, 40)
    write(`chat/${hash('/gone')}/chat.db`, 70)
    write(`chat/${hash(HUB)}/chat.db`, 20)
    write('chat/not-a-hash/junk', 5)
    write('familiar/squad.db', 30)
    write('familiar/familiar.db.ws31-90.bak', 600)
    write('logs/diagnostics.jsonl', 8)
    write('logs/diagnostics.1.jsonl', 16)
    write('settings.json', 4)
    write('Local Storage/leveldb/000003.log', 9)
    // A symlink (Chromium's SingletonLock) counts as nothing.
    try {
      fs.symlinkSync('/nowhere', path.join(root, 'SingletonLock'))
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
    }

    const usage = await measureUserData(root, {
      spaces: [space('a', '/a', true)],
      hubKey: HUB,
      hash
    })
    const row = (id: string): StorageCategoryUsage => usage.categories.find((c) => c.id === id)!

    expect(row('cache')).toMatchObject({ bytes: 1200, reclaimableBytes: 1200 })
    expect(row('speech')).toMatchObject({ bytes: 550, reclaimableBytes: 550 })
    expect(row('delegate')).toMatchObject({ bytes: 310, reclaimableBytes: 300 })
    expect(row('chat')).toMatchObject({ bytes: 535, reclaimableBytes: 70 })
    expect(row('backups')).toMatchObject({ bytes: 600, reclaimableBytes: 600 })
    expect(row('logs')).toMatchObject({ bytes: 24, reclaimableBytes: 16 })
    expect(row('config')).toMatchObject({ bytes: 34, reclaimableBytes: 0 })
    expect(row('other')).toMatchObject({ bytes: 9, reclaimableBytes: 0 })
    expect(usage.total).toBe(1200 + 550 + 310 + 535 + 600 + 24 + 34 + 9)

    // The WAL counts with its db; the non-hash folder is not a chat db.
    expect(usage.chats.map((c) => [c.name, c.bytes, c.owner])).toEqual([
      ['Space a', 440, 'space'],
      [hash('/gone'), 70, 'orphan'],
      ['Hub', 20, 'hub']
    ])
    // A download in progress is not a model.
    expect(usage.speechModels).toEqual([{ file: 'ggml-base.bin', bytes: 500 }])
  })

  it('reads a missing folder as empty', async () => {
    expect(await pathSize(path.join(root, 'nope'))).toBe(0)
    const usage = await measureUserData(path.join(root, 'nope'), { spaces: [], hubKey: HUB, hash })
    expect(usage.total).toBe(0)
    expect(usage.chats).toEqual([])
  })
})

describe('formatDiskSize', () => {
  it('scales to the largest whole unit', () => {
    expect(formatDiskSize(512)).toBe('512 B')
    expect(formatDiskSize(1536)).toBe('1.5 KB')
    expect(formatDiskSize(1.65 * 1024 ** 3)).toBe('1.6 GB')
    expect(formatDiskSize(466 * 1024 ** 2)).toBe('466 MB')
  })
})
