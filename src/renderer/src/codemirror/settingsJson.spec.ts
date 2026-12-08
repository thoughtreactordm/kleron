import { EditorState } from '@codemirror/state'
import { setSettingsFilePath } from '@renderer/stores/settings'
import { buildSettingsJsonSchema, SETTINGS_METADATA } from '@shared/settings'
import { json5 } from 'codemirror-json5'
import { JSONHover, stateExtensions } from 'codemirror-json-schema'
import { json5SchemaLinter } from 'codemirror-json-schema/json5'
import type { JSONSchema7 } from 'json-schema'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonSchemaMarkdownShim } from '../../../../scripts/viteJsonSchemaMarkdownShim'
import { renderMarkdown } from './jsonSchemaMarkdown'
import {
  emptySafeJson5ParseLinter,
  emptySafeJson5SchemaLinter,
  isSettingsFile,
  settingsJsonExtensions
} from './settingsJson'

// ---------------------------------------------------------------------------
// WS15-9: settings.json validation moved off the previous engine's JSON worker
// onto codemirror-json-schema. These assert the generated schema still says what
// the old diagnostics-options schema said, and that a pruned key is now an
// error rather than silently accepted.
// ---------------------------------------------------------------------------

// WS16-27 tripwire: the upstream markdown module (and the shiki v1 highlighter
// it boots) must never load. If the shim redirect in vitest.config.ts /
// electron.vite.config.ts stops matching, importing the library fails here.
vi.mock('../../../../node_modules/codemirror-json-schema/dist/utils/markdown.js', () => {
  throw new Error('codemirror-json-schema utils/markdown loaded: the shim redirect did not apply')
})

const SETTINGS_PATH = '/home/test/.config/Kleron/settings.json'

/** Diagnostics the schema linter reports for a settings.json document. */
function diagnose(doc: string): ReturnType<ReturnType<typeof json5SchemaLinter>> {
  const schema = buildSettingsJsonSchema() as unknown as JSONSchema7
  const state = EditorState.create({ doc, extensions: [json5(), stateExtensions(schema)] })
  // The lint source only reads `view.state`.
  return json5SchemaLinter()({ state } as never)
}

describe('buildSettingsJsonSchema', () => {
  it('describes exactly the keys the app accepts', () => {
    const schema = buildSettingsJsonSchema()
    expect(Object.keys(schema.properties).sort()).toEqual(
      SETTINGS_METADATA.map((m) => m.key as string).sort()
    )
  })

  it('rejects unknown keys outright', () => {
    expect(buildSettingsJsonSchema().additionalProperties).toBe(false)
  })

  it('carries enum, range and type constraints across from the metadata', () => {
    const { properties } = buildSettingsJsonSchema()
    expect(properties['editor.wordWrap']).toMatchObject({ type: 'string', enum: ['off', 'on'] })
    expect(properties['editor.fontSize']).toMatchObject({ type: 'number', minimum: 8, maximum: 32 })
    expect(properties['editor.matchBrackets']).toMatchObject({ type: 'boolean' })
  })

  it('has no property for a key the CodeMirror prune removed', () => {
    const { properties } = buildSettingsJsonSchema()
    for (const key of [
      'editor.minimap',
      'editor.theme',
      'editor.stickyScroll',
      'editor.inlayHints'
    ])
      expect(properties, key).not.toHaveProperty(key)
  })
})

describe('settings.json diagnostics', () => {
  it('accepts a valid document, comments and all', () => {
    const doc = [
      '{',
      '  // the editor is small on purpose',
      '  "editor.fontSize": 15,',
      '  "editor.wordWrap": "on"',
      '}'
    ].join('\n')
    expect(diagnose(doc)).toHaveLength(0)
  })

  it('flags a key that no longer exists', () => {
    expect(diagnose('{ "editor.minimap": true }').length).toBeGreaterThan(0)
  })

  it('flags a typo'.trim(), () => {
    expect(diagnose('{ "editor.fontSizee": 15 }').length).toBeGreaterThan(0)
  })

  it('flags an enum state that was dropped in the prune', () => {
    expect(diagnose('{ "editor.wordWrap": "bounded" }').length).toBeGreaterThan(0)
  })

  it('flags the old string value for a key that became a boolean', () => {
    expect(diagnose('{ "editor.matchBrackets": "always" }').length).toBeGreaterThan(0)
    expect(diagnose('{ "editor.matchBrackets": true }')).toHaveLength(0)
  })

  it('flags a number outside its metadata range', () => {
    expect(diagnose('{ "editor.fontSize": 999 }').length).toBeGreaterThan(0)
  })

  it('treats an empty or whitespace-only settings.json cleanly without syntax or schema errors', () => {
    const schema = buildSettingsJsonSchema() as unknown as JSONSchema7
    const syntaxLint = emptySafeJson5ParseLinter()
    const schemaLint = emptySafeJson5SchemaLinter()
    for (const doc of ['', '   ', '\n\t  \n']) {
      const state = EditorState.create({ doc, extensions: [json5(), stateExtensions(schema)] })
      expect(syntaxLint({ state } as never)).toEqual([])
      expect(schemaLint({ state } as never)).toEqual([])
    }
  })

  it('still reports a syntax error for malformed non-empty JSON5', async () => {
    const syntaxLint = emptySafeJson5ParseLinter()
    const state = EditorState.create({ doc: '{ "editor.fontSize": ', extensions: [json5()] })
    expect((await syntaxLint({ state } as never)).length).toBeGreaterThan(0)
  })
})

