import type { ChatGroupColor } from '@shared/chatDb'

export interface ChatGroupIconOption {
  /** Nuxt UI / Iconify icon class name (e.g. `i-tabler-folder`). */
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
  /** High-contrast color-derived label text for tinted group headers. */
  headerLabelClass: string
  /** Subtle color-derived metadata text (chevron / count) for tinted group headers. */
  headerMetaClass: string
}

export const DEFAULT_CHAT_GROUP_ICON = 'i-tabler-folder'

/**
 * Curated 80-icon Tabler grid for `ChatGroupIconPicker` (spec-agents-panel-3 §6.1, AP3).
 * Every icon is verified against the bundled `@iconify-json/tabler` set.
 */
export const CHAT_GROUP_ICONS: readonly ChatGroupIconOption[] = [
  // Organization & workspace
  { name: 'i-tabler-folder', label: 'Folder', keywords: ['group', 'directory', 'default'] },
  { name: 'i-tabler-folder-open', label: 'Open folder', keywords: ['group', 'active'] },
  {
    name: 'i-tabler-folder-root',
    label: 'Git folder',
    keywords: ['repo', 'project', 'git']
  },
  { name: 'i-tabler-briefcase', label: 'Work', keywords: ['job', 'project', 'business'] },
  { name: 'i-tabler-inbox', label: 'Inbox', keywords: ['backlog', 'incoming', 'queue'] },
  { name: 'i-tabler-archive', label: 'Archive', keywords: ['old', 'done', 'storage'] },
  { name: 'i-tabler-bookmark', label: 'Bookmark', keywords: ['saved', 'later', 'pin'] },
  { name: 'i-tabler-tag', label: 'Tag', keywords: ['label', 'category', 'topic'] },
  { name: 'i-tabler-hash', label: 'Channel', keywords: ['topic', 'tag', 'number'] },
  { name: 'i-tabler-pin', label: 'Pin', keywords: ['sticky', 'important', 'top'] },

  // Engineering & code
  { name: 'i-tabler-code', label: 'Code', keywords: ['dev', 'programming', 'engineering'] },
  { name: 'i-tabler-terminal-2', label: 'Terminal', keywords: ['cli', 'shell', 'ops'] },
  { name: 'i-tabler-braces', label: 'JSON / Code', keywords: ['syntax', 'schema', 'dev'] },
  { name: 'i-tabler-bug', label: 'Bug', keywords: ['debug', 'fix', 'issue'] },
  { name: 'i-tabler-tool', label: 'Wrench', keywords: ['tools', 'maintenance', 'refactor'] },
  { name: 'i-tabler-hammer', label: 'Build', keywords: ['compile', 'construct', 'craft'] },
  { name: 'i-tabler-git-branch', label: 'Git branch', keywords: ['git', 'pr', 'branch'] },
  { name: 'i-tabler-git-pull-request', label: 'Pull request', keywords: ['pr', 'review', 'merge'] },
  { name: 'i-tabler-git-merge', label: 'Merge', keywords: ['git', 'ship', 'integrate'] },
  { name: 'i-tabler-git-commit', label: 'Commit', keywords: ['git', 'change', 'log'] },

  // Systems, infra & data
  { name: 'i-tabler-database', label: 'Database', keywords: ['sql', 'schema', 'data'] },
  { name: 'i-tabler-server', label: 'Server', keywords: ['backend', 'infra', 'host'] },
  { name: 'i-tabler-cloud', label: 'Cloud', keywords: ['deploy', 'aws', 'sync'] },
  { name: 'i-tabler-world', label: 'Globe', keywords: ['web', 'network', 'api'] },
  { name: 'i-tabler-cpu', label: 'CPU', keywords: ['perf', 'system', 'compute'] },
  { name: 'i-tabler-disc', label: 'Storage', keywords: ['disk', 'cache', 'local'] },
  { name: 'i-tabler-network', label: 'Network', keywords: ['graph', 'mesh', 'api'] },
  { name: 'i-tabler-webhook', label: 'Webhook', keywords: ['event', 'hook', 'integration'] },
  { name: 'i-tabler-plug', label: 'Plugin', keywords: ['mcp', 'extension', 'connect'] },
  {
    name: 'i-tabler-container',
    label: 'Container',
    keywords: ['docker', 'sandbox', 'deploy']
  },

  // Security & quality
  { name: 'i-tabler-shield', label: 'Shield', keywords: ['security', 'auth', 'guard'] },
  { name: 'i-tabler-lock', label: 'Lock', keywords: ['private', 'auth', 'secret'] },
  { name: 'i-tabler-key', label: 'Key', keywords: ['token', 'credentials', 'auth'] },
  { name: 'i-tabler-flask', label: 'Lab', keywords: ['test', 'experiment', 'qa'] },
  { name: 'i-tabler-microscope', label: 'Inspect', keywords: ['audit', 'analyze', 'qa'] },
  { name: 'i-tabler-circle-check', label: 'Verified', keywords: ['done', 'pass', 'qa'] },
  {
    name: 'i-tabler-alert-triangle',
    label: 'Warning',
    keywords: ['alert', 'incident', 'triage']
  },
  { name: 'i-tabler-activity', label: 'Activity', keywords: ['metrics', 'health', 'monitor'] },
  { name: 'i-tabler-gauge', label: 'Performance', keywords: ['speed', 'benchmark', 'perf'] },
  { name: 'i-tabler-radar', label: 'Monitor', keywords: ['scan', 'watch', 'telemetry'] },

  // AI, agents & automation
  { name: 'i-tabler-robot', label: 'Bot', keywords: ['agent', 'automation', 'llm'] },
  { name: 'i-tabler-brain', label: 'Brain', keywords: ['ai', 'reasoning', 'think'] },
  { name: 'i-tabler-sparkles', label: 'Sparkles', keywords: ['ai', 'feature', 'magic'] },
  { name: 'i-tabler-wand', label: 'Magic', keywords: ['generate', 'assist', 'polish'] },
  {
    name: 'i-tabler-sitemap',
    label: 'Workflow',
    keywords: ['pipeline', 'automation', 'flow']
  },
  { name: 'i-tabler-bolt', label: 'Zap', keywords: ['fast', 'quick', 'power'] },
  { name: 'i-tabler-flame', label: 'Flame', keywords: ['hot', 'urgent', 'priority'] },
  { name: 'i-tabler-rocket', label: 'Rocket', keywords: ['launch', 'ship', 'release'] },
  { name: 'i-tabler-package', label: 'Package', keywords: ['build', 'deps', 'bundle'] },
  { name: 'i-tabler-box', label: 'Box', keywords: ['module', 'component', 'artifact'] },

  // Design, UI & media
  { name: 'i-tabler-palette', label: 'Palette', keywords: ['design', 'theme', 'style'] },
  { name: 'i-tabler-stack-2', label: 'Layers', keywords: ['architecture', 'stack', 'ui'] },
  {
    name: 'i-tabler-layout-grid',
    label: 'Grid',
    keywords: ['layout', 'panels', 'dashboard']
  },
  { name: 'i-tabler-paint', label: 'Brush', keywords: ['art', 'css', 'visual'] },
  { name: 'i-tabler-ballpen', label: 'Vector', keywords: ['design', 'svg', 'draw'] },
  { name: 'i-tabler-components', label: 'Component', keywords: ['ui', 'vue', 'widget'] },
  {
    name: 'i-tabler-device-mobile',
    label: 'Mobile',
    keywords: ['app', 'responsive', 'device']
  },
  {
    name: 'i-tabler-device-desktop',
    label: 'Desktop',
    keywords: ['screen', 'electron', 'app']
  },
  { name: 'i-tabler-photo', label: 'Image', keywords: ['media', 'asset', 'photo'] },
  { name: 'i-tabler-eye', label: 'Preview', keywords: ['view', 'review', 'visual'] },

  // Docs, planning & communication
  { name: 'i-tabler-book', label: 'Book', keywords: ['docs', 'wiki', 'research'] },
  { name: 'i-tabler-file-text', label: 'Document', keywords: ['spec', 'notes', 'writing'] },
  { name: 'i-tabler-notebook', label: 'Notes', keywords: ['journal', 'scratch', 'draft'] },
  {
    name: 'i-tabler-layout-kanban',
    label: 'Kanban',
    keywords: ['board', 'tasks', 'sprint']
  },
  { name: 'i-tabler-list-check', label: 'Checklist', keywords: ['todo', 'tasks', 'qa'] },
  {
    name: 'i-tabler-clipboard-list',
    label: 'Plan',
    keywords: ['spec', 'requirements', 'tasks']
  },
  { name: 'i-tabler-message', label: 'Chat', keywords: ['discussion', 'talk', 'thread'] },
  { name: 'i-tabler-messages', label: 'Threads', keywords: ['chat', 'forum', 'group'] },
  { name: 'i-tabler-search', label: 'Search', keywords: ['find', 'audit', 'investigate'] },
  { name: 'i-tabler-bulb', label: 'Idea', keywords: ['brainstorm', 'concept', 'plan'] },

  // Goals, time & favorites
  { name: 'i-tabler-target', label: 'Target', keywords: ['goal', 'focus', 'okr'] },
  { name: 'i-tabler-flag', label: 'Flag', keywords: ['milestone', 'review', 'triage'] },
  { name: 'i-tabler-compass', label: 'Compass', keywords: ['explore', 'plan', 'roadmap'] },
  { name: 'i-tabler-map', label: 'Roadmap', keywords: ['strategy', 'architecture', 'plan'] },
  { name: 'i-tabler-clock', label: 'Clock', keywords: ['schedule', 'cron', 'history'] },
  { name: 'i-tabler-calendar', label: 'Calendar', keywords: ['sprint', 'release', 'date'] },
  { name: 'i-tabler-star', label: 'Star', keywords: ['favorite', 'important', 'featured'] },
  { name: 'i-tabler-heart', label: 'Heart', keywords: ['love', 'health', 'care'] },
  { name: 'i-tabler-trophy', label: 'Trophy', keywords: ['win', 'milestone', 'ship'] },
  { name: 'i-tabler-mug', label: 'Coffee', keywords: ['break', 'casual', 'scratch'] }
]

