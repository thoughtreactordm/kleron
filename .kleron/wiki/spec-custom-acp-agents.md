---
title: 'Spec: Custom ACP agents'
created: '2026-11-28T23:02:43.328Z'
updated: '2026-11-28T23:02:43.328Z'
---
# Spec: Custom ACP agents

**Status:** first-pass draft, 2026-11-28. Not yet a workstream: proposed **WS42** (WS41 is UI Effects on `experiment/ui-plus`). Target release not set. No cards cut. Every decision below is *proposed* until the owner settles it.
**Source:** a code survey of `src/main/adapters/acp/`, the Kiro and Antigravity adapters, and every place a brand is registered (2026-11-28), plus the competitor research in [[explore-ade-competitors]].

## Summary

Kleron speaks the Agent Client Protocol (ACP) to two agents today, Kiro ([[kiro-cli-acp-integration]], WS28) and Antigravity's `agy acp` (WS40). Each is a hand-built brand. This spec adds a generic **Custom ACP agent**: you give Kleron a command that starts an ACP server over stdio, and it shows up in the agent picker as a chat agent. Adding the next ACP agent becomes a settings entry, not a code change.

It also pays down the cost of adding *any* brand. `KleronAgentAdapter` claims a new brand takes "one descriptor plus a session implementation". In practice a brand touches 20–35 places, about 15 of them hand-kept maps and sets keyed by brand. P1 moves those onto the descriptor first, so the new `acp` brand (and every brand after it) is added in one place.

Competitors (Kandev, Emdash, Kangentic, Multica, Kepler) advertise 15–31 agents, mostly through ACP. This is the cheapest way for Kleron to close that gap without a bespoke adapter per vendor.

## What exists today

