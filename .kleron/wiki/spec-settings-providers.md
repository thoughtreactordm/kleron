---
title: 'Spec: Providers settings'
created: '2026-11-30T21:07:55.000Z'
updated: '2026-11-30T21:07:55.000Z'
---
# Spec: Providers settings

**Status:** locked, 2026-11-30. Not carded yet.
Mock: `scripts/mocks/settings-providers/` (kept local, not committed). Build it with `npm run mock -- settings-providers [claude|codex|cursor|antigravity|kiro|openrouter|vercel]`. It reuses `InventoryList`, `StatusDot` and `FixedSettingsSection` from `settings-inventories/`.
Related: [[spec-settings-routing]] (drill-down, RS6a/RS6b, RS12), [[spec-settings-inventories]] (IN1–IN6), [[spec-settings-collections]] (kind 1: a fixed set of named things).

## Why

One brand's settings were spread across three tabs:
- **Claude:** sign-in and plan usage in Accounts, the Anthropic API key in Providers, streaming and timeouts in Agent runtimes.
- **OpenRouter and Vercel:** in Accounts, "Add key" only jumped to Providers.
- **Anthropic API key:** sat on Providers with nothing saying it isn't the Claude account.

## Decisions

| # | Decision |
|---|----------|
| PR1 | **One tab, "Providers", with one row per brand.** It replaces the Accounts, Providers and Agent runtimes tabs (`accounts`, `providers` and `agents` sections → one section). |
| PR2 | **Page order:** settings for every agent first (`agents.planFlow.enabled`, `agents.showBackgroundTasks`), then the **Providers** list, then **Key storage** (the keyring status row and `secrets.allowPlaintextFallback`). When the keyring is unavailable, a `UAlert` (warning) sits at the top of the page. |
| PR3 | **The Providers list is an `InventoryList` in drill mode** (`drill` and `drillIcon` added to the shared component). The list is titled "Agents and models". Groups: **Agent CLIs** (Claude, Codex, Cursor, Antigravity, Kiro), **API gateways** (OpenRouter, Vercel AI Gateway), **Local** (Ollama). No count badge. **Within a group, brands that are usable come first; ones that are off or not installed drop to the bottom**, and the order is otherwise stable (locked at review). |
| PR4 | **Each row shows:** the brand glyph (dimmed when not installed or off), the name, how Kleron reaches the brand ("Claude Code CLI", "API key"), then on the right a `StatusDot` with the status text and detail ("Signed in · Max plan", "Key saved · $12.40 credit"). When the brand needs action, **one** button ("Sign in" or "Add key", warning, subtle) sits **directly left of the status**, in the same right-aligned cluster. There is no separate control column, so rows without an action don't leave an empty gap (amended at review). Then a `›`. Sign-in state is real run-time status, so dots are allowed (IN3). |
| PR5 | **Status vocabulary,** mapped from `AccountState`: signed-in or key-saved or running → `ok`; signed-out or no-key → `attention` with the action; not-installed or off → `off`; unchecked → `busy` ("Checking…"); error → `failed`. |
| PR6 | **Brand pages drill down,** with the Routing breadcrumb and slide (RS6a/RS6b). The crumb reads "Agents & providers › [glyph] Claude". |
| PR7 | **Every brand page starts with the same Account row:** the one fix (left of the status, matching the list), a status dot with the text (Sign in runs the CLI login in a terminal, as `runLogin` does today; Add key focuses the key field on the same page), and Re-check. The description says how sign-in works ("Kleron never reads the login"). Anthropic's separate Console key goes on Claude's page under **API credits**, with its description spelling out that it isn't the subscription. |
| PR8 | **Brand page contents (mapped from today's keys):** |
| | **Claude:** Account, Check plan usage (`usage.readLogin.claude`) · API credits: Anthropic API key (`anthropic.apiKey`) · Sessions: Stream input, Stream replies (disabled without Stream input), Idle timeout, Strict MCP config (`chat.claude*`, `agents.mcp.strictClaudeConfig`). |
| | **Codex:** Account, Check plan usage (`usage.readLogin.codex`) · Sessions: Multi-turn, Sandbox (`chat.codex*`). |
| | **Cursor:** Account, an install command with copy when it isn't installed, and the data-use note. Today Cursor's only settings are the shared "Codex & Cursor" group's note; both of that group's keys are Codex keys. |
| | **Antigravity:** Use Antigravity (`antigravity.enabled`). When on, the page shows: **Account** (from `useAntigravityModels` health), then **Sign in with** (`antigravity.apiAuth`: Google account / Gemini API key / Vertex), whose description says what that choice can reach. The **Gemini API key** field shows only for `api-key`. When the method is Google, the subscription-docs `UAlert` explains that only a key or Vertex works for Familiars and delegates. Then **Sessions:** Turn timeout (seconds). |
| | **Kiro:** Account (from the `cli.kiro` capability, plus a sign-in probe) · Sessions: Turn timeout (seconds), Idle timeout · the content-collection note. |
| | **OpenRouter:** Account (key status and credit) · API key · Advanced: Base URL, App attribution (referer and title on one stacked row) · the prompt-logging note. |
| | **Vercel AI Gateway:** Account · API key · Advanced: Base URL. |
| PR9 | **Ollama is a row that links out** (`↗`, not `›`). It shows "Running · 4 models" and opens the Ollama tab. **The local agent loop settings** (`agents.httpAgentic.temperature`, `ollama.numCtx`, `ollama.keepAlive`) **move to the Ollama tab**. |
| PR10 | **The TypeSafe key moves to Routing** (`typesafe.apiKey`). It becomes the key field on the TypeSafe decision-transport row (RS12), next to its switch and Test button. |
| PR11 | **Timeouts in seconds, minutes as minutes.** Turn timeouts stored in ms (`*.turnTimeoutMs`) are shown and edited in seconds with `UInputNumber` (30–600, step 10). Everything numeric uses `UInputNumber` with its clamp built in, which ends the clamped/unclamped split from the audit. |
| PR12 | **Notes are one muted line at the bottom of the brand page** (data use and privacy: Cursor, Kiro, OpenRouter). Doc-status warnings stay a `UAlert` (Antigravity). |

## `antigravity.apiAuth`, confirmed (2026-11-30)

The delegate traced every read:
- **It is agy's sign-in for every kind of use.** It picks the env and auth method that `agy acp` is spawned with (`agyAcp.ts` / `agyApiAuth.ts`), and covers chat, the model catalog, Familiar runs and Gemini delegates.
- **`google`** (default): `oauth-personal`, with any inherited `GEMINI_API_KEY` stripped. **Chat only.** A Familiar run on Google is refused at spawn (`agyChat.ts:342`). Gemini delegates are refused, and get no delegate models (`delegate/index.ts:478`, `roster.ts:90`).
- **`api-key`**: `GEMINI_API_KEY` is set and the auth method is `gemini-api-key`. Chat, Familiar runs and delegates all work. With no saved key, chat reports "not signed in".
- **`vertex`**: the auth method is `agent-platform` (ADC), with no key env. Chat, Familiar runs and delegates all work.
- **The saved Gemini key is never read unless the method is `api-key`.**
- **Gap found:** `antigravity.enabled` gates chat, the model list and the install probe, but **not the delegate paths**. With Use Antigravity off and a key or Vertex configured, Gemini delegates still resolve as runnable. See the open question below.

## Before this ships

- **Check what `antigravity.apiAuth` governs.** Today it shows even when Antigravity is off, and `apiAuth 'google'` is chat-only per WS40-5/WS40-10. The mock files it under "Gemini for Familiars", which may be wrong. Confirm whether it applies to chat, Familiar runs, or both, then place and label it to match.
- **Section ids and navigation:**
  - Merge `accounts`, `providers` and `agents` in `SETTINGS_SECTIONS`, and re-home every key's section in metadata.
  - `openSettingsAt({ section: 'providers' })` calls (Accounts "Add key", the `useSignInAlerts` toast action) should open **the brand's page**. Add a `brand` (or `item`) target to `openSettingsAt` and the settings-navigation store, which Routing's RS14 search-into-profile also needs.
- **Search:** a match on a key inside a brand page (for example `chat.claudeStreamReplies`) shows the list with a note on the Claude row and drills in on click, the same pattern as RS14.
- **Detection for Claude, Codex and Cursor** should use the capability store (`cli.claude`, `cli.codex`, `cli.cursor`) the way Kiro already does, so their rows can say "Not installed".
- **Labels:** the mock's "Plan before editing" and other wording is paraphrased. Use the metadata labels, or update the metadata to match.

## Settled at lock

- **"Use Antigravity" off means no Gemini through agy anywhere** (decided 2026-11-30). Chat, the model list and the install probe already honour `antigravity.enabled`. **The delegate paths don't, and must:** `agyApiSignIn` (or the roster's `setAntigravityDelegateGate`, `roster.ts:90`) returns no sign-in when it is off, so Gemini delegates are refused and drop out of the delegate roster and model list. The routing ladder's Gemini picker items go too. **Shipped** ahead of the redesign: `agyDelegateSignIn()` on `fix/antigravity-off-blocks-gemini-delegates`, merged locally into `0-28-3/integration` (ab04f656). Scope: Gemini that agy provides. Google models reached through OpenRouter or Vercel are those providers' and aren't affected.

- **Tab name: "Providers"**, with the list titled "Agents and models".
- **Brands that are off or not installed drop to the bottom of their group.**
- **Sign in with** moves out of a "Gemini for Familiars" section and up beside Account, with a description for each choice.
