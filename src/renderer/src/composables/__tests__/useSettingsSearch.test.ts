import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { useSettingsSearch } from '../useSettingsSearch'

const settingsDirectory = resolve(__dirname, '../../components/settings')
const searchSource = readFileSync(resolve(__dirname, '../useSettingsSearch.ts'), 'utf8')

describe('settings search registry', () => {
  it('contains every literal setting ID used by filtered settings pages', () => {
    const renderedIds = new Set<string>()

    for (const file of readdirSync(settingsDirectory).filter((name) => name.endsWith('.vue'))) {
      const source = readFileSync(resolve(settingsDirectory, file), 'utf8')
      for (const match of source.matchAll(/vis\(['"]([^'"]+)['"]\)/g)) {
        renderedIds.add(match[1])
      }
    }

    const registeredIds = new Set(
      Array.from(searchSource.matchAll(/\bid:\s*['"]([^'"]+)['"]/g), (match) => match[1])
    )

    expect([...renderedIds].filter((id) => !registeredIds.has(id)).sort()).toEqual([])
  })

  it('matches dot-notation setting IDs', () => {
    const query = ref('chat.freshMode')
    const { matchedEntries } = useSettingsSearch(query)

    expect(matchedEntries.value).toEqual(new Set(['chat.freshMode']))
  })

  it('renders panel-default matches in the layout section', () => {
    const query = ref('panels.defaultVisible.editor')
    const { matchedSections } = useSettingsSearch(query)

    expect(matchedSections.value).toEqual(new Set(['layout']))
  })
})
