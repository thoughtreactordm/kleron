// connectors/discord/rest.ts — Discord's REST API over the global `fetch`
// (spec-familiar-connectors C5, §3.4). Each route runs one request at a time
// and waits on its `X-RateLimit-*` bucket; a 429 is waited out (`retry_after`)
// and tried again. Errors name the route with interaction and webhook tokens
// redacted: they travel in the URL and are credentials for 15 minutes (§2.1).

import { errorMessage } from '../../../../shared/errorStrategy'

export const DISCORD_API = 'https://discord.com/api/v10'

const USER_AGENT = 'DiscordBot (https://github.com/kleron, 1) Kleron'

/** Tries per request, the 429s included. */
const MAX_TRIES = 4

export type DiscordFetch = (
  url: string,
  init: RequestInit
) => Promise<Pick<Response, 'ok' | 'status' | 'headers' | 'text'>>

/** A non-2xx answer. `code` is Discord's own JSON error code when it sent one. */
export class DiscordHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | null,
    message: string
  ) {
    super(message)
    this.name = 'DiscordHttpError'
  }
}

export const isHttpError = (err: unknown, status?: number): err is DiscordHttpError =>
  err instanceof DiscordHttpError && (status === undefined || err.status === status)

// ── The slices of Discord's objects Kleron reads ──────────────────────────────

export interface DiscordUser {
  id: string
  username?: string
  bot?: boolean
}

export interface DiscordMessage {
  id: string
  channel_id: string
  content: string
  author: DiscordUser
  webhook_id?: string
  attachments?: unknown[]
  /** The thread started from this message, when there is one. */
  thread?: { id: string }
}

export interface DiscordChannel {
  id: string
  type: number
  parent_id?: string | null
}

export interface DiscordCommand {
  name: string
  description: string
  type: 1
  options?: {
    type: 3
    name: string
    description: string
    required?: boolean
    autocomplete?: boolean
  }[]
}

export interface RestDeps {
  token: string
  fetch?: DiscordFetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

interface Bucket {
  remaining: number
  resetAt: number
}

/** A path that carries its own webhook or interaction token, so it needs no bot token. */
const TOKEN_PATH = /^\/(?:interactions|webhooks)\/\d+\/[^/?]+/

/** `/interactions/<id>/<token>/…` and `/webhooks/<id>/<token>/…` with the token hidden. */
export function redactPath(path: string): string {
  return path.replace(/^(\/(?:interactions|webhooks)\/\d+\/)[^/?]+/, '$1<token>')
}

/**
 * The rate-limit route: method, the path with ids and tokens templated, and
 * its major parameter (the channel, guild or webhook), which Discord keys
 * buckets by.
 */
export function routeKey(method: string, path: string): string {
  const major = /^\/(?:channels|guilds|webhooks)\/(\d+)/.exec(path)?.[1] ?? ''
  const template = redactPath(path.split('?')[0]).replace(/\d{15,}/g, ':id')
  return `${method} ${template}${major && `#${major}`}`
}

export class DiscordRest {
  private readonly fetchImpl: DiscordFetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  /** Route → the bucket Discord says it shares. */
  private readonly routeBuckets = new Map<string, string>()
  private readonly buckets = new Map<string, Bucket>()
  /** Requests on one route go one at a time, so the bucket's count holds. */
  private readonly lanes = new Map<string, Promise<unknown>>()
  private globalUntil = 0

  constructor(private readonly deps: RestDeps) {
    this.fetchImpl = deps.fetch ?? fetch
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = deps.now ?? Date.now
  }

  request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const route = routeKey(method, path)
    const prior = this.lanes.get(route) ?? Promise.resolve()
    const run = prior
      .catch(() => {
        // the earlier request's failure goes to its own caller; this one just waits its turn
      })
      .then(() => this.send<T>(route, method, path, body))
    this.lanes.set(route, run)
    // Drop a finished lane, unless another request queued behind it.
    void run.then(
      () => this.lanes.get(route) === run && this.lanes.delete(route),
      () => this.lanes.get(route) === run && this.lanes.delete(route)
    )
    return run
  }

