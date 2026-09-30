---
taskId: 01M3GCFAGYGF1BJ5A5BG1299G6
title: >-
  Provider usage quotas in the chat HUD: session/weekly windows and credits for
  every brand (ported from Nimbalyst)
status: in-review
priority: medium
labels:
  - usage
  - hud
  - providers
  - chat
workstream: WS11
workstreamId: WS11-9
effort: high
order: 3
created: '2026-09-27T02:52:56.714Z'
updated: '2026-09-28T00:50:45.991Z'
---
**Goal:** Show the account-level quota picture for the conversation's active brand beneath the composer, using each provider's own convention: Claude 5-hour session + 7-day weekly (+ model-specific weekly windows), Codex primary/secondary windows labelled from `window_minutes`, Antigravity pooled quota (Gemini; Claude and GPT: 5-hour + weekly each) + plan credits, OpenRouter key limit + credits, Vercel AI Gateway credits. Cursor monthly requests and Kimi balance moved to the follow-up branch `feat/provider-usage-kimi-cursor`. Ollama is unmetered and renders nothing. Reference implementation: Nimbalyst on disk (`ClaudeUsageService`, `CodexUsageService`, `GeminiUsageService`, `AntigravityUsageMeter`), digested in `docs/plans/nimbalyst-usage-ref/DIGEST.md`.

### Scope
- `src/shared/providerUsage.ts` — one normalized snapshot (`windows[]` as percent-used + reset ms, `credits[]`, plan, availability flags), IPC channel names, label/colour/countdown/pacing helpers.
- `src/main/services/usage/` — one `ProviderUsageService` (fetcher registry by brand, activity-aware 30/60-minute polling like Nimbalyst, in-flight dedupe, cache, broadcast) plus one fetcher module per brand with a pure `parseX()` and a vitest file each.
- `src/main/ipc/usageHandlers.ts`, preload (`index.ts` + `index.d.ts`), `useUsageStore` extension (no second store), `ChatUsageHUD.vue` generic window chips + `UPopover` detail replacing the Claude-only "5h" bar.
- `StreamParserService`: key `rate_limit_event.percentUsed` by `rateLimitType` so a `seven_day` event no longer clobbers the five-hour figure; carry both windows on `agent:usage`.
- Settings key `chat.hud.providerUsage` (types/defaults/metadata + `SettingsChat.vue` + settings search), palette command `chat:refresh-usage`.

### Verify
- Claude: live windows from `api.anthropic.com/api/oauth/usage` with the CLI's OAuth credentials.
- Antigravity: pooled Session + Weekly windows (RetrieveUserQuotaSummary) when the language server is already running; never spawns it. Verified live 2026-09-27, including an exhausted 5-hour quota.
- Codex/OpenRouter/Vercel: parsers covered by fixtures; live check needs those logins/keys. (Cursor and Kimi: on `feat/provider-usage-kimi-cursor`.)
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Commit locally → in-review after hands-on HUD check.
