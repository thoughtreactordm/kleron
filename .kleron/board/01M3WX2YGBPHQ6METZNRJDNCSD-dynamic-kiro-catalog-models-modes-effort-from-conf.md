---
taskId: 01M3WX2YGBPHQ6METZNRJDNCSD
title: >-
  Dynamic Kiro catalog: models/modes/effort from configOptions, plan-mode
  mapping, images, stale-selection recovery
status: in-progress
priority: medium
labels:
  - kiro
  - acp
  - agents
  - ui
workstream: WS28
workstreamId: WS28-9
dependsOn:
  - 01M3WX130JPF24032S4EJ1QPCP
effort: high
order: 1
created: '2026-10-01T23:34:10.183Z'
updated: '2026-10-02T02:11:04.370Z'
---
**Goal:** The agent selector offers exactly what the installed Kiro account advertises, with no static model array. Spec: [[kiro-cli-acp-integration]] § Models, modes, effort, agents, and images, KIRO-7.

### Discovery source (settled by the pre-probe)
Kiro has no CLI list command; models, modes and other options arrive only as `configOptions` on `session/new`. Discovery therefore runs **one throwaway ACP session** at capability/catalog refresh:
1. spawn
2. `initialize`
3. `session/new` in a neutral temp cwd with no MCP servers
4. read `configOptions` and `modes`
5. `session/delete`
6. reap

Cache the result in main and refresh on capability refresh or on demand, never on every app start. Live sessions remain authoritative: `config_option_update` (via WS28-5) refreshes the cache.

### Scope
- **`src/main/adapters/kiro/catalog.ts`:** discovery as above, exposed through the existing main-side catalog/discovery pattern into `useAgentConfig`. Only this card edits `useAgentConfig` and the selector catalog.
- **Models:**
  - One Kiro brand group with one entry per advertised model value, plus `auto` (Kiro's default), labeled from the option names.
  - Treat model and mode ids as opaque.
- **Effort:**
  - Build choices only from an advertised `effortLevel` option for the selected model (WS28-1 found none for `auto`). Never reuse Claude's list.
  - Hide the picker when nothing is advertised.
  - Respect the WS24-9 ceiling clamp.
- **Modes:**
  - Map Kleron Plan to Kiro `plan` only when it is advertised.
  - Other Kiro modes (vibe, spec, bug-fix, autonomous, …) stay out of the first release unless the reviewer wants a Kiro mode sub-select. Record that decision.
  - Kleron's `default` maps to Kiro's advertised default mode.
- **Applying selections:** initial values via `_meta.kiro` on new/load. Mid-session changes via `session/set_config_option`, validated against the session's advertised values first.
- **Stale selection:** if a persisted model is no longer advertised, keep the Kiro brand, select the default, and notify with `notifyError`-style feedback that the prior model is unavailable.
- **Images:** set `AgentConfig` image support only when `promptCapabilities.image` is advertised. Encode `AgentImageBlock`s as ACP image content blocks in `sendUser` (coordinate the encoding hook with WS28-4).
- **Failure:** a discovery failure degrades only the Kiro entries (disabled + remedy), uses the transient-error strategy (`src/shared/errorStrategy.ts`) for retries, and never blocks startup.
- **Command palette:** "Refresh Kiro models" (standing policy: every feature ships its palette entries).

### Tests
- configOptions → catalog mapping (fixture)
- effort hidden when not advertised
- plan exposure gated on the advertised mode
- stale-model recovery
- image capability gating
- discovery failure is isolated
- the throwaway session is deleted and its process reaped

### Verify
- Live: the selector lists the advertised models (screenshot). Pick a non-default model and confirm Kiro uses it. Plan mode appears and works. An image prompt works.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.
