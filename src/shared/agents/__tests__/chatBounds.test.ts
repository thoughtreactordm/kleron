import { describe, expect, it } from 'vitest'
import {
  brandEfforts,
  clampEffort,
  clampEffortForBrand,
  isThinkToggle,
  resolveEffectiveEffort,
  resolvePermissionMode,
  type EffortAgent
} from '../chatBounds'
import { CLAUDE_ADAPTER } from '../../adapters/claude'
import { CODEX_ADAPTER } from '../../adapters/codex'
import { CURSOR_ADAPTER } from '../../adapters/cursor'
import { OLLAMA_ADAPTER } from '../../adapters/ollama'
import { ANTIGRAVITY_ADAPTER } from '../../adapters/antigravity'

const claude: EffortAgent = { brand: 'claude', supportsEffort: true }
const codex: EffortAgent = { brand: 'openai', supportsEffort: true }
const lowOnly: EffortAgent = { brand: 'openai', supportsEffort: true, validEfforts: ['low'] }
const noEffort: EffortAgent = { brand: 'cursor', supportsEffort: false }

const shown = { pickerShown: true } as const
const hidden = { pickerShown: false } as const

describe('brandEfforts', () => {
  it('keeps max/ultracode Claude-only and never offers none by default', () => {
    expect(brandEfforts(claude)).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'])
    expect(brandEfforts(codex)).toEqual(['low', 'medium', 'high', 'xhigh'])
  })

  it('honours an explicit validEfforts list and agents without effort', () => {
    expect(brandEfforts(lowOnly)).toEqual(['low'])
    expect(brandEfforts(noEffort)).toEqual([])
  })
})

describe('clampEffort & clampEffortForBrand', () => {
  it('clamps Claude-only max/ultracode down to xhigh on non-Claude brands', () => {
    expect(clampEffortForBrand('max', 'claude')).toBe('max')
    expect(clampEffortForBrand('ultracode', 'claude')).toBe('ultracode')
    expect(clampEffortForBrand('max', 'openai')).toBe('xhigh')
    expect(clampEffortForBrand('ultracode', 'openai')).toBe('xhigh')
    expect(clampEffortForBrand('medium', 'openai')).toBe('medium')
    expect(clampEffortForBrand(null, 'claude')).toBeNull()
  })

  it('clamps against an explicit allowed list and returns null when unsupported', () => {
    expect(clampEffort('high', ['low', 'medium'])).toBe('medium')
    expect(clampEffort('none', ['low', 'medium'])).toBe('low')
    expect(clampEffort('medium', [])).toBeNull()
  })
})

describe('resolveEffectiveEffort', () => {
  it('passes everything through under an unlimited ceiling', () => {
    expect(resolveEffectiveEffort(claude, 'ultracode', { ceiling: 'unlimited', ...shown })).toBe(
      'ultracode'
    )
    expect(resolveEffectiveEffort(claude, null, { ceiling: 'unlimited', ...hidden })).toBeNull()
  })

  it('sends the agent default with the picker hidden and no ceiling', () => {
    expect(resolveEffectiveEffort(claude, 'high', { ceiling: 'unlimited', ...hidden })).toBeNull()
  })

  it('clamps a card effort of ultracode to a medium ceiling', () => {
    expect(resolveEffectiveEffort(claude, 'ultracode', { ceiling: 'medium', ...shown })).toBe(
      'medium'
    )
    expect(resolveEffectiveEffort(codex, 'max', { ceiling: 'medium', ...shown })).toBe('medium')
  })

  it('keeps a request already within the ceiling', () => {
    expect(resolveEffectiveEffort(claude, 'low', { ceiling: 'medium', ...shown })).toBe('low')
  })

  it('sends the ceiling instead of the agent default under a bounded ceiling', () => {
    expect(resolveEffectiveEffort(claude, null, { ceiling: 'medium', ...shown })).toBe('medium')
    expect(resolveEffectiveEffort(claude, undefined, { ceiling: 'high', ...shown })).toBe('high')
  })

  it('drops the composer selection when the picker is hidden', () => {
    expect(resolveEffectiveEffort(claude, 'low', { ceiling: 'medium', ...hidden })).toBe('medium')
  })

  it('clamps a Claude-only ceiling to the brand ceiling', () => {
    expect(resolveEffectiveEffort(codex, null, { ceiling: 'ultracode', ...hidden })).toBe('xhigh')
    expect(resolveEffectiveEffort(claude, null, { ceiling: 'max', ...hidden })).toBe('max')
  })

  it('falls to the highest supported level at or below the ceiling', () => {
    expect(resolveEffectiveEffort(lowOnly, 'xhigh', { ceiling: 'high', ...shown })).toBe('low')
  })

  it('leaves agents without effort support untouched', () => {
    expect(resolveEffectiveEffort(noEffort, null, { ceiling: 'medium', ...hidden })).toBeNull()
    expect(resolveEffectiveEffort(null, 'high', { ceiling: 'medium', ...hidden })).toBe('high')
  })
})