  private async send<T>(route: string, method: string, path: string, body: unknown): Promise<T> {
    for (let tries = 1; ; tries++) {
      const wait = this.waitFor(route)
      if (wait > 0) await this.sleep(wait)
      let res: Awaited<ReturnType<DiscordFetch>>
      try {
        res = await this.fetchImpl(DISCORD_API + path, {
          method,
          headers: {
            // A webhook or interaction token in the path is the credential itself.
            ...(!TOKEN_PATH.test(path) && { Authorization: `Bot ${this.deps.token}` }),
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT
          },
          ...(body !== undefined && { body: JSON.stringify(body) })
        })
      } catch (err) {
        throw new Error(`${method} ${redactPath(path)} failed: ${errorMessage(err)}`)
      }
      this.learn(route, res.headers)
      const text = await res.text()
      const json = parseJson(text)
      if (res.status === 429) {
        const ms = retryAfterMs(json, res.headers)
        if (json?.global || res.headers.get('x-ratelimit-global')) {
          this.globalUntil = this.now() + ms
        } else {
          this.limit(route, ms)
        }
        if (tries >= MAX_TRIES) {
          throw new DiscordHttpError(
            429,
            null,
            `${method} ${redactPath(path)}: still rate limited after ${MAX_TRIES} tries`
          )
        }
        await this.sleep(ms)
        continue
      }
      if (!res.ok) {
        const code = typeof json?.code === 'number' ? json.code : null
        const why = typeof json?.message === 'string' ? json.message : text.slice(0, 200)
        throw new DiscordHttpError(
          res.status,
          code,
          `${method} ${redactPath(path)} → ${res.status}${why ? `: ${why}` : ''}`
        )
      }
      return json as T
    }
  }

  /** Milliseconds to hold off: the global limit, or this route's spent bucket. */
  private waitFor(route: string): number {
    const now = this.now()
    let wait = Math.max(0, this.globalUntil - now)
    const id = this.routeBuckets.get(route)
    const bucket = id && this.buckets.get(bucketKey(id, route))
    if (bucket && bucket.remaining <= 0 && bucket.resetAt > now) {
      wait = Math.max(wait, bucket.resetAt - now)
    }
    return wait
  }

  private learn(route: string, headers: Headers): void {
    const id = headers.get('x-ratelimit-bucket')
    if (!id) return
    this.routeBuckets.set(route, id)
    const remaining = Number(headers.get('x-ratelimit-remaining'))
    const resetAfter = Number(headers.get('x-ratelimit-reset-after'))
    if (!Number.isFinite(remaining) || !Number.isFinite(resetAfter)) return
    this.buckets.set(bucketKey(id, route), {
      remaining,
      resetAt: this.now() + Math.ceil(resetAfter * 1000)
    })
  }

  private limit(route: string, ms: number): void {
    const id = this.routeBuckets.get(route) ?? route
    this.routeBuckets.set(route, id)
    this.buckets.set(bucketKey(id, route), { remaining: 0, resetAt: this.now() + ms })
  }

  // ── Endpoints ───────────────────────────────────────────────────────────────

  gatewayBot(): Promise<{ url: string }> {
    return this.request('GET', '/gateway/bot')
  }

  /** The bot's own user: checks the token. */
  me(): Promise<DiscordUser> {
    return this.request('GET', '/users/@me')
  }

  /** The bot's application: its id builds the invite link. */
  application(): Promise<{ id: string; name?: string }> {
    return this.request('GET', '/oauth2/applications/@me')
  }

  /** The servers the bot is in (the first 200, far more than a private server needs). */
  guilds(): Promise<{ id: string; name?: string }[]> {
    return this.request('GET', '/users/@me/guilds')
  }

