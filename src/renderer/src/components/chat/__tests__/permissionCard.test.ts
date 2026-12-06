import { describe, it, expect } from 'vitest'
import type { PermissionRequest } from '@shared/streamEvents'
import type { PermissionOption } from '@shared/permissions'
import { modelWritePreview, permissionCardActions } from '../permissionCard'

const base: PermissionRequest = { requestId: 'r1', toolName: 'shell', toolInput: { cmd: 'ls' } }

const ACP_OPTIONS: PermissionOption[] = [
  { optionId: 'allow-once', name: 'Yes', kind: 'allow_once' },
  { optionId: 'allow-always', name: 'Always', kind: 'allow_always' },
  { optionId: 'reject-once', name: 'No', kind: 'reject_once' },
  { optionId: 'reject-always', name: 'Never', kind: 'reject_always' }
]

describe('permissionCardActions', () => {
  it('falls back to the legacy allow/deny row without options', () => {
    expect(permissionCardActions(base)).toEqual({ kind: 'legacy' })
  })

  it('renders exactly the supplied once-options, in order, hiding *_always', () => {
    expect(permissionCardActions({ ...base, options: ACP_OPTIONS })).toEqual({
      kind: 'options',
      options: [ACP_OPTIONS[0], ACP_OPTIONS[2]],
      cancel: false
    })
  })

  it('keeps the agent’s names and never synthesizes an allow', () => {
    const actions = permissionCardActions({
      ...base,
      options: [{ optionId: 'n', name: 'Reject', kind: 'reject_once' }]
    })
    expect(actions).toEqual({
      kind: 'options',
      options: [{ optionId: 'n', name: 'Reject', kind: 'reject_once' }],
      cancel: false
    })
  })

  it('offers only cancel when hiding leaves no once-option', () => {
    const actions = permissionCardActions({
      ...base,
      options: [ACP_OPTIONS[1], ACP_OPTIONS[3]]
    })
    expect(actions).toEqual({ kind: 'options', options: [], cancel: true })
  })

  it('adds cancel when the agent offered no reject_once', () => {
    const actions = permissionCardActions({ ...base, options: [ACP_OPTIONS[0]] })
    expect(actions).toEqual({ kind: 'options', options: [ACP_OPTIONS[0]], cancel: true })
  })

  it('renders policyDenied as denied, ahead of any allow option', () => {
    const actions = permissionCardActions({
      ...base,
      options: ACP_OPTIONS,
      policyDenied: { reason: 'rm -rf is blocked' }
    })
    expect(actions).toEqual({ kind: 'policyDenied', reason: 'rm -rf is blocked' })
  })
})

describe('modelWritePreview', () => {
  const req = (toolName: string, toolInput: Record<string, unknown>): PermissionRequest => ({
    requestId: 'r1',
    toolName,
    toolInput
  })

  it('reads the record and its field changes from a kleron_model_write request', () => {
    expect(
      modelWritePreview(
        req('kleron_model_write', {
          ref: 'product/chef-knife',
          title: "Chef's knife",
          typeLabel: 'Product',
          create: false,
          changes: [{ field: 'stock', before: 42, after: 40 }, 'junk']
        })
      )
    ).toEqual({
      ref: 'product/chef-knife',
      title: "Chef's knife",
      typeLabel: 'Product',
      create: false,
      changes: [{ field: 'stock', before: 42, after: 40 }]
    })
  })

  it('is null for other tools or a malformed input, so the card shows the raw input', () => {
    expect(modelWritePreview(req('kleron_wiki_update', { ref: 'a/b', changes: [] }))).toBeNull()
    expect(modelWritePreview(req('kleron_model_write', { ref: 'a/b' }))).toBeNull()
  })
})
