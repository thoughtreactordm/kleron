// @vitest-environment node
import fs from 'fs/promises'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))

import { BlueprintService } from '../BlueprintService'
import { moveConversationRows } from '../ChatDatabase'
import { runMigrations } from '../migrations/MigrationRunner'
import { ProjectCreatorService } from '../ProjectCreatorService'
import { createGit } from '../../git/gitService'
import type { ProjectOpenRequestPayload } from '../../../shared/projectCreate'

function openSqlite(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
  const withTransaction = Object.assign(db, {
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  runMigrations(withTransaction as unknown as Parameters<typeof runMigrations>[0])
  return db
}

function seedHubChat(db: DatabaseSync, convId: string): void {
  db.prepare(
    `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
     VALUES (?, 'Smart Lamp Ideas', 100, 200, 2)`
  ).run(convId)
  db.prepare(
    `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
     VALUES (?, ?, 'user', 'Build an ESP32 lamp controller', '2026-12-30T10:00:00.000Z', 0)`
  ).run(`${convId}-m0`, convId)
  db.prepare(
    `INSERT INTO message_parts (messageId, partIndex, type, data)
     VALUES (?, 0, 'text', '{"type":"text","text":"Build an ESP32 lamp controller"}')`
  ).run(`${convId}-m0`)
  db.prepare(
    `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
     VALUES (?, ?, 'agent', 'Great, let us use the Embedded Blueprint.', '2026-12-30T10:00:05.000Z', 1)`
  ).run(`${convId}-m1`, convId)
  db.prepare(
    `INSERT INTO message_parts (messageId, partIndex, type, data)
     VALUES (?, 0, 'text', '{"type":"text","text":"Great, let us use the Embedded Blueprint."}')`
  ).run(`${convId}-m1`)
}

describe('ProjectCreatorService', () => {
  let rootDir: string
  let fakeHome: string
  let blueprintsDir: string
  let blueprintService: BlueprintService

  beforeEach(async () => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'kleron-project-creator-'))
    fakeHome = path.join(rootDir, 'home')
    blueprintsDir = path.join(fakeHome, '.kleron', 'blueprints')
    await fs.mkdir(fakeHome, { recursive: true })
    blueprintService = new BlueprintService(blueprintsDir)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(rootDir, { recursive: true, force: true })
  })

  it('runs the full creation pipeline: git init + initial commit, .gitignore, .kleron/ wiki & kanban, AGENTS.md, and space registration', async () => {
    const registered: Array<{ name: string; path: string; recommendedPreset: string }> = []
    const creator = new ProjectCreatorService({
      blueprintService,
      homeDir: () => fakeHome,
      registerSpace: ({ name, path: targetPath, recommendedPreset }) => {
        registered.push({ name, path: targetPath, recommendedPreset })
        return {
          id: 'space-embedded-1',
          kind: 'project',
          name,
          location: { type: 'local', path: targetPath },
          pinned: false,
          lastOpened: new Date().toISOString()
        }
      }
    })

    const result = await creator.createProject({
      name: 'Smart Lamp',
      blueprintId: 'embedded',
      notes: 'ESP32-S3 with WS2812B LED strip on GPIO 18'
    })

    const expectedPath = path.join(fakeHome, 'Projects', 'smart-lamp')
    expect(result).toMatchObject({
      ok: true,
      created: true,
      path: expectedPath,
      name: 'Smart Lamp',
      spaceId: 'space-embedded-1',
      blueprintId: 'embedded',
      recommendedPreset: 'Agentic'
    })
    expect(registered).toEqual([
      { name: 'Smart Lamp', path: expectedPath, recommendedPreset: 'Agentic' }
    ])

    // Verify git repo + initial commit exists and includes seeded Blueprint files.
    const git = createGit(expectedPath)
    const commitCount = Number((await git.raw(['rev-list', '--count', 'HEAD'])).trim())
    expect(commitCount).toBeGreaterThanOrEqual(1)
    const headMsg = (await git.raw(['log', '-1', '--pretty=%s'])).trim()
    expect(headMsg).toBe('chore: initial project setup')

    const committedFiles = (await git.raw(['ls-tree', '-r', '--name-only', 'HEAD']))
      .trim()
      .split('\n')
    expect(committedFiles).toContain('.gitignore')
    expect(committedFiles).toContain('AGENTS.md')
    expect(committedFiles).toContain('.kleron/board.json')
    expect(committedFiles).toContain('.kleron/wiki/pinout.md')
    expect(committedFiles).toContain('.kleron/wiki/hardware-notes.md')
    expect(committedFiles).toContain('.kleron/wiki/index.md')
    expect(
      committedFiles.filter((f) => f.startsWith('.kleron/board/') && f.endsWith('.md'))
    ).toHaveLength(3)

    // Verify Blueprint AGENTS.md folds in project name, hardware safety rules, and user notes.
    const agentsMd = await fs.readFile(path.join(expectedPath, 'AGENTS.md'), 'utf8')
    expect(agentsMd).toContain('# AGENTS.md — Smart Lamp')
    expect(agentsMd).toContain('Hardware Safety Rules')
    expect(agentsMd).toContain('ESP32-S3 with WS2812B LED strip on GPIO 18')

    const gitignore = await fs.readFile(path.join(expectedPath, '.gitignore'), 'utf8')
    expect(gitignore).toContain('.pio/')
  })

  it('refuses to clobber an existing non-empty directory', async () => {
    const existingDir = path.join(rootDir, 'existing-app')
    await fs.mkdir(existingDir, { recursive: true })
    await fs.writeFile(path.join(existingDir, 'README.md'), 'keep me intact\n', 'utf8')

    const creator = new ProjectCreatorService({
      blueprintService,
      homeDir: () => fakeHome
    })

    const result = await creator.createProject({
      name: 'Existing App',
      path: existingDir,
      blueprintId: 'web'
    })

    expect(result.ok).toBe(false)
    expect(result.created).toBe(false)
    expect(result.error).toMatch(/non-empty folder already exists/i)
    expect(await fs.readFile(path.join(existingDir, 'README.md'), 'utf8')).toBe('keep me intact\n')
    await expect(fs.stat(path.join(existingDir, 'AGENTS.md'))).rejects.toThrow()
  })

  it('awaits renderer open confirmation before resolving and handles failure/timeout cleanly', async () => {
    const emitted: ProjectOpenRequestPayload[] = []
    const creator = new ProjectCreatorService({
      blueprintService,
      homeDir: () => fakeHome,
      openConfirmTimeoutMs: 250,
      newRequestId: () => 'req-confirm-1',
      emitOpenProject: (payload) => emitted.push(payload)
    })

    let settled = false
    const pending = creator
      .createProject({
        name: 'Folio App',
        blueprintId: 'web'
      })
      .then((res) => {
        settled = true
        return res
      })

    // Wait until the open request is emitted; promise must stay pending until confirmed.
    await vi.waitFor(() => expect(emitted).toHaveLength(1))
    expect(settled).toBe(false)
    expect(emitted[0]).toMatchObject({
      requestId: 'req-confirm-1',
      name: 'Folio App',
      blueprintId: 'web',
      recommendedPreset: 'Designer'
    })

    expect(
      creator.confirmProjectOpen({
        requestId: 'req-confirm-1',
        ok: true,
        spaceId: 'space-folio'
      })
    ).toBe(true)

    const result = await pending
    expect(result).toMatchObject({
      ok: true,
      created: true,
      opened: true,
      spaceId: 'space-folio',
      recommendedPreset: 'Designer'
    })

    // Timeout case: when renderer never replies, resolves cleanly with opened: false.
    const timeoutCreator = new ProjectCreatorService({
      blueprintService,
      homeDir: () => fakeHome,
      openConfirmTimeoutMs: 40,
      newRequestId: () => 'req-timeout-1',
      emitOpenProject: () => {}
    })
    const timedOut = await timeoutCreator.createProject({
      name: 'Slow Space',
      blueprintId: 'blank'
    })
    expect(timedOut.ok).toBe(false)
    expect(timedOut.created).toBe(true)
    expect(timedOut.opened).toBe(false)
    expect(timedOut.error).toMatch(/timed out/i)
  })

  it('migrates a live Hub conversation into the new Space SQLite DB intact', async () => {
    const hubDbFile = path.join(rootDir, 'hub-chat.db')
    const spaceDbFile = path.join(rootDir, 'space-chat.db')
    const hubDb = openSqlite(hubDbFile)
    const spaceDb = openSqlite(spaceDbFile)

    try {
      seedHubChat(hubDb, 'hub-conv-42')
      seedHubChat(hubDb, 'hub-conv-other')

      const emitted: ProjectOpenRequestPayload[] = []
      const creator = new ProjectCreatorService({
        blueprintService,
        homeDir: () => fakeHome,
        newRequestId: () => 'req-move-42',
        migrateChat: async ({ conversationId, targetProjectPath, handoffNote }) => {
          const moved = moveConversationRows(spaceDb, hubDbFile, [conversationId])
          if (!moved.includes(conversationId)) return { moved: false, error: 'not found' }
          spaceDb
            .prepare('UPDATE conversations SET cwd = ? WHERE id = ?')
            .run(targetProjectPath, conversationId)
          spaceDb
            .prepare(
              `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
               VALUES (?, ?, 'system', ?, '2026-12-30T10:01:00.000Z', 2)`
            )
            .run(`${conversationId}-handoff`, conversationId, handoffNote)
          return { moved: true }
        },
        emitOpenProject: (payload) => {
          emitted.push(payload)
          queueMicrotask(() => {
            creator.confirmProjectOpen({
              requestId: payload.requestId!,
              ok: true,
              spaceId: 'space-lamp'
            })
          })
        }
      })

      const result = await creator.createProject({
        name: 'Desk Lamp',
        blueprintId: 'embedded',
        moveChatId: 'hub-conv-42'
      })

      const expectedPath = path.join(fakeHome, 'Projects', 'desk-lamp')
      expect(result).toMatchObject({
        ok: true,
        created: true,
        opened: true,
        movedChatId: 'hub-conv-42',
        handoffNote: `Moved live chat from Hub · ${expectedPath} ready`
      })
      expect(emitted[0]).toMatchObject({
        moveChatId: 'hub-conv-42',
        handoffNote: `Moved live chat from Hub · ${expectedPath} ready`
      })

      // Hub DB no longer holds hub-conv-42, while leaving other Hub chats untouched.
      const hubCount = (
        hubDb
          .prepare('SELECT COUNT(*) AS n FROM conversations WHERE id = ?')
          .get('hub-conv-42') as {
          n: number
        }
      ).n
      const hubOtherCount = (
        hubDb
          .prepare('SELECT COUNT(*) AS n FROM conversations WHERE id = ?')
          .get('hub-conv-other') as { n: number }
      ).n
      expect(hubCount).toBe(0)
      expect(hubOtherCount).toBe(1)

      // Space DB holds the conversation, updated cwd, both original messages, and the handoff note.
      const spaceConv = spaceDb
        .prepare('SELECT id, title, cwd FROM conversations WHERE id = ?')
        .get('hub-conv-42') as { id: string; title: string; cwd: string } | undefined
      expect(spaceConv).toEqual({
        id: 'hub-conv-42',
        title: 'Smart Lamp Ideas',
        cwd: expectedPath
      })

      const spaceMessages = spaceDb
        .prepare('SELECT role, content FROM messages WHERE conversationId = ? ORDER BY sortOrder')
        .all('hub-conv-42') as Array<{ role: string; content: string }>
      expect(spaceMessages).toEqual([
        { role: 'user', content: 'Build an ESP32 lamp controller' },
        { role: 'agent', content: 'Great, let us use the Embedded Blueprint.' },
        { role: 'system', content: `Moved live chat from Hub · ${expectedPath} ready` }
      ])
    } finally {
      hubDb.close()
      spaceDb.close()
    }
  })
})
