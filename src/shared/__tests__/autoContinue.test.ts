import { describe, expect, it } from 'vitest'
import type { ChatMessagePart } from '../chat'
import type { SessionStopReason } from '../sessionStop'
import {
  AUTO_CONTINUE_LIMIT,
  autoContinuesInARow,
  refusesAutoContinue,
  type AutoContinueFacts
} from '../autoContinue'

const OK: AutoContinueFacts = {
  cutOff: { reason: 'error-reap', died: true },
  on: true,
  waiting: true,
  readOnly: false,
  queued: 0,
  attempts: 0,
  canResume: true,
  folderExists: true,
  sameFolder: true
}
const refused = (change: Partial<AutoContinueFacts>): ReturnType<typeof refusesAutoContinue> =>
  refusesAutoContinue({ ...OK, ...change })

describe('when Kleron may continue a cut-off turn', () => {
  it('continues after a crash, and after a lost worktree whose folder is back', () => {
    expect(refused({})).toBeNull()
    expect(refused({ cutOff: { reason: 'worktree-lost' } })).toBeNull()
    expect(refused({ attempts: AUTO_CONTINUE_LIMIT - 1 })).toBeNull()
  })

  it.each<SessionStopReason>([
    'user-stop',
    'push-queued',
    'cleared',
    'retry',
    'deleted',
    'model-switch',
    'fafo-change',
    'space-closed',
    'app-quit',
    'job-ended',
    'idle',
    'superseded'
  ])('never after %s', (reason) => {
    expect(refused({ cutOff: { reason, died: true } })).toBe('not-a-failure')
  })

  it('never after an error that is not known to be a crash', () => {
    expect(refused({ cutOff: { reason: 'error-reap' } })).toBe('unknown-error')
  })

  it.each<[string, Partial<AutoContinueFacts>, string]>([
    ['with the switch off', { on: false }, 'off'],
    ['once the chat has moved on', { waiting: false }, 'moved-on'],
    ['in a read-only chat', { readOnly: true }, 'read-only'],
    ['with a message queued', { queued: 1 }, 'message-waiting'],
    ['past the limit', { attempts: AUTO_CONTINUE_LIMIT }, 'limit'],
    ['without a session to resume', { canResume: false }, 'no-session'],
    ['without its folder', { folderExists: false }, 'folder-missing'],
    ['in another folder', { sameFolder: false }, 'folder-changed']
  ])('never %s', (_name, change, why) => {
    expect(refused(change)).toBe(why)
  })

  it.each(Object.keys(OK).filter((key) => key !== 'cutOff') as (keyof AutoContinueFacts)[])(
    'never when it does not know "%s"',
    (key) => {
      expect(refused({ [key]: undefined })).not.toBeNull()
    }
  )
})

describe('attempts in a row', () => {
  const auto = { role: 'user', parts: [{ type: 'auto-continue', attempt: 1 }] as ChatMessagePart[] }
  const typed = { role: 'user' }
  const reply = { role: 'agent' }
  const marker = { role: 'system' }

  it("counts back to the user's last message", () => {
    expect(autoContinuesInARow([typed, reply, marker], false)).toBe(0)
    expect(autoContinuesInARow([typed, marker, auto, reply, marker, auto, marker], false)).toBe(2)
    expect(autoContinuesInARow([auto, marker, typed, marker, auto, marker], false)).toBe(1)
  })

  it('is unknown when that message is not loaded', () => {
    expect(autoContinuesInARow([marker, auto, marker], true)).toBeUndefined()
    expect(autoContinuesInARow([typed, auto, marker], true)).toBe(1)
  })
})
