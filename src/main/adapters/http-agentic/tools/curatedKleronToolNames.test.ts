import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import {
  CURATED_KLERON_TOOL_NAMES,
  DELIBERATELY_UNCURATED_KLERON_TOOL_NAMES,
  VISION_CURATED_KLERON_TOOL_NAMES
} from './curatedKleronToolNames'

const SETS = [
  CURATED_KLERON_TOOL_NAMES,
  VISION_CURATED_KLERON_TOOL_NAMES,
  DELIBERATELY_UNCURATED_KLERON_TOOL_NAMES
]

// `KLERON_TOOLS` cannot be imported here: it pulls in the Electron main-process
// graph (WindowManager -> electron), which the node test environment cannot
// load. The invariant being guarded is a source-level one, so reading the tool
// names out of the registry sources is sufficient and keeps this dependency
// free. The existing per-family tests (e.g. artifactToolSchemas.test.ts) assert
// their own membership one name at a time for the same reason; this file is the
// exhaustive counterpart, so a new tool cannot slip through unclassified.
// Every non-test source in the registry directory is scanned, so a new domain
// file is covered without touching this list.
const REGISTRY_DIR = fileURLToPath(new URL('../../../kleron-tools/', import.meta.url))
const REGISTRY_SOURCES = readdirSync(REGISTRY_DIR).filter(
  (file) => file.endsWith('.ts') && !file.endsWith('.test.ts')
)

function registryToolNames(): string[] {
  const names = new Set<string>()
  for (const file of REGISTRY_SOURCES) {
    const src = readFileSync(`${REGISTRY_DIR}${file}`, 'utf8')
    for (const match of src.matchAll(/name: '(kleron_[a-z_]+)'/g)) names.add(match[1])
  }
  return [...names].sort()
}

describe('curated Kleron tool menu', () => {
  const registry = registryToolNames()

  it('finds the registry sources', () => {
    // Guards the regex itself: if the tool-definition shape changes, every
    // other assertion here would pass vacuously on an empty list.
    expect(registry.length).toBeGreaterThan(40)
    expect(registry).toContain('kleron_kanban_get_board')
    expect(registry).toContain('kleron_chat_search')
  })

  it('classifies every registry tool as curated, vision-curated, or deliberately uncurated', () => {
    const unclassified = registry.filter((name) => !SETS.some((set) => set.has(name)))
    // A tool missing from every set is invisible to the http-agentic loop while
    // still working over MCP. Add it to CURATED_KLERON_TOOL_NAMES, to
    // VISION_CURATED_KLERON_TOOL_NAMES if it returns images, or to
    // DELIBERATELY_UNCURATED_KLERON_TOOL_NAMES with a reason.
    expect(unclassified).toEqual([])
  })

  it('never lists a tool in more than one set', () => {
    const multi = registry.filter((name) => SETS.filter((set) => set.has(name)).length > 1)
    expect(multi).toEqual([])
  })

  it('has no stale names in any set', () => {
    const known = new Set(registry)
    const stale = SETS.flatMap((set) => [...set]).filter((name) => !known.has(name))
    // A renamed or removed tool left behind here is dead config.
    expect(stale).toEqual([])
  })

  it('curates kleron_chat_search, which shipped unclassified', () => {
    expect(CURATED_KLERON_TOOL_NAMES.has('kleron_chat_search')).toBe(true)
  })
})
