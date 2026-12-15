import type { ChatGroupColor } from '@shared/chatDb'

export interface ChatGroupIconOption {
  /** Nuxt UI / Iconify icon class name (e.g. `i-lucide-folder`). */
  name: string
  /** Human-readable label shown in tooltips and `aria-label`. */
  label: string
  /** Extra search terms matched by the icon picker filter. */
  keywords: readonly string[]
}

export interface ChatGroupEmojiOption {
  emoji: string
  label: string
  keywords: readonly string[]
}

export type ChatGroupSemanticColor =
  'primary' | 'success' | 'warning' | 'error' | 'secondary' | 'info'

export interface ChatGroupColorOption {
  value: ChatGroupColor
  label: string
  /** Nuxt UI semantic token backing this swatch across all themes. */
  semantic: ChatGroupSemanticColor
  /** Solid swatch fill class for the color picker. */
  swatchClass: string
  /** Icon/text accent class when applied to a group badge. */
  textClass: string
  /** Subtle badge background + foreground classes for group pills. */
  pillClass: string
  /** Left-to-right header accent gradient (20% -> 0%) for colored groups. */
  headerGradientClass: string
}

export const DEFAULT_CHAT_GROUP_ICON = 'i-lucide-folder'

/**
 * Curated Lucide icon grid for `ChatGroupIconPicker` (spec-agents-panel-3 §6.1, AP3).
 * Every icon is verified against the bundled `@iconify-json/lucide` set.
 */
export const CHAT_GROUP_ICONS: readonly ChatGroupIconOption[] = [
  { name: 'i-lucide-folder', label: 'Folder', keywords: ['group', 'directory', 'default'] },
  { name: 'i-lucide-folder-open', label: 'Open folder', keywords: ['group', 'active'] },
  { name: 'i-lucide-code-2', label: 'Code', keywords: ['dev', 'programming', 'engineering'] },
  { name: 'i-lucide-terminal', label: 'Terminal', keywords: ['cli', 'shell', 'ops'] },
  { name: 'i-lucide-bug', label: 'Bug', keywords: ['debug', 'fix', 'issue'] },
  { name: 'i-lucide-sparkles', label: 'Sparkles', keywords: ['ai', 'feature', 'magic'] },
  { name: 'i-lucide-rocket', label: 'Rocket', keywords: ['launch', 'ship', 'release'] },
  { name: 'i-lucide-wrench', label: 'Wrench', keywords: ['tools', 'maintenance', 'refactor'] },
  { name: 'i-lucide-layers', label: 'Layers', keywords: ['architecture', 'stack', 'ui'] },
  { name: 'i-lucide-git-branch', label: 'Git branch', keywords: ['git', 'pr', 'branch'] },
  { name: 'i-lucide-database', label: 'Database', keywords: ['sql', 'schema', 'data'] },
  { name: 'i-lucide-globe', label: 'Globe', keywords: ['web', 'network', 'api'] },
  { name: 'i-lucide-shield', label: 'Shield', keywords: ['security', 'auth', 'guard'] },
  { name: 'i-lucide-book-open', label: 'Book', keywords: ['docs', 'wiki', 'research'] },
  { name: 'i-lucide-file-text', label: 'Document', keywords: ['spec', 'notes', 'writing'] },
  { name: 'i-lucide-kanban', label: 'Kanban', keywords: ['board', 'tasks', 'sprint'] },
  { name: 'i-lucide-flask-conical', label: 'Lab', keywords: ['test', 'experiment', 'qa'] },
  { name: 'i-lucide-cpu', label: 'CPU', keywords: ['perf', 'system', 'compute'] },
  { name: 'i-lucide-bot', label: 'Bot', keywords: ['agent', 'automation', 'llm'] },
  { name: 'i-lucide-zap', label: 'Zap', keywords: ['fast', 'quick', 'power'] },
  { name: 'i-lucide-flame', label: 'Flame', keywords: ['hot', 'urgent', 'priority'] },
  { name: 'i-lucide-star', label: 'Star', keywords: ['favorite', 'important', 'featured'] },
  { name: 'i-lucide-heart', label: 'Heart', keywords: ['love', 'health', 'care'] },
  { name: 'i-lucide-bookmark', label: 'Bookmark', keywords: ['saved', 'later', 'pin'] },
  { name: 'i-lucide-flag', label: 'Flag', keywords: ['milestone', 'review', 'triage'] },
  { name: 'i-lucide-compass', label: 'Compass', keywords: ['explore', 'plan', 'roadmap'] },
  { name: 'i-lucide-palette', label: 'Palette', keywords: ['design', 'theme', 'style'] },
  { name: 'i-lucide-layout-grid', label: 'Grid', keywords: ['layout', 'panels', 'dashboard'] },
  { name: 'i-lucide-package', label: 'Package', keywords: ['build', 'deps', 'bundle'] },
  { name: 'i-lucide-search', label: 'Search', keywords: ['find', 'audit', 'investigate'] },
  { name: 'i-lucide-message-square', label: 'Chat', keywords: ['discussion', 'talk', 'thread'] },
  { name: 'i-lucide-lightbulb', label: 'Idea', keywords: ['brainstorm', 'concept', 'plan'] },
  { name: 'i-lucide-target', label: 'Target', keywords: ['goal', 'focus', 'okr'] },
  { name: 'i-lucide-clock', label: 'Clock', keywords: ['schedule', 'cron', 'history'] },
  { name: 'i-lucide-archive', label: 'Archive', keywords: ['old', 'done', 'storage'] },
  { name: 'i-lucide-inbox', label: 'Inbox', keywords: ['backlog', 'incoming', 'queue'] }
]

/**
 * Curated emoji grid for `ChatGroupIconPicker` (complemented by free-input).
 */
