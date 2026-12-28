// @vitest-environment node
//
// The remote channel allowlist (spec-kleron-remote D15) is the security
// boundary for Kleron Remote: the phone runs the real renderer against a
// shimmed `window.api`, so without this list `POST /rpc` would reach every
// channel in the contract — `fs:*` writes, `terminal:*`, `git:*` included.
//
// These tests exist so that cannot happen by accident. The contract is read
// from source (as src/preload/__tests__/contract.test.ts does, but from the one
// file, so this stays fast) and checked three ways:
//
// 1. Every allowed channel really exists in the contract — no stale or
//    mistyped entry silently allowing nothing, or worse, shadowing a rename.
// 2. The allowed sets match a literal list here, so widening remote reach
//    takes a deliberate edit in the test as well as in the allowlist.
// 3. The dangerous families are unreachable by prefix, so a newly added
//    `fs:*` or `terminal:*` channel is refused without anyone remembering to
//    come back here.
import path from 'path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  REMOTE_CONTROL_INVOKE,
  REMOTE_DENIED_PREFIXES,
  REMOTE_PREFIX_EXCEPTIONS,
  REMOTE_EVENTS,
  REMOTE_READ_INVOKE,
  REMOTE_SEND,
  REMOTE_SPACE_FREE_INVOKE,
  remoteEventAllowed,
  remoteInvokeAllowed,
  remoteNeedsSpace,
  remoteSendAllowed
} from '../allowlist'
import { SECRET_SETTING_KEYS, SETTINGS_DEFAULTS, isSecretSettingKey } from '../../settings'

const CONTRACT = path.resolve(__dirname, '../../ipc/contract.ts')

/** Channels declared in the contract's maps, read straight from its AST. */
function contractChannels(): Record<string, Set<string>> {
  const sf = ts.createSourceFile(CONTRACT, ts.sys.readFile(CONTRACT)!, ts.ScriptTarget.Latest, true)
  const out: Record<string, Set<string>> = {}
  for (const st of sf.statements) {
    if (!ts.isInterfaceDeclaration(st) || !/^Ipc\w+Map$/.test(st.name.text)) continue
    out[st.name.text] = new Set(
      st.members.flatMap((m) => (m.name && ts.isStringLiteral(m.name) ? [m.name.text] : []))
    )
  }
  return out
}

const maps = contractChannels()
const invokeChannels = maps.IpcInvokeMap
const sendChannels = maps.IpcSendMap
const eventChannels = maps.IpcEventMap

describe('the contract was read', () => {
  it('found all four maps with plausible sizes', () => {
    expect(Object.keys(maps).sort()).toEqual([
      'IpcEventMap',
      'IpcInvokeMap',
      'IpcSendMap',
      'IpcSendSyncMap'
    ])
    // Guards against the AST walk silently matching nothing after a refactor.
    expect(invokeChannels.size).toBeGreaterThan(300)
    expect(sendChannels.size).toBeGreaterThan(10)
    expect(eventChannels.size).toBeGreaterThan(50)
  })
})

