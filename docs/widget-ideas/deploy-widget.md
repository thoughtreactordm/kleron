# Deployment Widget v1 - Orchestration

**Status:** proposed
**Target:** built-in rich widget
**Providers:** Vercel and Netlify
**Primary outcome:** inspect production state, trigger a deployment, and restore a known-good deployment without leaving Kleron

---

## Problem

Deployment state is currently external to the project workspace. A developer must leave Kleron to answer three routine questions:

1. What is deployed to production now?
2. Did the latest deployment succeed?
3. Can I deploy or restore a previous production artifact safely?

Kleron's widget system is the right presentation surface: the bottom-bar trigger can continuously summarize health, while a rich flyout can hold history and guarded actions. Provider credentials and mutations, however, cannot live in an external widget iframe. They require a main-process integration with a narrow typed IPC boundary.

## v1 Product Shape

The v1 widget supports one configured project per provider connection and one selected production target at a time.

### Bottom-bar trigger

- Icon: `i-lucide-rocket`
- Bound label: selected provider/project name or short production state
- Bound badge: failed deployment count, hidden at zero
- Bound tooltip: provider, project, production URL, current state, and last update time
- Bound pulse: true while a deployment or rollback is queued/building
- Badge color rules: red for failures; neutral/hidden otherwise
- Clicking opens the rich flyout

### Flyout

- Connection/setup state when no provider account or project is configured
- Provider and project selector
- Current production deployment:
  - normalized status
  - provider-native status
  - commit SHA, branch, message, and author when available
  - deployment URL and production URL
  - created, started, ready, and finished timestamps when available
  - actor and deployment source when available
- Recent deployment history with environment, status, commit, age, and current-production marker
- Manual refresh
- Open deployment and project dashboard in the system browser
- Deploy production
- Cancel an active deployment when supported
- Roll back/promote a selected successful deployment
- Pin a deployment summary to chat as a `widget-output` context card
- Inline loading, empty, stale, rate-limit, permission, and provider-error states

### Explicit v1 limits

- Vercel and Netlify only
- Production environment only for mutations; preview/deploy-preview entries may be visible but cannot be promoted unless the provider supports that exact operation
- One selected provider project per Kleron project
- No log streaming; link to provider logs
- No environment-variable editing, domain management, team management, or build configuration
- No scheduled deploys, multi-project dashboard, or automatic rollback policy
- No arbitrary shell commands or provider CLIs
- No external/plugin implementation and no provider token exposed to renderer or iframe code

---

## Locked Decisions

<decision id="D1" status="confirmed">
**Ship as a built-in rich widget.** The flyout is a Vue component with renderer access, while all provider API traffic and credential handling remain in the Electron main process.
</decision>

<decision id="D2" status="confirmed">
**Use provider OAuth, not pasted personal access tokens, for the intended product path.** OAuth credentials are stored through a new encrypted credential service. A development-only token override may exist behind an explicit non-production flag, but is not a user-facing v1 feature.
</decision>

<decision id="D3" status="confirmed">
**Normalize reads; preserve provider semantics for writes.** Common status/history UI uses shared models. Mutation results retain provider operation names such as Vercel rollback/promote and Netlify restore/publish so the UI never promises stronger semantics than the provider supplies.
</decision>

<decision id="D4" status="confirmed">
**Mutations are explicit and guarded.** Deploy, cancel, and rollback require a confirmation modal that names provider, project, environment, source deployment/commit, and expected production effect. Buttons disable while another mutation is active.
</decision>

<decision id="D5" status="confirmed">
**Polling is the v1 live-update mechanism.** Refresh immediately on flyout open, every 15 seconds while open or while a mutation is active, every 60 seconds in the background, and when the app regains focus. Webhooks are deferred because a desktop client does not have a stable public callback endpoint.
</decision>

<decision id="D6" status="confirmed">
**Rollback targets immutable successful artifacts where the provider permits it.** The UI excludes failed, cancelled, deleted, and incompatible-environment deployments. If a provider must rebuild an older source rather than restore an artifact, that is not presented as an instant rollback.
</decision>

<decision id="D7" status="confirmed">
**Configuration is project-scoped; credentials are user-scoped.** The selected provider/account/project belongs to the open Kleron project. OAuth credentials may be reused across projects but are never written into project files or normal settings JSON.
</decision>

