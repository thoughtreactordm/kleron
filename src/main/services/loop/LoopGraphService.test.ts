import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  LOOP_EXECUTOR_IDS,
  LOOP_GRAPH_EXT,
  LOOP_GRAPH_VERSION,
  LOOP_GRAPHS_DIR,
  type LoopGraph,
  type LoopNode
} from '../../../shared/loop'
import { LoopGraphService, setDefaultMaxIterationsProvider } from './LoopGraphService'

describe('LoopGraphService', () => {
  let tmp: string
  let svc: LoopGraphService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-loop-'))
    svc = new LoopGraphService(() => tmp)
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const loopsDir = (): string => path.join(tmp, LOOP_GRAPHS_DIR)
  const graphPath = (id: string): string => path.join(loopsDir(), `${id}${LOOP_GRAPH_EXT}`)

  const sampleNodes = (): LoopNode[] => [
    {
      id: 't1',
      kind: 'task',
      position: { x: 0, y: 0 },
      prompt: 'fix the failing test',
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    {
      id: 'g1',
      kind: 'guard',
      position: { x: 200, y: 0 },
      guard: {
        deterministic: [{ kind: 'iterations', max: 5 }],
        onTrigger: 'pause'
      }
    }
  ]

  describe('default max iterations', () => {
    afterEach(() => {
      setDefaultMaxIterationsProvider(() => 10)
    })

    it('applies the configured default when a graph sets none', () => {
      setDefaultMaxIterationsProvider(() => 7)
      expect(svc.create({ name: 'Uses default' }).defaults.maxIterations).toBe(7)
    })

    it('keeps an explicit graph value over the default', () => {
      setDefaultMaxIterationsProvider(() => 7)
      const graph = svc.create({ name: 'Explicit', defaults: { maxIterations: 3 } })
      expect(graph.defaults.maxIterations).toBe(3)
    })

    it('ignores an unusable configured value', () => {
      setDefaultMaxIterationsProvider(() => 0)
      expect(svc.create({ name: 'Bad default' }).defaults.maxIterations).toBe(10)
    })
  })

  describe('create / read / update / list', () => {
    it('round-trips a graph through create → read → update → list', () => {
      const created = svc.create({
        name: 'Fix until green',
        id: 'fix-until-green',
        description: 'Convergence loop',
        nodes: sampleNodes(),
        edges: [{ id: 'e1', source: 't1', target: 'g1' }],
        defaults: { maxIterations: 8, tokenBudget: 50_000 },
        entryNodeId: 't1'
      })

      expect(created.version).toBe(LOOP_GRAPH_VERSION)
      expect(created.id).toBe('fix-until-green')
      expect(created.name).toBe('Fix until green')
      expect(fs.existsSync(graphPath('fix-until-green'))).toBe(true)

      const read = svc.read('fix-until-green')
      expect(read).toEqual(created)
      expect(read.nodes).toHaveLength(2)
      expect(read.edges).toHaveLength(1)
      expect(read.defaults.maxIterations).toBe(8)
      expect(read.entryNodeId).toBe('t1')

      const updated = svc.update('fix-until-green', {
        name: 'Fix until green (v2)',
        nodes: [
          ...sampleNodes(),
          {
            id: 'lb1',
            kind: 'loop-back',
            position: { x: 400, y: 0 },
            targetNodeId: 't1',
            maxIterations: 5
          }
        ],
        edges: [
          { id: 'e1', source: 't1', target: 'g1' },
          { id: 'e2', source: 'g1', target: 'lb1' }
        ]
      })
      expect(updated.name).toBe('Fix until green (v2)')
      expect(updated.nodes).toHaveLength(3)
      expect(updated.edges).toHaveLength(2)
      expect(updated.updatedAt).toBeDefined()
      expect(created.updatedAt).toBeDefined()
      expect(updated.updatedAt! >= created.updatedAt!).toBe(true)

      const listed = svc.list()
      expect(listed).toHaveLength(1)
      expect(listed[0].id).toBe('fix-until-green')
      expect(listed[0].name).toBe('Fix until green (v2)')
    })

    it('derives an id from the name when omitted', () => {
      const graph = svc.create({ name: 'Review Loop!' })
      expect(graph.id).toBe('review-loop')
      expect(fs.existsSync(graphPath('review-loop'))).toBe(true)
    })

    it('rejects an empty name and duplicate ids', () => {
      expect(() => svc.create({ name: '   ' })).toThrow(/name is required/)
      svc.create({ name: 'A', id: 'dup' })
      expect(() => svc.create({ name: 'B', id: 'dup' })).toThrow(/already exists/)
    })

    it('returns null from get for a missing id and throws from read', () => {
      expect(svc.get('missing')).toBeNull()
      expect(() => svc.read('missing')).toThrow(/No loop graph found/)
    })

    it('throws when no project is open', () => {
      const orphan = new LoopGraphService(() => null)
      expect(() => orphan.create({ name: 'X' })).toThrow(/No project is open/)
    })
  })

  describe('idempotent write', () => {
    it('skips the rewrite when an update changes nothing material', () => {
      const created = svc.create({
        name: 'Stable',
        id: 'stable',
        nodes: sampleNodes(),
        edges: [{ id: 'e1', source: 't1', target: 'g1' }]
      })
      const abs = graphPath('stable')
      const beforeBytes = fs.readFileSync(abs, 'utf8')
      const beforeMtime = fs.statSync(abs).mtimeMs

      // Redundant re-save with identical content.
      const again = svc.update('stable', {
        name: 'Stable',
        nodes: sampleNodes(),
        edges: [{ id: 'e1', source: 't1', target: 'g1' }]
      })

      expect(again.updatedAt).toBe(created.updatedAt)
      expect(fs.readFileSync(abs, 'utf8')).toBe(beforeBytes)
      expect(fs.statSync(abs).mtimeMs).toBe(beforeMtime)
    })

    it('writes when a material field changes', () => {
      svc.create({ name: 'Mutable', id: 'mutable' })
      const abs = graphPath('mutable')
      const beforeBytes = fs.readFileSync(abs, 'utf8')

      const updated = svc.update('mutable', { description: 'now described' })
      expect(updated.description).toBe('now described')
      expect(fs.readFileSync(abs, 'utf8')).not.toBe(beforeBytes)
    })
  })

  describe('delete', () => {
    it('removes the file and returns false when missing', () => {
      svc.create({ name: 'Temp', id: 'temp' })
      expect(svc.delete('temp')).toBe(true)
      expect(fs.existsSync(graphPath('temp'))).toBe(false)
      expect(svc.delete('temp')).toBe(false)
    })
  })

  describe('external file parse', () => {
    it('reads a hand-authored .ouro.json dropped into the loops dir', () => {
      fs.mkdirSync(loopsDir(), { recursive: true })
      const handAuthored: LoopGraph = {
        version: LOOP_GRAPH_VERSION,
        id: 'hand-authored',
        name: 'Hand authored',
        nodes: [],
        edges: [],
        defaults: { maxIterations: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z'
      }
      fs.writeFileSync(graphPath('hand-authored'), JSON.stringify(handAuthored, null, 2) + '\n')

      const listed = svc.list()
      expect(listed.map((g) => g.id)).toContain('hand-authored')
      expect(svc.read('hand-authored').name).toBe('Hand authored')
    })
  })
})