/**
 * Curated 200-emoji set for `ChatGroupIconPicker` (searchable + complemented by free-input).
 */
export const CHAT_GROUP_EMOJIS: readonly ChatGroupEmojiOption[] = [
  // Work, dev & shipping (30)
  { emoji: '📁', label: 'Folder', keywords: ['group', 'files', 'directory'] },
  { emoji: '📂', label: 'Open folder', keywords: ['files', 'active'] },
  { emoji: '🚀', label: 'Rocket', keywords: ['ship', 'launch', 'release'] },
  { emoji: '🐛', label: 'Bug', keywords: ['debug', 'fix', 'issue'] },
  { emoji: '✨', label: 'Sparkles', keywords: ['feature', 'polish', 'ai'] },
  { emoji: '🔧', label: 'Wrench', keywords: ['tools', 'refactor', 'fix'] },
  { emoji: '🛠️', label: 'Tools', keywords: ['build', 'maintenance', 'dev'] },
  { emoji: '⚙️', label: 'Gear', keywords: ['settings', 'config', 'system'] },
  { emoji: '🧪', label: 'Test tube', keywords: ['test', 'experiment', 'qa'] },
  { emoji: '🔬', label: 'Microscope', keywords: ['inspect', 'research', 'audit'] },
  { emoji: '💻', label: 'Laptop', keywords: ['code', 'dev', 'work'] },
  { emoji: '🖥️', label: 'Desktop', keywords: ['monitor', 'electron', 'app'] },
  { emoji: '⌨️', label: 'Keyboard', keywords: ['type', 'code', 'shortcuts'] },
  { emoji: '🖱️', label: 'Mouse', keywords: ['click', 'ui', 'pointer'] },
  { emoji: '📱', label: 'Phone', keywords: ['mobile', 'app', 'responsive'] },
  { emoji: '🤖', label: 'Robot', keywords: ['agent', 'bot', 'ai'] },
  { emoji: '🧠', label: 'Brain', keywords: ['thinking', 'architecture', 'ai'] },
  { emoji: '⚡', label: 'Lightning', keywords: ['fast', 'perf', 'power'] },
  { emoji: '🔥', label: 'Fire', keywords: ['hot', 'urgent', 'priority'] },
  { emoji: '📦', label: 'Package', keywords: ['build', 'release', 'bundle'] },
  { emoji: '🧩', label: 'Puzzle', keywords: ['plugin', 'module', 'component'] },
  { emoji: '🔌', label: 'Plug', keywords: ['mcp', 'api', 'connect'] },
  { emoji: '🛰️', label: 'Satellite', keywords: ['network', 'sync', 'remote'] },
  { emoji: '🌐', label: 'Globe', keywords: ['web', 'api', 'network'] },
  { emoji: '☁️', label: 'Cloud', keywords: ['deploy', 'infra', 'sync'] },
  { emoji: '🗄️', label: 'File cabinet', keywords: ['database', 'storage', 'archive'] },
  { emoji: '💾', label: 'Floppy disk', keywords: ['save', 'persist', 'storage'] },
  { emoji: '🧱', label: 'Brick', keywords: ['foundation', 'infra', 'build'] },
  { emoji: '🏗️', label: 'Construction', keywords: ['wip', 'infra', 'build'] },
  { emoji: '🚧', label: 'Barrier', keywords: ['wip', 'blocked', 'caution'] },

  // Docs, planning & productivity (30)
  { emoji: '📚', label: 'Books', keywords: ['docs', 'research', 'wiki'] },
  { emoji: '📖', label: 'Open book', keywords: ['read', 'guide', 'spec'] },
  { emoji: '📝', label: 'Memo', keywords: ['notes', 'spec', 'writing'] },
  { emoji: '📄', label: 'Page', keywords: ['doc', 'file', 'text'] },
  { emoji: '📋', label: 'Clipboard', keywords: ['tasks', 'checklist', 'plan'] },
  { emoji: '📌', label: 'Pushpin', keywords: ['pin', 'important', 'sticky'] },
  { emoji: '📍', label: 'Round pin', keywords: ['location', 'focus', 'mark'] },
  { emoji: '📎', label: 'Paperclip', keywords: ['attach', 'context', 'file'] },
  { emoji: '🗂️', label: 'Card index', keywords: ['organize', 'tabs', 'catalog'] },
  { emoji: '🗃️', label: 'Card box', keywords: ['archive', 'backlog', 'store'] },
  { emoji: '📊', label: 'Bar chart', keywords: ['metrics', 'analytics', 'stats'] },
  { emoji: '📈', label: 'Chart up', keywords: ['growth', 'perf', 'progress'] },
  { emoji: '📉', label: 'Chart down', keywords: ['cost', 'latency', 'drop'] },
  { emoji: '🗓️', label: 'Calendar', keywords: ['schedule', 'sprint', 'date'] },
  { emoji: '⏰', label: 'Alarm clock', keywords: ['timer', 'cron', 'reminder'] },
  { emoji: '⏱️', label: 'Stopwatch', keywords: ['benchmark', 'speed', 'time'] },
  { emoji: '⏳', label: 'Hourglass', keywords: ['waiting', 'pending', 'time'] },
  { emoji: '🧭', label: 'Compass', keywords: ['explore', 'roadmap', 'plan'] },
  { emoji: '🗺️', label: 'Map', keywords: ['architecture', 'roadmap', 'overview'] },
  { emoji: '🎯', label: 'Target', keywords: ['goal', 'focus', 'okr'] },
  { emoji: '💡', label: 'Light bulb', keywords: ['idea', 'brainstorm', 'tip'] },
  { emoji: '🔍', label: 'Magnifying glass', keywords: ['search', 'audit', 'find'] },
  { emoji: '🔎', label: 'Search right', keywords: ['inspect', 'review', 'debug'] },
  { emoji: '🏷️', label: 'Label', keywords: ['tag', 'category', 'meta'] },
  { emoji: '🔖', label: 'Bookmark', keywords: ['save', 'reference', 'later'] },
  { emoji: '✏️', label: 'Pencil', keywords: ['edit', 'write', 'draft'] },
  { emoji: '✒️', label: 'Nib', keywords: ['copy', 'writing', 'prose'] },
  { emoji: '📏', label: 'Ruler', keywords: ['layout', 'spacing', 'measure'] },
  { emoji: '📐', label: 'Triangle ruler', keywords: ['design', 'grid', 'align'] },
  { emoji: '🧮', label: 'Abacus', keywords: ['math', 'pricing', 'tokens'] },

  // Security, status & flags (25)
  { emoji: '🔒', label: 'Lock', keywords: ['security', 'auth', 'private'] },
  { emoji: '🔓', label: 'Unlock', keywords: ['open', 'access', 'auth'] },
  { emoji: '🔑', label: 'Key', keywords: ['token', 'secret', 'auth'] },
  { emoji: '🛡️', label: 'Shield', keywords: ['guard', 'safety', 'hardening'] },
  { emoji: '✅', label: 'Check mark', keywords: ['done', 'pass', 'verified'] },
  { emoji: '☑️', label: 'Check box', keywords: ['task', 'complete', 'done'] },
  { emoji: '❌', label: 'Cross mark', keywords: ['error', 'fail', 'blocked'] },
  { emoji: '⚠️', label: 'Warning', keywords: ['alert', 'caution', 'risk'] },
  { emoji: '🚨', label: 'Siren', keywords: ['incident', 'urgent', 'critical'] },
  { emoji: '🛑', label: 'Stop sign', keywords: ['blocker', 'halt', 'stop'] },
  { emoji: '❓', label: 'Question', keywords: ['help', 'ask', 'triage'] },
  { emoji: '❗', label: 'Exclamation', keywords: ['important', 'alert', 'notice'] },
  { emoji: '💬', label: 'Speech bubble', keywords: ['chat', 'discussion', 'talk'] },
  { emoji: '💭', label: 'Thought bubble', keywords: ['idea', 'thinking', 'draft'] },
  { emoji: '📢', label: 'Loudspeaker', keywords: ['announce', 'release', 'news'] },
  { emoji: '📣', label: 'Megaphone', keywords: ['broadcast', 'marketing', 'launch'] },
  { emoji: '🔔', label: 'Bell', keywords: ['notify', 'alert', 'ping'] },
  { emoji: '🔕', label: 'Muted bell', keywords: ['quiet', 'silent', 'dnd'] },
  { emoji: '🚩', label: 'Red flag', keywords: ['flag', 'milestone', 'issue'] },
  { emoji: '🏁', label: 'Checkered flag', keywords: ['finish', 'ship', 'complete'] },
  { emoji: '🏴', label: 'Black flag', keywords: ['ops', 'dark', 'flag'] },
  { emoji: '🏳️', label: 'White flag', keywords: ['clean', 'reset', 'flag'] },
  { emoji: '🟢', label: 'Green circle', keywords: ['online', 'ok', 'live'] },
  { emoji: '🟡', label: 'Yellow circle', keywords: ['pending', 'warn', 'idle'] },
  { emoji: '🔴', label: 'Red circle', keywords: ['error', 'live', 'urgent'] },

  // Design, art & media (25)
  { emoji: '🎨', label: 'Palette', keywords: ['design', 'ui', 'theme'] },
  { emoji: '🖌️', label: 'Paintbrush', keywords: ['style', 'css', 'visual'] },
  { emoji: '🖍️', label: 'Crayon', keywords: ['sketch', 'color', 'draw'] },
  { emoji: '🖼️', label: 'Framed picture', keywords: ['image', 'gallery', 'ui'] },
  { emoji: '📷', label: 'Camera', keywords: ['screenshot', 'photo', 'capture'] },
  { emoji: '🎬', label: 'Clapper board', keywords: ['video', 'demo', 'animation'] },
  { emoji: '🎵', label: 'Musical note', keywords: ['audio', 'sound', 'music'] },
  { emoji: '🎧', label: 'Headphones', keywords: ['focus', 'audio', 'voice'] },
  { emoji: '🎙️', label: 'Studio mic', keywords: ['voice', 'dictation', 'podcast'] },
  { emoji: '📺', label: 'TV', keywords: ['preview', 'display', 'screen'] },
  { emoji: '💎', label: 'Gem', keywords: ['polish', 'quality', 'premium'] },
  { emoji: '👑', label: 'Crown', keywords: ['main', 'core', 'top'] },
  { emoji: '🏆', label: 'Trophy', keywords: ['win', 'goal', 'milestone'] },
  { emoji: '🥇', label: 'First place', keywords: ['p0', 'top', 'priority'] },
  { emoji: '🎖️', label: 'Medal', keywords: ['award', 'achievement', 'badge'] },
  { emoji: '⭐', label: 'Star', keywords: ['favorite', 'important', 'featured'] },
  { emoji: '🌟', label: 'Glowing star', keywords: ['highlight', 'new', 'shine'] },
  { emoji: '💫', label: 'Dizzy star', keywords: ['magic', 'motion', 'spark'] },
  { emoji: '💥', label: 'Collision', keywords: ['crash', 'impact', 'boom'] },
  { emoji: '🎉', label: 'Party popper', keywords: ['celebrate', 'launch', 'ship'] },
  { emoji: '🎊', label: 'Confetti', keywords: ['celebrate', 'release', 'win'] },
  { emoji: '🎁', label: 'Gift', keywords: ['feature', 'bonus', 'package'] },
  { emoji: '🪄', label: 'Magic wand', keywords: ['ai', 'auto', 'polish'] },
  { emoji: '🔮', label: 'Crystal ball', keywords: ['predict', 'future', 'roadmap'] },
  { emoji: '🧲', label: 'Magnet', keywords: ['dock', 'snap', 'attract'] },

  // Nature, space & animals (30)
  { emoji: '🌱', label: 'Seedling', keywords: ['new', 'start', 'grow'] },
  { emoji: '🌿', label: 'Herb', keywords: ['green', 'fresh', 'clean'] },
  { emoji: '🌲', label: 'Evergreen', keywords: ['tree', 'core', 'stable'] },
  { emoji: '🌳', label: 'Tree', keywords: ['worktree', 'branch', 'root'] },
  { emoji: '🌵', label: 'Cactus', keywords: ['desert', 'minimal', 'tough'] },
  { emoji: '🌸', label: 'Cherry blossom', keywords: ['spring', 'pink', 'pretty'] },
  { emoji: '🌻', label: 'Sunflower', keywords: ['bright', 'warm', 'yellow'] },
  { emoji: '🍄', label: 'Mushroom', keywords: ['fun', 'grow', 'nature'] },
  { emoji: '☀️', label: 'Sun', keywords: ['light', 'day', 'bright'] },
  { emoji: '🌙', label: 'Crescent moon', keywords: ['dark', 'night', 'theme'] },
  { emoji: '🌈', label: 'Rainbow', keywords: ['colors', 'theme', 'prism'] },
  { emoji: '🌊', label: 'Wave', keywords: ['flow', 'stream', 'ocean'] },
  { emoji: '❄️', label: 'Snowflake', keywords: ['freeze', 'cold', 'winter'] },
  { emoji: '🌋', label: 'Volcano', keywords: ['hot', 'eruption', 'power'] },
  { emoji: '🪐', label: 'Ringed planet', keywords: ['space', 'orbit', 'hub'] },
  { emoji: '☄️', label: 'Comet', keywords: ['fast', 'space', 'streak'] },
  { emoji: '🌌', label: 'Milky way', keywords: ['space', 'galaxy', 'cosmic'] },
  { emoji: '🦊', label: 'Fox', keywords: ['clever', 'fast', 'animal'] },
  { emoji: '🦉', label: 'Owl', keywords: ['wise', 'night', 'watch'] },
  { emoji: '🐝', label: 'Bee', keywords: ['busy', 'swarm', 'worker'] },
  { emoji: '🐙', label: 'Octopus', keywords: ['git', 'multi', 'parallel'] },
  { emoji: '🦋', label: 'Butterfly', keywords: ['transform', 'refactor', 'ui'] },
  { emoji: '🐢', label: 'Turtle', keywords: ['slow', 'steady', 'safe'] },
  { emoji: '🦅', label: 'Eagle', keywords: ['vision', 'focus', 'high'] },
  { emoji: '🐉', label: 'Dragon', keywords: ['power', 'boss', 'epic'] },
  { emoji: '🦄', label: 'Unicorn', keywords: ['magic', 'rare', 'special'] },
  { emoji: '🐱', label: 'Cat', keywords: ['pet', 'familiar', 'cute'] },
  { emoji: '🐶', label: 'Dog', keywords: ['loyal', 'helper', 'pet'] },
  { emoji: '🐸', label: 'Frog', keywords: ['leap', 'fun', 'green'] },
  { emoji: '🦈', label: 'Shark', keywords: ['fast', 'sharp', 'ocean'] },

  // Food, drink & lifestyle (20)
  { emoji: '☕', label: 'Coffee', keywords: ['morning', 'energy', 'break'] },
  { emoji: '🍵', label: 'Tea', keywords: ['calm', 'focus', 'zen'] },
  { emoji: '🧋', label: 'Bubble tea', keywords: ['drink', 'treat', 'fun'] },
  { emoji: '🍕', label: 'Pizza', keywords: ['lunch', 'slice', 'party'] },
  { emoji: '🍔', label: 'Burger', keywords: ['food', 'stack', 'menu'] },
  { emoji: '🌮', label: 'Taco', keywords: ['food', 'fun', 'tuesday'] },
  { emoji: '🍜', label: 'Ramen', keywords: ['noodles', 'warm', 'late'] },
  { emoji: '🍩', label: 'Donut', keywords: ['sweet', 'ring', 'snack'] },
  { emoji: '🍪', label: 'Cookie', keywords: ['auth', 'session', 'snack'] },
  { emoji: '🍎', label: 'Apple', keywords: ['mac', 'fresh', 'fruit'] },
  { emoji: '🍋', label: 'Lemon', keywords: ['fresh', 'yellow', 'citrus'] },
  { emoji: '🥑', label: 'Avocado', keywords: ['green', 'fresh', 'food'] },
  { emoji: '🌶️', label: 'Hot pepper', keywords: ['spicy', 'hot', 'intense'] },
  { emoji: '🍿', label: 'Popcorn', keywords: ['watch', 'demo', 'fun'] },
  { emoji: '🎮', label: 'Gamepad', keywords: ['game', 'play', 'fun'] },
  { emoji: '🎲', label: 'Dice', keywords: ['random', 'experiment', 'game'] },
  { emoji: '♟️', label: 'Chess pawn', keywords: ['strategy', 'plan', 'move'] },
  { emoji: '🎸', label: 'Guitar', keywords: ['rock', 'music', 'jam'] },
  { emoji: '✈️', label: 'Airplane', keywords: ['travel', 'flight', 'deploy'] },
  { emoji: '⚓', label: 'Anchor', keywords: ['stable', 'dock', 'pin'] },

  // Faces, hands & hearts (20)
  { emoji: '😀', label: 'Grinning', keywords: ['happy', 'smile', 'good'] },
  { emoji: '😎', label: 'Sunglasses', keywords: ['cool', 'smooth', 'chill'] },
  { emoji: '🤓', label: 'Nerd', keywords: ['dev', 'study', 'geek'] },
  { emoji: '🧐', label: 'Monocle', keywords: ['inspect', 'review', 'curious'] },
  { emoji: '🤔', label: 'Thinking', keywords: ['hmm', 'question', 'plan'] },
  { emoji: '🤯', label: 'Mind blown', keywords: ['wow', 'complex', 'idea'] },
  { emoji: '🥳', label: 'Partying', keywords: ['celebrate', 'ship', 'done'] },
  { emoji: '😴', label: 'Sleeping', keywords: ['idle', 'backlog', 'later'] },
  { emoji: '👻', label: 'Ghost', keywords: ['spooky', 'hidden', 'phantom'] },
  { emoji: '👾', label: 'Alien monster', keywords: ['retro', 'game', 'bot'] },
  { emoji: '👍', label: 'Thumbs up', keywords: ['approve', 'ok', 'good'] },
  { emoji: '👏', label: 'Clapping', keywords: ['bravo', 'win', 'done'] },
  { emoji: '🙌', label: 'Raising hands', keywords: ['hooray', 'ship', 'win'] },
  { emoji: '🤝', label: 'Handshake', keywords: ['collab', 'agree', 'deal'] },
  { emoji: '💪', label: 'Flexed bicep', keywords: ['strong', 'hardening', 'power'] },
  { emoji: '👀', label: 'Eyes', keywords: ['review', 'watch', 'looking'] },
  { emoji: '❤️', label: 'Red heart', keywords: ['love', 'favorite', 'care'] },
  { emoji: '💜', label: 'Purple heart', keywords: ['love', 'violet', 'care'] },
  { emoji: '💙', label: 'Blue heart', keywords: ['love', 'sky', 'care'] },
  { emoji: '💚', label: 'Green heart', keywords: ['love', 'health', 'care'] },

  // Symbols & color shapes (20)
  { emoji: '🔵', label: 'Blue circle', keywords: ['info', 'dot', 'color'] },
  { emoji: '🟣', label: 'Purple circle', keywords: ['violet', 'dot', 'color'] },
  { emoji: '🟠', label: 'Orange circle', keywords: ['amber', 'dot', 'color'] },
  { emoji: '⚪', label: 'White circle', keywords: ['neutral', 'dot', 'light'] },
  { emoji: '⚫', label: 'Black circle', keywords: ['dark', 'dot', 'closed'] },
  { emoji: '🔷', label: 'Blue diamond', keywords: ['shape', 'gem', 'marker'] },
  { emoji: '🔶', label: 'Orange diamond', keywords: ['shape', 'amber', 'marker'] },
  { emoji: '🔺', label: 'Red triangle', keywords: ['up', 'alert', 'shape'] },
  { emoji: '♻️', label: 'Recycle', keywords: ['refactor', 'cleanup', 'loop'] },
  { emoji: '🔄', label: 'Sync arrows', keywords: ['refresh', 'sync', 'loop'] },
  { emoji: '🔀', label: 'Shuffle', keywords: ['route', 'branch', 'mix'] },
  { emoji: '⏩', label: 'Fast forward', keywords: ['next', 'speed', 'skip'] },
  { emoji: '♾️', label: 'Infinity', keywords: ['loop', 'continuous', 'forever'] },
  { emoji: '⚛️', label: 'Atom', keywords: ['science', 'react', 'core'] },
  { emoji: '🧬', label: 'DNA', keywords: ['core', 'schema', 'bio'] },
  { emoji: '🔋', label: 'Battery', keywords: ['power', 'energy', 'charge'] },
  { emoji: '🔭', label: 'Telescope', keywords: ['explore', 'vision', 'inspect'] },
  { emoji: '🪜', label: 'Ladder', keywords: ['steps', 'progress', 'climb'] },
  { emoji: '🧹', label: 'Broom', keywords: ['cleanup', 'lint', 'tidy'] },
  { emoji: '🗑️', label: 'Wastebasket', keywords: ['prune', 'delete', 'trash'] }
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
    headerGradientClass: 'bg-linear-to-r from-primary/20 to-transparent',
    headerLabelClass:
      'text-[color:color-mix(in_oklab,var(--ui-primary)_40%,var(--ui-text-highlighted))]',
    headerMetaClass: 'text-[color:color-mix(in_oklab,var(--ui-primary)_35%,var(--ui-text-muted))]'
  },
  {
    value: 'emerald',
    label: 'Emerald',
    semantic: 'success',
    swatchClass: 'bg-success',
    textClass: 'text-success',
    pillClass: 'bg-success/15 text-success',
    headerGradientClass: 'bg-linear-to-r from-success/20 to-transparent',
    headerLabelClass:
      'text-[color:color-mix(in_oklab,var(--ui-success)_40%,var(--ui-text-highlighted))]',
    headerMetaClass: 'text-[color:color-mix(in_oklab,var(--ui-success)_35%,var(--ui-text-muted))]'
  },
  {
    value: 'amber',
    label: 'Amber',
    semantic: 'warning',
    swatchClass: 'bg-warning',
    textClass: 'text-warning',
    pillClass: 'bg-warning/15 text-warning',
    headerGradientClass: 'bg-linear-to-r from-warning/20 to-transparent',
    headerLabelClass:
      'text-[color:color-mix(in_oklab,var(--ui-warning)_40%,var(--ui-text-highlighted))]',
    headerMetaClass: 'text-[color:color-mix(in_oklab,var(--ui-warning)_35%,var(--ui-text-muted))]'
  },
  {
    value: 'rose',
    label: 'Rose',
    semantic: 'error',
    swatchClass: 'bg-error',
    textClass: 'text-error',
    pillClass: 'bg-error/15 text-error',
    headerGradientClass: 'bg-linear-to-r from-error/20 to-transparent',
    headerLabelClass:
      'text-[color:color-mix(in_oklab,var(--ui-error)_40%,var(--ui-text-highlighted))]',
    headerMetaClass: 'text-[color:color-mix(in_oklab,var(--ui-error)_35%,var(--ui-text-muted))]'
  },
  {
    value: 'violet',
    label: 'Violet',
    semantic: 'secondary',
    swatchClass: 'bg-secondary',
    textClass: 'text-secondary',
    pillClass: 'bg-secondary/15 text-secondary',
    headerGradientClass: 'bg-linear-to-r from-secondary/20 to-transparent',
    headerLabelClass:
      'text-[color:color-mix(in_oklab,var(--ui-secondary)_40%,var(--ui-text-highlighted))]',
    headerMetaClass: 'text-[color:color-mix(in_oklab,var(--ui-secondary)_35%,var(--ui-text-muted))]'
  },
  {
    value: 'sky',
    label: 'Sky',
    semantic: 'info',
    swatchClass: 'bg-info',
    textClass: 'text-info',
    pillClass: 'bg-info/15 text-info',
    headerGradientClass: 'bg-linear-to-r from-info/20 to-transparent',
    headerLabelClass:
      'text-[color:color-mix(in_oklab,var(--ui-info)_40%,var(--ui-text-highlighted))]',
    headerMetaClass: 'text-[color:color-mix(in_oklab,var(--ui-info)_35%,var(--ui-text-muted))]'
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

/** Filter curated Tabler icons by label, icon name, or keywords. */
export function filterChatGroupIcons(query: string): readonly ChatGroupIconOption[] {
  const q = query.trim().toLowerCase()
  if (!q) return CHAT_GROUP_ICONS
  return CHAT_GROUP_ICONS.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.keywords.some((kw) => kw.includes(q))
  )
}

/** Filter curated emojis by emoji glyph, label, or keywords. */
export function filterChatGroupEmojis(query: string): readonly ChatGroupEmojiOption[] {
  const q = query.trim().toLowerCase()
  if (!q) return CHAT_GROUP_EMOJIS
  return CHAT_GROUP_EMOJIS.filter(
    (item) =>
      item.emoji.includes(q) ||
      item.label.toLowerCase().includes(q) ||
      item.keywords.some((kw) => kw.includes(q))
  )
}

/**
 * Normalize a free-input emoji string into a single grapheme cluster (e.g. a
 * ZWJ sequence like 👨‍🚀 or flag like 🇺🇸), returning `null` if empty.
 */
export function normalizeCustomEmoji(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { segment } of segmenter.segment(trimmed)) {
      const clean = segment.trim()
      if (clean) return clean
    }
    return null
  }
  return Array.from(trimmed)[0] ?? null
}