---

## Widget API Audit

The deployment widget should exercise the existing widget system instead of building a parallel bottom-bar feature. The current API has useful primitives, but the declared contract and implementation differ in important places.

| Widget capability | Deployment-widget use | Current implementation | Required action |
|---|---|---|---|
| `type: 'rich'` | Trigger plus interactive flyout | Implemented for built-in and external widgets | Use as-is |
| `icon` | Rocket/status identity | Implemented | Use `i-lucide-rocket` |
| Bound trigger `label` | Project or status summary | Implemented | Use as-is |
| Bound `badge` | Failed deployment count | Implemented | Use as-is |
| Badge `hideWhenZero` | Hide healthy zero count | Implemented | Use as-is |
| Badge color rules | Red when failures exist | Implemented, but code stops at the first matching rule while docs claim the last match wins | Define non-overlapping rules for v1; align evaluator and docs in platform work |
| Bound/static tooltip | Detailed current state | Implemented | Use bound tooltip |
| Bound `pulse` | Active deploy/rollback indicator | Implemented | Use as-is |
| `flyout.width/height` | Deployment history layout | Implemented, with global `maxHeight: 400px` | Use approximately 420x400; make content internally scrollable |
| Built-in `setup(api)` | Start/stop synchronization | Implemented | Register store watchers and refresh lifecycle |
| `WidgetApi.setData` | Update trigger state | Implemented as shallow merge | Use a stable, flat trigger-state shape |
| `WidgetApi.getData` | Read current trigger state | Implemented | Use only where needed; deployment store remains source of truth |
| `refresh.interval` | Background polling | Implemented only for external iframe widgets | Extend built-in API with host refresh callbacks or own lifecycle service; prefer shared host lifecycle |
| `refresh.onFocus` | Refresh stale deployment state | Declared/documented but not implemented | Implement in widget host/store |
| `action.bridge-command` | Thin-widget commands | Declared but trigger handler is a no-op | Fix platform contract, though not required for this rich widget's primary click |
| `action.shell-open` | Open provider dashboard | Declared but trigger handler is a no-op | Use explicit flyout actions through preload in v1; fix platform contract |
| `menu` commands/separators/confirm | Quick refresh/deploy actions | Declared but no context menu is rendered | Implement platform support; deployment widget may expose `Refresh` and `Open dashboard`, but destructive mutations stay in the flyout |
| `bridge.onCommand` | Receive trigger/menu commands | Bridge supports it, host dispatch does not | Complete command dispatch in platform work |
| `bridge.onRefresh` | Receive interval/focus refresh | Interval works for external widgets; focus does not | Complete focus and built-in refresh parity |
| `bridge.createContextCard` | Pin deployment details to chat | Implemented only for external widgets | Add a built-in `WidgetApi.createContextCard` method and use it from the flyout |
| `bridge.requestAction` | Privileged host requests | Only `shell.openExternal` is accepted | Do not generalize for deploy credentials; use typed deployment IPC |
| `host:config` | Deliver non-secret widget config | Message type exists but host never sends it | Not required for built-in v1; either implement or remove misleading docs in platform work |
| `permissions.network` | Provider hostname allowlist | Declared/documented but not enforced; iframe fetch still depends on CORS | Not used for built-in provider calls; document accurately and add enforcement before relying on external network widgets |
| `shell.openExternal` permission | Open provider URLs | External request path checks permission; main handler does not validate URL scheme/host | Add `https:` validation and provider URL allowlisting for deployment links |
| Widget statuses | Loading/error/suspended state | Type exists; external widgets are inserted as `active` and `widget:ready` does not transition status | Make lifecycle status real and surface failures |
| Enable/disable | User controls widget visibility | Visibility works, but docs incorrectly claim refresh timers are suspended | Suspend polling/work when disabled and resume with refresh when enabled |
| External sandbox | Isolate third-party code | `allow-scripts` iframe isolation exists | Keep provider integration out of iframe entirely |
| Manifest discovery/validation | Install external widgets | JSON parsing plus `author` check only | Out of scope for deployment widget; broader schema validation remains desirable |

### Widget platform contract added by this work

Extend the built-in API without exposing provider-specific methods:

