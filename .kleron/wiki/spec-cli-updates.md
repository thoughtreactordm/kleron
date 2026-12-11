---
title: 'Spec: CLI Version Display & One-Click Updates (Tier 1)'
created: '2026-12-08T16:44:57.428Z'
updated: '2026-12-08T16:44:57.428Z'
---
# Spec: CLI Version Display & One-Click Updates (Tier 1)

## Goal

Let users see which version of each agent CLI is installed and update it directly from Kleron — using the same terminal-runner pattern as CLI sign-in — without having to remember per-CLI update commands or drop out to an external terminal.

**Non-goals (Tier 2 / out of scope)**
- Background "update available" polling or external release-feed checks.
- Installing a missing CLI from scratch (keeps existing install hints/copy-command flows).
- Auto-updating CLIs silently without user action.

---

## Scope & Data Shapes

### 1. CLI Update Registry (`src/shared/capabilities.ts`)

Add a declarative map alongside `BRAND_CAPABILITY` / `CAPABILITY_META` (mirroring `PROVIDER_SIGN_IN` in `src/shared/providerUsage.ts`):

```ts
export interface CliUpdateSpec {
  command: string
  /** Whether the brand holds long-lived child processes that should be stopped before updating. */
  persistentSession: boolean
}

export const CLI_UPDATE_COMMANDS: Partial<Record<AgentBrand, CliUpdateSpec>> = {
  claude: { command: 'claude update', persistentSession: true },
  openai: { command: 'codex update', persistentSession: false },
  kiro: { command: 'kiro-cli update', persistentSession: true },
  antigravity: { command: 'agy update', persistentSession: true },
  cursor: { command: 'agent update', persistentSession: false } // verify flag against CLI before shipping
}
```

> Verify `claude update` and `agent update` flags/behavior directly before implementation; `codex update`, `kiro-cli update`, and `agy update` are already verified.

### 2. Version Parsing for All Probed CLIs (`src/main/services/CapabilityService.ts`)

- Today `runCli(cmd, ['--version'])` runs for `claude`, `agent`, `codex`, and `kiro-cli`, but `probeCli()` discards `output` for everything except `kiro-cli`.
- Extract a shared semver parser (`parseCliVersion(output)` — matching `(\d+)\.(\d+)\.(\d+)` with optional pre-release suffix) and populate `CapabilityResult.version` for `cli.claude`, `cli.cursor`, `cli.codex`, and `cli.kiro`.
- **Opt-in invariant for Antigravity**: Do **not** add `agy` to the unconditional startup probe in `src/main/services/CapabilityService.ts` — `src/renderer/src/composables/useAntigravityModels.ts` requires never spawning `agy` while `antigravity.enabled` is off. Surface `agy`'s version only when enabled (from `agentInfo.version` already returned during ACP init in `src/main/adapters/antigravity/agyChat.ts` / catalog discovery, or an opt-in `antigravity:version` IPC).

### 3. Shared Terminal Command Runner (`src/renderer/src/composables/useProviderAccounts.ts`)

