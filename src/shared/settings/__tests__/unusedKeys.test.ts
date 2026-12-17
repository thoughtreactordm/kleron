import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, it, expect } from 'vitest'
import { SETTINGS_DEFAULTS, type SettingsSchema } from '@shared/settings'

type SettingsKey = keyof SettingsSchema

const SRC_ROOT = join(__dirname, '../../..')

/** Directories excluded from runtime reference scanning (definitions and Settings UI). */
const EXCLUDED_DIRS = new Set(['shared/settings', 'renderer/src/components/settings'])

/**
 * Settings keys that legitimately have no direct quoted literal reference
 * outside `src/shared/settings/` and `src/renderer/src/components/settings/`.
 *
 * Keep this list minimal and remove entries once a key is wired directly or deleted.
 */
const ALLOWED_UNREFERENCED: Partial<Record<SettingsKey, string>> = {
  // Dynamic template-literal reads: `wellbeing.${id}.*` in stores/wellbeing.ts
  'wellbeing.hydration.enabled': 'read via `wellbeing.${id}.enabled` in stores/wellbeing.ts',
  'wellbeing.hydration.intervalMinutes':
    'read via `wellbeing.${id}.intervalMinutes` in stores/wellbeing.ts',
  'wellbeing.hydration.brutalMode': 'read via `wellbeing.${id}.brutalMode` in stores/wellbeing.ts',
  'wellbeing.posture.enabled': 'read via `wellbeing.${id}.enabled` in stores/wellbeing.ts',
  'wellbeing.posture.intervalMinutes':
    'read via `wellbeing.${id}.intervalMinutes` in stores/wellbeing.ts',
  'wellbeing.posture.brutalMode': 'read via `wellbeing.${id}.brutalMode` in stores/wellbeing.ts',
  'wellbeing.getUp.enabled': 'read via `wellbeing.${id}.enabled` in stores/wellbeing.ts',
  'wellbeing.getUp.intervalMinutes':
    'read via `wellbeing.${id}.intervalMinutes` in stores/wellbeing.ts',
  'wellbeing.getUp.brutalMode': 'read via `wellbeing.${id}.brutalMode` in stores/wellbeing.ts',

  // Dynamic template-literal reads: `chat.speech.stt.${key}` in composables/useSpeechToText.ts
  'chat.speech.stt.binaryPath': 'read via `chat.speech.stt.${key}` in useSpeechToText.ts',
  'chat.speech.stt.modelPath': 'read via `chat.speech.stt.${key}` in useSpeechToText.ts',

  // Dynamic template-literal reads: `chat.rolodex.marks.${kind}` in composables/useChatRolodex.ts
  'chat.rolodex.marks.user': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.reply': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.tools': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.error': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.plan': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.question': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.diff': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.artifact': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',
  'chat.rolodex.marks.image': 'read via `chat.rolodex.marks.${kind}` in useChatRolodex.ts',

  // Intentionally retained / reserved keys
  'chat.cursorSandbox': 'retired (hidden, WS11-10); kept so stored values still load',
  'familiar.keepAwake': 'reserved for Familiar squad scheduler (hidden, spec-familiar-squad §10.1)',
  'anthropic.apiKey': 'reserved keyring secret for Familiar runs billed on API credits'
}

const SOURCE_EXT = /\.(ts|tsx|vue|js|mjs|cjs)$/
const TEST_FILE = /\.(test|spec)\./

function collectRuntimeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      const rel = relative(SRC_ROOT, fullPath).replace(/\\/g, '/')
      if (EXCLUDED_DIRS.has(rel)) continue
      collectRuntimeFiles(fullPath, out)
    } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(entry.name)) {
      out.push(fullPath)
    }
  }
  return out
}

function loadRuntimeCorpus(): string {
  return collectRuntimeFiles(SRC_ROOT)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
}

function hasDirectReference(corpus: string, key: SettingsKey): boolean {
  return corpus.includes(`'${key}'`) || corpus.includes(`"${key}"`)
}

describe('settings runtime references', () => {
  const corpus = loadRuntimeCorpus()
  const allKeys = Object.keys(SETTINGS_DEFAULTS) as SettingsKey[]

  it('has at least one runtime reference for every non-allowlisted SettingsKey', () => {
    const unreferenced = allKeys.filter(
      (key) => !(key in ALLOWED_UNREFERENCED) && !hasDirectReference(corpus, key)
    )
    expect(
      unreferenced,
      'Dead setting(s) detected: wire up, delete, or add to ALLOWED_UNREFERENCED with a reason'
    ).toEqual([])
  })

  it('keeps ALLOWED_UNREFERENCED free of keys that now have direct runtime references', () => {
    const stale = (Object.keys(ALLOWED_UNREFERENCED) as SettingsKey[]).filter((key) =>
      hasDirectReference(corpus, key)
    )
    expect(
      stale,
      'These keys now have direct runtime references and can be removed from ALLOWED_UNREFERENCED'
    ).toEqual([])
  })
})