```ts
interface WidgetApi {
  setData(data: Record<string, unknown>): void
  getData(): Record<string, unknown>
  onRefresh(callback: (reason: 'interval' | 'focus' | 'enabled' | 'manual') => void): () => void
  createContextCard(payload: WidgetContextCardPayload): void
  openExternal(url: string): Promise<void>
}
```

The deployment widget still uses typed deployment IPC for provider operations. `WidgetApi` remains generic UI/lifecycle infrastructure.

---

## Architecture

```text
DeployWidget.vue / deployment Pinia store
              |
              | typed preload API (no credentials)
              v
deployment IPC handlers
              |
              v
DeploymentService
  |-- CredentialService (encrypted OAuth tokens)
  |-- VercelDeploymentProvider
  `-- NetlifyDeploymentProvider
              |
              v
        provider HTTPS APIs
```

### Shared provider contract

```ts
type DeploymentProviderId = 'vercel' | 'netlify'

type DeploymentStatus =
  | 'queued'
  | 'building'
  | 'ready'
  | 'failed'
  | 'cancelled'
  | 'unknown'

interface DeploymentProject {
  provider: DeploymentProviderId
  accountId: string
  id: string
  name: string
  productionUrl?: string
  framework?: string
}

interface DeploymentRecord {
  provider: DeploymentProviderId
  id: string
  projectId: string
  status: DeploymentStatus
  providerStatus: string
  environment: 'production' | 'preview' | 'branch' | 'unknown'
  url?: string
  productionUrl?: string
  isCurrentProduction: boolean
  createdAt: string
  startedAt?: string
  finishedAt?: string
  commit?: {
    sha?: string
    branch?: string
    message?: string
    author?: string
  }
  actor?: string
  rollbackEligible: boolean
  rollbackIneligibleReason?: string
  dashboardUrl?: string
}

interface DeploymentMutation {
  operationId: string
  provider: DeploymentProviderId
  kind: 'deploy' | 'cancel' | 'rollback'
  state: 'pending' | 'accepted' | 'complete' | 'failed'
  deployment?: DeploymentRecord
  message?: string
}

interface DeploymentProvider {
  listAccounts(): Promise<DeploymentAccount[]>
  listProjects(accountId: string): Promise<DeploymentProject[]>
  getProject(projectId: string): Promise<DeploymentProject>
  listDeployments(projectId: string, cursor?: string): Promise<DeploymentPage>
  getDeployment(projectId: string, deploymentId: string): Promise<DeploymentRecord>
  deployProduction(projectId: string): Promise<DeploymentMutation>
  cancelDeployment(projectId: string, deploymentId: string): Promise<DeploymentMutation>
  rollbackProduction(projectId: string, deploymentId: string): Promise<DeploymentMutation>
}
```

Unsupported provider operations return a typed `capability_unavailable` error. Capability flags accompany project data so the renderer disables unavailable controls before invocation.

### Provider semantics

**Vercel**

- Read projects and deployments through the REST API.
- Trigger deployment using the project's linked source configuration; do not ask the renderer to upload files.
- Treat production rollback/promote as a provider-native operation and preserve plan/account restrictions in the returned capability/error.
- A deployment is rollback-eligible only when it is successful, belongs to the selected project/team, and can be assigned to production by the provider.

**Netlify**

- Read sites and deploys through the Netlify API.
- Trigger a production deploy through the site's configured build/deploy mechanism supported by the API; clearly distinguish a new build from publishing an existing deploy.
- Restore/publish a prior successful production-capable deploy using Netlify's provider-native operation.
- Exclude deploy previews and branch deploys when they cannot legally become the production deploy.

### Authentication and credential storage

- OAuth authorization opens in the system browser.
- Callback returns through a loopback listener or registered custom protocol, selected during implementation based on existing Electron packaging support.
- Main process exchanges authorization code and stores access/refresh material.
- Use Electron `safeStorage` where encryption is available. If unavailable, block persistent credential storage and explain the platform limitation; never silently store plaintext tokens.
- Renderer receives connection metadata only: provider, account display name, scopes, connection ID, expiry/health, and reconnect requirement.
- Disconnect deletes local credentials and project bindings after confirmation.
- OAuth state, PKCE verifier, callback timeout, and one-time use are mandatory.
- Redact authorization headers, tokens, and callback codes from logs and errors.
- Request the narrowest scopes that support project/deployment reads and deployment mutations.

### Project-scoped configuration

Add settings for non-secret selection only:

```ts
'widgets.deploy.connectionId': string | null
'widgets.deploy.provider': 'vercel' | 'netlify' | null
'widgets.deploy.accountId': string | null
'widgets.deploy.projectId': string | null
```

All keys must be added to settings types, defaults, metadata, and Settings > Widgets controls. Provider secrets do not belong in settings.

### IPC boundary

Expose explicit preload methods rather than a generic HTTP proxy:

```ts
deployAuthStart(provider)
deployAuthDisconnect(connectionId)
deployConnectionsList()
deployProjectsList(connectionId, accountId)
deployStateGet(connectionId, projectId)
deployDeploy(connectionId, projectId)
deployCancel(connectionId, projectId, deploymentId)
deployRollback(connectionId, projectId, deploymentId)
```

Every main-process handler validates arguments, verifies that the connection matches the provider/account/project, applies request timeouts, and returns serializable typed errors.

### Refresh and consistency

- Keep one in-flight read and one in-flight mutation per configured project.
- Deduplicate overlapping interval/focus/manual refreshes.
- After a mutation is accepted, poll at 3 seconds for up to 2 minutes, then fall back to the normal cadence.
- Mark data stale after 90 seconds without a successful read.
- Retain the last successful state during transient errors and label it stale.
- Respect provider `Retry-After` and rate-limit metadata; do not retry authentication or permission failures automatically.
- Ignore late responses from a previously selected project using a request generation ID.

### Context-card payload

`Pin to chat` creates a concise Markdown card containing provider/project, current production deployment, selected deployment, status, commit, URLs, timestamps, and whether a deploy or rollback is being proposed. Credentials and raw provider responses are excluded.

---

## Dependency Graph

```text
A1 widget lifecycle/API fixes ----> C1 widget shell/store ----> C2 flyout UI ----> D1 integration/UAT
A2 secure credential service ---> B1 provider contract ------> B2 Vercel -------^
                              `---> B3 Netlify ---------------^
A3 settings + IPC types ----------^                            |
```