describe('settingsJsonExtensions', () => {
  it('only attaches to the app settings.json', () => {
    setSettingsFilePath(SETTINGS_PATH)

    expect(isSettingsFile(SETTINGS_PATH)).toBe(true)
    // A project's own settings.json must not be validated against our schema.
    expect(isSettingsFile('/home/test/project/.vscode/settings.json')).toBe(false)
    expect(isSettingsFile(undefined)).toBe(false)

    expect(settingsJsonExtensions('/home/test/project/main.ts')).toEqual([])
    expect(settingsJsonExtensions(SETTINGS_PATH)).not.toEqual([])
  })
})

// ---------------------------------------------------------------------------
// WS16-27: codemirror-json-schema's own markdown module boots a shiki v1
// highlighter at import time. The build redirects it to a highlighter-free
// shim. These check the redirect is scoped, and that hover and validation
// messages still come out as rendered markdown through it.
// ---------------------------------------------------------------------------

/** Just enough `document` for the library's `el()` helper. */
function stubDocument(): void {
  vi.stubGlobal('document', {
    createElement: (tagName: string) => ({
      tagName,
      innerHTML: '',
      children: [] as unknown[],
      attributes: {} as Record<string, string>,
      setAttribute(name: string, value: string) {
        this.attributes[name] = value
      },
      appendChild(child: unknown) {
        this.children.push(child)
      }
    })
  })
}

type FakeEl = { innerHTML: string; children: FakeEl[] }

describe('codemirror-json-schema markdown shim', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders inline and block markdown', () => {
    expect(renderMarkdown('use `on` or **off**')).toBe(
      'use <code>on</code> or <strong>off</strong>'
    )
    expect(renderMarkdown('a *b*', false)).toBe('<p>a <em>b</em></p>\n')
  })

  it('renders a code fence without a highlighter', () => {
    expect(renderMarkdown('```js\nconst a = 1\n```', false)).toContain(
      '<pre><code class="language-js">'
    )
  })

  it("only redirects the library's own markdown import", () => {
    const plugin = jsonSchemaMarkdownShim()
    const resolveId = plugin.resolveId as (source: string, importer?: string) => string | null
    const libHover = '/repo/node_modules/codemirror-json-schema/dist/features/hover.js'

    expect(resolveId('../utils/markdown', libHover)).toMatch(/jsonSchemaMarkdown\.ts$/)
    expect(resolveId('../utils/markdown.js', libHover)).toMatch(/jsonSchemaMarkdown\.ts$/)
    // The app has its own utils/markdown.ts. It must resolve normally.
    expect(resolveId('../utils/markdown', '/repo/src/renderer/src/components/X.vue')).toBeNull()
    expect(resolveId('../utils/dom', libHover)).toBeNull()
  })

  it('renders hover descriptions as markdown', () => {
    stubDocument()
    // `formatMessage` is private in the typings but is the hover's render step.
    const hover = (
      new JSONHover() as unknown as { formatMessage: JSONHover['formatMessage'] }
    ).formatMessage({
      message: 'Wrap **long** lines',
      typeInfo: 'string'
    }) as unknown as FakeEl
    expect(hover.children[0].innerHTML).toBe('<p>Wrap <strong>long</strong> lines</p>\n')
  })

  it('renders validation messages as markdown', () => {
    stubDocument()
    const [diagnostic] = diagnose('{ "editor.fontSizee": 15 }')
    const dom = diagnostic.renderMessage?.(undefined as never) as unknown as FakeEl
    expect(dom.innerHTML).toContain('<code>')
  })
})
