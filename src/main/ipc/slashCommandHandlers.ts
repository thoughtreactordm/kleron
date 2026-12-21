import { app } from 'electron'
import fs from 'fs'
import path from 'path'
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

/**
 * Parse YAML frontmatter from a markdown file to extract name, description,
 * argument-hint, and display-text.
 */
function parseFrontmatter(content: string): {
  name?: string
  description?: string
  argumentHint?: string
  displayText?: string
} {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!match) return {}

  const yaml = match[1]
  const name = yaml.match(/^name:\s*(.+)$/m)?.[1]?.trim()
  const description = yaml.match(/^description:\s*(.+)$/m)?.[1]?.trim()
  const argumentHint = yaml.match(/^argument-hint:\s*(.+)$/m)?.[1]?.trim()
  const displayText = yaml.match(/^display-text:\s*(.+)$/m)?.[1]?.trim()
  return { name, description, argumentHint, displayText }
}

/**
 * Recursively scan a directory for .md files and extract slash command metadata.
 */
export function scanCommandDirectory(
  dirPath: string,
  source: SlashCommandEntry['source'],
  brand?: SlashCommandEntry['brand'],
  prefix = ''
): SlashCommandEntry[] {
  const entries: SlashCommandEntry[] = []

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
      // Recurse into subdirectories with prefix (e.g., gsd/ -> gsd:)
      const subPrefix = prefix ? `${prefix}${item.name}:` : `${item.name}:`
      entries.push(...scanCommandDirectory(fullPath, source, brand, subPrefix))
    } else if (item.name.endsWith('.md')) {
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

/** Collect and deduplicate slash commands from Claude and Cursor config directories. */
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
