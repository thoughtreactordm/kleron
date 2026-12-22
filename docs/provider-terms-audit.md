# Provider Terms of Service Audit

**Status as of:** 2026-12-20  
**Original audit date:** 2026-11-26 (Antigravity Section 6 & `agy acp` re-check: 2026-12-06; SpaceXAI / Grok Build probe audit: 2026-12-20)  
**Scope:** every LLM/agent provider Kleron connects to.  
**Method:** read Kleron's integration code first, then read each provider's binding terms directly from the provider's own domain. Quotes below are verbatim from the primary source named. Where the only available evidence is a forum post or press report, it is labelled as such and **not** treated as binding.

> [!NOTE]
> **Status: Resolved.** The critical findings from the original audit have been addressed. The Antigravity Cascade adapter (language_server with spoofed identity) was removed in WS40-6. Interactive use moved to `agy acp` (official ACP server) in WS40-5. BYO Gemini API key and Vertex Auth added in WS40-3/-5/-10. Default-off opt-in added in WS40-2. Claude Code and Codex usage readers replaced with local CLI commands in WS40-13. Google's December 2026 Section 6 update explicitly permits running the unmodified harness via ACP and as a tool/subagent, and decoupled enforcement from the broader Google account. Historical analysis of the original issues is preserved below for reference.

---

## 1. Executive summary (current status)

| Provider | How Kleron connects | Risk | Verdict |
|---|---|---|---|
| **Google / Antigravity** | Spawns official `agy acp` (ACP server); user signs in themselves with Google subscription (chat only), Gemini API key, or Vertex Auth. No credential access, no identity spoofing. Familiars refuse Google subscription and require API key or Vertex (WS40-10). Not in ProviderUsageService. Default-off opt-in (WS40-2). | 🟢 **Low** | Compliant. Uses sanctioned ACP integration. Google's December 2026 Section 6 update explicitly permits this use. |
| **Anthropic** (usage reader) | ~~Removed~~ (WS40-13). Replaced with local `claude /usage` command. | ✅ **Resolved** | No longer reads credentials or calls API endpoints. |
| **Anthropic** (agent) | Spawns unmodified `claude` CLI; user signs in themselves | 🟢 **Low** | Explicitly permitted — *subject to* agreeing to Commercial Terms as a distributor. |
| **OpenAI** (usage reader) | ~~Removed~~ (WS40-13). Replaced with local `codex /usage` command. | ✅ **Resolved** | No longer reads credentials or calls API endpoints. |
| **OpenAI** (agent) | Spawns official `codex exec --json` | 🟢 **Low** | Documented first-party mode. |
| **Cursor** | Spawns official `agent -p --output-format stream-json` | 🟢 **Low** | No clause reached. |
| **SpaceXAI / Grok Build** *(WS11-11 probe; not yet integrated)* | Planned: spawns official `grok agent --no-leader stdio` over ACP/JSON-RPC; CLI owns sign-in (`grok login` or `XAI_API_KEY`). No credential access, no spoofing. Familiars require `XAI_API_KEY`. | 🟢 **Low** | Intended ACP surface (`grok agent stdio`); refuse unattended Familiars on consumer subscriptions and surface data-training opt-out in Settings. |
| **Kiro** | Official binary over ACP/JSON-RPC | 🟢 **Low** | Open protocol, intended integration shape. |
| **OpenRouter / Vercel AI Gateway / Moonshot** | User's own API key, documented REST | 🟢 **Low** | Compliant by construction. |
| **Ollama** | `localhost:11434` | ⚪ **None** | Local. |

**Current architecture.** Kleron launches each vendor's own unmodified binary and lets that binary own authentication. No credentials are accessed, no endpoints are called directly, and no identities are spoofed. The pattern identified in the original audit as compliant is now followed throughout.

**Remaining deliberate limits:**
- **Antigravity**: Familiars refuse Google subscription sign-in and require an API key or Vertex Auth (WS40-10). This keeps unattended/background agent work on paid API services rather than consumer subscriptions.
- **Antigravity**: Not included in ProviderUsageService. Usage for Google sign-ins is shown via local `agy /usage` command (WS40-12) rather than endpoint calls.
- **SpaceXAI / Grok Build** *(planned; WS11-11)*: Interactive chat over `grok agent --no-leader stdio` only; Familiars must require `XAI_API_KEY` rather than a consumer subscription, and Kleron must never read `~/.grok/auth.json` or call `grok.com` endpoints for quota HUD data (wait for SpaceXSI to enable `grok usage --json`).

---

## 2. Google / Antigravity — Historical Analysis (Resolved)

> [!NOTE]
> **This section describes the original Cascade adapter that was removed in WS40-6.** The current implementation uses `agy acp` (see §2.5 for the compliant architecture that is now in production).