describe('Ollama thinking choices', () => {
  const toggle = {
    brand: 'ollama' as const,
    supportsEffort: true,
    validEfforts: ['none' as const, 'medium' as const]
  }

  it('sends exactly what was picked, whatever the ceiling', () => {
    const low = { ceiling: 'low' as const, ...shown }
    expect(resolveEffectiveEffort(toggle, 'medium', low)).toBe('medium')
    expect(resolveEffectiveEffort(toggle, 'none', low)).toBe('none')
    expect(resolveEffectiveEffort(toggle, null, low)).toBeNull()
    expect(resolveEffectiveEffort(toggle, 'high', low)).toBeNull()
    expect(resolveEffectiveEffort(toggle, 'none', { ceiling: 'low', ...hidden })).toBeNull()
  })

  it('does not carry Off over to an agent that has no Off', () => {
    const open = { ceiling: 'unlimited' as const, ...shown }
    expect(resolveEffectiveEffort(claude, 'none', open)).toBeNull()
  })

  it('tells a toggle from levels', () => {
    expect(isThinkToggle(toggle)).toBe(true)
    expect(isThinkToggle({ ...toggle, validEfforts: ['low', 'medium', 'high'] })).toBe(false)
    expect(isThinkToggle(claude)).toBe(false)
  })
})

describe('resolvePermissionMode', () => {
  it('resolves auto to default when disallowed, for brands with a Default mode', () => {
    expect(resolvePermissionMode('auto', false, CLAUDE_ADAPTER.capabilities.permissionModes)).toBe(
      'default'
    )
    expect(
      resolvePermissionMode('auto', false, ANTIGRAVITY_ADAPTER.capabilities.permissionModes)
    ).toBe('default')
    expect(resolvePermissionMode('auto', false, OLLAMA_ADAPTER.capabilities.permissionModes)).toBe(
      'default'
    )
    expect(resolvePermissionMode('auto', false, undefined)).toBe('default')
  })

  it('keeps auto when allowed, and leaves default/plan alone', () => {
    expect(resolvePermissionMode('auto', true, CLAUDE_ADAPTER.capabilities.permissionModes)).toBe(
      'auto'
    )
    expect(resolvePermissionMode('plan', false, CLAUDE_ADAPTER.capabilities.permissionModes)).toBe(
      'plan'
    )
    expect(
      resolvePermissionMode('default', false, CLAUDE_ADAPTER.capabilities.permissionModes)
    ).toBe('default')
  })

  it('falls Codex back to Default on App Server, and keeps Cursor on auto (no Default mode)', () => {
    expect(resolvePermissionMode('auto', false, CODEX_ADAPTER.capabilities.permissionModes)).toBe(
      'default'
    )
    expect(resolvePermissionMode('auto', false, CURSOR_ADAPTER.capabilities.permissionModes)).toBe(
      'auto'
    )
  })
})