Workstreams A1/A2/A3 may proceed in parallel if shared/preload files are coordinated. B2 and B3 may proceed in parallel after B1. C2 depends on normalized provider behavior, not provider-specific response shapes.

---

## Workstream A - Platform Foundation

<card id="A1" status="ready" depends-on="" risk="medium">

**Complete the widget lifecycle and built-in API required by the deployment widget.**

<scope>
- Add built-in `onRefresh`, `createContextCard`, and validated `openExternal` APIs
- Implement `refresh.onFocus` for built-in and external widgets
- Suspend refresh activity when a widget is disabled; refresh on re-enable
- Implement manifest action dispatch and context-menu command dispatch so docs match behavior
- Make external `widget:ready` and load/error transitions update widget status
- Resolve badge-rule first-match/last-match contract and update tests/docs consistently
- Accurately document that network allowlists are declarations until enforcement lands, or implement enforcement before claiming it
</scope>

<files>
- `src/shared/widgets.ts`
- `src/renderer/src/stores/widgets.ts`
- `src/renderer/src/components/layout/WidgetSlot.vue`
- `src/main/ipc/widgetHandlers.ts`
- `src/preload/index.ts`
- `src/preload/index.d.ts`
- `docs/widgets/README.md`
</files>

<regression-guard>
- Existing Clock, Pokemon, and Todo widgets render and toggle unchanged
- External rich iframes still mount only inside their flyout
- Disabled widgets perform no interval/focus work
- External URLs reject non-HTTPS schemes except an explicitly supported local OAuth callback path
</regression-guard>
</card>

<card id="A2" status="ready" depends-on="" risk="high">

**Add encrypted provider credential storage and OAuth session handling.**

<scope>
- Credential service with `safeStorage` capability detection
- OAuth state + PKCE session lifecycle, timeout, callback validation, token exchange, refresh, and disconnect
- Metadata-only connection listing for renderer
- Secret redaction utility for logs and provider errors
- Unit tests proving persisted data is encrypted and serialized results never contain tokens
</scope>

<regression-guard>
- No token appears in settings, IPC payload snapshots, console logs, thrown renderer errors, or context cards
- Failed/abandoned OAuth sessions cannot be replayed
- Disconnect invalidates local use immediately
</regression-guard>
</card>

