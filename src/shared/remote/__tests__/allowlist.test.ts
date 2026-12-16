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
  REMOTE_EVENTS,
  REMOTE_READ_INVOKE,
  REMOTE_REDACTED_SETTINGS,
  REMOTE_SEND,
  redactSettingsForRemote,
  remoteEventAllowed,
  remoteInvokeAllowed,
  remoteSendAllowed
} from '../allowlist'
import { SETTINGS_DEFAULTS } from '../../settings'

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

  it.each([...REMOTE_REDACTED_SETTINGS])('redacted setting %s', (key) => {
    expect(key in SETTINGS_DEFAULTS).toBe(true)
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
        'claudeStream:isAlive',
        'httpAgentic:listModels',
        'kiro:listModels',
        'ollama:listModels',
        'settings:getAll',
        'settings:getOverrideKeys',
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
        'claudeStream:sendUser',
        'claudeStream:start',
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
    expect([...REMOTE_SEND]).toEqual(['diag:report'])
    expect([...REMOTE_EVENTS].sort()).toEqual(
      [
        'chat:groups-changed',
        'checks:verify-chat',
        'familiar:changed',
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
    expect(reachable).toEqual([])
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
// Settings redaction. Settings hold API tokens in plain settings.json, and the
// client cannot boot without reading settings, so the gateway blanks them.
// ---------------------------------------------------------------------------

describe('settings redaction', () => {
  it('blanks every credential key and leaves the rest alone', () => {
    const settings = {
      ...SETTINGS_DEFAULTS,
      'openrouter.apiKey': 'sk-or-secret',
      'anthropic.apiKey': 'sk-ant-secret',
      'notifications.ntfy.token': 'tk_secret',
      'familiar.connector.discord.token': 'discord-secret',
      'trackers.jira.token': 'jira-secret',
      'trackers.github.token': 'gh-secret',
      'trackers.linear.apiKey': 'lin-secret',
      'vercelGateway.apiKey': 'vg-secret',
      'typesafe.apiKey': 'ts-secret',
      'antigravity.geminiApiKey': 'gem-secret'
    }
    const redacted = redactSettingsForRemote(settings)

    for (const key of REMOTE_REDACTED_SETTINGS) expect(redacted[key]).toBe('')
    // A representative non-secret setting survives untouched.
    expect(redacted['notifications.ntfy.server']).toBe(settings['notifications.ntfy.server'])
    // The caller's own object is not mutated.
    expect(settings['openrouter.apiKey']).toBe('sk-or-secret')
  })

  it('covers every string setting whose name looks like a credential', () => {
    // A new API key added to settings must be added to the redaction list.
    // Catching it by name here is crude, but it fails loudly on the PR that
    // introduces the key rather than months later on a paired phone.
    const suspicious = Object.keys(SETTINGS_DEFAULTS).filter(
      (k) =>
        /token|apikey|secret|password/i.test(k) &&
        typeof SETTINGS_DEFAULTS[k as keyof typeof SETTINGS_DEFAULTS] === 'string'
    )
    const missing = suspicious.filter(
      (k) => !(REMOTE_REDACTED_SETTINGS as readonly string[]).includes(k)
    )
    expect(missing).toEqual([])
  })
})
