import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { parse } from '../util/frontmatter'
import { handleIpc } from './typedIpc'

export interface SlashCommandEntry {
  name: string
  description: string
  argumentHint?: string
  /**
   * Optional display text rendered in the chat transcript in place of the raw
   * `/command [args]` the user typed. Set via `display-text:` frontmatter in
   * the command/skill markdown file. Falls back to the raw text when absent.
   */
  displayText?: string
  source: 'global-command' | 'global-skill' | 'project-command' | 'project-skill'
  /** Agent brand that owns the scanned directory (`'claude'` or `'cursor'`). */
  brand?: 'claude' | 'cursor'
}

function parseFrontmatter(content: string): {
  name?: string
  description?: string
  argumentHint?: string
  displayText?: string
} {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!match) return {}

  let data: Record<string, unknown> = {}
  try {
    data = parse(match[0]).data
  } catch {
    // Hand-written frontmatter is often not valid YAML: each field is read from its line below.
  }
  // Also by line when YAML gives no string: `argument-hint: [file]` parses as a list.
  const field = (key: string): string | undefined => {
    const value = data[key]
    if (typeof value === 'string') return value.trim()
    return match[1].match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1]?.trim()
  }
  const name = field('name')
  const description = field('description')
  const argumentHint = field('argument-hint')
  const displayText = field('display-text')
  return { name, description, argumentHint, displayText }
}

export function scanCommandDirectory(
  dirPath: string,
  source: SlashCommandEntry['source'],
  brand?: SlashCommandEntry['brand'],
  prefix = ''
): SlashCommandEntry[] {
  const entries: SlashCommandEntry[] = []
  // A skill's other .md files are references for the agent, not commands.
  const entryFile = source.endsWith('-skill') ? /^SKILL\.md$/i : /\.md$/

  if (!fs.existsSync(dirPath)) return entries

  let items: fs.Dirent[]
  try {
    items = fs.readdirSync(dirPath, { withFileTypes: true })
  } catch {
    // unreadable commands directory (permissions or removed mid-scan): no commands from it
    return entries
  }

  for (const item of items) {
    const fullPath = path.join(dirPath, item.name)

    if (item.isDirectory()) {
      const subPrefix = prefix ? `${prefix}${item.name}:` : `${item.name}:`
      entries.push(...scanCommandDirectory(fullPath, source, brand, subPrefix))
    } else if (entryFile.test(item.name)) {
      try {
        const content = fs.readFileSync(fullPath, 'utf-8')
        const fm = parseFrontmatter(content)

        // Derive name from frontmatter or filename. A nested `skills/<name>/SKILL.md`
        // without frontmatter `name:` takes its folder name rather than `<name>:SKILL`.
        const baseName = item.name.replace(/\.md$/, '')
        const derivedName =
          baseName.toUpperCase() === 'SKILL' && prefix
            ? prefix.replace(/:$/, '')
            : prefix
              ? `${prefix}${baseName}`
              : baseName
        const name = fm.name || derivedName
        const description = fm.description || ''

        entries.push({
          name,
          description,
          source,
          ...(brand ? { brand } : {}),
          argumentHint: fm.argumentHint,
          displayText: fm.displayText
        })
      } catch {
        // Skip unreadable files
      }
    }
  }

  return entries
}

export function collectSlashCommands(homedir: string, projectPath?: string): SlashCommandEntry[] {
  const entries: SlashCommandEntry[] = []
  const brands: Array<{ brand: 'claude' | 'cursor'; dirName: string }> = [
    { brand: 'claude', dirName: '.claude' },
    { brand: 'cursor', dirName: '.cursor' }
  ]

  for (const { brand, dirName } of brands) {
    const globalRoot = path.join(homedir, dirName)
    entries.push(
      ...scanCommandDirectory(path.join(globalRoot, 'commands'), 'global-command', brand)
    )
    entries.push(...scanCommandDirectory(path.join(globalRoot, 'skills'), 'global-skill', brand))

    if (projectPath) {
      const projectRoot = path.join(projectPath, dirName)
      entries.push(
        ...scanCommandDirectory(path.join(projectRoot, 'commands'), 'project-command', brand)
      )
      entries.push(
        ...scanCommandDirectory(path.join(projectRoot, 'skills'), 'project-skill', brand)
      )
    }
  }

  // Deduplicate per (brand, name) so project-level overrides global within a brand
  // without Claude and Cursor entries overwriting one another.
  const seen = new Map<string, SlashCommandEntry>()
  for (const entry of entries) {
    seen.set(`${entry.brand ?? ''}:${entry.name}`, entry)
  }

  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function registerSlashCommandHandlers(): void {
  handleIpc('slashCommands:list', (_event, projectPath?: string): SlashCommandEntry[] =>
    collectSlashCommands(app.getPath('home'), projectPath)
  )
}
