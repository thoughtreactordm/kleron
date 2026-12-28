import { Text } from '@codemirror/state'
import { beforeEach, describe, expect, it } from 'vitest'
import { normalizePath } from '@renderer/utils/samePath'
import {
  _resetDocRegistry,
  acquireDoc,
  getDocForPath,
  hasDocForPath,
  pathForDoc,
  registeredPaths,
  releaseDoc,
  syncDoc
} from './docRegistry'
import { languageIdFromPath, lspLanguageIdFromPath } from './languages'

beforeEach(() => {
  _resetDocRegistry()
})

describe('normalizePath', () => {
  it('converts back-slashes to forward slashes', () => {
    expect(normalizePath('C:\\src\\a.ts')).toBe('c:/src/a.ts')
  })

  it('lower-cases a Windows drive letter so one file is one document', () => {
    expect(normalizePath('C:/src/a.ts')).toBe(normalizePath('c:\\src\\a.ts'))
  })

  it('leaves posix paths alone', () => {
    expect(normalizePath('/home/m/a.ts')).toBe('/home/m/a.ts')
  })
})

describe('acquire / release refcounting', () => {
  it('creates an entry on first acquire', () => {
    const entry = acquireDoc('/src/a.ts', 'hello')

    expect(entry.refCount).toBe(1)
    expect(entry.doc.toString()).toBe('hello')
    expect(hasDocForPath('/src/a.ts')).toBe(true)
  })

  it('returns the same entry and ignores the seed on re-acquire', () => {
    const first = acquireDoc('/src/a.ts', 'original')
    const second = acquireDoc('/src/a.ts', 'stale seed')

    expect(second).toBe(first)
    expect(second.refCount).toBe(2)
    expect(second.doc.toString()).toBe('original')
  })

  it('does not clobber unsaved edits when a second holder acquires', () => {
    acquireDoc('/src/a.ts', 'saved')
    syncDoc('/src/a.ts', Text.of(['edited but unsaved']))

    expect(acquireDoc('/src/a.ts', 'saved').doc.toString()).toBe('edited but unsaved')
  })

  it('keeps the entry alive until the last holder releases', () => {
    acquireDoc('/src/a.ts', 'x')
    acquireDoc('/src/a.ts', 'x')

    releaseDoc('/src/a.ts')
    expect(hasDocForPath('/src/a.ts')).toBe(true)

    releaseDoc('/src/a.ts')
    expect(hasDocForPath('/src/a.ts')).toBe(false)
  })

  it('treats differently-spelled paths as one document', () => {
    acquireDoc('C:\\src\\a.ts', 'x')
    const again = acquireDoc('c:/src/a.ts', 'y')

    expect(again.refCount).toBe(2)
    expect(registeredPaths()).toEqual(['c:/src/a.ts'])
  })

  it('is a no-op when releasing a path that was never acquired', () => {
    expect(() => releaseDoc('/nope.ts')).not.toThrow()
    expect(registeredPaths()).toEqual([])
  })

  it('does not go negative when over-released', () => {
    acquireDoc('/src/a.ts', 'x')
    releaseDoc('/src/a.ts')
    releaseDoc('/src/a.ts')

    expect(hasDocForPath('/src/a.ts')).toBe(false)
    expect(acquireDoc('/src/a.ts', 'fresh').refCount).toBe(1)
  })

  it('seeds a multi-line document with the right line count', () => {
    const entry = acquireDoc('/src/a.ts', 'a\r\nb\nc')

    expect(entry.doc.lines).toBe(3)
    expect(entry.doc.line(2).text).toBe('b')
  })
})

describe('lookup', () => {
  it('returns null for an unopened path', () => {
    expect(getDocForPath('/src/missing.ts')).toBeNull()
  })

  it('resolves a document back to its file', () => {
    const entry = acquireDoc('/src/a.ts', 'x')

    expect(pathForDoc(entry.doc)).toBe('/src/a.ts')
  })

  it('resolves a synced document back to its file', () => {
    acquireDoc('/src/a.ts', 'x')
    const edited = Text.of(['x2'])
    syncDoc('/src/a.ts', edited)

    expect(pathForDoc(edited)).toBe('/src/a.ts')
    expect(getDocForPath('/src/a.ts')?.doc).toBe(edited)
  })

  it('does not resolve a stale document once the file is closed', () => {
    const entry = acquireDoc('/src/a.ts', 'x')
    releaseDoc('/src/a.ts')

    expect(pathForDoc(entry.doc)).toBeNull()
  })

  it('returns null for a document it never registered', () => {
    expect(pathForDoc(Text.of(['orphan']))).toBeNull()
  })

  it('ignores a sync for an unregistered path', () => {
    expect(() => syncDoc('/src/gone.ts', Text.of(['x']))).not.toThrow()
    expect(hasDocForPath('/src/gone.ts')).toBe(false)
  })
})

describe('language detection', () => {
  it('detects the language on first acquire', () => {
    expect(acquireDoc('/src/a.ts', '').languageId).toBe('typescript')
    expect(acquireDoc('/src/App.vue', '').languageId).toBe('vue')
    expect(acquireDoc('/src/main.rs', '').languageId).toBe('rust')
  })

  it('honours an explicit language over detection', () => {
    expect(acquireDoc('/src/weird.txt', '', 'markdown').languageId).toBe('markdown')
  })

  it('keeps the language from the first acquire', () => {
    acquireDoc('/src/a.ts', '')
    expect(acquireDoc('/src/a.ts', '', 'plaintext').languageId).toBe('typescript')
  })
})

