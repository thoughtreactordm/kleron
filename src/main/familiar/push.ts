// familiar/push.ts — the ntfy push relay (spec-familiar-p3 P9, §4.5).
// Electron-free, so it tests without a window. A notice becomes an ntfy JSON
// publish: its title, a count line of what waits on you, a priority and tags.
// Never its body, payload, diff or file names (spec-familiar §9). Delivery
// retries once, then logs (the console tee lands it in diagnostics.jsonl);
// it never throws into a run.

import type { FamiliarNotice, FamiliarPushEvent } from '../../shared/familiar/types'

export const DEFAULT_PUSH_SERVER = 'https://ntfy.sh'

const PUSH_TIMEOUT_MS = 10_000

/** Where pushes go, read from settings and SecretsService when one is sent. */
export interface PushConfig {
  /** `familiar.push.enabled`. */
  enabled: boolean
  /** The relay's base URL; empty is ntfy.sh. */
  server: string
  topic: string
  /** Optional bearer token. */
  token: string
  /** Each event's own switch. */
  events: Record<FamiliarPushEvent, boolean>
}

/** An ntfy JSON publish (`POST <server>/`). */
export interface PushMessage {
  topic: string
  title: string
  message: string
  /** ntfy's 1 (min) … 5 (max); 3 is the default. */
  priority: number
  tags: string[]
}

export type PushFetch = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status'>>

const TAGS: Record<FamiliarPushEvent, string> = {
  approval: 'raised_hand',
  parked: 'warning',
  finished: 'white_check_mark',
  brief: 'newspaper'
}

/** "2 approvals and 1 parked run wait on you." */
export function waitingLine(waiting: FamiliarNotice['waiting']): string {
  const parts = [
    plural(waiting?.approvals ?? 0, 'approval'),
    plural(waiting?.parked ?? 0, 'parked run')
  ].filter(Boolean)
  if (!parts.length) return 'Nothing waits on you.'
  const total = (waiting?.approvals ?? 0) + (waiting?.parked ?? 0)
  return `${parts.join(' and ')} ${total === 1 ? 'waits' : 'wait'} on you.`
}

function plural(n: number, noun: string): string {
  return n ? `${n} ${noun}${n === 1 ? '' : 's'}` : ''
}

/** The publish for a notice, or null when it isn't a push or its switch is off. */
export function pushMessage(notice: FamiliarNotice, config: PushConfig): PushMessage | null {
  const event = notice.push
  if (!event || !config.enabled || !config.events[event] || !config.topic.trim()) return null
  return {
    topic: config.topic.trim(),
    title: notice.title,
    message: waitingLine(notice.waiting),
    priority: event === 'approval' ? 4 : 3,
    tags: [TAGS[event]]
  }
}

/** Settings → Familiar → Send test: works with push off, so you can try it first. */
export async function sendTestPush(
  config: Pick<PushConfig, 'server' | 'topic' | 'token'>,
  name: string,
  fetchImpl: PushFetch = fetch
): Promise<void> {
  const topic = config.topic.trim()
  if (!topic) throw new Error('Save a push topic first.')
  await sendPush(
    config,
    {
      topic,
      title: `${name}: test push`,
      message: 'Push works. Approvals, parked runs, finished requests and the brief land here.',
      priority: 3,
      tags: ['bell']
    },
    fetchImpl
  )
}

/** The relay's base URL, checked: http(s) only, no trailing slash. */
export function pushServer(server: string): string {
  const raw = server.trim() || DEFAULT_PUSH_SERVER
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`"${raw}" isn't a URL. Use the relay's address, like ${DEFAULT_PUSH_SERVER}.`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`The push server must be an http or https URL, not ${url.protocol}`)
  }
  return url.toString().replace(/\/+$/, '')
}

/** POST one publish, retrying once. Throws why the second try failed. */
export async function sendPush(
  config: Pick<PushConfig, 'server' | 'token'>,
  message: PushMessage,
  fetchImpl: PushFetch = fetch
): Promise<void> {
  const url = `${pushServer(config.server)}/`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.token.trim()) headers.Authorization = `Bearer ${config.token.trim()}`
  const body = JSON.stringify(message)
  let last: unknown = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS)
      })
      if (res.ok) return
      last = new Error(
        res.status === 401 || res.status === 403
          ? `The relay refused the token (HTTP ${res.status}).`
          : `The relay answered HTTP ${res.status}.`
      )
    } catch (err) {
      last = err
    }
  }
  throw last instanceof Error ? last : new Error(String(last))
}

/** Send a notice to push if it's one, in the background; a failure only logs. */
export function deliverPush(
  notice: FamiliarNotice,
  config: PushConfig,
  fetchImpl: PushFetch = fetch
): Promise<void> {
  const message = pushMessage(notice, config)
  if (!message) return Promise.resolve()
  return sendPush(config, message, fetchImpl).catch((err) => {
    console.warn(
      `[familiar] push "${notice.push}" failed:`,
      err instanceof Error ? err.message : err
    )
  })
}
