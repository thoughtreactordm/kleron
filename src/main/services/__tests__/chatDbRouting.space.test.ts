import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { chatDbRouter } from '../chatDbRouting'
import { boundRoot, chatToolScope, toolRoot } from '../../kleron-tools/core'
import { buildSingleFolderWorkspace, openSpace, runInSpace, showSpace } from '../projectState'
import { closeAllSpaces } from './spaceFixtures'

/**
 * A chat started from a phone belongs to the space the phone was looking at
 * (spec-kleron-remote §3.8, R1-8) — not to whichever space the desktop happens
 * to be showing.
 *
 * This is the chain R1-8 rests on, which is shorter than it looks: the gateway
 * runs the request inside `runInSpace`, the router's "visible project" is
 * `getPmRoot`, and that reads the request's space first (R1-5). So a chat
 * created from the phone is pinned to its own space's db at creation, and the
 * tool scope its session starts with follows from that pin. The test is here
 * because nothing in either module mentions the other, and a refactor that
 * re-pointed the router at the window's own visible space would silently send
 * a phone's chats — and its agent's board and wiki writes — into the wrong
 * project.
 */
const A = path.resolve('/work/space-a')
const B = path.resolve('/work/space-b')
const CHAT = 'conv-from-the-phone'

afterEach(() => {
  chatDbRouter.forget(CHAT)
  closeAllSpaces()
})

function open(id: string, folder: string): void {
  openSpace(id, 'project', buildSingleFolderWorkspace(folder)!)
}

/** Two live spaces with A on screen, as a desktop looks while a phone calls. */
function twoSpaces(): void {
  open('a', A)
  open('b', B)
  showSpace('a')
}

describe('a chat created from a phone (R1-8)', () => {
  it('is created in the space the request names, not the visible one', () => {
    twoSpaces()
    const key = runInSpace('b', () => chatDbRouter.scopeKey(undefined))
    expect(key).toBe(B)
  })

  it('keeps that space once pinned, from outside the request too', () => {
    twoSpaces()
    runInSpace('b', () => chatDbRouter.pin(chatDbRouter.scopeKey(undefined), [CHAT]))
    // The agent's tools run long after the request that started them, with the
    // desktop still showing A.
    expect(chatDbRouter.projectFor(CHAT)).toBe(B)
    expect(chatDbRouter.spaceRootOf(CHAT)).toBe(B)
    expect(chatDbRouter.isHubChat(CHAT)).toBe(false)
  })

  it('binds its session tools to that space while the desktop shows another', () => {
    twoSpaces()
    runInSpace('b', () => chatDbRouter.pin(chatDbRouter.scopeKey(undefined), [CHAT]))
    const scope = chatToolScope({ conversationId: CHAT })
    expect(scope).toEqual({ spaceRoot: B, hub: false })
    // The end of the chain R1-8 names: what the agent's board and wiki tools
    // resolve against. Read from outside the request, as a tool call made
    // after the turn is handed over would read it, with A on screen.
    expect(boundRoot(scope)).toBe(B)
    expect(toolRoot(scope)).toBe(B)
  })

  it('still names its own space when the session starts inside the request', () => {
    // The start is dispatched inside `runInSpace`, so `chatToolScope` resolves
    // there as well — including for a conversation the router has not seen,
    // which would otherwise take the visible space.
    twoSpaces()
    const scope = runInSpace('b', () => chatToolScope({ conversationId: 'never-seen' }))
    expect(scope).toEqual({ spaceRoot: B, hub: false })
  })

  it('leaves a Hub-scope chat alone: it has no space of its own', () => {
    // No longer reachable from a phone — the create guard drops `scope`
    // outright (R1-8) — but still reachable from the desktop, and the
    // isolation is what makes dropping it safe: were a Hub key to resolve to
    // the request's space, a phone's chats would land in the Hub's db the
    // moment anything handed `'hub'` back. The router has to keep the Hub's db
    // the Hub's whatever space the request names.
    twoSpaces()
    const key = runInSpace('b', () => chatDbRouter.scopeKey('hub'))
    expect(key).not.toBe(B)
    runInSpace('b', () => chatDbRouter.pin(key, [CHAT]))
    expect(chatDbRouter.isHubChat(CHAT)).toBe(true)
    expect(chatDbRouter.spaceRootOf(CHAT)).toBeUndefined()
  })

  it('drops a call for a chat whose space was closed mid-flight', () => {
    // The phone's space can go away while a turn is in the air: the write must
    // not land in whatever the desktop is showing now.
    twoSpaces()
    runInSpace('b', () => chatDbRouter.pin(chatDbRouter.scopeKey(undefined), [CHAT]))
    closeAllSpaces()
    open('a', A)
    showSpace('a')
    expect(chatDbRouter.projectFor(CHAT)).toBeNull()
  })
})
