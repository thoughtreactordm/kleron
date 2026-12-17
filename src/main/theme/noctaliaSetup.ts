import fs from 'node:fs'
import path from 'node:path'
import { parse, stringify } from 'smol-toml'
import {
  noctaliaTemplate,
  type NoctaliaVersion,
  type NoctaliaSetupResult
} from '@shared/theme/noctalia'

function readOptional(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

function templateEntry(original: string, section: string[]): unknown {
  let table: unknown = parse(original)
  for (const key of section) table = (table as Record<string, unknown> | undefined)?.[key]
  return (table as Record<string, unknown> | undefined)?.kleron
}

function sectionFor(version: 'v4' | 'v5'): string[] {
  return version === 'v4' ? ['templates'] : ['theme', 'templates', 'user']
}

/**
 * Add our entry, or repoint a Kleron-managed one (same input template) whose
 * output path is stale — e.g. written by a dev build or an older Kleron.
 * Retains comments, formatting and all other templates.
 */
export function registerNoctaliaTemplate(
  original: string,
  version: 'v4' | 'v5',
  input: string,
  output: string
): string {
  return registerTemplate(original, sectionFor(version), input, output, 'Noctalia')
}

function registerTemplate(
  original: string,
  section: string[],
  input: string,
  output: string,
  app: string
): string {
  const existing = templateEntry(original, section) as Record<string, unknown> | undefined
  if (existing === undefined) {
    const addition = `[${[...section, 'kleron'].join('.')}]\n${stringify({ input_path: input, output_path: output })}`
    const result = `${original.trimEnd()}\n\n# Kleron desktop palette\n${addition}\n`
    parse(result) // Reject conflicting inline tables before touching the file.
    return result
  }
  if (existing.input_path !== input) {
    throw new Error(
      `A kleron template that Kleron did not create already exists. Rename or remove that entry in ${app} before retrying setup.`
    )
  }
  if (existing.enabled === false) {
    throw new Error(
      `The kleron template is disabled in ${app}. Enable it there, or remove the entry and retry setup.`
    )
  }
  if (existing.output_path === output) return original
  const stale =
    typeof existing.output_path === 'string'
      ? stringify({ output_path: existing.output_path }).trim()
      : null
  const result =
    stale && original.split(stale).length === 2
      ? original.replace(stale, () => stringify({ output_path: output }).trim())
      : null
  if (
    !result ||
    (templateEntry(result, section) as Record<string, unknown>).output_path !== output
  ) {
    throw new Error(
      `Could not update the output path of the existing kleron template. Remove that entry in ${app} and retry setup.`
    )
  }
  return result
}

export function detectNoctaliaVersion(configDir: string): 'v4' | 'v5' {
  const files = fs.existsSync(configDir) ? fs.readdirSync(configDir) : []
  const v4 = files.includes('settings.json') || files.includes('user-templates.toml')
  const v5 = files.some((file) => file.endsWith('.toml') && file !== 'user-templates.toml')
  if (v4 === v5) {
    throw new Error(
      'Could not choose a Noctalia version automatically. Select Quickshell v4 or Noctalia v5+ and retry.'
    )
  }
  return v4 ? 'v4' : 'v5'
}

/** Called only by the explicit setup action; startup never edits Noctalia config. */
export function setupNoctalia(
  configDir: string,
  palettePath: string,
  requested: NoctaliaVersion,
  stateSettingsPath?: string
): NoctaliaSetupResult {
  if (!['auto', 'v4', 'v5'].includes(requested)) throw new Error('Unknown Noctalia version.')
  const version = requested === 'auto' ? detectNoctaliaVersion(configDir) : requested
  const templatePath = path.join(configDir, 'templates', 'kleron.json')
  const configPath = path.join(configDir, version === 'v4' ? 'user-templates.toml' : 'kleron.toml')
  // Before any write, so a conflict leaves Noctalia's config untouched.
  if (version === 'v5') {
    // v5 merges config fragments and then its GUI-owned state overlay. A second
    // entry there could silently replace our output path or disable the template.
    const files = fs.existsSync(configDir)
      ? fs
          .readdirSync(configDir)
          .filter((name) => name.endsWith('.toml'))
          .map((name) => path.join(configDir, name))
      : []
    if (stateSettingsPath) files.push(stateSettingsPath)
    for (const file of files) {
      if (
        file !== configPath &&
        templateEntry(readOptional(file), ['theme', 'templates', 'user']) !== undefined
      ) {
        throw new Error(
          `A kleron template is already declared in ${file}. Remove that entry before using automatic setup.`
        )
      }
    }
  }
  installTemplate(templatePath, configPath, sectionFor(version), palettePath, 'Noctalia')
  return {
    version,
    message:
      version === 'v4'
        ? 'Template installed. In Noctalia → Settings → Color Scheme → Templates, enable User templates, then change the color scheme to generate the palette.'
        : 'Template installed. Reload Noctalia configuration, then apply a color scheme to generate the palette.'
  }
}

/**
 * matugen reads `[templates.<name>]` from its `config.toml` and speaks the same
 * `{{colors.<role>.<mode>.hex}}` syntax, so it takes Noctalia's template as is.
 */
export function setupMatugen(configDir: string, palettePath: string): { message: string } {
  installTemplate(
    path.join(configDir, 'templates', 'kleron.json'),
    path.join(configDir, 'config.toml'),
    ['templates'],
    palettePath,
    'matugen'
  )
  return {
    message:
      'Template installed. Run matugen (for example `matugen image <wallpaper>`) to generate the palette.'
  }
}

/** Write the template and register it, leaving custom content and other entries alone. */
function installTemplate(
  templatePath: string,
  configPath: string,
  section: string[],
  palettePath: string,
  app: string
): void {
  const original = readOptional(configPath)
  const previousOutput = (templateEntry(original, section) as Record<string, unknown> | undefined)
    ?.output_path
  const next = registerTemplate(original, section, templatePath, palettePath, app)
  const template = noctaliaTemplate()
  const previousTemplate = readOptional(templatePath)
  if (previousTemplate && previousTemplate !== template) {
    throw new Error(
      `The template at ${templatePath} has custom content. Move it aside before running setup.`
    )
  }
  fs.mkdirSync(path.dirname(templatePath), { recursive: true })
  fs.mkdirSync(path.dirname(palettePath), { recursive: true })
  if (!previousTemplate) fs.writeFileSync(templatePath, template, { flag: 'wx' })
  if (next !== original) {
    // Preserve dotfile symlinks. No asynchronous gap between read and write.
    fs.writeFileSync(configPath, next)
  }
  // Carry the last generated palette over so a repointed entry syncs immediately
  // rather than waiting for the next Noctalia scheme change.
  if (
    typeof previousOutput === 'string' &&
    previousOutput !== palettePath &&
    !fs.existsSync(palettePath) &&
    fs.existsSync(previousOutput)
  ) {
    fs.copyFileSync(previousOutput, palettePath)
  }
}