<card id="A3" status="ready" depends-on="" risk="medium">

**Add deployment shared types, project settings, and typed preload/IPC surface.**

<scope>
- Shared normalized models, capability flags, mutation models, and error codes
- Project-scoped non-secret settings and Settings > Widgets configuration UI
- Explicit preload methods and main-process handler skeletons
- Runtime validation at each IPC handler
</scope>

<regression-guard>
- Missing or deleted connection resets the widget to setup state without crashing
- Project/account/deployment IDs are treated as opaque strings and cannot select another connection implicitly
</regression-guard>
</card>

---

## Workstream B - Provider Integrations

<card id="B1" status="ready" depends-on="A2,A3" risk="medium">

**Implement `DeploymentService` orchestration and normalized provider contract.**

<scope>
- Provider registry and capability model
- Per-project read/mutation locks, timeout, cancellation, pagination, rate-limit handling, and typed errors
- Normalization helpers for statuses, timestamps, source metadata, URLs, and rollback eligibility
- Request generation IDs to discard stale selection responses
- Provider fixtures and contract tests shared by both adapters
</scope>

<error-codes>
- `authentication_required`
- `authorization_failed`
- `capability_unavailable`
- `conflict`
- `deployment_not_found`
- `invalid_target`
- `rate_limited`
- `provider_unavailable`
- `request_timeout`
- `validation_failed`
</error-codes>
</card>

<card id="B2" status="ready" depends-on="B1" risk="high">

**Implement the Vercel adapter.**

<scope>
- OAuth scopes and account/team discovery
- Project and deployment listing with pagination
- Current production resolution
- Production deploy trigger using linked project source
- Active deployment cancellation where supported
- Provider-native production rollback/promote
- Dashboard/deployment URL generation
- Plan/capability restrictions translated into disabled states or typed errors
</scope>

<provider-uat>
- Personal and team-scoped project selection
- Successful, failed, cancelled, queued, building, and ready normalization
- Rollback only targets eligible successful deployments
- Production state refreshes after rollback and identifies the newly current artifact
</provider-uat>
</card>

<card id="B3" status="ready" depends-on="B1" risk="high">

**Implement the Netlify adapter.**

<scope>
- OAuth scopes and account discovery
- Site and deploy listing with pagination
- Current published production deploy resolution
- Production deploy trigger using the site's supported configured path
- Active deploy cancellation where supported
- Restore/publish prior successful deploy
- Dashboard/deploy URL generation
- Deploy-preview/branch-deploy eligibility rules
</scope>

<provider-uat>
- Personal and team-owned site selection
- Successful, failed, cancelled, queued, building, and ready normalization
- Preview deploys are not mislabeled as production rollback targets
- Restored deploy becomes the current published production deploy after refresh
</provider-uat>
</card>

---

## Workstream C - Widget UX

<card id="C1" status="ready" depends-on="A1,A3,B1" risk="medium">

**Register the widget and implement its renderer store.**

<scope>
- Add `deploymentWidget.ts` and register it with built-ins
- Add deployment Pinia store with setup/configured/loading/ready/stale/error states
- Map normalized deployment state into flat trigger data via `WidgetApi.setData`
- Implement focus, interval, enabled, flyout-open, and mutation polling rules
- Deduplicate refreshes and protect against stale project responses
- Add context-card creation and validated dashboard links through generic widget APIs
</scope>

<trigger-data>
```ts
{
  label: string
  tooltip: string
  failedCount: number
  operationActive: boolean
}
```
</trigger-data>
</card>

<card id="C2" status="ready" depends-on="B2,B3,C1" risk="high">

**Build the deployment flyout and guarded action flows.**

<scope>
- Setup/reconnect/disconnect UI
- Provider/account/project selection
- Current production summary and recent deployment list
- Manual refresh and stale-state treatment
- Deploy, cancel, and rollback confirmation modals
- Capability-driven disabled states with reasons
- Mutation progress and final result toasts
- Open dashboard/log links
- Pin selected deployment summary to chat
- Keyboard focus, screen-reader labels, and non-color status indicators
</scope>

<confirmation-copy-requirements>
- Name provider, account, project, and production environment
- Deploy: state whether this starts a new provider build/deploy
- Rollback: identify current deployment and exact target deployment/commit
- Warn that database migrations, external state, and environment changes are not reversed
- Require a second explicit confirm action; no type-to-confirm in v1
</confirmation-copy-requirements>
</card>

