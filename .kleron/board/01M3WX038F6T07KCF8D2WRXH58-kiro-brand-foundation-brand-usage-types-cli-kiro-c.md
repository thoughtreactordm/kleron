---
taskId: 01M3WX038F6T07KCF8D2WRXH58
title: >-
  Kiro brand foundation: brand/usage types, cli.kiro capability, KIRO_ADAPTER,
  all WS28 settings keys
status: in-review
priority: high
labels:
  - kiro
  - acp
  - agents
  - settings
workstream: WS28
workstreamId: WS28-2
dependsOn:
  - 01M3WWZH48XK71DZ9FKZ9JH311
effort: medium
order: 28
created: '2026-10-01T23:32:36.747Z'
updated: '2026-10-02T00:05:02.388Z'
---
**Goal:** Represent Kiro everywhere a brand is enumerated, detect the CLI, and land **every new WS28 settings key** here, so the downstream cards can run in parallel without colliding in the schema (the same pattern as WS24-1). No live chat yet. Spec: [[kiro-cli-acp-integration]] § KIRO-1.

### Scope
- **Brand and usage types:**
  - Add `'kiro'` to `AgentBrand` (`src/shared/adapters/types.ts`) and to `UsageSource` (`src/shared/streamEvents.ts`).
  - Add it to brand labels and icons (`src/shared/agentBrands.ts`) and every other exhaustive brand map. Let `tsc` find them.
  - `max` / `ultracode` stay Claude-only. Check the per-brand effort filter treats `kiro` correctly.
- **Capability:**
  - Add `cli.kiro` to `src/shared/capabilities.ts`.
  - Probe in `CapabilityService.ts` by running `kiro-cli --version` through `src/main/platform/executable.ts`, covering the Windows shim and the login-shell PATH.
  - Parse the version, and expose "installed but below the minimum V3-capable version" (from WS28-1) as a distinct, actionable state rather than plain "installed".
- **Adapter:**
  - `src/shared/adapters/kiro.ts` exports `KIRO_ADAPTER`, registered in `src/shared/adapters/index.ts`.
  - Use `parser: 'none'`, `mcp: 'streamable-http'`, `multiTurn: 'stream-session'`, `taskSource: 'mcp'`, `nativeInteractionTools: false`, `usesMarkerFallback: false`, `mcpInjection: NO_MCP_INJECTION`.
  - Set `shellGate` per the WS28-1 enforcement decision: `IN_PROCESS_SHELL_GATE` if client-vended; otherwise document why.
  - `permissionModes: ['default', 'auto', 'plan']`, where `plan` applies only when the live session advertises a `plan` mode (WS28-9 hides it otherwise). Add a comment saying so.
- **Settings** (`types.ts` / `defaults.ts` / `metadata.ts`). Add these keys, plus any others WS28-1 calls for:
  - `kiro.turnTimeoutMs`: the stall watchdog for a prompt that never settles while the process stays alive. Mirror `antigravity.turnTimeoutMs`.
  - `kiro.idleTimeoutMinutes`: reap idle per-conversation processes. Align with the existing idle/LRU conventions ([[ws20-10-freeze-lru]]).
  - Only if WS28-1 decides to surface them: privacy toggles mapping to Kiro's `contentCollection` / `memoryReflection` session config. Default to "leave Kiro's value alone".
  - Declare a `tier` on any `*.enabled` / `chat.allow*` / `chat.show*` key, per AGENTS.md. Decide which modes Kiro is available in, following how the other CLI brands are treated, and add a row to the Tier decisions table in [[spec-experience-modes]].
- **Settings UI:** a Kiro section in `src/renderer/src/components/settings/SettingsAgentRuntimes.vue` showing detected version and status, the login/diagnostic remedy (`kiro-cli login`, `kiro-cli doctor`), and the keys above. Add `useSettingsSearch.ts` entries. Use Nuxt UI only ([[nuxt-ui-no-scoped-css]]).
- `AgentSessionService.implFor()` must not fall through to Claude for `kiro`. Until WS28-4 lands, it fails with an explicit "not yet available" error.

### Tests
- Exhaustive brand-map tests and adapter registry tests updated.
- Capability detection: absent, installed-old, installed-ok (mock the executable).
- The governance test (`__tests__/modes.test.ts`) stays green.

### Verify
- With `kiro-cli` installed, Kiro appears in the selector as available. Rename the binary on PATH, refresh capabilities, and it shows the capability hint.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review.