export const CHAT_GROUP_EMOJIS: readonly ChatGroupEmojiOption[] = [
  { emoji: '📁', label: 'Folder', keywords: ['group', 'files'] },
  { emoji: '🚀', label: 'Rocket', keywords: ['ship', 'launch', 'release'] },
  { emoji: '🐛', label: 'Bug', keywords: ['debug', 'fix'] },
  { emoji: '✨', label: 'Sparkles', keywords: ['feature', 'polish', 'ai'] },
  { emoji: '🔧', label: 'Wrench', keywords: ['tools', 'refactor'] },
  { emoji: '🧪', label: 'Test tube', keywords: ['test', 'experiment', 'qa'] },
  { emoji: '📚', label: 'Books', keywords: ['docs', 'research', 'wiki'] },
  { emoji: '🎯', label: 'Target', keywords: ['goal', 'focus'] },
  { emoji: '🔥', label: 'Fire', keywords: ['hot', 'urgent'] },
  { emoji: '⚡', label: 'Lightning', keywords: ['fast', 'perf'] },
  { emoji: '🤖', label: 'Robot', keywords: ['agent', 'bot'] },
  { emoji: '🧠', label: 'Brain', keywords: ['thinking', 'architecture', 'plan'] },
  { emoji: '🎨', label: 'Palette', keywords: ['design', 'ui', 'theme'] },
  { emoji: '📦', label: 'Package', keywords: ['build', 'release', 'bundle'] },
  { emoji: '🔒', label: 'Lock', keywords: ['security', 'auth'] },
  { emoji: '🌐', label: 'Globe', keywords: ['web', 'api', 'network'] },
  { emoji: '💬', label: 'Speech bubble', keywords: ['chat', 'discussion'] },
  { emoji: '📝', label: 'Memo', keywords: ['notes', 'spec', 'writing'] },
  { emoji: '🏗️', label: 'Construction', keywords: ['wip', 'infra', 'build'] },
  { emoji: '🧭', label: 'Compass', keywords: ['explore', 'roadmap'] },
  { emoji: '⭐', label: 'Star', keywords: ['favorite', 'important'] },
  { emoji: '🏷️', label: 'Label', keywords: ['tag', 'category'] },
  { emoji: '🛡️', label: 'Shield', keywords: ['guard', 'safety', 'hardening'] },
  { emoji: '💡', label: 'Light bulb', keywords: ['idea', 'brainstorm'] }
]

/**
 * Semantic accent color options for chat groups (`CHAT_GROUP_COLORS` in `@shared/chatDb`).
 * Mapped to Nuxt UI semantic tokens so every built-in theme stays contrast-safe.
 */
export const CHAT_GROUP_COLOR_OPTIONS: readonly ChatGroupColorOption[] = [
  {
    value: 'primary',
    label: 'Primary',
    semantic: 'primary',
    swatchClass: 'bg-primary',
    textClass: 'text-primary',
    pillClass: 'bg-primary/15 text-primary',
    headerGradientClass: 'bg-linear-to-r from-primary/20 to-transparent'
  },
  {
    value: 'emerald',
    label: 'Emerald',
    semantic: 'success',
    swatchClass: 'bg-success',
    textClass: 'text-success',
    pillClass: 'bg-success/15 text-success',
    headerGradientClass: 'bg-linear-to-r from-success/20 to-transparent'
  },
  {
    value: 'amber',
    label: 'Amber',
    semantic: 'warning',
    swatchClass: 'bg-warning',
    textClass: 'text-warning',
    pillClass: 'bg-warning/15 text-warning',
    headerGradientClass: 'bg-linear-to-r from-warning/20 to-transparent'
  },
  {
    value: 'rose',
    label: 'Rose',
    semantic: 'error',
    swatchClass: 'bg-error',
    textClass: 'text-error',
    pillClass: 'bg-error/15 text-error',
    headerGradientClass: 'bg-linear-to-r from-error/20 to-transparent'
  },
  {
    value: 'violet',
    label: 'Violet',
    semantic: 'secondary',
    swatchClass: 'bg-secondary',
    textClass: 'text-secondary',
    pillClass: 'bg-secondary/15 text-secondary',
    headerGradientClass: 'bg-linear-to-r from-secondary/20 to-transparent'
  },
  {
    value: 'sky',
    label: 'Sky',
    semantic: 'info',
    swatchClass: 'bg-info',
    textClass: 'text-info',
    pillClass: 'bg-info/15 text-info',
    headerGradientClass: 'bg-linear-to-r from-info/20 to-transparent'
  }
]

const COLOR_BY_VALUE = new Map<string, ChatGroupColorOption>(
  CHAT_GROUP_COLOR_OPTIONS.map((opt) => [opt.value, opt])
)

/** Resolve a stored `ChatGroup.color` string to its semantic styling, or `null` when unset/unknown. */
export function chatGroupColorMeta(color?: string | null): ChatGroupColorOption | null {
  if (!color) return null
  return COLOR_BY_VALUE.get(color) ?? null
}

/** Filter curated Lucide icons by label, icon name, or keywords. */
export function filterChatGroupIcons(query: string): readonly ChatGroupIconOption[] {
  const q = query.trim().toLowerCase()
  if (!q) return CHAT_GROUP_ICONS
  return CHAT_GROUP_ICONS.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.keywords.some((k) => k.includes(q))
  )
}

/**
 * Extract the first grapheme cluster from a free-input emoji string so multi-codepoint
 * emoji (ZWJ sequences, skin tones, variation selectors) stay intact while accidental
 * extra characters are trimmed.
 */
export function normalizeCustomEmoji(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next()
    if (!first.done && first.value?.segment) return first.value.segment
  }
  const [firstChar] = Array.from(trimmed)
  return firstChar ?? null
}