describe('languageIdFromPath', () => {
  it.each([
    ['/a/b.ts', 'typescript'],
    ['/a/b.mts', 'typescript'],
    ['/a/b.tsx', 'tsx'],
    ['/a/b.js', 'javascript'],
    ['/a/b.mjs', 'javascript'],
    ['/a/b.jsx', 'jsx'],
    ['/a/b.json', 'json'],
    ['/a/b.jsonc', 'json'],
    ['/a/b.css', 'css'],
    ['/a/b.scss', 'scss'],
    ['/a/b.sass', 'sass'],
    ['/a/b.less', 'css'],
    ['/a/b.html', 'html'],
    ['/a/b.htm', 'html'],
    ['/a/b.md', 'markdown'],
    ['/a/b.yml', 'yaml'],
    ['/a/b.yaml', 'yaml'],
    ['/a/b.py', 'python'],
    ['/a/b.rs', 'rust'],
    ['/a/b.vue', 'vue'],
    ['/a/b.sh', 'shell'],
    ['/a/b.zsh', 'shell'],
    ['/a/main.go', 'go'],
    ['/a/index.php', 'php'],
    ['/a/main.c', 'c'],
    ['/a/util.h', 'c'],
    ['/a/main.cpp', 'cpp'],
    ['/a/main.cc', 'cpp'],
    ['/a/App.java', 'java'],
    ['/a/Program.cs', 'csharp'],
    ['/a/main.m', 'objective-c'],
    ['/a/Main.kt', 'kotlin'],
    ['/a/Main.scala', 'scala'],
    ['/a/app.rb', 'ruby'],
    ['/a/query.sql', 'sql'],
    ['/a/config.toml', 'toml'],
    ['/a/main.swift', 'swift'],
    ['/a/init.lua', 'lua'],
    ['/a/layout.xml', 'xml'],
    ['/a/style.xsl', 'xml'],
    ['/a/icon.svg', 'xml'],
    ['/a/script.pl', 'perl'],
    ['/a/run.ps1', 'powershell']
  ])('maps %s to %s', (filepath, expected) => {
    expect(languageIdFromPath(filepath)).toBe(expected)
  })

  it('is case-insensitive about the extension', () => {
    expect(languageIdFromPath('/a/README.MD')).toBe('markdown')
  })

  it('recognises dotfiles by name', () => {
    expect(languageIdFromPath('/home/m/.zshrc')).toBe('shell')
  })

  it('recognises special filenames', () => {
    expect(languageIdFromPath('/project/Dockerfile')).toBe('dockerfile')
    expect(languageIdFromPath('/project/Makefile')).toBe('shell')
    expect(languageIdFromPath('/project/Gemfile')).toBe('ruby')
    expect(languageIdFromPath('/project/Cargo.toml')).toBe('toml')
  })

  it('falls back to plaintext', () => {
    expect(languageIdFromPath('/a/LICENSE')).toBe('plaintext')
    expect(languageIdFromPath('/a/b.qqq')).toBe('plaintext')
  })

  it('handles windows separators', () => {
    expect(languageIdFromPath('C:\\src\\main.rs')).toBe('rust')
  })
})

describe('lspLanguageIdFromPath', () => {
  it('agrees with languageIdFromPath for known languages', () => {
    expect(lspLanguageIdFromPath('/a/b.ts')).toBe('typescript')
    expect(lspLanguageIdFromPath('/a/b.go')).toBe('go')
    expect(lspLanguageIdFromPath('/a/b.rs')).toBe('rust')
    expect(lspLanguageIdFromPath('/a/b.py')).toBe('python')
  })

  it('returns the extension for unknown languages instead of plaintext', () => {
    expect(lspLanguageIdFromPath('/a/b.nim')).toBe('nim')
    expect(lspLanguageIdFromPath('/a/b.zig')).toBe('zig')
    expect(lspLanguageIdFromPath('/a/b.haskell')).toBe('haskell')
  })

  // Main's half of this contract is in `userServers.spec.ts`.
  it('gives the id a user server declared by extension is matched on', () => {
    expect(
      ['hs', 'ex', 'erl', 'ml', 'clj', 'less', 'gd', 'ps1', 'pl'].map((ext) =>
        lspLanguageIdFromPath(`/a/b.${ext}`)
      )
    ).toEqual([
      'haskell',
      'elixir',
      'erlang',
      'ocaml',
      'clojure',
      'css',
      'gdscript',
      'powershell',
      'perl'
    ])
  })

  it('returns proper LSP ids for special filenames', () => {
    expect(lspLanguageIdFromPath('/project/go.mod')).toBe('go.mod')
    expect(lspLanguageIdFromPath('/project/go.sum')).toBe('go.sum')
    expect(lspLanguageIdFromPath('/project/Makefile')).toBe('makefile')
  })

  it('returns plaintext for extensionless files', () => {
    expect(lspLanguageIdFromPath('/a/LICENSE')).toBe('plaintext')
  })

  it('uses highlighting id for known filenames without LSP override', () => {
    expect(lspLanguageIdFromPath('/project/Dockerfile')).toBe('dockerfile')
    expect(lspLanguageIdFromPath('/project/Gemfile')).toBe('ruby')
    expect(lspLanguageIdFromPath('/project/Cargo.toml')).toBe('toml')
  })
})