### 2.1 What the old Cascade adapter did (removed WS40-6)

From `src/main/adapters/antigravity/AntigravityServerManager.ts:1212`, Kleron spawns Google's language server binary with:

```
--standalone --subclient_type hub
--override_ide_name        antigravity
--override_ide_version     <version>
--override_user_agent_name antigravity
--api_server_url           https://generativelanguage.googleapis.com
--cloud_code_endpoint      https://daily-cloudcode-pa.googleapis.com
```

and then drives the private `exa.language_server_pb.LanguageServerService` Connect-RPC service over loopback HTTPS with `rejectUnauthorized: false` and an `x-codeium-csrf-token` header (`:666`/`:671`, and again at `:812`/`:816`).

Authentication is, by the file's own header comment:

> Auth is owned by Antigravity; the language server consumes the IDE's current login state. Kleron stores no API key and triggers no browser flow.

This is used both for interactive chat (`src/main/adapters/antigravity/session.ts`) **and** for automated orchestration fan-out (`src/main/services/delegate/runners.ts:27`, `src/main/services/delegate/roster.ts`).

### 2.2 The binding clause

Google Antigravity Additional Terms of Service, <https://antigravity.google/terms>, item 6 of the governing list:

> You must not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to, using the Service in connection with products not provided by us. **Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement.** Such actions may be grounds for suspension or termination of your Antigravity and/or Gemini CLI accounts.

Google's own FAQ, <https://antigravity.google/docs/faq/>, under the heading *"Why can't I use third-party software (such as Claude Code, OpenClaw, or OpenCode) with my Antigravity login?"*:

> Using third-party software, tools, or services to access Antigravity is a violation of our Terms of Service and severely degrades the experience for legitimate product users. Such actions can result in suspension or termination of your account. To use a third-party coding agent with Gemini, we recommend using a Gemini Enterprise or Google AI Studio API key.

And under *"Can I use Antigravity CLI headless mode in third-party coding agents or automate account switching?"*:

> Antigravity CLI headless mode ( agy -p ) is intended for direct scripting and CI workflows. **Wrapping agy inside third-party coding agents or applications**, or automating account rotation, **is not supported under consumer plans**.

