export type WidgetType = 'thin' | 'rich'

export interface WidgetBadgeRule {
  when: string
  color: string
}

export interface WidgetBadgeConfig {
  bind: string
  hideWhenZero?: boolean
  color?: {
    default: string
    rules?: WidgetBadgeRule[]
  }
}

export interface WidgetTriggerConfig {
  label?: string | { bind: string }
  badge?: WidgetBadgeConfig
  tooltip?: { bind: string } | { static: string }
  pulse?: { bind: string }
}

export interface WidgetMenuItem {
  label?: string
  command?: string
  separator?: boolean
  confirm?: boolean
}

export interface WidgetManifest {
  id: string
  name: string
  author: string
  url?: string
  type: WidgetType
  icon: string
  entry?: string
  trigger: WidgetTriggerConfig
  action?: {
    type: 'bridge-command' | 'shell-open'
    command?: string
    url?: string
  }
  menu?: WidgetMenuItem[]
  permissions?: {
    network?: string[]
    'shell.openExternal'?: boolean
  }
  refresh?: {
    interval?: number
    onFocus?: boolean
  }
  flyout?: {
    width?: number
    height?: number
  }
}

// Payload for widget:createContextCard messages
export interface WidgetContextCardPayload {
  title: string
  summary: string
  content: string
  metadata?: Record<string, unknown>
}

// Bridge protocol: messages from plugin iframe → host
export type WidgetBridgeMessage =
  | { type: 'widget:setData'; widgetId: string; data: Record<string, unknown> }
  | { type: 'widget:requestAction'; widgetId: string; action: string; args?: unknown[] }
  | { type: 'widget:ready'; widgetId: string }
  | { type: 'widget:createContextCard'; widgetId: string; payload: WidgetContextCardPayload }

// Bridge protocol: messages from host → plugin iframe
export type WidgetHostMessage =
  | { type: 'host:refresh'; widgetId: string }
  | { type: 'host:command'; widgetId: string; command: string }
  | { type: 'host:config'; widgetId: string; config: Record<string, unknown> }

// Expression evaluator for manifest rules (no eval)
export function evaluateRule(data: Record<string, unknown>, when: string): boolean {
  const match = when.match(/^(\w+)\s*(>|<|>=|<=|==|!=)\s*(.+)$/)
  if (!match) return false
  const [, key, op, rawValue] = match
  const left = Number(data[key])
  const right = Number(rawValue.trim())
  if (isNaN(left) || isNaN(right)) return false
  switch (op) {
    case '>':
      return left > right
    case '<':
      return left < right
    case '>=':
      return left >= right
    case '<=':
      return left <= right
    case '==':
      return left === right
    case '!=':
      return left !== right
    default:
      return false
  }
}