- Extract the terminal-tab + exit-watcher + Hub clipboard-fallback logic out of `runLogin()` into a small reusable helper (e.g. `runCliCommandInTerminal({ command, label, onExit })`) so sign-in and update share one implementation.
- **Update flow**:
  1. Snapshot `beforeVersion` (from `capStore.result(capId)?.version` or Antigravity state).
  2. Run the active-session preflight (Gotcha 2 below).
  3. Open a Kleron terminal tab running `spec.command` and focus the terminal panel.
  4. On tab exit, refresh capabilities (`capStore.refresh()`, which also refreshes Kiro's model catalog) or `antigravityModels.listModels(true)` for Antigravity.
  5. Compare `beforeVersion` vs. `afterVersion` and toast the outcome:
     - Changed: `Updated <Brand> (1.2.0 → 1.3.0)` (success)
     - Same: `<Brand> is up to date (1.3.0)` (neutral)
     - Unknown / probe failed: `Finished running \`<cmd>\`` with a hint to check terminal output.
- **No project open (Hub)**: Same fallback as `runLogin` — copy the command to clipboard and toast `Copied \`<cmd>\` — run it in a terminal, then Re-check.`

### 4. UI Surface & Discoverability

- **Settings → Providers** (`src/renderer/src/components/settings/ProviderBrandSettings.vue`):
  - Show a compact **CLI** row (or inline version badge on the Account/CLI header) when the CLI is installed, e.g. `v2.27.0` + an **Update** `UButton` (neutral/subtle, `i-lucide-arrow-up-circle`).
  - When a CLI is blocked by a minimum-version check (currently `cli.kiro` with `detail === 'outdated'` for `KIRO_MIN_VERSION`), surface **Update** as the primary warning action instead of a static text-only hint.
- **Command Palette** (`src/shared/commands.ts`):
  - Add a `Providers: Update <Brand> CLI` entry (or a single `Update CLI…` entry that picks from installed CLI brands) so power users can trigger it without opening Settings.

---

## Gotchas & Mitigations

### Gotcha 1: Install method determines whether `<cli> update` works

Users install CLIs via native installers, Homebrew, `npm -g`, `pnpm`, or distro package managers (e.g. `/usr/bin/codex`).

- **Why terminal execution is the right choice**: When a CLI refuses to self-update (e.g. *"installed via Homebrew, run `brew upgrade ...`"* or needs `sudo`), running in a visible Kleron terminal lets the user immediately see the message, type a password, or run the suggested package-manager command in that same tab.
- **Guardrail**: Never pass `-y` / `--non-interactive` blindly if it would hide package-manager errors or silently fail on permissions. Keep it interactive in the terminal tab.
- **Post-exit messaging**: Don't assume "version unchanged" means "failure" — it's also the normal result when already on the latest version. Only report an error if the refresh itself throws; otherwise show the current version and let the terminal output speak for itself.

### Gotcha 2: Active & idle persistent sessions (plus Windows `.exe` file locks)

`AgentSessionService` (`src/main/services/AgentSessionService.ts`) keeps persistent child processes alive for `claude` (`ClaudeStreamSession`), `kiro` (`KiroAcpSession`), and `antigravity` (`AgyAcpChat`), while `openai` and `cursor` spawn per turn.

- **Risk**:
  - Updating mid-turn can corrupt or abort an in-flight agent response.
  - On Windows, replacing a running `.exe` fails with `EPERM`/`EBUSY` if an idle persistent session still holds the binary open.
  - Even on Linux/macOS, an already-running persistent process stays on the *old* binary until recycled.
- **Mitigation** (add a small helper on `AgentSessionService` using its existing `brandOf`, `isAlive()`, and `getActiveTurn()` maps — no new state tracking):
  1. **Active turn in flight for that brand**: Block/confirm before launching the update (*"Claude has an active chat turn. Wait for it to finish or stop it before updating."*).
  2. **Idle persistent sessions for that brand**: Stop them cleanly (`stop(conversationId)`) right before launching the update command. Conversations stay intact and transparently resume on the updated binary on the next message.
  3. **Post-update**: Refreshing capabilities + model catalogs ensures newly added models/flags from the updated CLI are picked up immediately without restarting Kleron.

### Gotcha 3: `PATH` / login-shell mismatches

- `CapabilityService` resolves executables via `resolveLoginShellPATH()`. The Kleron terminal tab launches the user's configured shell, which normally matches, *except* when a user has multiple versions of a CLI (e.g., `/usr/bin/codex` vs. `~/.local/bin/codex` or an `fnm`/`nvm` shim).
- **Mitigation**: No special path rewriting in Tier 1, but if `beforeVersion === afterVersion` after an update that printed a new version in the terminal, surfacing the resolved path in diagnostics (`CapabilityResult.detail` is already reserved for resolved path/reason) makes it easy to debug PATH shadowing.

### Gotcha 4: Delegate jobs & Familiars

- Background `kleron_delegate` jobs or running Familiars may also spawn the CLI binary. On Windows this can still hold a lock even after chat sessions stop; checking `delegateJobService` for running jobs of that brand (or noting it in the confirmation prompt if active) avoids surprise lock failures.

---

## Acceptance Criteria

- [ ] `CapabilityService` parses and exposes `version` for `claude`, `codex`, `cursor`, and `kiro-cli` without adding extra startup spawns.
- [ ] `agy` version is surfaced only when `antigravity.enabled` is true (zero spawns when off).
- [ ] `useProviderAccounts` shares one terminal-command runner between `Sign in` and `Update`.
- [ ] Each installed CLI brand in **Settings → Providers** displays its installed version and an **Update** button (with clipboard fallback on the Hub).
- [ ] Outdated `kiro-cli` (`< KIRO_MIN_VERSION`) offers a clickable **Update** action.
- [ ] Updating a brand checks `AgentSessionService` for active turns (warns/blocks) and stops idle persistent sessions for that brand before spawning the updater.
- [ ] Command palette includes update entry/entries for installed CLI brands.
- [ ] Unit tests cover version parsing, `AgentSessionService` brand session check/stop, and post-exit toast states (updated / unchanged / Hub clipboard fallback).
