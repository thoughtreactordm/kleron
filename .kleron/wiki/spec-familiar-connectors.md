---
title: 'Spec: Familiar chat connectors (Discord, then Telegram)'
created: '2026-11-01T22:51:21.277Z'
updated: '2026-11-01T22:51:21.277Z'
---
# Spec: Familiar chat connectors (Discord, then Telegram)

Workstream: **WS32 Familiar Chat Connectors**. Status: draft 2026-11-01, cards cut (WS32-1..10); WS32-1 probe done, C5 locked (§2.1). Covers a generic two-way bridge between Familiar and a chat app the owner already has on their phone: Familiar's notices arrive as chat messages, approvals are answered with buttons, request threads are continued by replying, and new requests are opened by typing. Discord ships first, Telegram second.

## 1. Premise

Familiar runs out of sight and reports through notices. Today a notice reaches the phone only through the ntfy relay (`src/main/familiar/push.ts`), which is one-way and carries titles and counts. When Familiar parks on an approval while you're away, all you can do is wait until you're back at the desk.

Alternatives considered:

| Option | Why not |
|---|---|
| ntfy action buttons (`http` actions) | Needs an endpoint the phone can reach, buttons are fixed when sent, and there's no typed reply. Fine for alerts, not for a conversation. |
| Kleron Remote ([[spec-kleron-remote]]) | Tailscale-only PWA, still a draft, and aimed at chats and the board. Complementary, not a substitute (§8). |
| Slack | App installs need workspace admin approval. Kept as a later adapter (§9). |
| **Bot in a chat app the owner already uses** | **Chosen.** Two-way, typed replies, buttons, threads and phone push come for free. Both Discord and Telegram connect outbound only, so no port, tunnel or server is needed. |

## 2. Locked decisions (proposed)