The Google Terms of Service (<https://policies.google.com/terms>) carry the same prohibition at the umbrella level ("You must not abuse, harm, interfere with, or disrupt our services or systems") plus a reverse-engineering clause.

### 2.3 Assessment

Kleron's integration is not a borderline case. It is worse than the example Google chose to name:

1. **It is third-party software accessing the Service.** Element-for-element what Section 6 prohibits.
2. **It runs on the user's consumer subscription login**, which is the specific thing the FAQ and Section 6 single out ("with Antigravity OAuth", "with my Antigravity login").
3. **It misrepresents its identity to Google's backend.** `--override_ide_name antigravity` and `--override_user_agent_name antigravity` make Kleron's traffic indistinguishable from the first-party IDE. Nothing on the wire tells Google this is Kleron. That removes Google's ability to enforce its own terms and is an aggravating factor, not a neutral implementation detail.
4. **It is used for automated orchestration**, not only interactive use — the delegate path fans out turns programmatically.
5. **It targets a private RPC surface** that no public contract covers, so there is no stability or permission story for it at all.

On the version gate, to be precise and fair: `resolveOverrideIdeVersion()` (`:308`) resolves in the order explicit setting (`antigravity.overrideIdeVersion`, empty by default), then the **genuinely detected** installed IDE version, then a hardcoded constant when detection fails. So the version reported is usually truthful, though the setting lets a user claim any version. But the constant is deliberately maintained to track "the latest known-good install" so that Google's backend accepts the build (`:48-52`), and `AntigravityVersionGateError` treats clearing that server-side check as a goal. The *name* and *user agent*, by contrast, are unconditionally spoofed.

### 2.4 Who bears the risk

**The user's Google account, not Kleron's.** Suspension hits the Antigravity and/or Gemini CLI accounts of whoever runs Kleron. For a tool shipped to other people, that means Kleron can get its users banned from a Google subscription they pay for, for using a feature Kleron advertised. That is the sharp end of this finding.

Enforcement is real and automated. The Google AI Developers Forum carries a steady stream of suspension threads (e.g. <https://discuss.ai.google.dev/t/paid-ultra-account-auto-banned/122685>, <https://discuss.ai.google.dev/t/please-allow-personal-use-of-antigravity-subscriptions-in-third-party-coding-tools/202740>), and users describe appeals as slow and largely automated. A reply in the latter thread describes the appeal path as: remove third-party proxies, revoke third-party OAuth access at Google Account Permissions, submit the official Appeal Form once, 24–72 hours, **one-time reinstatement policy**.

### 2.5 Current implementation: sanctioned `agy acp` integration (WS40-5, production since 2026-12)

**Status: Implemented and compliant.**

Google documents an official ACP server. From <https://antigravity.google/docs/cli/acp/>:

> Use Antigravity CLI as the coding agent inside your editor. The `agy acp` command starts an Agent Client Protocol (ACP) server, so editors that support ACP, such as Zed, JetBrains IDEs, Android Studio, and Xcode, can run the agent in their own chat panel.
>
> Your editor launches `agy acp` as a subprocess and talks to it with JSON-RPC over stdin and stdout. You don't run the command yourself. The agent, its tools, **your sign-in**, and your settings come from Antigravity CLI […]
>
> Sign in once with an interactive `agy` session, or run `agy acp --login`. `agy acp` reuses the cached credentials.

This is the same shape as Kleron's existing Kiro adapter — `src/main/adapters/kiro/KiroAcpSession.ts` already does `initialize` → `session/new` → `session/prompt` over JSON-RPC against a spawned vendor binary (`src/main/adapters/kiro/kiroProcess.ts:54`). So the compliant architecture is already in the codebase; it needs a second client, not new infrastructure.

Crucially, the sanctioned path **inverts the credential story**: Google's own binary owns sign-in, Kleron never touches a token, and Kleron's traffic is identifiable as an ACP client rather than disguised as the IDE.

**Kleron's current implementation (`src/main/adapters/antigravity/`):**
- Spawns unmodified `agy acp` with standard ACP arguments (`agyAcp.ts:32`)
- **Never spoofs identity**: comments explicitly state "the point of ACP is that Google sees Kleron honestly" (`:29-30`)
- Supports three sign-ins (WS40-3/-5/-10):
  - **Google subscription** (chat only, never Familiars): `agy` owns the OAuth flow, Kleron never sees credentials
  - **Gemini API key**: User's own key passed via `GEMINI_API_KEY` environment variable
  - **Vertex Auth**: For enterprise/GCP use
- Familiars are gated to API key or Vertex only (`agyApiAuth.ts:4-6, :53-60`) — unattended work never uses consumer subscriptions
- Default-off with explicit opt-in (`antigravity.enabled` setting, WS40-2)
- Not included in ProviderUsageService — usage shown via local `agy /usage` for Google sign-ins (WS40-12), not endpoint calls

**Google's December 2026 Section 6 update** explicitly permits this integration pattern and decoupled enforcement from broader Google account suspension. The ACP integration is the sanctioned path and is now what Kleron ships.

**Two caveats, stated honestly:**

- **The published FAQ does not bless ACP clients by name.** *(Updated 2026-12-06: Google subsequently updated Section 6 of the Antigravity Additional Terms of Service to explicitly permit running the unmodified Antigravity harness through supported interfaces — including wrapping it with a third-party UI via ACP, calling it as a tool/subagent, and running `agy -p` locally — while keeping direct OAuth token extraction, runtime modification/proxying, and entitlement pooling prohibited. Section 6 also decoupled enforcement: Antigravity/Gemini CLI violations suspend only Antigravity/Gemini CLI access with an appeal path, with no impact on the broader Google account.)* The strongest earlier evidence was a forum reply (<https://discuss.ai.google.dev/t/tos-clarification-is-t3-code-official-antigravity-acp-agent-permitted-under-the-antigravity-terms-of-service/192027>) stating that using T3 Code with a personal subscription "is permitted for your own single-user, interactive development, as long as it runs the official `antigravity-acp` binary […] and signs in through its native OAuth flow", and explaining the distinction architecturally — "it communicates over standard JSON-RPC with our unmodified `antigravity-acp` agent binary rather than scraping credentials or driving the desktop app externally".
- **ACP covers interactive use and subagent delegates, not unattended consumer-plan Familiars.** *(Updated 2026-12-07: Under the December 2026 Section 6 carve-out for calling the unmodified Antigravity harness as a tool or subagent over ACP, Kleron now allows `kleron_delegate` runs on the Google sign-in (`oauth-personal`) when `antigravity.enabled` is on. Explicit API-key and Vertex sessions still refuse accidental subscription fallback.)* Unattended background Familiars remain a grayer area under consumer plans, so Kleron continues to hard-refuse Google subscriptions for Familiars (requiring a Gemini API key or Vertex AI).
- **Usage/quota tracking (updated 2026-12-10):** `agy acp` still does not expose plan-level quota limits over JSON-RPC, but `agy` 1.5.28 shipped a dedicated `agy usage --json` subcommand (no `-p` headless prompt wrapping, `num_turns: 0`, zero tokens). Kleron uses `agy usage --json` in `src/main/services/usage/antigravityUsage.ts` on a conservative cadence (hourly background / 5-minute activity coalescing), gated behind `antigravity.enabled`, Google sign-in, and the per-account `usage.readLogin.antigravity` switch. Kleron never runs `agy -p`.

For orchestration and for anything headless, Google's stated answer is unambiguous and appears in both the FAQ and every forum reply: **a paid Google AI Studio API key (`GEMINI_API_KEY`), Vertex AI, or Gemini Enterprise.** Kleron already has the HTTP provider machinery (`src/main/adapters/http-agentic/`) to carry a BYO-key Gemini provider.

### 2.6 Also worth knowing: Antigravity data handling

Relevant to the privacy posture, from the same terms:

> When you use the Service, we record and store your user data, interaction data pertaining to your usage of the Service, related metadata connected to the Service, and any feedback you provide ("Interactions").

> We use Interactions to evaluate, develop, and improve Google and Alphabet research, products, services and machine learning technologies. […] Google employees and contractors may access, view, review and use Interactions. Please don't submit confidential information or any data you wouldn't want a reviewer to see […] **Even when your Telemetry is toggled off, Google still uses your data to provide the service**, process any feedback and help keep Antigravity safe.

Whatever happens to the integration, users routing a codebase through Antigravity should be told this. It is materially weaker than Cursor's "ANYSPHERE WILL NOT USE CONTENT TO TRAIN […] UNLESS YOU'VE EXPLICITLY AGREED".

---

## 3. Anthropic

### 3.1 Agent path — 🟢 Low, with a distributor obligation

Kleron spawns the unmodified `claude` CLI over `--input-format stream-json`. Anthropic addresses this case directly, at <https://docs.claude.com/en/docs/claude-code/legal-and-compliance>:

> **Can customers offer Claude Code in their products?**
> Unless we've mutually agreed otherwise, preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) **requires agreeing to our Commercial Terms of Service** and complying with the conditions below:
> - The Claude Code binary must not be modified. Claude Code must be installed and run as published by Anthropic, and customers may not remove, disable, or restrict any authentication method built into it […]
> - Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential […]

and in the credential section:

> Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?* above.

Kleron satisfies the substantive conditions: it does not modify or repackage the binary, does not restrict its auth methods, and does not pay for or intermediate usage — each user signs in themselves and is billed under their own agreement.

**Action item (not a code change):** the permission is conditioned on *"agreeing to our Commercial Terms of Service"* as the party distributing Claude Code inside a product. Worth doing deliberately rather than by default. Note also:

> Advertised usage limits for Pro, Max, and Ultra plans assume **ordinary, individual usage** of Claude Code and the Agent SDK.

Heavy delegate fan-out across many parallel Claude sessions is a plausible stress point against "ordinary, individual usage", even though nothing prohibits it outright.

### 3.2 Usage reader — 🟠 Medium

`src/main/services/usage/claudeUsage.ts` reads the Claude Code OAuth access token from the macOS keychain item `Claude Code-credentials` or `<CLAUDE_CONFIG_DIR|~/.claude>/.credentials.json`, and calls `GET https://api.anthropic.com/api/oauth/usage` with it.

Against the same page:

> OAuth authentication is intended **exclusively** for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of **Claude Code and other native Anthropic applications**.

> […] **developers may not collect, store, or intermediate Claude.ai credentials or session tokens** — sign-in to a Claude account must complete through Anthropic's own flow.

And the Consumer Terms (<https://www.anthropic.com/legal/consumer-terms>), which bar:

> Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise.

> To crawl, scrape, or otherwise harvest data or information from our Services other than as permitted under these Terms.

**Assessment.** The carve-out that saves §3.1 is specifically about a user signing in to *the unmodified Claude Code binary*. It does not extend to Kleron reading that binary's token out of the credential store and making its own authenticated calls to Anthropic. Kleron is not a native Anthropic application, and the call is automated access not via an API key.

Three genuine mitigations, which is why this is Medium and not Critical:

- The token **never leaves the user's machine** — no third party receives it, so the "share credentials with anyone else" prohibition is *not* triggered.
- Kleron sends its **own** `Kleron/<version>` User-Agent and explicitly does not pose as the CLI (`claudeUsage.ts:346` — *"Kleron's own `Kleron/<version>`; the endpoint does not require the CLI's UA"*). This is the honest opposite of the Antigravity adapter, and it is to the project's credit.
- Kleron never refreshes or rotates the token; the CLI owns its lifecycle.

Still, "may not collect […] session tokens" is about as direct as clause language gets, and the feature is a convenience HUD, not core function. Low value, non-zero risk.

### 3.3 Trademark — 🟢 Low, one thing to keep an eye on

> You can accurately say, in plain text, that your product has Claude Code preinstalled or that it runs Claude Code. But you can't use the Claude Code or Anthropic names or logos as part of your own product, feature, or company name, in your own logo, or in a way that suggests Anthropic built, endorses, or is partnered with your product.

`src/shared/agentBrands.ts` uses `claude: 'Claude'` with icon `simple-icons:anthropic` as a picker group heading. Identifying which provider a model comes from is accurate descriptive use and fine. The thing to avoid is letting a *Kleron feature* carry a provider name in user-facing copy, or any framing that reads as partnership. Nothing in the current labels crosses that line.

---

## 4. OpenAI

### 4.1 Agent path — 🟢 Low

`src/main/adapters/codex/session.ts` spawns `codex exec --json [resume] …`, the official CLI's documented non-interactive mode, authenticated however the user logged in. OpenAI's Usage Policies (<https://openai.com/policies/usage-policies/>) require prior approval only for intermediary platforms, with an explicit carve-out that covers Kleron:

> **Providing access to our models.** If you operate a model-access intermediary platform or other service that enables third parties to directly access OpenAI models, you must obtain our prior review and approval. **This requirement does not apply solely because an application integrates OpenAI models to power its features or functionality.**

Kleron's users bring their own credentials; Kleron intermediates nothing.

One note on `--dangerously-bypass-approvals-and-sandbox` (`src/main/adapters/codex/session.ts:26`): this is Codex's own supported flag, so it is not circumvention of OpenAI's protective measures under the ToU. It is however a **product safety** decision — Kleron unconditionally disables the agent's approval and sandbox layer and substitutes its own gating. That belongs in a security review rather than this audit, but it is worth a conscious decision and a user-visible setting rather than a hardcoded default.

Press reporting describes a "Sign in with ChatGPT" partner programme that lets subscribers spend plan usage in approved third-party tools. If accurate, that would be the clean sanctioned route for subscription-backed OpenAI use in Kleron. I could not reach OpenAI's developer docs from this environment to confirm it, so treat it as a lead to verify, not a finding.

### 4.2 Usage reader — 🟠 Medium

`src/main/services/usage/codexUsage.ts` reads `<CODEX_HOME|~/.codex>/auth.json` for OAuth tokens and polls `GET https://chatgpt.com/backend-api/wham/usage` — which the file's own header comment candidly labels an *"(unverified endpoint)"*.

OpenAI Terms of Use (<https://openai.com/policies/terms-of-use/>) prohibit:

> **Automatically or programmatically extract data or Output** […]

> Attempt to or assist anyone to reverse engineer, decompile or discover the source code or underlying components of our Services, including our models, algorithms, or systems […]

**Assessment.** Polling an undocumented `backend-api` route on a cadence, with credentials lifted from another product's auth file, is the plainest possible reading of "programmatically extract data". It also has no contract behind it: `backend-api` is ChatGPT's internal surface and can change or start refusing non-browser clients without notice.

Same mitigations as Anthropic: honest `Kleron/<version>` UA (sent at `codexUsage.ts:536`, documented at `:78`, *"sent instead of posing as the Codex CLI"*), token stays local, read-only. And there is already a **compliant fallback in place** — Source B scans the CLI's own local `rollout-*.jsonl` session logs for `rate_limits` and `token_usage` telemetry. That path reads files on the user's own disk and touches no OpenAI endpoint. It makes the HTTP source removable at low product cost.

---

## 5. Lower-risk providers

**Cursor — 🟢 Low.** `src/main/adapters/cursor/session.ts` spawns `agent -p --force --trust --output-format stream-json`, the documented headless interface. Cursor's Use Restrictions (§1.5, <https://cursor.com/terms-of-service>) bar reverse engineering and "harvest, scrape, or extract data from the Service"; Kleron does neither — it consumes the CLI's own structured output. `--force`/`--trust` are the vendor's flags, same safety-not-ToS note as Codex. Cursor's data stance is the strongest of the set: *"ANYSPHERE WILL NOT USE CONTENT TO TRAIN, OR ALLOW ANY THIRD PARTY TO TRAIN, ANY AI MODELS, UNLESS YOU'VE EXPLICITLY AGREED"* (§1.3).

**SpaceXAI / Grok Build — 🟢 Low** *(probed in WS11-11 on 2026-12-20; not yet integrated).* Planned integration spawns SpaceX Super Intelligence LLC's unmodified `grok` binary (`grok agent --no-leader stdio`, Apache 2.0 open-source harness at `xai-org/grok-build`, also published as `@xai-official/grok` in the ACP registry) over ACP/JSON-RPC, identifying honestly as `clientInfo: { name: "kleron" }` and letting `grok` own sign-in (`grok login` / `XAI_API_KEY`). No credentials in `~/.grok/auth.json` are read and no backend endpoints are called directly — this follows the §6 design rule.

SpaceXSI's canonical legal docs live at <https://spacexsi.com/legal> (linked from `grok.com/product/build`; `x.ai/legal/*` was behind a Cloudflare challenge on 2026-12-20). None of the documents mention `grok`, Grok Build, ACP, or third-party harnesses by name (all predate the 2026-11-30 *"Cursor is now Grok Build"* launch). The clauses closest to Kleron's integration are:

- **Automated access & guardrails.** Acceptable Use Policy (<https://spacexsi.com/legal/acceptable-use-policy>, Effective 2026-08-14) prohibits *"Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise"*, *"using bots to access, reverse engineer, decompile, disassemble or otherwise seek to obtain the source code of our Service"*, and *"Disrupting, interfering with, or unauthorized access to the Service or its safety systems, including circumventing any rate limits or restrictions or protective measures and safety mitigations"*. Consumer ToS §3 (<https://spacexsi.com/legal/terms-of-service>, Last Updated 2026-10-27) incorporates the AUP; X-Subscription Consumer ToS §3 (<https://spacexsi.com/legal/x-subscription-terms-of-service>, Last Updated 2026-10-27) similarly bars *"reverse engineer, disassemble, decompile, decode"* and *"harvest, scrape, or extract data from the Service"*. Launching the vendor's own unmodified binary over its first-party ACP server for an interactive human user is authorized access, not scraping or circumvention.
- **Account sharing.** Consumer ToS §2 and X-Subscription Consumer ToS §2: *"You may not share your account credentials or make your account available to anyone else, and are responsible for all activities that occur under your account."* Bundled Subscription Terms §10 (<https://spacexsi.com/legal/bundled-subscription-terms>, Last Updated 2026-10-07): *"You may not allow others to use your account to access any Paid Service."* Kleron intermediates nothing; each user authenticates locally on their own machine.
- **Agentic Actions & MCP.** Consumer ToS §4 and X-Subscription Consumer ToS §4 explicitly recognize *"autonomous actions on your behalf ('Agentic Actions'), including but not limited to web browsing, code execution, sending communications, modifying files, tool invocation, data processing, or interactions with third-party services"*, placing liability and safeguard responsibility on the user (*"You also agree that you are solely responsible for any impact resulting from use of the Service, including ensuring appropriate safeguards, testing, and monitoring are in place"*, §5). Cursor Addendum §3.4 (<https://spacexsi.com/legal/x-subscription-cursor-addendum>, Last Updated 2026-10-27) classifies *"Extensions, plug-ins, MCP servers, marketplace offerings, and integrations"* enabled by the user as Third-Party Services under §3.5.
- **Two caveats, stated honestly:**
  1. *Consumer vs. developer/unattended boundary.* Consumer ToS (introduction) and X-Subscription Consumer ToS §1 state: *"Our Enterprise Terms of Service govern the use of our Services for developers and businesses, including SpaceXSI APIs and PromptIDE."* Enterprise ToS §1.1 (<https://spacexsi.com/legal/terms-of-service-enterprise>, Last Updated 2026-10-27) covers API/business use. While interactive human-driven chat over SpaceXSI's own ACP server is clearly intended, unattended/headless orchestration (Familiars) on a consumer subscription sits too close to the AUP's *"unauthorized automated or non-human means"* line — any Grok Build adapter must **refuse Familiars on consumer/subscription sign-in and require `XAI_API_KEY`** (matching Antigravity WS40-10). Likewise, Kleron must never read `~/.grok/auth.json` or hit `grok.com` endpoints to populate the usage HUD; per-turn token/cost usage comes from the ACP stream (`_meta.usage`), and plan-quota HUD waits for SpaceXSI to enable `grok usage --json`.
  2. *Data handling & trademark.* Unlike Cursor's legacy default-no-training commitment (§1.3), SpaceXSI Consumer ToS §4 grants SpaceXSI a broad license to User Content unless the user opts out in settings: *"When logged into our Service, you can select whether or not you want us to use your User Content to improve our products and services and train our models."* Worse, anonymous/logged-out access (which `grok 1.0.116` auto-provisions as a free trial token on first `session/new`) grants full training rights: *"Where available, you may access our Service without logging in; when doing so, where permitted, you grant us full rights to use any data you provide to or obtain from our Service for product development and model training purposes."* Enterprise ToS §3.1 prohibits training on Customer User Content (with optional ZDR in §3.4/§11). For third-party models in Grok Build, X-Subscription Consumer ToS §1 states *"Anysphere will not permit Third-Party AI Model providers to use your Input or Output to train their models subject to disclosures, your user settings"*. Surface this consumer-vs-enterprise training distinction clearly in Settings when the adapter ships. Finally, Consumer ToS §4 requires permission to use SpaceXSI's marks (*"When using Output or SpaceXSI's name, logos, trademarks, or other brand elements, you are required to obtain our permission"*); keep "Grok Build" strictly descriptive in UI copy and never use it in a Kleron feature name.

**Kiro — 🟢 Low.** Official binary, ACP/JSON-RPC, vendor owns auth. This is the model integration in the codebase and the template for §6.

**OpenRouter / Vercel AI Gateway / Moonshot (Kimi) — 🟢 Low.** User-supplied API key against each vendor's documented REST endpoint via `src/main/adapters/http-agentic/`. Compliant by construction. Two notes on OpenRouter (<https://openrouter.ai/terms>): §5.7 makes accessing "Restricted Models" via third-party tools or proxies a material breach — Kleron circumvents nothing, so this is clean, but don't ever add provider-side routing tricks. And prompt logging grants OpenRouter a broad content licence *if the user opts in* — worth surfacing in the OpenRouter settings copy, since it is the one provider in this set where a user toggle changes the data-licensing picture.

**Ollama — ⚪ None.** `http://localhost:11434`.

---

## 6. What Kleron already gets right

Worth recording, because it is the standard the Antigravity adapter should be held to:

- **Secrets handling is solid.** `src/shared/settings/secrets.ts` stores BYO keys via `safeStorage` with an `enc:v1:` prefix, the renderer never receives plaintext (`settings:get`/`getAll`/`changed` redact to `''`), and the Linux plaintext fallback is now **off by default**. This substantiates the project's privacy claim.
- **No credential proxying.** Nothing is ever routed through a Kleron-operated server. Every provider call is the user's own credential from the user's own machine. This is what keeps §3.2 and §4.2 at Medium rather than Critical, and it keeps Kleron clear of the "intermediary platform" clauses that would otherwise require OpenAI's and Anthropic's prior approval.
- **Honest self-identification in the usage readers** — both send `Kleron/<version>` with explicit comments refusing to impersonate the vendor CLI. The right instinct, and it makes the Antigravity adapter's spoofing look like the outlier it is.
- **No API-key-from-env-var smuggling for Antigravity** — the adapter deliberately stores no key and triggers no browser flow. The intent was clearly to stay out of the credential business; the problem is the layer it chose instead.

**Design rule worth adopting:** *integrate with a vendor by launching the vendor's own unmodified binary and letting that binary own authentication; never speak to a vendor's backend on the user's credentials yourself, and never claim to be a client you are not.* Every green row above follows it. Every amber or red row breaks it.

---

## 7. Remediation, in priority order

### P0 — Antigravity

The current adapter should not ship enabled. Options, cheapest first:

1. **Disable by default, behind an explicit informed opt-in** *(hours; done in WS40-2)*. Minimum viable risk reduction: a settings gate, defaulted off, whose description states plainly that third-party access breaches Antigravity's terms and can get the user's Google account suspended. This does not make Kleron compliant — it makes the risk the user's informed choice rather than a surprise. Treat it as a stopgap, not a destination.
2. **Add a BYO-key Gemini provider** *(days; done another way in WS40-3/-5/-10: `agy acp` signs in with a Gemini API key or Vertex for chat, delegates and Familiars, rather than a new `http-agentic` provider)*. Google's own recommended answer, in the FAQ and every forum reply: `GEMINI_API_KEY` from AI Studio, or Vertex AI. No Gemini provider exists in `http-agentic/providers/` today (only `ollama`, `openrouter`, `vercelGateway`, `openaiCompat`), so this is a new provider, but it fits `src/main/adapters/http-agentic/` with no new abstraction, and it is the only option that is unambiguously clean for **orchestration and delegate fan-out**. This is the one I'd do first for real.
3. **Migrate interactive use to `agy acp`** *(days–weeks; done in WS40-5)*. Reuse the `KiroAcpSession` pattern against `agy acp`: Google's binary, Google's OAuth, JSON-RPC over stdio, no spoofing, no token handling. The best available answer for the Chat panel specifically, with the §2.5 caveats — it is not blessed by name in published docs, and it probably does not cover orchestration.
4. **Delete the Cascade/language-server adapter** *(cleanup; done in WS40-6)*. ~8,800 lines across 19 source files (about 25k with tests, fixtures and live harnesses) whose only purpose is an access path Google prohibits by name. Once (2) and/or (3) land, this is dead weight carrying legal risk. Per the DRY golden rule, keeping two Antigravity transports would be exactly the kind of parallel abstraction `AGENTS.md` warns against.

Regardless of path *(done: the spoofing left with the Cascade adapter in WS40-6, and the `agy acp` adapter never passes those flags)*: **remove `--override_ide_name` / `--override_user_agent_name` spoofing immediately** if any version of this adapter survives. Misrepresenting the client is the single hardest fact to defend and the easiest to fix.

Kleron never runs `agy -p` *(2026-11-27: the earlier `agy -p /usage` and `agy -p /credits` reader was removed before release; 2026-12-10: replaced with the dedicated `agy usage --json` subcommand introduced by `agy` 1.5.28, gated behind `antigravity.enabled`, Google sign-in, and `usage.readLogin.antigravity`)*. Kleron reaches `agy` only through `agy acp` and `agy usage --json`.

### P1 — Usage readers

5. **Drop the Anthropic OAuth usage HTTP call.** *(Done in WS40-13: Kleron runs Claude Code's own `claude -p /usage`, a local command that starts no turn, and `claude auth status`. It never reads the login or calls Anthropic itself. To spot an out-of-date plan name it also opens Claude Code's `.claude.json` and uses only the plan fields and organization id in its account profile. It never opens `.credentials.json`.)* No compliant substitute exists for the subscription-window data, so the honest options are to remove the panel's Claude windows, or keep only what local files legitimately provide. A convenience HUD is not worth a clause that says "may not collect […] session tokens".
6. **Drop the `chatgpt.com/backend-api/wham/usage` call and keep Source B.** *(Done in WS40-13: sign-in comes from `codex login status`, windows from the session logs.)* The local `rollout-*.jsonl` scan already provides rate-limit and token telemetry with no OpenAI endpoint and no token read. Deleting Source A costs little and removes the clearest "programmatically extract data" exposure in the codebase.

### P2 — Housekeeping

7. *(Open: an action for the publisher, not code.)* **Agree to Anthropic's Commercial Terms** as the party shipping Claude Code inside a product (§3.1). Paperwork, but it is the stated condition on a permission Kleron is relying on.
8. *(Done in WS40-13: `chat.codexSandbox` and `chat.cursorSandbox`, default off.)* **Make the Codex/Cursor sandbox bypass a visible setting** rather than a hardcoded flag — safety hygiene, and it keeps Kleron clear of "may not remove, disable, or restrict" style conditions if a vendor ever adds one.
9. *(Done: Antigravity's opt-in alert, the OpenRouter section in Providers & Keys, and the Codex & Cursor block in Agent runtimes.)* **Surface per-provider data handling in Settings.** Antigravity's terms permit human review of Interactions and use for training with telemetry off; OpenRouter's opt-in logging grants a broad content licence; Cursor disclaims training by default. Users choosing a provider in a tool like Kleron are making a data decision and currently have nothing in the UI telling them so.
10. *(Done: `docs/RELEASING.md`, Before a release.)* **Add this audit to the release checklist.** These terms move fast — Anthropic's OAuth language and Google's Section 6 both changed during 2026. Re-read before each release that touches an adapter.

---

## 8. Confidence and limits

- **High confidence, primary sources:** Antigravity Section 6 and FAQ; Anthropic Claude Code legal page and Consumer Terms; OpenAI Terms of Use and Usage Policies; Cursor §1.3/§1.5; OpenRouter terms; Google universal ToS (read 2026-11-26); and SpaceX Super Intelligence Consumer ToS, Enterprise ToS, Acceptable Use Policy, Privacy Policy, X-Subscription Consumer ToS, Bundled Subscription Terms, and Grok/Cursor Addenda (read directly from `spacexsi.com/legal/*` on 2026-12-20; `x.ai/legal/*` was behind a Cloudflare challenge, and `grok.com/product/build` links `spacexsi.com/legal` as the canonical portal). Note that SpaceXSI's published legal docs are dated October 2026 and predate the 2026-11-30 "Cursor is now Grok Build" rename — re-check before shipping a Grok Build adapter.
- **Code claims verified locally** on 2026-11-27 against `3a84e42`: every file, flag, endpoint and comment cited above was confirmed in the codebase; line references were corrected where they had drifted.
- **Indicative only:** the Google forum replies in §2.5 and §2.4. They are consistent with each other and with the written terms, and they quote the FAQ accurately, but I could not confirm staff status on the responding accounts. **Do not rely on them as a licence for the ACP path** — if Antigravity support matters commercially, ask Google directly via <https://discuss.ai.google.dev/c/antigravity/64> and get a written answer naming Kleron.
- **Unverified:** OpenAI's "Sign in with ChatGPT" partner programme (press reports only; `developers.openai.com` was unreachable from this environment).
- **Not covered:** Antigravity's own Privacy Policy and the Gemini API Additional Terms (both behind hosts I could not reach), per-model terms for third-party models served through Antigravity, Vercel AI Gateway and Moonshot terms beyond their BYO-key posture, and export-control/jurisdiction clauses. None of these change the P0 conclusion.
- **This is an engineering compliance review, not legal advice.** The Antigravity finding is clear enough that I would act on it without a lawyer; the Anthropic and OpenAI usage-reader findings are the kind of judgment call where counsel might reasonably land differently.
