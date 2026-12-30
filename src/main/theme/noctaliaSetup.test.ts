import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'smol-toml'
import {
  detectNoctaliaVersion,
  registerTemplate,
  setupMatugen,
  setupNoctalia
} from './noctaliaSetup'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-noctalia-'))
})
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('matugen setup', () => {
  it('registers the shared template beside existing matugen templates', () => {
    const configPath = path.join(root, 'config.toml')
    fs.writeFileSync(
      configPath,
      '[config]\n\n[templates.gtk]\ninput_path = "a"\noutput_path = "b"\n'
    )
    const palette = path.join(root, 'state', 'matugen-palette.json')
    setupMatugen(root, palette)
    const templates = parse(fs.readFileSync(configPath, 'utf8')).templates as Record<
      string,
      unknown
    >
    expect(templates.gtk).toEqual({ input_path: 'a', output_path: 'b' })
    expect(templates.kleron).toEqual({
      input_path: path.join(root, 'templates', 'kleron.json'),
      output_path: palette
    })
    expect(fs.readFileSync(path.join(root, 'templates', 'kleron.json'), 'utf8')).toContain(
      '{{colors.primary.dark.hex}}'
    )
  })
})

describe('Noctalia setup', () => {
  it('keeps existing v4 templates and comments, quotes paths, and is idempotent', () => {
    const original =
      '# my templates\n[templates.editor]\ninput_path = "editor.json"\noutput_path = "out.json"\n'
    const input = path.join(root, 'a "quoted" directory', 'template.json')
    const output = path.join(root, 'palette.json')
    const next = registerTemplate(original, ['templates'], input, output, 'Noctalia')
    expect(next).toContain(original.trimEnd())
    expect((parse(next).templates as Record<string, unknown>).kleron).toEqual({
      input_path: input,
      output_path: output
    })
    expect(registerTemplate(next, ['templates'], input, output, 'Noctalia')).toBe(next)
  })

  it('refuses conflicting entries including quoted TOML keys, before altering files', () => {
    const original = '[templates."kleron"]\ninput_path = "mine"\noutput_path = "mine-out"\n'
    fs.writeFileSync(path.join(root, 'user-templates.toml'), original)
    expect(() => setupNoctalia(root, path.join(root, 'palette.json'), 'v4')).toThrow(
      'did not create'
    )
    expect(fs.readFileSync(path.join(root, 'user-templates.toml'), 'utf8')).toBe(original)
    expect(fs.existsSync(path.join(root, 'templates'))).toBe(false)
  })

  it('registers a v5 user template in its own config fragment', () => {
    fs.writeFileSync(path.join(root, 'appearance.toml'), '[theme]\nmode = "dark"\n')
    const result = setupNoctalia(root, path.join(root, 'output', 'palette.json'), 'auto')
    expect(result.version).toBe('v5')
    const registered = parse(fs.readFileSync(path.join(root, 'kleron.toml'), 'utf8'))
    expect(registered).toHaveProperty(
      'theme.templates.user.kleron.output_path',
      path.join(root, 'output', 'palette.json')
    )
    expect(fs.existsSync(path.join(root, 'templates', 'kleron.json'))).toBe(true)
    expect(setupNoctalia(root, path.join(root, 'output', 'palette.json'), 'auto')).toEqual(result)
  })

  it('repoints a Kleron-managed entry left by another instance and carries its palette over', () => {
    const template = path.join(root, 'templates', 'kleron.json')
    const devPalette = path.join(root, 'Kleron-dev', 'noctalia-palette.json')
    fs.mkdirSync(path.dirname(devPalette))
    fs.writeFileSync(devPalette, '{"dark":{}}')
    const original = registerTemplate(
      '# mine\n',
      ['theme', 'templates', 'user'],
      template,
      devPalette,
      'Noctalia'
    )
    fs.writeFileSync(path.join(root, 'kleron.toml'), original)
    const shared = path.join(root, 'state', 'noctalia-palette.json')
    setupNoctalia(root, shared, 'v5')
    const next = fs.readFileSync(path.join(root, 'kleron.toml'), 'utf8')
    expect(next).toContain('# mine')
    expect(parse(next)).toHaveProperty('theme.templates.user.kleron', {
      input_path: template,
      output_path: shared
    })
    expect(fs.readFileSync(shared, 'utf8')).toBe('{"dark":{}}')
  })

  it('refuses a disabled Kleron-managed entry', () => {
    const template = path.join(root, 'templates', 'kleron.json')
    const original = `[templates.kleron]\ninput_path = ${JSON.stringify(template)}\noutput_path = "x"\nenabled = false\n`
    expect(() => registerTemplate(original, ['templates'], template, 'y', 'Noctalia')).toThrow(
      'disabled'
    )
  })

  it('does not overwrite a customized template', () => {
    fs.mkdirSync(path.join(root, 'templates'))
    fs.writeFileSync(path.join(root, 'templates', 'kleron.json'), 'custom')
    expect(() => setupNoctalia(root, path.join(root, 'palette.json'), 'v4')).toThrow(
      'custom content'
    )
    expect(fs.existsSync(path.join(root, 'user-templates.toml'))).toBe(false)
  })

  it('refuses a v5 entry in another fragment or the GUI state overlay', () => {
    const duplicate = '[theme.templates.user.kleron]\nenabled = false\n'
    const fragment = path.join(root, 'other.toml')
    fs.writeFileSync(fragment, duplicate)
    expect(() => setupNoctalia(root, path.join(root, 'palette.json'), 'v5')).toThrow(
      'already declared'
    )
    fs.unlinkSync(fragment)
    const state = path.join(root, 'state-settings')
    fs.writeFileSync(state, duplicate)
    expect(() => setupNoctalia(root, path.join(root, 'palette.json'), 'v5', state)).toThrow(
      'already declared'
    )
    expect(fs.existsSync(path.join(root, 'kleron.toml'))).toBe(false)
  })

  it('requires a version choice for absent or mixed installations', () => {
    expect(() => detectNoctaliaVersion(root)).toThrow('Select')
    fs.writeFileSync(path.join(root, 'settings.json'), '{}')
    expect(detectNoctaliaVersion(root)).toBe('v4')
    fs.writeFileSync(path.join(root, 'theme.toml'), '')
    expect(() => detectNoctaliaVersion(root)).toThrow('Select')
  })
})