| # | Decision | Choice |
|---|---|---|
| C1 | Scope | **Familiar only.** Notices, approve/deny, request-thread replies, new requests, and a few commands. Chat-agent permission prompts and `kleron_ask_user` stay in the window (or Kleron Remote later). |
| C2 | First provider | **Discord**, because the owner uses it every day. **Telegram** follows on the same interface. |
| C3 | Shape | **One generic `ChatConnector` interface, one adapter per provider**, behind a single `ConnectorHub` (§3.1). Familiar code talks to the hub only. |
| C4 | Isolation | **Self-contained module `src/main/familiar/connectors/`**, started by `FamiliarHost` only when `familiar.connector.enabled` is on. Nothing outside Familiar imports it. Off by default. |
| C5 | Transport | **Outbound only.** Discord: Gateway over the built-in `WebSocket` plus REST over `fetch` (Electron 39's main process runs Node 22.22, so both are global). **No `discord.js`.** Telegram: `getUpdates` long polling. Nothing listens on a port. **Locked by the WS32-1 probe** (§2.1). |
| C6 | Content | **Summaries by default.** Messages carry approval summary, why, impact and target (e.g. `push familiar/ws31-70 → origin`), question text, request headlines and the supervisor's readable update. Raw payloads, diffs, file contents and logs never leave the desktop. `familiar.connector.detail = 'counts'` drops back to the ntfy level. |
| C7 | Supersedes | For the connector only, this relaxes P9 in [[spec-familiar-p3]] ("Approving still happens in Kleron") and the "titles and counts only" line in [[spec-familiar]] §9. **The ntfy relay keeps both.** |
| C8 | Who may act | **One paired owner.** Pairing binds one provider user id and one channel. Every inbound event from anyone else, or from anywhere else, is dropped without a reply. |
| C9 | Approvals | **A button carries the approval id and a payload-hash prefix.** It acts only if the clicker is the owner, the approval is still `pending`, and the hash still matches. Decisions go through the existing `RunEngine.approve` / `deny`. There is no second decision path. |
| C10 | Requests | **A plain message in the Familiar channel is a Tell, and a reply in a request's thread is a request reply.** They call `RunEngine.supervise` and `RunEngine.replyToRequest`, the same as the window. New `RequestSource` value `'connector'`, so the feed can show "from Discord". |
| C11 | Channels | **`FamiliarChannel` gains `'connector'`.** A project access's `channels` decides whether its notices go to the connector, exactly as it does for `'push'`. |
| C12 | One state | **Desktop and phone stay consistent.** A decision made in either place edits the chat message to show the outcome and remove the buttons. The connector never caches Familiar state; it reads the store when it renders. |

### 2.1 Probe findings (WS32-1, 2026-11-01)

Run live against the owner's private server from Electron 39.8's main runtime (`ELECTRON_RUN_AS_NODE`, Node 22.22), using only the global `WebSocket` and `fetch`. Harness: `.claude/ws32-probe/probe.mjs` (gitignored). **C5 holds: no dependency is needed.**

| Check | Result |
|---|---|
| Identify with `GUILDS \| GUILD_MESSAGES \| MESSAGE_CONTENT` | `READY` in 0.4 s. Heartbeat interval 41.25 s. |
| Network-style drop (close `4000`) → resume on `resume_gateway_url` with `session_id` + `seq` | `RESUMED` in 1.1 s, nothing lost. |
| Resume with a bogus session | `op 9` with `d: false`, then a fresh identify → `READY` in 5 s. |
| Guild slash command (`PUT /applications/{app}/guilds/{guild}/commands`) | Available at once. `/probe` answered (callback type 4) in 1.3 s. |
| Message with Approve/Deny buttons, `allowed_mentions: { parse: [], users: [owner] }` | Owner mentioned (`mentions` = owner), `mention_everyone: false`; the literal `@everyone` in the text pinged nobody. |
| Thread from that message, reply with a button inside it | Works. **The thread id equals the starter message id**, so `connector_refs` can key a request's thread and its first message by one id. |
| Button clicks (callback type 7, `UPDATE_MESSAGE`) | Acked in 472 ms and 681 ms, clicker identified as the owner through `member.user.id`. |
| Owner messages in `#familiar` and in the thread | Full `content` received, so Message Content works with the portal toggle. |
| Catch-up after downtime (`GET /channels/{id}/messages?after=`, threads via `GET /guilds/{guild}/threads/active`) | The message typed while nothing was connected came back. |

Rate-limit buckets seen: send message 5 per 1 s per channel; start thread 50 per 300 s; register commands 2 per 30 s; interaction callback 5 per 0.2 s; read messages 5 per 1 s; `GET /gateway/bot` 2 per 5 s. All are far above Familiar's volume.

Surprises that change the design:

- **Interaction tokens travel in the URL** (`/interactions/{id}/{token}/callback`). They are short-lived credentials (15 minutes). REST logging and diagnostics must redact the path segment after the interaction id, not just the bot token. Added to §4.
- **Phone pushes wait for desktop to go idle.** The owner mention reached the server correctly but only pinged the phone once desktop Discord was idle or closed (desktop: User Settings → Notifications → **Push Notification Inactive Timeout**). That's Discord's normal behaviour; the Settings help and the pairing reply should point at it.
- **The bot must be installed into the server, not the user.** A first install added the app to the owner's account and the bot saw no guilds. The invite link must carry `scope=bot+applications.commands` and `integration_type=0`. Discord's response is empty, not an error, so pairing should say "the bot isn't in any server yet" when `GET /users/@me/guilds` is empty.
- **A private `#familiar` needs an explicit overwrite** for the bot or its role. Without it the bot can't see the channel, and pairing must say so.
- **Application id = bot user id** for this app, and `GET /oauth2/applications/@me` gives the owner's user id. Pairing could pre-fill the owner from it, but `/pair` stays the proof, since the app owner and the person using Familiar can differ.
- **Ack slow work early.** Plain callbacks came back in 0.5 to 1.3 s. Anything that waits on `RunEngine` should send type 6 (`DEFERRED_UPDATE_MESSAGE`) or type 5 first and edit after, to stay well inside the 3 s window.
- Invite permissions integer for the §3.5 set: `309237713920`. The squad's per-Familiar identity (spec-familiar-squad U30, WS37-21) adds Embed Links and Manage Webhooks: `309774601216`.

## 3. Design

### 3.1 Connector interface (`src/main/familiar/connectors/types.ts`)

```ts
export type ConnectorProvider = 'discord' | 'telegram'

export interface OutboundMessage {
  /** Groups messages: a request id opens or reuses a thread; undefined = main channel */
  threadKey?: string
  title: string
  lines: string[]            // already escaped by the hub for this provider
  actions?: ConnectorAction[] // at most 5 (Discord row limit)
  mentionOwner?: boolean     // approvals and parked runs: forces a phone ping
}

export interface ConnectorAction {
  id: string                 // encoded by the hub, ≤ 64 bytes (Telegram callback_data limit)
  label: string
  style: 'primary' | 'danger' | 'secondary'
}

export interface MessageRef { provider: ConnectorProvider; channelId: string; messageId: string; threadId?: string }

export type InboundEvent =
  | { kind: 'action'; actionId: string; ref: MessageRef; userId: string; ack: (outcome: OutboundMessage) => Promise<void> }
  | { kind: 'text'; text: string; threadId?: string; userId: string; channelId: string }
  | { kind: 'command'; name: 'tell' | 'status' | 'pause' | 'resume' | 'pair'; args: Record<string, string>; userId: string; channelId: string; reply: (msg: OutboundMessage) => Promise<void> }

export interface ChatConnector {
  readonly provider: ConnectorProvider
  start(onInbound: (e: InboundEvent) => void): Promise<void>
  stop(): Promise<void>
  send(msg: OutboundMessage): Promise<MessageRef>
  edit(ref: MessageRef, msg: OutboundMessage): Promise<void>
  status(): ConnectorStatus  // 'off' | 'connecting' | 'connected' | 'error' + message
}
```

`ConnectorHub` (`hub.ts`) owns the one live adapter, the binding, rendering (notice → `OutboundMessage`, per detail level) and dispatch (inbound → `RunEngine`). Adapters know nothing about Familiar.

### 3.2 Wiring into Familiar

- **Outbound.** `createFamiliarNotifier().alert` (`src/main/familiar/notifier.ts`) already calls `deliverPush` whenever `notice.push` is set. It gains a sibling `deliverConnector(notice)` under the same condition, with its own per-event switches. `FamiliarHost.alert` already strips `push` when the access's `channels` exclude it; it does the same for `'connector'`.
- **What a notice needs.** `FamiliarNotice` has `itemId`, `title`, `body` and `waiting`. Rendering an approval needs the `Approval` row (`summary`, `why`, `impact`, `grant`, `payloadHash`), and rendering a finished request needs its card. WS32-2 confirms what `itemId` carries for each producer in `RunEngine`, and adds an explicit `ref?: { approvalId?: string; requestId?: string }` to `FamiliarNotice` only if it doesn't already identify them. The hub then reads the row from the store.
- **Inbound.** The hub calls `RunEngine.approve(id)` / `deny(id)`, `replyToRequest(cardId, text)`, `supervise({ text, origin: 'connector' })`, and `FamiliarHost.pauseAccesses()` / `resumeAccesses()`. Nothing new in `RunEngine` except the source value.
- **Desktop decisions.** `FamiliarHost` passes the hub one `onApprovalDecided(approval)` callback, called from the `approve` / `deny` path. The hub edits the matching message ("Approved in Kleron, 14:02"). No new emitter framework.
- **Delivery records.** `Approval.deliveries` and `store.addDelivery` exist and are unused. The hub records each message it sends for an approval there, so the decision path can find the message to edit.
- **Thread map.** A small table in Familiar's SQLite store (`src/main/familiar/sql/`): `connector_refs(provider, kind: 'approval' | 'request' | 'brief', item_id, channel_id, message_id, thread_id, created_at)`. It survives restarts, so a reply to a two-day-old thread still finds its request.
- **Echo.** Updates authored by `owner` through the connector are not posted back to the thread.

### 3.3 Discord layout

- **A private server just for you and the bot.** In Discord a bot can only join a server ("guild"). It can't live on your account by itself, and DMs don't support threads. So the bot joins a private server: an existing one works (the owner already has one), or a new free one ("Create My Own → For me and my friends"). Add a `#familiar` channel and invite the bot. If anyone else is in the server, make `#familiar` a private channel visible only to the owner and the bot: the owner allowlist (C8) stops others from acting, but not from reading. Invite permissions are server-wide, so in a shared server the bot can see every channel its role can. To keep it to `#familiar`, add the bot to that channel's permission overrides and deny its role View Channel elsewhere. The connector only ever reads the paired channel and its threads either way.
- **Main channel** (`#familiar`): the brief, Tell replies' first update, and parked/finished notices that belong to no request.
- **One thread per request.** The first message for a request opens a thread named after its headline. Its updates, approvals and finished notice post into it. Reply in the thread to continue the request.
- **Approvals** are a message with the summary lines and **Approve / Deny** buttons, posted in the request's thread when there is one, with `@you` so the phone pings even if the server is set to mentions-only. `allowed_mentions` is always `{ parse: [], users: [ownerId] }`, so text from a PR title can never ping `@everyone`.
- **Slash commands** are registered on the paired guild only (`PUT /applications/{app}/guilds/{guild}/commands`, which applies instantly): `/tell`, `/status` (what's waiting, what's running), `/pause` and `/resume` (all accesses, the phone kill switch), `/pair`.
- **Long answers.** If an update became an artifact, the thread gets the headline and "Full answer in Kleron: artifact *title*". There's no `kleron://` deep link yet (open question 3 in [[spec-familiar-p3]]).

### 3.4 Discord adapter (`connectors/discord/`)

- **Gateway client** (`gateway.ts`, built-in `WebSocket`): identify with intents `GUILDS | GUILD_MESSAGES | MESSAGE_CONTENT`, heartbeat with jitter, resume using `session_id`, `resume_gateway_url` and `seq`, and back off on reconnect with a cap. Handles `MESSAGE_CREATE` and `INTERACTION_CREATE`. Message Content is a privileged intent, but for a bot in fewer than 100 servers it's just a toggle in the Developer Portal.
- **REST** (`rest.ts`, `fetch`): send, edit, start a thread, register commands, answer interactions. Respects the `X-RateLimit-*` headers and the per-route bucket. The hub coalesces bursts (several notices in a few seconds become one message).
- **Interactions** must be acknowledged within 3 seconds. Buttons answer with `UPDATE_MESSAGE` once the decision returns, or `DEFERRED_UPDATE_MESSAGE` first if it might be slow.
- **Offline catch-up.** On reconnect, the adapter fetches channel and active-thread messages after the last seen id (`GET /channels/{id}/messages?after=`), so typed messages sent while Kleron was off still arrive. Button clicks made while Kleron was off are lost (Discord shows "This interaction failed"). After catch-up, the hub re-posts any approval that is still pending with fresh buttons.
- **Limits.** 2000 characters per message, 5 buttons per row, a `custom_id` of 100 characters at most. The hub clips text and keeps actions within the 64-byte Telegram limit anyway.

### 3.5 Pairing (`pairing.ts`)

1. In Settings → Familiar → Chat app, pick Discord and paste the bot token (stored in `SecretsService`).
2. Kleron validates it (`GET /users/@me`), shows the bot's name, and offers an **Invite bot** link built from the application id with the scopes `bot applications.commands`, `integration_type=0` (a server install; a user install leaves the bot in no server), and only the permissions it needs: View Channel, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History (`permissions=309237713920`; since WS37-21 also Embed Links and Manage Webhooks, `309774601216`). If `GET /users/@me/guilds` is empty, say the bot isn't in a server yet; if the chosen channel isn't visible, say to add the bot to its permissions.
3. Kleron shows a 6-digit code valid for 10 minutes. In the channel you want Familiar to use, run `/pair code:123456`.
4. The hub binds `{ guildId, channelId, ownerUserId }` in Familiar's store, replies "Paired with Kleron on *host*", and from then on ignores every other user, channel and guild.

Unpair clears the binding and the registered commands. Changing the token clears the binding.

### 3.6 Message catalogue (summaries level)

| Notice | Message | Actions |
|---|---|---|
| `approval` | **Familiar wants to push** · `familiar/ws31-70 → origin` · why · impact · "2 approvals wait on you" | Approve · Deny |
| `parked` | **Run parked: *headline*** · stage and reason line | none (reply in thread to steer) |
| `finished` | **Done: *headline*** · the supervisor's last readable update, clipped | none |
| `brief` | **Brief for Sun 1 Nov** · the prose brief, clipped, with "Full brief in Kleron" | none |
| test | "*Name*: test message" | Approve · Deny (no-op, proves buttons round-trip) |

At `counts` level, every row is the title plus the `waitingLine` count sentence, and approvals carry no buttons.

### 3.7 Telegram adapter (phase 2, `connectors/telegram/`)

- `getUpdates` long polling (`timeout=50`, `offset` persisted). Telegram keeps updates for 24 hours, so button presses made while Kleron is off are still delivered on restart. Each callback query is answered, and if it's already stale the edited message says so.
- Pairing via deep link `t.me/<bot>?start=<code>`. The private chat with the bot is the channel.
- Telegram private chats have no threads. A request maps to a reply chain: replying to any message of a request continues it (the hub maps `reply_to_message.message_id` through `connector_refs`).
- Inline keyboards for buttons (`callback_data` ≤ 64 bytes), the bot command menu for `/tell /status /pause /resume`.

## 4. Security model

- **Owner allowlist (C8)** is checked in the hub, not the adapter, so every provider gets it.
- **Approval binding (C9).** `custom_id` = `fa:<approvalId>:<a|d>:<hash8>`. A stale, decided, expired or hash-mismatched approval is refused with an edit that says why. The decision is audited like a window decision, with `via: 'connector'` on the `familiar:approval` run event.
- **Escaping.** All text that came from outside (PR titles, ticket text, commit messages, approval summaries and reasons, status lists) is escaped for the provider's markdown and never parsed for mentions.
- **Familiar prose is formatted, not escaped.** The Familiar's own long-form writing (a brief's narrative, a finished request's answer) keeps its markdown via `formatText`: bold, italics, code, lists, headings and quotes render. Code is left as written. Outside it, masked links are rewritten to show the real address (`text (<url>)`), `<` can't open a mention, channel or emoji tag, and `@` gets a zero-width space. On Discord, prose goes in embeds (4096 characters each, under the 6000 total), which never ping. `allowed_mentions` stays the backstop for everything.
- **Inbound text is owner-authored**, because it's authenticated by provider user id. It gets the same trust as a Tell, recorded as `source: 'connector'`. Attachments are ignored in v1.
- **Account compromise.** Whoever controls the owner's Discord account can approve. Mitigations: per-event switches, `familiar.connector.allowApprove` (default on) to make the connector notify-only, and `/pause` from any device. See the open question on merge.
- **Credentials.** Bot tokens live in `SecretsService` and are never logged or shown in diagnostics. Interaction tokens are part of the callback URL (§2.1), so the REST client logs routes with ids and tokens replaced (`/interactions/:id/:token/callback`), never raw paths.
- **Phone pings.** Discord holds mobile pushes while desktop Discord is active. The pairing reply and Settings help point to desktop's Push Notification Inactive Timeout setting (§2.1).
- **Third-party exposure.** Discord and Telegram bot chats are not end-to-end encrypted. Settings says so next to the detail level.

## 5. Settings, commands and UI surface

All keys sit under `familiar.enabled` (`min: 'advanced'`) and are `tier: 'ungated' // sub-setting of familiar.enabled` in `src/shared/settings/metadata.ts`.

| Key | Type | Default |
|---|---|---|
| `familiar.connector.enabled` | boolean | `false` |
| `familiar.connector.provider` | `'discord' \| 'telegram'` | `'discord'` |
| `familiar.connector.detail` | `'summaries' \| 'counts'` | `'summaries'` |
| `familiar.connector.allowApprove` | boolean | `true` |
| `familiar.connector.approval` / `.parked` / `.finished` / `.brief` | boolean | `true` / `true` / `true` / `true` |
| `familiar.connector.discord.token` | secret | empty |
| `familiar.connector.telegram.token` | secret | empty |

- **Settings → Familiar → Chat app** (`src/renderer/src/components/settings/SettingsFamiliar.vue`): enable switch, provider `USelect`, token input, status badge (connected / connecting / error with the reason), Invite bot link, Pair button with the code, Unpair, Send test, detail level, allow-approve switch, per-event switches. Next to the existing Push group, with a hint that you can turn ntfy off once the chat app works.
- **Command palette:** "Familiar: Pair chat app", "Familiar: Send chat app test", "Familiar: Unpair chat app".
- **Feed:** requests and replies from the connector show a small provider icon (`i-simple-icons-discord`, `i-simple-icons-telegram`) on the filing chip.
- **Errors:** a bad token, lost permission or failed pairing goes through `notifyError` with an Open settings action. Gateway reconnects are transient and stay quiet (`swallowTransient`) until they've failed for 5 minutes.

## 6. Card breakdown (proposed)

| Card | Title | Depends on |
|---|---|---|
| WS32-1 | **Probe: Discord from Electron main.** Gateway identify, heartbeat, resume and reconnect on built-in `WebSocket`, guild command registration, a button interaction acked under 3 s, a thread created and replied to, catch-up after a disconnect. Locks or overturns C5. | none |
| WS32-2 | **Connector core.** `types.ts`, `ConnectorHub`, `connector_refs` table, `FamiliarChannel 'connector'` (+ `checkChannels`), `RequestSource 'connector'` (+ `access.ts` SOURCES), notice refs check, settings keys, secrets keys, metadata tiers. | WS32-1 |
| WS32-3 | **Discord adapter.** Gateway client, REST with rate-limit buckets, coalescing, catch-up, status. Fake-gateway unit tests. | WS32-2 |
| WS32-4 | **Pairing and Settings UI.** Token check, invite link, code, `/pair`, binding, unpair, status badge, Send test, palette entries. | WS32-3 |
| WS32-5 | **Outbound rendering.** Message catalogue (§3.6) at both detail levels, threads per request, mention policy, escaping, clipping. | WS32-4 |
| WS32-6 | **Inbound actions.** Approve/Deny with the C9 checks, thread reply → `replyToRequest`, channel text and `/tell` → `supervise`, `/status`, `/pause`, `/resume`, `allowApprove`. | WS32-5 |
| WS32-7 | **Desktop reflection.** `onApprovalDecided`, delivery records, edits for decisions made in the window, re-post of still-pending approvals after catch-up. | WS32-6 |
| WS32-8 | **Phase 1 acceptance (Discord).** §10 on a phone. | WS32-7 |
| WS32-9 | **Telegram adapter.** §3.7, pairing via deep link, reply chains. | WS32-8 |
| WS32-10 | **Phase 2 acceptance (Telegram).** | WS32-9 |

Overlap check for parallel work: WS32-2 touches `src/shared/familiar/types.ts`, `src/shared/settings/*` and `src/main/familiar/access.ts`, which WS31 P2.8 and P3 cards also touch (WS31-80 is the ntfy relay). Serialize WS32-2 behind any open WS31 card on those files.

## 7. Risks

- **Gateway client bugs.** Hand-rolling the Gateway means we own heartbeat, resume and backoff. The WS32-1 probe decides; the fallback is `@discordjs/ws` and `@discordjs/rest` (the small packages, not `discord.js`).
- **Lost clicks.** Discord drops interactions while Kleron is off. Re-posting pending approvals on reconnect covers it, but a click on an old message still fails visibly.
- **Duplicate surfaces.** ntfy, OS notifications and Discord can all fire for one event. The Settings hint covers it for now; a "connector connected → mute push" rule can follow if it's noisy.
- **Provider policy.** Bots are allowed in your own server; nothing here automates a user account. Telegram bots are first-class.
- **Main-process load.** A WebSocket and a few REST calls per notice. Negligible, but the adapter must never block on I/O in the notifier's path: delivery is fire-and-forget with its own error reporting, like `deliverPush`.

## 8. Relationship to Kleron Remote

Kleron Remote is a Tailscale PWA for chats, the board and chat permission prompts. The connector is a third-party chat bridge for Familiar only. They don't share code today. If Remote ships, chat-agent prompts go there, and the connector stays Familiar's phone channel. Neither depends on the other.

## 9. Out of scope / backlog

- Chat-agent permission prompts and `kleron_ask_user` over the connector (C1).
- Slack (needs workspace admin approval; Socket Mode adapter on the same interface), Matrix, Signal.
- Attachments in either direction (images from the phone into a Tell).
- Several owners or several bound channels (one per project).
- Full-detail level (payloads, diffs).
- `kleron://` deep links from chat messages.

## 10. Verification

- Unit: hub allowlist, C9 checks (stale, decided, hash mismatch, wrong user), rendering at both levels, escaping (a PR title with `@everyone` and markdown), `custom_id` encoding ≤ 64 bytes, echo suppression.
- Fake gateway: identify → heartbeat → forced disconnect → resume; invalid session → re-identify; rate-limit 429 honoured.
- Live, on a phone (WS32-8): pair; Send test round-trips a button; a Tell typed in `#familiar` opens a request and its thread; a reply in the thread continues it; an approval arrives with a ping, Approve on the phone lets the run continue, and the desktop shows it decided; an approval decided on the desktop edits the phone message; `/pause` stops new runs; Kleron quit and restarted while a message was typed, and the message is picked up; `detail = counts` sends no summaries and no buttons.
- `npm run lint && npm run typecheck`, and `__tests__/modes.test.ts` passes with the new keys.

## 11. Open questions

1. **Merge from the phone.** Should `merge` approvals stay desktop-only even when `allowApprove` is on? (Lean: yes, show "Approve in Kleron" instead of buttons.)
2. **Per-project channels.** One `#familiar` channel for every project, or a channel per project access? (Lean: one channel, project name in each title, for v1.)
3. **Muting push.** Should a connected connector mute ntfy for the same events automatically?

## Related

- [[spec-familiar]]: core runtime, §9 security
- [[spec-familiar-p3]]: P9 push relay (WS31-80), deep-link question
- [[spec-familiar-sidekick]]: requests, threads, `replyToRequest`
- [[spec-kleron-remote]]: phone PWA for chats and the board
