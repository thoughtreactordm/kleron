import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const MAIN_CSS = readFileSync(join(__dirname, '../../assets/main.css'), 'utf8')
const PANEL_HOST = readFileSync(join(__dirname, '../../components/layout/PanelHost.vue'), 'utf8')

describe('global focus ring', () => {
  it('defines a @layer base :focus-visible single inset 1px primary border', () => {
    const baseBlock = MAIN_CSS.match(
      /@layer base\s*\{[\s\S]*?:focus-visible\s*\{([^}]*)\}[\s\S]*?\}/
    )
    expect(baseBlock).not.toBeNull()
    expect(baseBlock![1]).toContain('outline: 1px solid var(--ui-primary);')
    expect(baseBlock![1]).toContain('outline-offset: -1px;')
  })

  it('retargets Nuxt UI outline-3 focus selectors to an inset 1px primary border without overriding outline-style', () => {
    const rule = MAIN_CSS.match(
      /:is\(([\s\S]*?\.focus-visible\\:outline-3:focus-visible[\s\S]*?)\)\s*\{([^}]*)\}/
    )
    expect(rule).not.toBeNull()
    const [, selectors, body] = rule!
    expect(selectors).toContain('.focus-visible\\:outline-3:focus-visible')
    expect(selectors).toContain('.has-focus-visible\\:outline-3:has(:focus-visible)')
    expect(body).toContain('outline-width: 1px;')
    expect(body).toContain('outline-color: var(--ui-primary);')
    expect(body).toContain('outline-offset: -1px;')
    expect(body).not.toContain('outline-style')
  })

  it('gives solid-fill controls a contrasting inverted inner focus ring', () => {
    const solidRule = MAIN_CSS.match(
      /:is\(\s*\.bg-primary,[\s\S]*?\):is\([\s\S]*?\.focus-visible\\:outline-3:focus-visible[\s\S]*?\)\s*\{([^}]*)\}/
    )
    expect(solidRule).not.toBeNull()
    expect(solidRule![1]).toContain('outline-color: var(--ui-text-inverted);')
    expect(solidRule![1]).toContain('outline-offset: -2px;')
  })

  it('draws treeitem focus inset with a 1px --ui-primary border and suppresses its ::before halo', () => {
    const rowRule = MAIN_CSS.match(/\[role='treeitem'\]:focus-visible\s*\{([^}]*)\}/)
    expect(rowRule).not.toBeNull()
    expect(rowRule![1]).toContain('outline: 1px solid var(--ui-primary);')
    expect(rowRule![1]).toContain('outline-offset: -1px;')

    const beforeRule = MAIN_CSS.match(/\[role='treeitem'\]:focus-visible::before\s*\{([^}]*)\}/)
    expect(beforeRule).not.toBeNull()
    expect(beforeRule![1]).toContain('outline: none;')
  })

  it('keeps @media (forced-colors: active) after the focus ring rules', () => {
    const outline3Index = MAIN_CSS.indexOf('.focus-visible\\:outline-3:focus-visible')
    const treeitemIndex = MAIN_CSS.indexOf("[role='treeitem']:focus-visible")
    const forcedColorsIndex = MAIN_CSS.indexOf('@media (forced-colors: active)')
    expect(outline3Index).toBeGreaterThan(-1)
    expect(treeitemIndex).toBeGreaterThan(-1)
    expect(forcedColorsIndex).toBeGreaterThan(outline3Index)
    expect(forcedColorsIndex).toBeGreaterThan(treeitemIndex)
  })

  it('does not re-introduce the panel-scoped white focus override in PanelHost.vue', () => {
    expect(PANEL_HOST).not.toContain('.panel-host :focus-visible')
    expect(PANEL_HOST).not.toContain(".panel-host [role='treeitem']:focus-visible")
  })
})
