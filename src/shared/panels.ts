import type { Component } from 'vue'

export type PanelSlot = 'left' | 'right' | 'bottom' | 'center'

export interface PanelDef {
  id: string
  title: string
  icon: string
  component: Component
  defaultSlot: PanelSlot
  singleton?: boolean
  closeable?: boolean
}
