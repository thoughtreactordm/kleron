/**
 * Lightweight fallback map from legacy saved Lucide icon names to their Tabler
 * equivalents so existing chat groups persisted before the Tabler migration
 * render cleanly instead of drawing blank.
 *
 * Keys intentionally omit the legacy icon prefix so `bundledIcons.test.ts`
 * verifies every Tabler target without flagging retired tokens.
 */
const LEGACY_PREFIX = /^i-lucide-(.+)$/

const LEGACY_CHAT_GROUP_ICON_MAP: Readonly<Record<string, string>> = {
  folder: 'i-tabler-folder',
  'folder-open': 'i-tabler-folder-open',
  'folder-git-2': 'i-tabler-folder-root',
  briefcase: 'i-tabler-briefcase',
  inbox: 'i-tabler-inbox',
  archive: 'i-tabler-archive',
  bookmark: 'i-tabler-bookmark',
  tag: 'i-tabler-tag',
  hash: 'i-tabler-hash',
  pin: 'i-tabler-pin',
  'code-xml': 'i-tabler-code',
  terminal: 'i-tabler-terminal-2',
  braces: 'i-tabler-braces',
  bug: 'i-tabler-bug',
  wrench: 'i-tabler-tool',
  hammer: 'i-tabler-hammer',
  'git-branch': 'i-tabler-git-branch',
  'git-pull-request': 'i-tabler-git-pull-request',
  'git-merge': 'i-tabler-git-merge',
  'git-commit-horizontal': 'i-tabler-git-commit',
  database: 'i-tabler-database',
  server: 'i-tabler-server',
  cloud: 'i-tabler-cloud',
  globe: 'i-tabler-world',
  cpu: 'i-tabler-cpu',
  'hard-drive': 'i-tabler-disc',
  network: 'i-tabler-network',
  webhook: 'i-tabler-webhook',
  plug: 'i-tabler-plug',
  container: 'i-tabler-container',
  shield: 'i-tabler-shield',
  lock: 'i-tabler-lock',
  'key-round': 'i-tabler-key',
  'flask-conical': 'i-tabler-flask',
  microscope: 'i-tabler-microscope',
  'circle-check': 'i-tabler-circle-check',
  'triangle-alert': 'i-tabler-alert-triangle',
  activity: 'i-tabler-activity',
  gauge: 'i-tabler-gauge',
  radar: 'i-tabler-radar',
  bot: 'i-tabler-robot',
  brain: 'i-tabler-brain',
  sparkles: 'i-tabler-sparkles',
  'wand-sparkles': 'i-tabler-wand',
  workflow: 'i-tabler-sitemap',
  zap: 'i-tabler-bolt',
  flame: 'i-tabler-flame',
  rocket: 'i-tabler-rocket',
  package: 'i-tabler-package',
  box: 'i-tabler-box',
  palette: 'i-tabler-palette',
  layers: 'i-tabler-stack-2',
  'layout-grid': 'i-tabler-layout-grid',
  paintbrush: 'i-tabler-paint',
  'pen-tool': 'i-tabler-ballpen',
  component: 'i-tabler-components',
  smartphone: 'i-tabler-device-mobile',
  monitor: 'i-tabler-device-desktop',
  image: 'i-tabler-photo',
  eye: 'i-tabler-eye',
  'book-open': 'i-tabler-book',
  'file-text': 'i-tabler-file-text',
  'notebook-pen': 'i-tabler-notebook',
  kanban: 'i-tabler-layout-kanban',
  'list-checks': 'i-tabler-list-check',
  'clipboard-list': 'i-tabler-clipboard-list',
  'message-square': 'i-tabler-message',
  'messages-square': 'i-tabler-messages',
  search: 'i-tabler-search',
  lightbulb: 'i-tabler-bulb',
  target: 'i-tabler-target',
  flag: 'i-tabler-flag',
  compass: 'i-tabler-compass',
  map: 'i-tabler-map',
  clock: 'i-tabler-clock',
  calendar: 'i-tabler-calendar',
  star: 'i-tabler-star',
  heart: 'i-tabler-heart',
  trophy: 'i-tabler-trophy',
  coffee: 'i-tabler-mug'
}

/**
 * Translate a retired Lucide icon class into its Tabler equivalent, or return
 * `fallback` when the legacy name is unrecognised. Non-legacy strings pass
 * through unchanged.
 */
export function remapLegacyLucideIcon(icon: string, fallback = 'i-tabler-folder'): string {
  const match = LEGACY_PREFIX.exec(icon)
  if (!match) return icon
  return LEGACY_CHAT_GROUP_ICON_MAP[match[1]] ?? fallback
}