  createMessage(channelId: string, payload: object): Promise<DiscordMessage> {
    return this.request('POST', `/channels/${channelId}/messages`, payload)
  }

  editMessage(channelId: string, messageId: string, payload: object): Promise<DiscordMessage> {
    return this.request('PATCH', `/channels/${channelId}/messages/${messageId}`, payload)
  }

  /** A public thread from a message. Its id is the message's id (§2.1). */
  startThread(channelId: string, messageId: string, name: string): Promise<DiscordChannel> {
    return this.request('POST', `/channels/${channelId}/messages/${messageId}/threads`, {
      name,
      auto_archive_duration: 1440
    })
  }

  getChannel(channelId: string): Promise<DiscordChannel> {
    return this.request('GET', `/channels/${channelId}`)
  }

  /** Newest first, as Discord sends them. */
  listMessages(
    channelId: string,
    query: { after?: string; limit: number }
  ): Promise<DiscordMessage[]> {
    const after = query.after ? `after=${query.after}&` : ''
    return this.request('GET', `/channels/${channelId}/messages?${after}limit=${query.limit}`)
  }

  activeThreads(guildId: string): Promise<{ threads: DiscordChannel[] }> {
    return this.request('GET', `/guilds/${guildId}/threads/active`)
  }

  /** Replace the guild's commands; applies at once (§2.1). */
  putGuildCommands(appId: string, guildId: string, commands: DiscordCommand[]): Promise<unknown> {
    return this.request('PUT', `/applications/${appId}/guilds/${guildId}/commands`, commands)
  }

  interactionCallback(id: string, token: string, body: object): Promise<unknown> {
    return this.request('POST', `/interactions/${id}/${token}/callback`, body)
  }

  /** Edit the answer to an interaction that was deferred. */
  editOriginal(appId: string, token: string, payload: object): Promise<unknown> {
    return this.request('PATCH', `/webhooks/${appId}/${token}/messages/@original`, payload)
  }

  /** A channel webhook (needs Manage Webhooks). `avatar` is a PNG data URI. */
  createWebhook(
    channelId: string,
    body: { name: string; avatar?: string | null }
  ): Promise<DiscordWebhook> {
    return this.request('POST', `/channels/${channelId}/webhooks`, body)
  }

  /** Rename a webhook or replace its avatar (needs Manage Webhooks). */
  modifyWebhook(
    webhookId: string,
    body: { name?: string; avatar?: string | null }
  ): Promise<DiscordWebhook> {
    return this.request('PATCH', `/webhooks/${webhookId}`, body)
  }

  /** Post through a webhook, waiting for the message so it can be referred to. */
  executeWebhook(webhookId: string, token: string, payload: object): Promise<DiscordMessage> {
    return this.request('POST', `/webhooks/${webhookId}/${token}?wait=true`, payload)
  }
}

/** The slice of a webhook Kleron reads. `avatar` is the hash its CDN URL is built from. */
export interface DiscordWebhook {
  id: string
  token?: string
  avatar?: string | null
}

/** Where Discord serves a webhook's avatar: a URL it can fetch for an embed author's icon. */
export function webhookAvatarUrl(hook: DiscordWebhook): string | null {
  return hook.avatar ? `https://cdn.discordapp.com/avatars/${hook.id}/${hook.avatar}.png` : null
}

/** A bucket is shared per major parameter, so one channel's limit never holds up another's. */
function bucketKey(id: string, route: string): string {
  const major = route.indexOf('#')
  return major < 0 ? id : `${id}${route.slice(major)}`
}

function parseJson(text: string): Record<string, unknown> | null {
  if (!text) return null
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    // a non-JSON body (an HTML error page, say) is expected; callers treat null as "no payload"
    return null
  }
}

/** A 429's wait: the body's `retry_after` (seconds), else the header, else a second. */
function retryAfterMs(json: Record<string, unknown> | null, headers: Headers): number {
  const seconds = Number(json?.retry_after ?? headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : 1000
}
