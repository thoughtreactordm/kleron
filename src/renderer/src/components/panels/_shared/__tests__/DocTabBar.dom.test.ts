import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import DocTabBar from '@renderer/components/panels/_shared/DocTabBar.vue'
import { PANEL_TABS_UI } from '@renderer/components/panels/_shared/panelTabs'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// The doc strip (Wiki, Markdown) is a tablist of tabs only: the close glyph is
// a mouse target inside each tab, Delete closes the focused tab, and the strip's
// own buttons sit outside the tablist (axe: nested-interactive,
// aria-required-children).

describe('DocTabBar', () => {
  let wrapper: VueWrapper
  beforeEach(() => {
    stubWindowApi()
  })
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountBar(): Promise<VueWrapper> {
    ;({ wrapper } = mountInApp(DocTabBar, {
      props: {
        tabs: [
          { id: 'a', title: 'Alpha' },
          { id: 'b', title: 'Beta' }
        ],
        activeTabId: 'a',
        newLabel: 'New wiki doc'
      }
    }))
    await settle()
    return wrapper.findComponent(DocTabBar)
  }

  it('keeps every control out of the tabs and the tablist', async () => {
    await mountBar()
    const list = document.querySelector('[role="tablist"]')!
    const tabs = list.querySelectorAll('[role="tab"]')
    expect(tabs).toHaveLength(2)
    expect(
      list.querySelectorAll('button:not([role="tab"]), [tabindex]:not([role="tab"])')
    ).toHaveLength(0)
    expect(document.querySelector('button[aria-label="New wiki doc"]')).not.toBeNull()
  })

  it('closes the focused tab on Delete', async () => {
    const bar = await mountBar()
    const beta = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) =>
      t.textContent?.includes('Beta')
    )!
    beta.focus()
    press('Delete')
    expect(bar.emitted('close')).toEqual([['b']])
  })

  it('closes a tab from its close glyph', async () => {
    const bar = await mountBar()
    document.querySelector<HTMLElement>('[role="tab"] [title^="Close tab"]')!.click()
    expect(bar.emitted('close')).toEqual([['a']])
    expect(bar.emitted('select')).toBeUndefined()
  })

  it('scopes all ::before/::after utilities in PANEL_TABS_UI.trigger to active state', () => {
    const tokens = PANEL_TABS_UI.trigger.split(/\s+/)
    const unscopedPseudo = tokens.filter(
      (t) => /(?:^|:)(?:before|after):/.test(t) && !t.startsWith('data-[state=active]:')
    )
    expect(unscopedPseudo).toEqual([])
  })
})
