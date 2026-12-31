// @vitest-environment node
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BUILT_IN_BLUEPRINTS, type BlueprintDefinition } from '../../../shared/blueprints'
import type { DiagRecordInput } from '../../diagnostics/DiagnosticsLog'
import { setDiagnosticsSink } from '../../diagnostics/record'
import { BlueprintService } from '../BlueprintService'

describe('BlueprintService', () => {
  let tempRoot: string
  let blueprintsDir: string
  let service: BlueprintService
  let diagEntries: DiagRecordInput[]

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'kleron-blueprints-test-'))
    blueprintsDir = path.join(tempRoot, 'blueprints')
    service = new BlueprintService(blueprintsDir)
    diagEntries = []
    setDiagnosticsSink((entry) => diagEntries.push(entry))
  })

  afterEach(async () => {
    setDiagnosticsSink(null)
    await fs.rm(tempRoot, { recursive: true, force: true })
  })

  it('lists all 6 built-in blueprints even before the custom directory exists', async () => {
    const list = await service.listBlueprints()
    expect(list.map((b) => b.id)).toEqual(BUILT_IN_BLUEPRINTS.map((b) => b.id))
    expect(list.every((b) => b.builtin)).toBe(true)
    expect(diagEntries).toEqual([])
  })

  it('saves, loads, retrieves, and deletes custom blueprints atomically', async () => {
    const custom: BlueprintDefinition = {
      id: 'electron-nuxt-ui',
      name: 'Electron + Nuxt UI Starter',
      tagline: 'Personal desktop starter',
      category: 'Custom',
      icon: 'i-tabler-bookmark',
      builtin: false,
      recommendedPreset: 'Agentic',
      recommendedPanels: ['Explorer', 'Editor', 'Kanban', 'Git'],
      gitignore: 'node_modules/\nout/\n',
      agentsMd: '# AGENTS.md\nNuxt UI first.\n',
      setupPlaybook: 'Run electron-vite starter.',
      wikiSeed: [{ title: 'Architecture', slug: 'architecture', content: '# Architecture\n' }],
      kanbanSeed: [{ title: 'Bootstrap shell', status: 'todo', labels: ['setup'] }],
      sourceSpace: 'kleron'
    }

    const saved = await service.saveCustomBlueprint(custom)
    expect(saved.id).toBe('electron-nuxt-ui')
    expect(saved.builtin).toBe(false)
    expect(saved.filePath).toBe(path.join(blueprintsDir, 'electron-nuxt-ui.json'))

    // File exists and no lingering .tmp files remain in blueprintsDir.
    const files = await fs.readdir(blueprintsDir)
    expect(files).toEqual(['electron-nuxt-ui.json'])

    const listed = await service.listBlueprints()
    expect(listed).toHaveLength(BUILT_IN_BLUEPRINTS.length + 1)
    expect(listed.find((b) => b.id === 'electron-nuxt-ui')?.name).toBe('Electron + Nuxt UI Starter')

    const fetched = await service.getBlueprint('electron-nuxt-ui')
    expect(fetched?.agentsMd).toBe('# AGENTS.md\nNuxt UI first.\n')

    const builtIn = await service.getBlueprint('web')
    expect(builtIn?.builtin).toBe(true)

    const delBuiltIn = await service.deleteCustomBlueprint('web')
    expect(delBuiltIn.ok).toBe(false)

    const delCustom = await service.deleteCustomBlueprint('electron-nuxt-ui')
    expect(delCustom.ok).toBe(true)
    expect(await service.getBlueprint('electron-nuxt-ui')).toBeNull()
  })

  it('prevents custom blueprints from overwriting built-in ids on save and on disk load', async () => {
    const saved = await service.saveCustomBlueprint({
      id: 'web',
      name: 'Web',
      tagline: 'My custom web override',
      category: 'Custom',
      icon: 'i-tabler-world',
      builtin: false,
      recommendedPreset: 'Designer',
      recommendedPanels: ['Explorer', 'Editor'],
      gitignore: '',
      agentsMd: '',
      setupPlaybook: '',
      wikiSeed: [],
      kanbanSeed: []
    })
    expect(saved.id).toBe('custom-web')

    // Also drop a rogue JSON file on disk that claims id: "cli" directly.
    await fs.writeFile(
      path.join(blueprintsDir, 'rogue-cli.json'),
      JSON.stringify({
        id: 'cli',
        name: 'Rogue CLI',
        tagline: 'Attempted built-in collision',
        category: 'Custom',
        icon: 'i-tabler-terminal-2',
        builtin: true,
        recommendedPreset: 'Orchestration',
        recommendedPanels: ['Terminal'],
        gitignore: '',
        agentsMd: '',
        setupPlaybook: '',
        wikiSeed: [],
        kanbanSeed: []
      }),
      'utf8'
    )

    const listed = await service.listBlueprints()
    const builtInCli = listed.find((b) => b.id === 'cli')
    expect(builtInCli?.builtin).toBe(true)
    expect(builtInCli?.name).toBe('CLI / Systems Tool')

    const namespaced = listed.find((b) => b.id === 'custom-cli')
    expect(namespaced?.builtin).toBe(false)
    expect(namespaced?.recommendedPreset).toBe('Standard')
    expect(diagEntries.some((d) => d.tag === 'blueprints' && d.level === 'warn')).toBe(true)
  })

  it('skips corrupt JSON and schema-invalid files without crashing and records diagnostics', async () => {
    await fs.mkdir(blueprintsDir, { recursive: true })
    await fs.writeFile(path.join(blueprintsDir, 'broken.json'), '{not valid json', 'utf8')
    await fs.writeFile(
      path.join(blueprintsDir, 'invalid-schema.json'),
      JSON.stringify({ id: 'bad', name: 'Missing fields' }),
      'utf8'
    )
    await fs.writeFile(
      path.join(blueprintsDir, 'good.json'),
      JSON.stringify({
        id: 'good-starter',
        name: 'Good Starter',
        tagline: 'Valid custom blueprint',
        category: 'Custom',
        icon: 'i-tabler-bookmark',
        builtin: false,
        recommendedPreset: 'Minimal',
        recommendedPanels: ['Explorer', 'Editor'],
        gitignore: '*.log\n',
        agentsMd: '# Good\n',
        setupPlaybook: 'Ready.',
        wikiSeed: [],
        kanbanSeed: []
      }),
      'utf8'
    )

    const listed = await service.listBlueprints()
    expect(listed).toHaveLength(BUILT_IN_BLUEPRINTS.length + 1)
    expect(listed.some((b) => b.id === 'good-starter')).toBe(true)

    const blueprintWarnings = diagEntries.filter(
      (d) => d.tag === 'blueprints' && d.level === 'warn'
    )
    expect(blueprintWarnings).toHaveLength(2)
  })

  it('snapshots a real space directory with AGENTS.md, .gitignore, wiki, and kanban metadata', async () => {
    const spaceDir = path.join(tempRoot, 'midi-synth')
    await fs.mkdir(path.join(spaceDir, '.kleron', 'wiki'), { recursive: true })
    await fs.mkdir(path.join(spaceDir, '.kleron', 'board'), { recursive: true })

    await fs.writeFile(path.join(spaceDir, 'AGENTS.md'), '# Synth Rules\nVerify pins.\n', 'utf8')
    await fs.writeFile(path.join(spaceDir, '.gitignore'), '.pio/\nbuild/\n', 'utf8')
    await fs.writeFile(
      path.join(spaceDir, '.kleron', 'wiki', 'pinout.md'),
      `---
title: Pinout & Wiring
---
# Pinout
GPIO4 -> MIDI TX
`,
      'utf8'
    )
    await fs.writeFile(
      path.join(spaceDir, '.kleron', 'board', 'card-1.md'),
      `---
title: Wire MIDI DIN jack
status: todo
labels:
  - hardware
  - midi
---
Details here.
`,
      'utf8'
    )

    const saved = await service.saveSpaceAsBlueprint(
      {
        name: 'ESP32 Synth Starter',
        tagline: 'Reusable ESP32 audio + MIDI starter',
        icon: 'i-tabler-cpu',
        category: 'Hardware',
        layoutPreset: 'Orchestration',
        panels: ['Explorer', 'Editor', 'Terminal', 'Wiki'],
        sourceSpace: 'midi-synth'
      },
      spaceDir
    )

    expect(saved.id).toBe('esp32-synth-starter')
    expect(saved.builtin).toBe(false)
    expect(saved.recommendedPreset).toBe('Standard')
    expect(saved.recommendedPanels).toEqual(['Explorer', 'Editor', 'Terminal', 'Wiki'])
    expect(saved.agentsMd).toContain('# Synth Rules')
    expect(saved.gitignore).toContain('.pio/')
    expect(saved.wikiSeed).toEqual([
      {
        title: 'Pinout & Wiring',
        slug: 'pinout',
        content: '# Pinout\nGPIO4 -> MIDI TX'
      }
    ])
    expect(saved.kanbanSeed).toEqual([
      {
        title: 'Wire MIDI DIN jack',
        status: 'todo',
        labels: ['hardware', 'midi']
      }
    ])
    expect(saved.sourceSpace).toBe('midi-synth')
    expect(saved.filePath).toBe(path.join(blueprintsDir, 'esp32-synth-starter.json'))

    // Reload from disk to verify persistence round-trip.
    const reloaded = await service.getBlueprint('esp32-synth-starter')
    expect(reloaded?.wikiSeed).toEqual(saved.wikiSeed)
    expect(reloaded?.kanbanSeed).toEqual(saved.kanbanSeed)
  })

  it('also reads starter cards from .kleron/kanban/ when .kleron/board/ is absent', async () => {
    const spaceDir = path.join(tempRoot, 'kanban-alt')
    await fs.mkdir(path.join(spaceDir, '.kleron', 'kanban'), { recursive: true })
    await fs.writeFile(
      path.join(spaceDir, '.kleron', 'kanban', 'setup.md'),
      `---
title: Initial setup
status: backlog
---
`,
      'utf8'
    )

    const saved = await service.saveSpaceAsBlueprint(
      {
        name: 'Kanban Alt',
        tagline: ''
      },
      spaceDir
    )

    expect(saved.tagline).toBe('Saved from kanban-alt')
    expect(saved.kanbanSeed).toEqual([{ title: 'Initial setup', status: 'backlog' }])
  })
})
