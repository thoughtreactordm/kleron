import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectModelService } from '../../services/projectModel/ProjectModelService'

// WS3-17 / spec-widget-sdk-inspectors §4.3: the kleron_model_* tools, run
// through KLERON_TOOLS against the web-app fixture. The registry is stubbed to
// serve fixture models by root, since the real one wires better-sqlite3 and the
// live spaces.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))
vi.mock('../../services/ChatDatabase', () => ({
  getChatDatabase: () => {
    throw new Error('not in tests')
  },
  searchMessages: () => [],
  hashProjectPath: (p: string) => p
}))
vi.mock('../../services/delegate', () => ({
  delegateJobService: { start: () => 'job-1', clearConversation: () => {} },
  resolveDelegateModel: async () => ({ id: 'ollama:test', source: 'explicit' }),
  previewDelegateRoute: async () => ({})
}))
vi.mock('../../git/WorktreeService', () => ({
  listWorktrees: async () => [],
  isGitWorkTree: async () => false
}))
vi.mock('../../git/gitService', () => ({ createGit: () => ({}) }))
vi.mock('../../preview/PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({ list: () => [], getActive: () => null })
}))
vi.mock('../../services/artifacts/artifactScreenshot', () => ({
  captureArtifactScreenshot: async () => {
    throw new Error('not in tests')
  }
}))

const served = vi.hoisted(() => new Map<string, ProjectModelService>())
vi.mock('../../services/projectModel/registry', () => ({
  projectModelForRoot: (root: string) => {
    const service = served.get(root)
    return service ? { service, spaceId: 'space-1' } : null
  }
}))

import { openFixture, type Fixture } from '../../services/projectModel/__tests__/harness'
import { ProjectModelService as Service } from '../../services/projectModel/ProjectModelService'
import { dispatchKleronTool, getKleronTool, KLERON_TOOLS, type KleronToolContext } from '../index'
import { gateModel, type KleronToolGateInput } from '../gate'
import { NO_MODEL, fieldChanges, parseRef } from '../model'
import type { ToolResult } from '../toolResult'

type Decision = { behavior: 'allow' | 'deny'; message?: string }

function context(
  root: string,
  decide: Decision = { behavior: 'allow' }
): KleronToolContext & { requests: { toolInput: Record<string, unknown>; message: string }[] } {
  const requests: { toolInput: Record<string, unknown>; message: string }[] = []
  return {
    conversationId: 'conv-1',
    brand: 'claude',
    projectRoot: root,
    emit: () => {},
    requestDecision: async (req) => {
      requests.push(req)
      return decide as never
    },
    requests
  }
}

const call = (
  name: string,
  args: Record<string, unknown>,
  ctx: KleronToolContext
): Promise<ToolResult> => dispatchKleronTool(name, args, ctx)

let fx: Fixture

beforeEach(() => {
  fx = openFixture('web-app')
  served.set(fx.root, fx.service)
})

afterEach(() => {
  served.clear()
  fx.cleanup()
})

describe('registration', () => {
  it('registers the four model tools, gated on the Inspector panel', () => {
    const names = KLERON_TOOLS.map((t) => t.name).filter((n) => n.startsWith('kleron_model_'))
    expect(names).toEqual([
      'kleron_model_types',
      'kleron_model_query',
      'kleron_model_get',
      'kleron_model_write'
    ])
    for (const name of names) expect(getKleronTool(name)!.gate).toBe(gateModel)
    expect(gateModel({ inspectorEnabled: false } as KleronToolGateInput)).toBe(false)
    expect(gateModel({ inspectorEnabled: true } as KleronToolGateInput)).toBe(true)
  })

  it('gives every model tool the Hub "space" argument', () => {
    for (const name of [
      'kleron_model_types',
      'kleron_model_query',
      'kleron_model_get',
      'kleron_model_write'
    ]) {
      expect(getKleronTool(name)!.inputSchema, name).toHaveProperty('space')
    }
  })
})

