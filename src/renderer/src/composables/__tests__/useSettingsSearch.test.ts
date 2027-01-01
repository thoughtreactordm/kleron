import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { SETTINGS_METADATA, SETTINGS_SECTIONS } from '@shared/settings'
import { SEARCH_REGISTRY, useSettingsSearch } from '../useSettingsSearch'
import { FAMILIAR_PAGE_FIELDS } from '../useSquadRoster'

const settingsDirectory = resolve(__dirname, '../../components/settings')

/** Components embedded inside a tab rather than heading one themselves. */
const EMBEDDED_SECTION: Record<string, string> = {
  'GeneralAppSettings.vue': 'general',
  'LanguageServerList.vue': 'languageServers',
  'ProviderBrandSettings.vue': 'providers',
  'RoutingDecisionTransports.vue': 'routing',
  'SettingsOllamaModels.vue': 'ollama',
  'SettingsMcpLibrary.vue': 'bridge',
  'SquadChatApp.vue': 'squad',
  'SquadFamiliarPage.vue': 'squad',
  'SquadFamiliarMenu.vue': 'squad',
  'theme/ThemeCustomCssSection.vue': 'appearance'
}

/** Tabs that render in full on any search match instead of filtering row by row. */
const WHOLE_SECTION_FILES = new Set(['SettingsShortcuts.vue'])

const registryIds = new Set(SEARCH_REGISTRY.map((e) => e.id))

function collectVueFiles(dir: string, prefix = ''): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      files.push(...collectVueFiles(resolve(dir, entry.name), rel))
    } else if (entry.name.endsWith('.vue')) {
      files.push(rel)
    }
  }
  return files
}

const tabs = collectVueFiles(settingsDirectory).map((file) => {
  const source = readFileSync(resolve(settingsDirectory, file), 'utf8')
  // A drill page (SettingsDrill) names its section the same way.
  const section =
    /<(?:SettingsSection|SettingsDrill)\b[^>]*?\ssection="([^"]+)"/.exec(source)?.[1] ??
    EMBEDDED_SECTION[file] ??
    null
  return { file, source, section }
})

describe('settings search registry', () => {
  it('every tab file belongs to a known section', () => {
    const sectionIds = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id))
    const unknown = tabs
      .filter((t) => t.section !== null && !sectionIds.has(t.section))
      .map((t) => `${t.file}: ${t.section}`)
    expect(unknown).toEqual([])
  })

  it('every id a tab filters on is a searchable entry', () => {
    const unregistered: string[] = []
    for (const { file, source } of tabs) {
      for (const call of source.matchAll(/\b(?:vis|anyVis)\(([^)]*)\)/g)) {
        for (const id of call[1].matchAll(/['"]([^'"]+)['"]/g)) {
          if (!registryIds.has(id[1])) unregistered.push(`${file}: ${id[1]}`)
        }
      }
    }
    expect(unregistered.sort()).toEqual([])
  })

  it('every searchable entry renders on the tab its section names', () => {
    const missing: string[] = []
    for (const entry of SEARCH_REGISTRY) {
      const rendered = tabs.some(
        (t) =>
          t.section === entry.section &&
          (WHOLE_SECTION_FILES.has(t.file) ||
            t.source.includes(`'${entry.id}'`) ||
            // Routing profile fields anchor their rows through profileFieldKey.
            t.source.includes(
              `profileFieldKey('${entry.id.replace(/^routing\.profile\./, '')}')`
            ) ||
            // Rows generated from the metadata group by key prefix (Squad's caps and pings).
            [...t.source.matchAll(/key\.startsWith\('([^']+)'\)/g)].some((m) =>
              entry.id.startsWith(m[1])
            ))
      )
      if (!rendered) missing.push(`${entry.section}: ${entry.id}`)
    }
    expect(missing.sort()).toEqual([])
  })

  it('every setting has a label', () => {
    expect(SETTINGS_METADATA.filter((m) => !m.label.trim()).map((m) => m.key)).toEqual([])
  })

  it('matches dot-notation setting IDs', () => {
    const query = ref('chat.autoTitleRemote')
    const { matchedEntries } = useSettingsSearch(query)

    expect(matchedEntries.value).toEqual(new Set(['chat.autoTitleRemote']))
  })

  it('finds settings by their label', () => {
    const query = ref('whisper model')
    const { matchedEntries, matchedSections } = useSettingsSearch(query)

    expect(matchedEntries.value?.has('chat.speech.stt.model')).toBe(true)
    expect(matchedSections.value).toEqual(new Set(['voice']))
  })

  it('matches every setting in a section by the section name', () => {
    const query = ref('delegation')
    const { matchedSections } = useSettingsSearch(query)

    expect(matchedSections.value?.has('delegation')).toBe(true)
  })

  it('never surfaces hidden internal state', () => {
    const query = ref('kanban.inspectorBottomSize')
    const { matchCount } = useSettingsSearch(query)

    expect(matchCount.value).toBe(0)
  })

  it('finds the moved loop settings individually in ollama (WS45-18 PR9)', () => {
    const cases: Array<[string, string[]]> = [
      ['temperature', ['agents.httpAgentic.temperature']],
      ['num_ctx', ['ollama.numCtx', 'ollama.delegateNumCtx']],
      ['keep_alive', ['ollama.keepAlive']]
    ]
    for (const [term, keys] of cases) {
      const { matchedEntries, matchedSections } = useSettingsSearch(ref(term))
      expect(matchedEntries.value).toEqual(new Set(keys))
      expect(matchedSections.value).toEqual(new Set(['ollama']))
    }
  })

  it('finds the Discord page by its pairing and token (WS45-25)', () => {
    for (const [term, id] of [
      ['pair', 'squad.discord.pairing'],
      ['token', 'familiar.connector.discord.token']
    ]) {
      const { matchedEntries, matchedSections } = useSettingsSearch(ref(term))
      expect(matchedEntries.value?.has(id)).toBe(true)
      expect(matchedSections.value?.has('squad')).toBe(true)
    }
  })

  it('finds the TypeSafe API key in routing (WS45-18 PR10)', () => {
    const { matchedEntries, matchedSections } = useSettingsSearch(ref('typesafe'))
    expect(matchedEntries.value).toEqual(new Set(['typesafe.apiKey']))
    expect(matchedSections.value).toEqual(new Set(['routing']))
  })

  it('finds App tray and login settings under general (WS53-7)', () => {
    for (const [term, key] of [
      ['close to tray', 'familiar.closeToTray'],
      ['start at login', 'familiar.startAtLogin']
    ]) {
      const { matchedEntries, matchedSections } = useSettingsSearch(ref(term))
      expect(matchedEntries.value?.has(key)).toBe(true)
      expect(matchedSections.value?.has('general')).toBe(true)
    }
  })

  it('finds About you (you.md) under squad and no longer lists retired squad.memory (WS60-8)', () => {
    const { matchedEntries, matchedSections } = useSettingsSearch(ref('you.md'))
    expect(matchedEntries.value?.has('squad.aboutYou')).toBe(true)
    expect(matchedSections.value?.has('squad')).toBe(true)
    expect(SEARCH_REGISTRY.some((e) => e.id === 'squad.memory')).toBe(false)
  })

  it('finds every field a Familiar row notes', () => {
    const ids = SEARCH_REGISTRY.map((e) => e.id)
    expect(FAMILIAR_PAGE_FIELDS.filter((id) => !ids.includes(id))).toEqual([])
  })
})