---

## Workstream D - Verification and Release

<card id="D1" status="ready" depends-on="A1,A2,A3,B2,B3,C2" risk="high">

**Complete security, failure-mode, and end-to-end verification.**

<automated>
- Unit tests for status normalization, rollback eligibility, pagination, rate limiting, token refresh, redaction, and stale response rejection
- IPC validation tests for malformed IDs, mismatched connections, and unsupported operations
- Widget-store tests for trigger data, enable/disable polling, focus refresh, stale state, and mutation locks
- Component tests for disabled reasons and confirmation payloads
- `npm run lint`
- `npm run typecheck`
- `npm run test:run`
</automated>

<manual-uat>
1. Connect and disconnect Vercel and Netlify accounts; restart Kleron and confirm secure reconnection.
2. Select a project, restart Kleron, and confirm project-scoped selection restores without exposing credentials.
3. Verify trigger label, tooltip, badge, pulse, and flyout dimensions across all normalized states.
4. Disable the widget and confirm polling stops; enable it and confirm an immediate refresh.
5. Regain app focus and confirm one deduplicated refresh.
6. Trigger a production deploy, observe queued/building/ready transitions, and verify the production URL.
7. Cancel an active deployment on each provider where supported.
8. Roll back to an eligible successful deployment and verify the exact artifact becomes current production.
9. Confirm ineligible/preview/failed deployments cannot be selected for rollback.
10. Simulate expired auth, missing scopes, 429, timeout, offline mode, provider 5xx, and deleted projects.
11. Switch projects during an in-flight request and confirm late data does not overwrite the new selection.
12. Pin a deployment context card and verify it contains useful metadata but no secrets/raw authorization data.
13. Open dashboard/deployment links and confirm only approved HTTPS URLs are launched.
</manual-uat>
</card>

---

## Security and Operational Guards

- Provider responses are untrusted input. Validate shape and constrain URLs before returning them to renderer code.
- Never expose a generic authenticated fetch endpoint to the renderer or widget bridge.
- Never infer rollback eligibility from UI status alone; ask the adapter to validate immediately before mutation.
- Re-fetch the current production deployment inside the rollback handler to prevent confirming against stale state.
- Include idempotency keys where provider APIs support them; otherwise reject duplicate local mutations while one is pending.
- Set finite connect/read timeouts and cap response body sizes.
- Do not include provider response bodies in user-visible errors by default.
- Mutation audit entries record timestamp, provider, account/project, operation, source/target deployment IDs, result, and local Kleron project. They never record tokens.
- Rollback confirmation explicitly states that application data and external services are not rolled back.

## Definition of Done

- The bottom-bar trigger accurately summarizes the selected production target and updates through the widget API.
- Users can connect Vercel or Netlify, select a project, inspect current/recent deployments, deploy, cancel where supported, and roll back an eligible deployment.
- Every mutation is confirmed, capability-checked, serialized, audited, and reflected by subsequent provider reads.
- Credentials remain encrypted in the main process and never cross IPC.
- Widget lifecycle behavior matches its documented API, including focus refresh and disabled-state suspension.
- Deployment details can be pinned into chat through the generic built-in context-card API.
- All automated checks and the two-provider manual UAT matrix pass.

## Deferred Follow-ups

- Cloudflare Pages, Render, Railway, Fly.io, AWS Amplify, and GitHub Actions adapters
- Multi-project overview and aggregate failure badge
- Preview environment promotion workflows
- Build/deployment log streaming
- Webhook relay service for push updates
- Automatic rollback policies and health-check integration
- Deployments initiated from a selected git commit/branch
- External deployment-provider plugin SDK after secure network permissions and credential brokering exist
- Command palette entries and shortcuts for refresh/open/deploy after the widget interaction model proves stable

## Provider References

- Vercel REST API deployments: <https://vercel.com/docs/rest-api/reference/endpoints/deployments>
- Vercel production rollback: <https://vercel.com/docs/deployments/rollback-production-deployment>
- Netlify API: <https://open-api.netlify.com/>
- Netlify API authentication: <https://docs.netlify.com/api-and-cli-guides/api-guides/get-started-with-api/>