describe('kleron_model_types', () => {
  it('summarises each type: source, writability and fields, not the full schema', async () => {
    const res = await call('kleron_model_types', {}, context(fx.root))
    expect(res.isError).toBe(false)
    expect(res.content).toMatch(/^3 types/)
    expect(res.content).toContain('product "Product" · json-dir data/products · writable')
    expect(res.content).toContain('name*: string')
    expect(res.content).toContain('price*: money')
    expect(res.content).toContain('status*: draft|active|retired')
    expect(res.content).toContain('categoryId*: string → category')
    expect(res.content).toContain('tags: string[]')
    expect(res.content).toMatch(/order "Order" · sqlite dev\.db table orders · read-only/)
    expect(res.content).not.toContain('$schema')
  })

  it('says how to add .kleron/model.json when the space has none', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'kleron-no-model-'))
    const service = new Service(empty, { openSqlite: () => ({}) as never, emit: () => {} })
    served.set(empty, service)
    try {
      for (const [name, args] of [
        ['kleron_model_types', {}],
        ['kleron_model_query', { type: 'product' }],
        ['kleron_model_write', { ref: 'product/x', set: { name: 'x' } }]
      ] as const) {
        const res = await call(name, args, context(empty))
        expect(res, name).toEqual({ content: NO_MODEL, isError: true })
      }
      expect(NO_MODEL).toContain('.kleron/model.json')
    } finally {
      service.dispose()
      rmSync(empty, { recursive: true, force: true })
    }
  })

  it('refuses when no open space serves the project', async () => {
    const res = await call('kleron_model_types', {}, context('/not/a/live/space'))
    expect(res.isError).toBe(true)
    expect(res.content).toMatch(/Open the project as a space/)
  })
})

describe('kleron_model_query / kleron_model_get', () => {
  it('lists records as one compact line each, led by a ref get accepts unchanged', async () => {
    const ctx = context(fx.root)
    const res = await call(
      'kleron_model_query',
      { type: 'product', filter: { status: 'active' } },
      ctx
    )
    expect(res.isError).toBe(false)
    const line = res.content.split('\n').find((l) => l.startsWith('product/chef-knife'))!
    expect(line).toContain("· Chef's knife · {")
    const ref = line.split(' · ')[0]
    const got = await call('kleron_model_get', { ref }, ctx)
    expect(got.isError).toBe(false)
    expect(got.content.split('\n')[0]).toBe("product/chef-knife · Chef's knife")
    expect(JSON.parse(got.content.split('\n').slice(1).join('\n'))).toMatchObject({ stock: 42 })
  })

  it('pages with the cursor it prints', async () => {
    const ctx = context(fx.root)
    const first = await call('kleron_model_query', { type: 'product', limit: 1 }, ctx)
    const cursor = first.content.match(/next cursor: (\S+)/)?.[1]
    expect(cursor).toBeTruthy()
    const second = await call('kleron_model_query', { type: 'product', limit: 1, cursor }, ctx)
    const refOf = (text: string): string => text.split('\n')[1].split(' · ')[0]
    expect(refOf(second.content)).not.toBe(refOf(first.content))
  })

  it('reads SQLite types', async () => {
    const res = await call('kleron_model_query', { type: 'order', limit: 2 }, context(fx.root))
    expect(res.isError).toBe(false)
    expect(res.content.split('\n')[1]).toMatch(/^order\/\S+ · /)
  })

  it('names the declared types for an unknown one, and rejects a bad or missing ref', async () => {
    const ctx = context(fx.root)
    const unknown = await call('kleron_model_query', { type: 'widget' }, ctx)
    expect(unknown).toMatchObject({ isError: true })
    expect(unknown.content).toContain('category, product, order')
    expect(await call('kleron_model_get', { ref: 'chef-knife' }, ctx)).toMatchObject({
      isError: true
    })
    expect(await call('kleron_model_get', { ref: 'product/nope' }, ctx)).toEqual({
      content: 'No record product/nope.',
      isError: true
    })
  })
})

