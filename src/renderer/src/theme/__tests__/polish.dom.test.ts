import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import UTabs from '@nuxt/ui/components/Tabs.vue'
import UCommandPalette from '@nuxt/ui/components/CommandPalette.vue'
import UDropdownMenu from '@nuxt/ui/components/DropdownMenu.vue'
import USelect from '@nuxt/ui/components/Select.vue'
import USelectMenu from '@nuxt/ui/components/SelectMenu.vue'
import { mountInApp, settle } from '@renderer/__tests__/mount'

const ITEMS = [
  { label: 'Default', value: 'default' },
  { label: 'Auto', value: 'auto' }
]

async function mountTabs(props: Record<string, unknown>): Promise<ReturnType<typeof mountInApp>> {
  const value = ref('default')
  const Wrapper = defineComponent({
    setup: () => () =>
      h(UTabs, {
        items: ITEMS,
        modelValue: value.value,
        'onUpdate:modelValue': (v: string | number) => {
          value.value = String(v)
        },
        ...props
      })
  })
  const mounted = mountInApp(Wrapper)
  await nextTick()
  // Trigger TabsIndicator's post-mount measurement in happy-dom (no native ResizeObserver tick).
  value.value = 'auto'
  await nextTick()
  await settle()
  return mounted
}

describe('polish roles on UTabs', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('attaches solid face and color classes to neutral pill indicators while preserving slide transitions', async () => {
    const { wrapper } = await mountTabs({
      content: false,
      variant: 'pill',
      color: 'neutral'
    })

    const indicator = wrapper.find('[data-slot="indicator"]')
    expect(indicator.exists()).toBe(true)
    const classes = indicator.classes()
    expect(classes).toContain('fx-raised')
    expect(classes).toContain('fx-tab-pill')
    expect(classes).toContain('fx-solid')
    expect(classes).toContain('fx-face')
    expect(classes).toContain('fx-c-neutral')
    expect(classes).toContain('bg-inverted')
    expect(classes).toContain('transition-[translate,width]')

    wrapper.unmount()
  })

  it('attaches primary solid face classes to default and explicit primary pill indicators', async () => {
    for (const props of [
      { content: false, variant: 'pill' as const },
      { content: false, variant: 'pill' as const, color: 'primary' as const }
    ]) {
      const { wrapper } = await mountTabs(props)

      const indicator = wrapper.find('[data-slot="indicator"]')
      expect(indicator.exists()).toBe(true)
      const classes = indicator.classes()
      expect(classes).toContain('fx-raised')
      expect(classes).toContain('fx-tab-pill')
      expect(classes).toContain('fx-solid')
      expect(classes).toContain('fx-face')
      expect(classes).toContain('fx-c-primary')
      expect(classes).toContain('bg-primary')
      expect(classes).toContain('transition-[translate,width]')

      wrapper.unmount()
    }
  })

  it('preserves content outline color class on pill tabs when color variant merges indicator class', async () => {
    const { wrapper } = await mountTabs({
      content: true,
      variant: 'pill',
      color: 'primary'
    })

    const content = wrapper.find('[data-slot="content"]')
    expect(content.exists()).toBe(true)
    expect(content.classes()).toContain('outline-primary/25')

    wrapper.unmount()
  })

  it('does not attach pill polish classes to link-variant indicators', async () => {
    const { wrapper } = await mountTabs({
      content: false,
      variant: 'link',
      color: 'neutral'
    })

    const indicator = wrapper.find('[data-slot="indicator"]')
    expect(indicator.exists()).toBe(true)
    const classes = indicator.classes()
    expect(classes).not.toContain('fx-tab-pill')
    expect(classes).not.toContain('fx-solid')
    expect(classes).not.toContain('fx-face')

    wrapper.unmount()
  })
})

describe('menu item highlight contrast', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('uses bg-accented/75 for highlighted items and bg-accented/50 for active items in UCommandPalette', async () => {
    const { wrapper } = mountInApp(UCommandPalette as Component, {
      props: {
        groups: [
          {
            id: 'dirs',
            items: [
              { label: 'Normal', active: false },
              { label: 'Active', active: true }
            ]
          }
        ]
      }
    })
    await nextTick()
    await settle()

    const items = wrapper.findAll('[data-slot="item"]')
    expect(items).toHaveLength(2)

    const normalClasses = items[0].classes()
    expect(normalClasses).toContain('data-highlighted:not-data-disabled:before:bg-accented/75')
    expect(normalClasses).not.toContain('data-highlighted:not-data-disabled:before:bg-elevated/50')

    const activeClasses = items[1].classes()
    expect(activeClasses).toContain('before:bg-accented/50')
    expect(activeClasses).not.toContain('before:bg-elevated')

    wrapper.unmount()
  })

  it('uses bg-accented/75 for highlighted UDropdownMenu items while preserving colored compoundVariants', async () => {
    const { wrapper } = mountInApp(UDropdownMenu, {
      props: {
        open: true,
        portal: false,
        items: [
          { label: 'Normal' },
          { label: 'Active', active: true },
          { label: 'Delete', color: 'error' }
        ]
      }
    })
    await nextTick()
    await settle()

    const items = wrapper.findAll('[data-slot="item"]')
    expect(items).toHaveLength(3)

    const normalClasses = items[0].classes()
    expect(normalClasses).toContain('data-highlighted:before:bg-accented/75')
    expect(normalClasses).toContain('data-[state=open]:before:bg-accented/75')
    expect(normalClasses).not.toContain('data-highlighted:before:bg-elevated/50')

    const activeClasses = items[1].classes()
    expect(activeClasses).toContain('before:bg-accented/50')
    expect(activeClasses).not.toContain('before:bg-elevated')

    const errorClasses = items[2].classes()
    expect(errorClasses).toContain('data-highlighted:before:bg-error/10')
    expect(errorClasses).not.toContain('data-highlighted:before:bg-accented/75')

    wrapper.unmount()
  })

  it('uses bg-accented/75 for highlighted items in USelect and USelectMenu', async () => {
    for (const Comp of [USelect, USelectMenu]) {
      const { wrapper } = mountInApp(Comp, {
        props: {
          open: true,
          portal: false,
          items: ['One', 'Two']
        }
      })
      await nextTick()
      await settle()

      const items = wrapper.findAll('[data-slot="item"]')
      expect(items.length).toBeGreaterThanOrEqual(2)
      const classes = items[0].classes()
      expect(classes).toContain('data-highlighted:not-data-disabled:before:bg-accented/75')
      expect(classes).not.toContain('data-highlighted:not-data-disabled:before:bg-elevated/50')

      wrapper.unmount()
    }
  })
})