describe('every allowed channel exists in the contract', () => {
  it.each([...REMOTE_READ_INVOKE, ...REMOTE_CONTROL_INVOKE])('invoke %s', (channel) => {
    expect(invokeChannels.has(channel)).toBe(true)
  })

  it.each([...REMOTE_SEND])('send %s', (channel) => {
    expect(sendChannels.has(channel)).toBe(true)
  })

  it.each([...REMOTE_EVENTS])('event %s', (channel) => {
    expect(eventChannels.has(channel)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The pinned sets. Changing remote reach means changing these lists too — that
// is the point: a reviewer sees the widening in the diff of this file.
// ---------------------------------------------------------------------------

describe('the allowed sets are exactly these', () => {
  it('read', () => {
    expect([...REMOTE_READ_INVOKE].sort()).toEqual(
      [
        'antigravity:listModels',
        'capabilities:detect',
        'chat:countSubagentRuns',
        'chat:getConversation',
        'chat:getMessages',
        'chat:listAgentRuns',
        'chat:listConversationSummaries',
        'chat:listConversations',
        'chat:listGroups',
        'chat:listSubagentRuns',
        'chat:searchMessages',
        'claudeStream:getActiveTurn',
        'claudeStream:getAgent',
        'claudeStream:delegateTasks',
        'claudeStream:isAlive',
        'claudeStream:lostResume',
        'httpAgentic:listModels',
        'kiro:listModels',
        'ollama:listModels',
        'settings:getAll',
        'settings:getOverrideKeys',
        'space:list',
        'spaces:list',
        'squad:asks',
        'squad:board',
        'squad:job',
        'squad:jobs',
        'squad:list',
        'squad:list-parked',
        'squad:roster',
        'squad:status',
        'squad:summary',
        'usage:get',
        'usage:getAll',
        'wiki:getBacklinks',
        'wiki:getIndex',
        'wiki:list',
        'wiki:read',
        'wiki:resolveLink',
        'wiki:search'
      ].sort()
    )
  })

  it('control', () => {
    expect([...REMOTE_CONTROL_INVOKE].sort()).toEqual(
      [
        'chat:addMessage',
        'chat:createConversation',
        'chat:updateConversation',
        'claudeStream:end',
        'claudeStream:interrupt',
        'claudeStream:respondToPermission',
        'chat:buildHandoffContext',
        'claudeStream:sendUser',
        'claudeStream:start',
        'space:open',
        'squad:act-ask',
        'squad:act-asks',
        'squad:answer-route',
        'squad:pause',
        'squad:retry-job',
        'squad:stop-job',
        'squad:stuck-to-todo'
      ].sort()
    )
  })

  it('send and events', () => {
    // Empty on purpose: a device makes no fire-and-forget calls in R0. The
    // reason `diag:report` left is on REMOTE_SEND, and the dispatch rule that
    // forced it is pinned in `src/main/ipc/__tests__/eventlessDispatch.test.ts`.
    expect([...REMOTE_SEND]).toEqual([])
    expect([...REMOTE_EVENTS].sort()).toEqual(
      [
        'chat:groups-changed',
        'checks:verify-chat',
        'familiar:changed',
        'kanban:changed',
        'model:changed',
        'parser:cost',
        'parser:event',
        'parser:handoff',
        'settings:changed',
        'squad:changed',
        'squad:thread-line',
        'stream:idle-end',
        'usage:update',
        'wiki:changed'
      ].sort()
    )
  })
})

// ---------------------------------------------------------------------------
// Default deny.
// ---------------------------------------------------------------------------

describe('default deny', () => {
  it('refuses every contract channel that is not listed, for both scopes', () => {
    const allowed = new Set<string>([...REMOTE_READ_INVOKE, ...REMOTE_CONTROL_INVOKE])
    const leaked = [...invokeChannels].filter(
      (c) =>
        !allowed.has(c) && (remoteInvokeAllowed('read', c) || remoteInvokeAllowed('control', c))
    )
    expect(leaked).toEqual([])
  })

  it('refuses every send and event that is not listed', () => {
    const sendLeaks = [...sendChannels].filter(
      (c) => !(REMOTE_SEND as readonly string[]).includes(c) && remoteSendAllowed('control', c)
    )
    const eventLeaks = [...eventChannels].filter(
      (c) => !(REMOTE_EVENTS as readonly string[]).includes(c) && remoteEventAllowed(c)
    )
    expect({ sendLeaks, eventLeaks }).toEqual({ sendLeaks: [], eventLeaks: [] })
  })

  it('refuses an unknown channel outright', () => {
    expect(remoteInvokeAllowed('control', 'fs:writeFile')).toBe(false)
    expect(remoteInvokeAllowed('control', 'not:a-channel')).toBe(false)
    expect(remoteEventAllowed('terminal:data')).toBe(false)
  })
})

describe('the dangerous families stay unreachable', () => {
  // By prefix, so a channel added to one of these families later is covered
  // without anyone having to remember this file.
  it.each([...REMOTE_DENIED_PREFIXES])('nothing under %s is allowed', (prefix) => {
    const reachable = [...invokeChannels, ...sendChannels, ...eventChannels].filter(
      (c) =>
        c.startsWith(prefix) &&
        (remoteInvokeAllowed('control', c) ||
          remoteSendAllowed('control', c) ||
          remoteEventAllowed(c))
    )
    // Only the exceptions listed on purpose (R1-7). A `space:` channel added
    // to the contract later is not among them, so it fails here.
    const allowed = (REMOTE_PREFIX_EXCEPTIONS as readonly string[]).filter((c) =>
      c.startsWith(prefix)
    )
    expect(reachable.sort()).toEqual(allowed.sort())
  })

  it('keeps the rest of the space family out', () => {
    // The three exceptions are a device reading which spaces exist and opening
    // one hidden. Everything that moves what the desktop is showing, stops a
    // space, or writes the registry stays denied.
    for (const channel of [
      'space:show',
      'space:hide',
      'space:suspend',
      'space:close',
      'spaces:remove',
      'spaces:rename',
      'spaces:upsert',
      'spaces:reveal'
    ]) {
      expect(invokeChannels.has(channel)).toBe(true)
      expect(remoteInvokeAllowed('control', channel)).toBe(false)
    }
  })

  it('never lets a device raise a chat permission mode (D10)', () => {
    // The single most important omission in the allowlist: a phone that could
    // call this could turn a chat to a bypass mode and then send to it.
    expect(invokeChannels.has('claudeStream:setPermissionMode')).toBe(true)
    expect(remoteInvokeAllowed('control', 'claudeStream:setPermissionMode')).toBe(false)
  })

  it('never lets a device delete chat history or change settings', () => {
    for (const channel of [
      'chat:deleteConversation',
      'chat:deleteMessage',
      'chat:pruneConversations',
      'settings:set',
      'settings:reset',
      'settings:writeFile',
      'settings:switchMode'
    ]) {
      expect(invokeChannels.has(channel)).toBe(true)
      expect(remoteInvokeAllowed('control', channel)).toBe(false)
    }
  })
})

describe('scope split', () => {
  it('gives control every read channel too', () => {
    for (const channel of REMOTE_READ_INVOKE) {
      expect(remoteInvokeAllowed('read', channel)).toBe(true)
      expect(remoteInvokeAllowed('control', channel)).toBe(true)
    }
  })

  it('withholds every control channel from a read device', () => {
    for (const channel of REMOTE_CONTROL_INVOKE) {
      expect(remoteInvokeAllowed('read', channel)).toBe(false)
      expect(remoteInvokeAllowed('control', channel)).toBe(true)
    }
  })

  it('keeps the two sets disjoint', () => {
    const read = new Set<string>(REMOTE_READ_INVOKE)
    expect([...REMOTE_CONTROL_INVOKE].filter((c) => read.has(c))).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Settings credentials.
//
// `settings:getAll` is the one read a remote device genuinely needs and that
// also carries credentials. The gateway adds no redaction of its own: it calls
// the same IPC handler the desktop does, and that handler blanks secrets with
// `redactSecrets` (src/main/ipc/settingsHandlers.ts:17, and :46 for the
// `settings:changed` event). These tests pin the assumption that makes
// allowing the channel safe, so the day it stops holding, this fails rather
// than a phone quietly receiving every token on the machine.
// ---------------------------------------------------------------------------

describe('settings credentials are covered by the existing secret redaction', () => {
  it('marks every credential-shaped setting as a secret key', () => {
    // A new API key added to settings must join SECRET_SETTING_KEYS, or
    // `redactSecrets` will not blank it and `settings:getAll` will leak it to
    // every renderer — the remote client included.
    const suspicious = Object.keys(SETTINGS_DEFAULTS).filter(
      (k) =>
        /token|apikey|secret|password/i.test(k) &&
        typeof SETTINGS_DEFAULTS[k as keyof typeof SETTINGS_DEFAULTS] === 'string'
    )
    expect(suspicious.length).toBeGreaterThan(0)
    expect(suspicious.filter((k) => !isSecretSettingKey(k))).toEqual([])
  })

  it('keeps settings:getAll the only settings read a device can reach', () => {
    // settings:get is not allowed, so there is no per-key path that could skip
    // the snapshot redaction; the writes are refused outright.
    expect(remoteInvokeAllowed('control', 'settings:get')).toBe(false)
    expect(remoteInvokeAllowed('read', 'settings:getAll')).toBe(true)
    for (const key of SECRET_SETTING_KEYS) {
      expect(isSecretSettingKey(key)).toBe(true)
    }
  })
})

describe('the channels answered without a space (R1-9)', () => {
  it('matches a literal list, so widening it takes a deliberate edit', () => {
    expect([...REMOTE_SPACE_FREE_INVOKE].sort()).toEqual([
      'settings:getAll',
      'space:list',
      'space:open',
      'spaces:list'
    ])
  })

  it('needs a space for everything else', () => {
    expect(remoteNeedsSpace('chat:listConversations')).toBe(true)
    expect(remoteNeedsSpace('space:close')).toBe(true)
    for (const channel of REMOTE_SPACE_FREE_INVOKE) {
      expect(remoteNeedsSpace(channel)).toBe(false)
    }
  })

  it('only exempts channels a device may call at all', () => {
    // The space requirement is a second gate, not a replacement for the scope
    // one: exempting a channel that is not on either allowlist would read as
    // "allowed without a space" when it is in fact refused outright.
    for (const channel of REMOTE_SPACE_FREE_INVOKE) {
      expect(remoteInvokeAllowed('control', channel)).toBe(true)
    }
  })
})