describe('kleron_model_write', () => {
  it('asks with the record and its field changes, then writes and emits the change', async () => {
    const ctx = context(fx.root)
    const res = await call(
      'kleron_model_write',
      { ref: 'product/chef-knife', set: { stock: 40, status: 'active' }, unset: ['metadata'] },
      ctx
    )
    expect(res).toEqual({
      content: "Wrote product/chef-knife · Chef's knife: stock, metadata",
      isError: false
    })
    expect(ctx.requests).toHaveLength(1)
    expect(ctx.requests[0].message).toBe(
      'Agent wants to change 2 fields on Product "Chef\'s knife"'
    )
    expect(ctx.requests[0].toolInput).toEqual({
      ref: 'product/chef-knife',
      title: "Chef's knife",
      typeLabel: 'Product',
      create: false,
      changes: [
        { field: 'stock', before: 42, after: 40 },
        { field: 'metadata', before: { steel: 'SK-5' } }
      ]
    })
    const onDisk = JSON.parse(fx.read('data/products/chef-knife.json'))
    expect(onDisk.stock).toBe(40)
    expect(onDisk).not.toHaveProperty('metadata')
    expect(fx.emitted.at(-1)?.changes).toEqual([
      { typeId: 'product', recordIds: ['chef-knife'], kind: 'upsert' }
    ])
  })

  it('writes nothing when the user declines', async () => {
    const before = fx.read('data/products/chef-knife.json')
    const res = await call(
      'kleron_model_write',
      { ref: 'product/chef-knife', set: { stock: 1 } },
      context(fx.root, { behavior: 'deny', message: 'not now' })
    )
    expect(res).toEqual({
      content: 'The user declined to write product/chef-knife. Feedback: not now',
      isError: true
    })
    expect(fx.read('data/products/chef-knife.json')).toBe(before)
  })

  it('returns the schema issues when the record would not validate', async () => {
    const res = await call(
      'kleron_model_write',
      { ref: 'product/chef-knife', set: { stock: -3 } },
      context(fx.root)
    )
    expect(res.isError).toBe(true)
    expect(res.content).toMatch(/doesn't match the Product schema\n- stock: /)
  })

  it('creates a record with create: true', async () => {
    const ctx = context(fx.root)
    const res = await call(
      'kleron_model_write',
      {
        ref: 'product/paring-knife',
        create: true,
        set: {
          name: 'Paring knife',
          price: { amount: 2900, currency: 'USD' },
          status: 'draft',
          categoryId: 'kitchen'
        }
      },
      ctx
    )
    expect(res.isError).toBe(false)
    expect(res.content).toMatch(/^Created product\/paring-knife · Paring knife/)
    expect(ctx.requests[0].message).toBe('Agent wants to create Product record "paring-knife"')
    expect(JSON.parse(fx.read('data/products/paring-knife.json')).name).toBe('Paring knife')
  })

  it("doesn't ask for a read-only type, a missing record or a write that changes nothing", async () => {
    const ctx = context(fx.root)
    const readOnly = await call('kleron_model_write', { ref: 'order/1', set: { x: 1 } }, ctx)
    expect(readOnly).toMatchObject({ isError: true })
    expect(readOnly.content).toMatch(/^order is read-only: SQLite types are read-only in v1/)
    const missing = await call(
      'kleron_model_write',
      { ref: 'product/nope', set: { stock: 1 } },
      ctx
    )
    expect(missing.content).toBe('No record product/nope. Pass "create": true to add it.')
    const same = await call(
      'kleron_model_write',
      { ref: 'product/chef-knife', set: { stock: 42 } },
      ctx
    )
    expect(same).toEqual({
      content: 'product/chef-knife already holds these values; nothing to write.',
      isError: false
    })
    expect(ctx.requests).toHaveLength(0)
  })
})

describe('built-in types (WS3-25)', () => {
  const builtins = {
    cards: () => [
      {
        taskId: '01CARD',
        title: 'Fix the parser',
        status: 'todo',
        priority: 'high' as const,
        labels: ['bug'],
        created: '2026-12-01T10:00:00.000Z',
        updated: '2026-12-01T10:00:00.000Z',
        order: 1,
        body: 'The parser drops tabs.',
        extra: {}
      }
    ],
    docs: () => [
      {
        name: 'notes/setup',
        title: 'Setup',
        body: '# Setup',
        created: '2026-11-01T10:00:00.000Z',
        updated: '2026-11-01T10:00:00.000Z',
        extra: {}
      }
    ]
  }

  it('lists, queries and gets cards and docs, and refuses to write them', async () => {
    const vault = openFixture('web-app', { builtins })
    served.set(vault.root, vault.service)
    try {
      const ctx = context(vault.root)
      const types = await call('kleron_model_types', {}, ctx)
      expect(types.content).toMatch(/^5 types/)
      expect(types.content).toContain(
        'kleron.card "Kanban cards" · built-in, the kanban board · read-only (Cards change through the board and the kleron_kanban_* tools'
      )
      expect(types.content).toContain('dependsOn: string[] → kleron.card')
      expect(types.content).toContain('$body: string (markdown body)')

      const cards = await call('kleron_model_query', { type: 'kleron.card' }, ctx)
      expect(cards.content.split('\n')[1]).toMatch(/^kleron\.card\/01CARD · Fix the parser · /)
      const docRef = 'kleron.doc/notes/setup'
      const doc = await call('kleron_model_get', { ref: docRef }, ctx)
      expect(doc.content.split('\n')[0]).toBe(`${docRef} · Setup`)

      const write = await call(
        'kleron_model_write',
        { ref: 'kleron.card/01CARD', set: { status: 'done' } },
        ctx
      )
      expect(write).toMatchObject({ isError: true })
      expect(write.content).toMatch(/^kleron\.card is read-only: .*kleron_kanban_\*/)
      expect(ctx.requests).toHaveLength(0)
    } finally {
      vault.cleanup()
    }
  })

  it('serves the built-in types without a model.json, and still says how to add one', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'kleron-builtins-only-'))
    const service = new Service(empty, {
      openSqlite: () => ({}) as never,
      emit: () => {},
      builtins
    })
    served.set(empty, service)
    try {
      const ctx = context(empty)
      const types = await call('kleron_model_types', {}, ctx)
      expect(types.isError).toBe(false)
      expect(types.content).toMatch(/^2 types/)
      expect(types.content).toContain(NO_MODEL)
      const cards = await call('kleron_model_query', { type: 'kleron.card' }, ctx)
      expect(cards.isError).toBe(false)
      expect(await call('kleron_model_query', { type: 'product' }, ctx)).toEqual({
        content: NO_MODEL,
        isError: true
      })
    } finally {
      service.dispose()
      rmSync(empty, { recursive: true, force: true })
    }
  })
})

