// notifications/ntfy.ts — the ntfy push relay, a channel of the notifications
// layer (spec-notifications N3; moved from familiar/push.ts, spec-familiar-p3
// P9). Electron-free, so it tests without a window. Callers build the content
// to N7: a type line, the agent brand and the project folder, never chat
// titles, prompts, output, diffs or file names. Delivery retries once, then
// throws why; the service only logs it (the console tee lands it in
// diagnostics.jsonl).

export const DEFAULT_PUSH_SERVER = 'https://ntfy.sh'

const PUSH_TIMEOUT_MS = 10_000

/** Where pushes go, read from SecretsService when one is sent. */
export interface NtfyConfig {
  /** The relay's base URL; empty is ntfy.sh. */
  server: string
  topic: string
  /** Optional bearer token. */
  token: string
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

/** Settings → Notifications → Send test: works with ntfy off, so you can try it first. */
export async function sendTestPush(
  config: NtfyConfig,
  fetchImpl: PushFetch = fetch
): Promise<void> {
  const topic = config.topic.trim()
  if (!topic) throw new Error('Save an ntfy topic first.')
  await sendPush(
    config,
    {
      topic,
      title: 'Kleron: test push',
      message: 'Push works. Whatever needs you while you are away lands here.',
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
  config: Pick<NtfyConfig, 'server' | 'token'>,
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
      // surfaced: kept in `last` and thrown after the retry attempts
      last = err
    }
  }
  throw last instanceof Error ? last : new Error(String(last))
}