- **Shared ACP layer** (`src/main/adapters/acp/`, about 2.9k lines): `AcpChatSession.ts` (one process per conversation, turn and replay handling, config options, cancel, stale-model recovery), `acpProcess.ts` (spawn), `events.ts` (ACP updates → StreamEvents), `permissions.ts` (`session/request_permission` → policy pre-check and permission card), `executionPolicy.ts`, `stallWatchdog.ts`. It never names `kiro` or `agy` in code, only in comments.
- **The brand seam** is `AcpChatProfile` (`AcpChatSession.ts:199`). Required: `dialect`, `logTag`, `turnTimeoutSetting`, `clientCapabilities`, `configFor`, `offeredModels`, `describeExit`. Optional: `afterInitialize`, `newSessionMeta`, `onSessionOpened`, `isReplay`, `describeStartError`, `vendorPrefix` with `onVendorNotification`, `clientSide`, `turnFailure`, `rejectionEndsTurn`. App wiring goes through `AcpSessionDeps` (`spawn`, `emit`, timeouts, `resolveCwd`, `attachMcp`, `requestDecision`, and so on).
- **Kiro** (`src/main/adapters/kiro/`, `KiroAcpSession.ts` about 170 lines): requires V3 replay marking in `afterInitialize`, sends `_meta.kiro` on `session/new`, reads models from `configOptions`, implements client fs and terminal in `clientTools.ts` (about 380 lines) with its own approvals, and discovers its model list with a throwaway session (`catalog.ts`).
- **Antigravity** (`src/main/adapters/antigravity/agyChat.ts`, `agyAcp.ts`): calls `authenticate` in `afterInitialize` (`agyAuthenticate`, method pick plus a 15 s timeout), reads models from `models.availableModels`, runs its own tools (client fs and terminal off), maps its tool input keys, and gates edits through a workspace `hooks.json` ([[ws40-11-agy-edit-cards]]).
- **Standard ACP handled generically:** `initialize`, `session/new`, `session/load` (replay dropped, even when unmarked), `session/fork`, `session/prompt`, message, thought, tool call and tool-call-update chunks, `current_mode_update`, `config_option_update`, `usage_update`, `session/request_permission`, `session/cancel`. Deliberately ignored: `plan` (Kleron's task tools own the checklist) and `available_commands_update`. Client `fs/*` and `terminal/*` exist only through a profile's `clientSide`.
- **Hard-codings in the shared layer that a generic agent trips over:**
  - Config options are matched by their **id**, `mode` and `model` (`AcpChatSession.ts:1062`, `:1127`, plus `configEvent` in `events.ts`). An agent that uses other ids gets no plan mode, no plan-switch warning and no stale-model recovery.
  - Stale-model recovery prefers a literal `'auto'` model (`AcpChatSession.ts:1146`).
  - `AcpPermissionMeta` (`permissions.ts` about line 80–95) carries Kiro's `turn_approval` and `consent`/`mcpTool` `_meta` shapes in the shared type, and `card()` branches on them. This is harmless for agents that don't send them.
  - Tool input keys (`targetFile`, `oldStr`, `newStr` in `events.ts:258`, `:342`, `:529`) are a tolerant lookup list. It only grows, which is fine.
- **The ACP SDK** (`@agentclientprotocol/sdk` 1.9.0) gives config options an optional `category` of `mode`, `model`, `model_config`, `thought_level` or any string, documented as "UX only" (`types.gen.d.ts:2354`).
- **Brand registration:**
  - `AgentBrand` union: `src/shared/adapters/types.ts:26`.
  - The descriptor is `KleronAgentAdapter`, collected in `ADAPTERS` (`src/shared/adapters/index.ts:27`). Fields: `brand`, `capabilityId`, `parser`, `capabilities`, `mcpInjection`, `shellGate`, `buildPlanPrompt`, `markerGrammar`.
  - Outside it, a brand is listed by hand in about 15 maps and sets:
    - `AGENT_BRAND_LABELS` and `AGENT_BRAND_ICONS` (`agentBrands.ts`)
    - `BRAND_CAPABILITY` and `CAPABILITY_META` (`capabilities.ts`)
    - `PROVIDER_SIGN_IN` (`providerUsage.ts`)
    - `UNPRICED_SOURCES` (`runCost.ts`)
    - `TOOL_GATE_BRANDS` (`permissions.ts`)
    - `PERMISSION_HANDLER_BRANDS` (`AgentSessionService.ts:88`)
    - `NO_CLI_BRANDS` and `HTTP_AGENTIC_BRANDS`
    - `FAMILIAR_VERIFIED_BRANDS`
    - `DELEGATE_BRAND_OF_AGENT` (`src/shared/delegate/route.ts:296`)
    - `CommandPalette.vue` badge colours
    - the `AgentSelector.vue` lazy-brand list and status map
    - the `ModelCliStep.vue` onboarding rows
  - Two more brand-id unions exist outside `AgentBrand`: `UsageSource` (`streamEvents.ts:51`) and `BRAND_CAPABILITY`'s key type.
  - Session dispatch is an if-chain, `implFor` (`AgentSessionService.ts:120`).
  - Kiro and agy each have their own model-list stack: IPC handler, preload bridge, composable, chat-store fallback and selector status.
- **Design rule from WS40:** launch the vendor's own unmodified binary and let it own sign-in. Never call a vendor's backend on the user's credentials, and never claim to be a client you are not. A user-configured ACP command fits this by construction.
- **Test asset:** WS28-1 left a fake ACP agent ([[ws28-kiro-acp-probe]]).

## Decisions

| # | Decision |
| --- | --- |
| C1 | *Proposed:* one new brand, `acp`, with many user-configured **instances**. An instance's agent id is `acp:<instanceId>`, following Kiro's agent prefix pattern. There is no brand per vendor. |
| C2 | *Proposed:* an instance is `{ id, name, command, args, env, cwdMode? }`. Kleron spawns exactly that command. It never downloads, patches or wraps the agent. This is the WS40 design rule. |
| C3 | *Proposed:* custom agents are **chat-only** at first. They are not delegate runners, not Familiar-eligible (`TOOL_GATE_BRANDS`, `FAMILIAR_VERIFIED_BRANDS`) and show no usage HUD. Permission requests still go through the generic policy check and permission card. |
| C4 | *Proposed:* client `fs` and `terminal` capabilities are **off** for custom agents in P1. They run their own tools, as agy does. P3 makes them opt-in per instance. |
| C5 | *Proposed:* the shared layer finds mode, model and thought-level options by ACP `category` first and falls back to the id (`mode`, `model`). Kiro and agy keep working through the fallback. |
| C6 | *Proposed:* sign-in follows C2. Kleron calls `authenticate` only with a method that needs no browser (an env-provided key). Otherwise it shows the agent's offered methods and a "run the agent's own login" message. The vendor owns sign-in. |
| C7 | *Proposed:* the feature sits behind `acp.custom.enabled`, `tier: { min: 'advanced' }`. Reason: it runs arbitrary user commands and has no verified gate. |
| C8 | *Proposed:* instance `env` values marked secret are stored through `src/shared/settings/secrets.ts`, never in plaintext `settings.json`. This stays consistent with WS38. |
| C9 | *Proposed:* **brand descriptor consolidation lands first.** Everything that is per-brand data moves onto `KleronAgentAdapter`, and the hand-kept maps and sets are derived from `ADAPTERS`. Main-process session dispatch becomes an exhaustive `Record<AgentBrand, AgentSessionImpl>` in main (a shared descriptor can't reference main code). |
| C10 | *Proposed:* one model-list path for every ACP agent, `acp:listModels(agentId)`, using a throwaway session cached per instance and sign-in (agy's pattern). Kiro and agy move onto it in P2. |
| C11 | *Proposed:* built-in **presets** (P2) are only pre-filled instances. Each preset's launch command is verified live against the vendor's current CLI before it ships, and checked against `docs/provider-terms-audit.md`. A preset is never a separate brand. |

## Design

### Brand descriptor consolidation (C9)

Move onto `KleronAgentAdapter`, as optional fields where a brand may lack them:

| New field | Replaces |
| --- | --- |
| `label`, `icon` | `AGENT_BRAND_LABELS`, `AGENT_BRAND_ICONS` |
| `badgeColor` | `CommandPalette.vue` local map |
| `signIn?: { command }` | `PROVIDER_SIGN_IN` (today `Partial`, so omissions are silent) |
| `billing: 'usd' \| 'credits' \| 'unpriced'` | `UNPRICED_SOURCES`, the `brief.ts:437` credits branch |
| `answersPermissions: boolean` | `PERMISSION_HANDLER_BRANDS` |
| `toolGate: boolean` | `TOOL_GATE_BRANDS` |
| `oneShotCli: boolean` | `NO_CLI_BRANDS` |
| `transport: 'cli' \| 'acp' \| 'http-agentic'` | `HTTP_AGENTIC_BRANDS` and the `implFor` if-chain |
| `reportsSessionOnStart: boolean` | `useChatSend.ts:281` (`brand === 'kiro'`) |
| `pickerOrder`, `lazyCatalog: boolean` | `AgentSelector.vue` lazy-brand list |
| `capability?: { id, meta, minVersion? }` | `BRAND_CAPABILITY` and `CAPABILITY_META` (folding the separate brand-key union into `AgentBrand`) |

Stays out of the descriptor, on purpose:
- `FAMILIAR_VERIFIED_BRANDS`, which is a verification ledger, not a property of the brand.
- Delegate routing (`DELEGATE_BRAND_OF_AGENT`), which is a routing policy with its own exclusions ([[ws40-3-agy-delegate-runner]]).
- Per-brand usage fetchers and CLI probes, which are bespoke code. They register against the brand, but the code stays in its own file.

`UsageSource` keeps its own union, because not every source is a brand. A brand's default usage source becomes a descriptor field.

Rule 1 check: this deletes about 15 parallel lists rather than adding a new abstraction. The `AgentBrand` union stays the root type, and `Record<AgentBrand, …>` keeps the compiler forcing completeness.

### Shared ACP fixes (C5)

- Add a `configId(entry, 'mode' | 'model' | 'thought_level')` helper that resolves through `category`, then the id. Use it at `AcpChatSession.ts:1062`, `:1127`, in the stale-model path and in `configEvent`.
- Stale-model fallback: try the catalog default, then the session's current model, then the first offered model. Keep `'auto'` only as a Kiro dialect preference, not a shared literal.
- Move the `turn_approval` and `consent`/`mcpTool` parsing out of the shared `card()` and behind `dialect.permissionMeta`. This is low priority and can be dropped if it costs more than it clears.

### The generic profile

`src/main/adapters/acp/genericProfile.ts` (or `src/main/adapters/custom-acp/`):
- `clientCapabilities`: fs and terminal off (C4).
- `configFor`: build from the options the agent advertises, through the C5 helper.
- `offeredModels`: `models.availableModels` if present, else the `model` category's choices.
- `describeExit`: the last few stderr lines, plus "check the command in Settings → Agent Runtimes".
- `afterInitialize`: the generic sign-in (C6). Lift `agyAuthenticate`'s method pick and timeout into `acp/` so agy reuses it.
- `dialect`: `agentName` comes from the instance name. `isOwnMcpCall` matches Kleron's MCP server name, otherwise every Kleron tool call raises a card.
- Kleron's MCP endpoint is attached through `attachMcp` on `session/new` and `session/load`, as for Kiro.

### Agent instances and settings (C1, C2, C7, C8)

- Schema: `acp.custom.enabled` (boolean, `tier: { min: 'advanced' }`) and `acp.custom.agents` (the instance list), plus per-instance turn and idle timeouts that default to the shared ACP values.
- Settings UI: an **ACP agents** section in `SettingsAgentRuntimes.vue` (Nuxt UI form controls, list → detail like Manage Workstreams). It has add, edit and remove, plus a **Test connection** button that runs `initialize` and `session/new` and reports the agent's name, version, sign-in methods and models, or the error.
- Picker: each instance is listed under an "ACP" group with its instance name.
- Persistence: a conversation stores the full agent id (`acp:<instanceId>`). A deleted instance leaves its chats readable, and sending shows "this agent was removed" with an Open settings action (`notifyError`).

### Model list (C10)

One stack in place of the Kiro and agy copies: `acp:listModels(agentId)` IPC → preload → a `useAcpModels(agentId)` composable → the chat-store fallback → selector status. It is the same throwaway-session discovery as `agyCatalog`, cached per instance and sign-in fingerprint, and refreshed when settings change.

## Phases

### P1 — Foundation (chat works with any standard ACP agent)

1. **Brand descriptor consolidation** (C9). Touches shared types and many consumers, so it runs alone, before anything else.
2. **Shared ACP fixes** (C5): category-based config ids and the stale-model fallback. It can run alongside 1, since there's no file overlap with the registries.
3. **Generic sign-in helper** lifted from agy into `acp/` (C6). agy is moved onto it.
4. **Generic profile + `acp` brand + session wiring** (C1–C4), after 1–3.
5. **Instance settings and Settings UI** (C7, C8), including Test connection, the picker group and the removed-agent handling. After 4.
6. **Conformance tests** on the WS28-1 fake ACP agent: no category ids, category ids, `availableModels` only, an agent that requires `authenticate`, unmarked replay on load, cancel ignored by the child, and a permission request. They can start alongside 4.

### P2 — Catalog and presets

7. **Shared ACP model list** (C10). Kiro and agy migrate onto it and their per-brand stacks are deleted.
8. **Presets** (C11): pre-filled instances for agents whose ACP launch flags are verified live. Each preset gets a provider-terms check.

### P3 — Deeper integration (conditional)

9. Lift `KiroClientTools` (client fs and terminal plus approvals) into `acp/` as a per-instance opt-in (C4).
10. A spike: per-instance opt-in to delegation and Familiar for verified instances. It needs a gate story per agent, so it may stay out.

## Non-goals

- A brand per vendor for agents that only need standard ACP.
- Downloading, installing or updating agent binaries.
- Calling any vendor's backend directly, or holding a vendor's OAuth tokens.
- Remote ACP transports (HTTP or WebSocket ACP servers). Stdio only, local-first.
- Familiar and delegate support in P1 or P2.
- Usage or cost HUDs for custom agents.

## Open questions

1. Should a preset that proves popular ever graduate into its own brand (as Kiro did), or do presets stay instances for good?
2. Per-instance icons: let the user pick one from the icon set, or show one generic ACP icon?
3. Is `category` widely sent by ACP agents yet? If most agents still rely on ids, C5's fallback carries the load. Check during the P2 preset verification.
4. Does descriptor consolidation (P1-1) ship as its own patch ahead of the rest, since it helps every brand?
5. Target release and integration branch: on the 0.28.x line after WS35 P2, or the next minor?