describe('helpers', () => {
  it('parseRef splits at the first slash', () => {
    expect(parseRef('product/a/b')).toEqual({ typeId: 'product', recordId: 'a/b' })
    expect(parseRef('order/[2,1]')).toEqual({ typeId: 'order', recordId: '[2,1]' })
    expect(parseRef('/x')).toBeNull()
    expect(parseRef('x/')).toBeNull()
  })

  it('fieldChanges skips equal values and unsets of absent fields', () => {
    expect(fieldChanges({ a: { x: 1 }, b: 2 }, { a: { x: 1 }, c: 3 }, ['b', 'missing'])).toEqual([
      { field: 'c', after: 3 },
      { field: 'b', before: 2 }
    ])
  })
})

// The second domain (WS3-19): a front-matter vault with no runtime.
describe('the story vault', () => {
  let vault: Fixture

  beforeEach(() => {
    vault = openFixture('story-vault')
    served.set(vault.root, vault.service)
  })

  afterEach(() => {
    vault.cleanup()
  })

  it('lists the vault types and finds records by their prose', async () => {
    const types = await call('kleron_model_types', {}, context(vault.root))
    expect(types.content).toMatch(/^3 types/)
    expect(types.content).toContain('home: string → place')
    const res = await call(
      'kleron_model_query',
      { type: 'character', search: 'ferryman' },
      context(vault.root)
    )
    expect(res.content.split('\n')[1]).toMatch(/^character\/tobin-ash · Tobin Ash/)
  })

  it('edits front matter and keeps the body and unquoted dates as written', async () => {
    const res = await call(
      'kleron_model_write',
      { ref: 'character/mira-vell', set: { home: 'saltmarsh' } },
      context(vault.root)
    )
    expect(res.isError).toBe(false)
    const text = vault.read('story/characters/mira-vell.md')
    expect(text).toContain('home: saltmarsh')
    expect(text).toContain('born: 1180-04-12')
    expect(text).toContain('A mapmaker who keeps two sets of maps')
  })

  it('creates an event with a markdown body', async () => {
    const res = await call(
      'kleron_model_write',
      {
        ref: 'event/warden-unmasked',
        create: true,
        set: {
          title: 'The Warden is unmasked',
          date: '1201-03-09',
          place: 'harrowgate',
          participants: ['mira-vell', 'the-warden'],
          $body: 'Mira finds the true map.'
        }
      },
      context(vault.root)
    )
    expect(res.isError).toBe(false)
    const text = vault.read('story/events/warden-unmasked.md')
    expect(text).toMatch(/^---\n/)
    expect(text).toContain('title: The Warden is unmasked')
    expect(text.trim().endsWith('Mira finds the true map.')).toBe(true)
  })

  it('creates a place in a subfolder under its natural name, and reports its id', async () => {
    const res = await call(
      'kleron_model_write',
      {
        ref: 'place/coast/Gull Rock',
        create: true,
        set: { title: 'Gull Rock', kind: 'wilderness' }
      },
      context(vault.root)
    )
    expect(res.isError).toBe(false)
    expect(res.content).toBe(
      'Created place/Gull Rock · Gull Rock (filed as place/coast/Gull Rock): title, kind'
    )
    expect(vault.read('story/places/coast/Gull Rock.md')).toContain('title: Gull Rock')
  })
})
