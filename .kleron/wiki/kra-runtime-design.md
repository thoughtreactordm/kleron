---
title: KRA Runtime Design
created: '2026-06-17T14:21:18.039Z'
updated: '2026-06-17T14:21:18.039Z'
---
# KRA Runtime Design

> **Status:** approved design (spike output, 2026-06-17). Emitted by spike `01KV8ABH2TMNY3VZBHDPGCW3QX` (WS2-1). **No runtime code change** — this doc + the follow-on WS2 cards are the deliverable. Context: [[pre-1-0-backlog-triage]] (Item 1, Item 13, Item 14), [[pre-1-0-backlog-items-priority-given]].

## Thesis

Ollama, OpenRouter, and Kimi are the **same shape**: an HTTP chat-completions endpoint whose models vary only in native tool support. So we build **one in-process agentic core** (loop + capability detection + core tools + Kleron-MCP exposure + marker fallback) and make each provider a **thin adapter** (base URL, auth, model list, capability probe, wire quirks). Not three bespoke integrations.

The core lives **in main** because HTTP providers have no CLI process to inject into — unlike Claude/Codex/Cursor which own their own tool loops and only receive Kleron's MCP server via spawn flags (`KleronMcpService.ts:427-472`). The new session is a sibling of `CodexExecSession` (`src/main/adapters/codex/session.ts`), presenting the same `AgentSessionImpl` surface so `AgentSessionService` (`src/main/services/AgentSessionService.ts:46-57`) routes to it transparently.

**Key architectural call — emit StreamEvents directly, no text parser.** The `StreamParserService` parser path exists to translate a CLI's stdout JSONL into `StreamEvent`s. We *own* the loop, so we synthesize `StreamEvent`s at the source exactly as `KleronMcpService.emit()` does (`KleronMcpService.ts:402-417`), broadcasting `parser:event` with `agentId = stream:<convId>`. The `ParserKind 'ollama'` reservation (`types.ts:20`) becomes largely vestigial; we keep the stable terminal id `stream:<convId>` for renderer parity but bypass `StreamParserService.attach()`'s parser dispatch. This is the cleanest path and means **every existing rich-UI card lights up unchanged** (Q6).

---

## Q1 — Shared core vs per-provider seams

**Location.** New tree under `src/main/adapters/http-agentic/`:

```
src/main/adapters/http-agentic/
  session.ts            # HttpAgenticSession — implements AgentSessionImpl (the surface)
  loop.ts               # provider-agnostic tool loop (call → detect → execute → re-call → abort)
  stream.ts             # OpenAI-compat SSE delta parser + Ollama-native NDJSON fallback
  request.ts            # NormalizedRequest → wire body; usage extraction
  capabilities.ts       # probe + cache + effective-capabilities resolver (Q3)
  tools/
    dispatcher.ts       # tool name → impl (core tools + Kleron MCP tools), brand-agnostic
    coreTools.ts        # read/write/edit/list/bash, cwd-scoped, permission-gated (Q5)
    catalog.ts          # builds OpenAI `tools[]` (native) or system-prompt contract (marker)
  providers/
    types.ts            # HttpProvider interface
    ollama.ts           # /v1 chat loop + native /api/show probe + /api/tags list
    openrouter.ts       # /api/v1 + /api/v1/models supported_parameters probe
    kimi.ts             # Moonshot /v1 (+ via-OpenRouter routing)
```

**Provider seam** — the *only* per-provider surface:

```ts
interface HttpProvider {
  id: 'ollama' | 'openrouter' | 'kimi'
  baseUrl(): string
  authHeaders(): Record<string, string>      // {} for Ollama; Bearer for OR/Kimi
  chatPath: string                            // '/v1/chat/completions' etc.
  buildBody(req: NormalizedRequest): unknown  // wire-shape quirks (e.g. OR referer headers)
  parseStreamChunk(raw: string, st: StreamState): NormalizedDelta  // tokens + tool_calls + usage
  probeModel(model: string): Promise<ModelCapabilities>            // Q3
  listModels(): Promise<ModelInfo[]>
}
```

The **core owns** request shaping, streaming, tool-call detection, the loop, abort, marker fallback, MCP exposure, and `StreamEvent` emission. The **provider owns** base URL, auth, the chat/probe/list endpoints, and wire quirks. **Recommendation:** since all three speak (or expose) OpenAI-compatible `/chat/completions`, the core's chat loop uses **one OpenAI-compat path** across all providers — Ollama via its `/v1/chat/completions` shim, OR/Kimi natively. A single SSE delta parser, a single `tool_calls` shape. **Fallback:** Ollama-native `/api/chat` NDJSON (today's `OllamaService.chatStream`, `OllamaService.ts:70-139`) if its `/v1` tool support lags for a given model. Model **management** (list/pull/probe) stays on native endpoints (`/api/tags`, `/api/show`).

---

## Q2 — Native vs emulated tool-calling

**Native path (preferred).** OpenAI-compat `tools: [{type:'function', function:{name,description,parameters}}]` → response `tool_calls: [{id, function:{name, arguments}}]`. Confirmed across Ollama (tool-capable models, both `/api/chat` and `/v1`), OpenRouter (per-model — see Q3), and Kimi/Moonshot (moonshot-v1, kimi-k2 families).

**Boundary.** The capability probe (Q3) decides per selected model: `tools` supported → native; else → **marker-grammar fallback** (`src/shared/adapters/markerGrammar.ts`). The model receives the tool catalog as a system-prompt contract and emits `⟦KLERON:verb {json}⟧` directives in its text; the core scans them, executes, and injects `⟦KLERON:result {…}⟧` as the next user turn (in-process, so the loop controls the next turn).

**⚠ Scope flag — marker grammar must grow to cover core tools.** Today `MarkerVerb` only covers parity verbs (`ask_user | propose_plan | task_create | task_update | progress`, `markerGrammar.ts:23`). A tool-less model that can't `read/edit/run` is **not** an agent (Item 1: core tools are *essential*). So the marker scanner card must **extend `MarkerVerb`** with core-tool verbs (`read_file`, `write_file`, `edit_file`, `list_dir`, `bash`) whose payloads mirror the core-tool input schemas. The MCP/core-tool schemas remain the single source of truth (per the grammar doc's own rule).

---

## Q3 — Capability auto-detection (auto-detect, not allowlist)

Per-provider probe, all feeding a single normalized `ModelCapabilities { tools: boolean; … }`:

| Provider | Probe | Tool-support signal |
|---|---|---|
| **Ollama** | `POST /api/show {name}` | `capabilities` array contains `"tools"` |
| **OpenRouter** | `GET /api/v1/models` (cached) | model's `supported_parameters` contains `"tools"` |
| **Kimi/Moonshot** | `GET /v1/models` + family default | known tool families default-true; verify via a probe call where ambiguous |

**Caching & flip.** Results cached in-memory keyed by `{provider, baseUrl, model}` with a TTL + manual settings override; invalidated on model pull/delete/change (hook into `OllamaService.pullModel/deleteModel`). At session start the core calls `resolveCapabilities(model)` → produces **effective** `AdapterCapabilities` rather than mutating the static `OLLAMA_ADAPTER` descriptor (`src/shared/adapters/ollama.ts:13-21`). When `tools` is true the resolver flips `planFlow: 'none' → 'emulated'`, `taskSource: 'none' → 'mcp'`, `usesMarkerFallback: true → false`, and exposes `permissionModes`. The static descriptor stays the *default/floor*; the resolver layers the per-model truth on top.

---

## Q4 — Transport / loop architecture

New `HttpAgenticSession` (`session.ts`) implements the `AgentSessionImpl` surface (`AgentSessionService.ts:30-40`): `start / sendUser / interrupt / setPermissionMode / respondToPermission / stop / isAlive / getSessionId / stopAll`. Wire into `AgentSessionService.implFor()` (`:46-48`): `brand ∈ {ollama, openrouter, kimi} → httpAgenticSession`.

- **Session state** (per `conversationId`, mirror `CodexSessionEntry`): terminalId `stream:<convId>`, provider, model, effective capabilities, in-memory **message history** (multi-turn = `prompt-replay`, already Ollama's model), the in-flight `AbortController`, idle timer (reuse Codex's `chat.claudeSessionIdleTimeoutMinutes` handling, `codex/session.ts:313-334`).
- **The loop** (`loop.ts`), one turn:
  1. emit `turn:start`; build body from history + tool catalog; POST stream.
  2. consume stream → emit `agent:reasoning`/text deltas; accumulate `tool_calls` + `usage`.
  3. no tool calls → emit `agent:usage` + `turn:end`, done.
  4. tool calls → for each: emit `agent:tool-use {toolName, toolInput, callId}`, execute via dispatcher (Q5), emit `agent:tool-result {callId, content, isError}`; append assistant(`tool_calls`) + tool results to history; loop to step 1 (bounded by a max-iterations guard).
- **Abort.** Per-turn `AbortController` (reuse `OllamaService` pattern, `:77-94/141-147`); `interrupt()` aborts the in-flight fetch and ends the turn cleanly.
- **Marker path.** When `usesMarkerFallback`, step 2 also feeds `scanMarkers()` (`markerFallbackParser.ts`) across chunks; detected directives become the "tool calls" of step 4, and results are injected as a synthetic user turn.

---

## Q5 — Core tools + MCP exposure

**Two tool families, one dispatcher** (`tools/dispatcher.ts`):

1. **Core agentic tools (Kleron-owned, essential).** `read_file`, `write_file`, `edit_file`, `list_dir`, `bash` (+ `grep`/`glob` if cheap). Scoped to the project cwd (`resolveAgentCwd`), permission-gated by the conversation's permission mode. Mutating/exec tools route an `agent:permission-request` (with `PermissionRequest{requestId,toolName,toolInput}`, `streamEvents.ts`) through the existing **`KleronMcpInteractionBroker`**, so the renderer's permission card and the `claudeStream:respondToPermission` reply path work unchanged. File edits emit `agent:file-edit` → the diff card renders; bash emits `agent:shell-cmd`.
2. **Kleron MCP tools (kanban / wiki / preview / workstream / parity).** These are already **brand-agnostic** and dispatch directly to services with no CLI in the loop (`KleronMcpService.ts`). **Recommendation — refactor the tool implementations out of `KleronMcpService` into a shared `KleronToolRegistry`** that *both* the MCP server (for CLI brands) and the in-process dispatcher consume. Single source of truth; the loop calls the same handler `kleron_kanban_create_card` resolves to today. (If the refactor is too large for one card, the fallback is for the dispatcher to call the service methods directly and accept short-term duplication — flagged in the card.)

The **catalog** (`tools/catalog.ts`) renders this combined set as OpenAI `tools[]` (native) or a system-prompt contract (marker), gated by effective capabilities + `agents.mcp.enabled`.

---

## Q6 — Parser path / rich UI parity

No new parser. The loop emits synthetic `StreamEvent`s mirroring `KleronMcpService.emit()` (`:402-417`) — same `type` + `toolName` + `callId` discriminants the renderer already keys rich UI off. Mapping:

| Loop event | StreamEvent | Renderer surface |
|---|---|---|
| text/reasoning delta | `agent:reasoning` | streamed assistant text |
| tool invocation | `agent:tool-use` (`toolName`,`toolInput`,`callId`) | tool-call bubble |
| tool result | `agent:tool-result` (`callId`,`content`,`isError`) | result bubble |
| `edit_file`/`write_file` | `agent:file-edit` | **diff card** |
| `bash` | `agent:shell-cmd` | shell card |
| `kleron_propose_plan` | `agent:permission-request` (plan) | **plan card** |
| `kleron_ask_user` / marker `ask_user` | `agent:permission-request` | **question card** |
| `kleron_task_*` / marker `task_*` | (existing task events) | **task checklist** |
| provider `usage` | `agent:usage` | **usage HUD** (also closes backlog Item 7b) |
| turn boundaries | `turn:start` / `turn:end` | turn bubbles |

Parity tools reuse the **exact event shapes the MCP tools already emit**, so diff/plan/permission/task/usage cards require zero renderer changes.

---

## Q7 — Auth / secrets

| Provider | Keys (`src/shared/settings/types.ts` + `defaults.ts` + settings tab) | Secret? |
|---|---|---|
| **Ollama** | `ollama.baseUrl` (exists), `ollama.model` (exists) | keyless |
| **OpenRouter** | `openrouter.apiKey`, `openrouter.baseUrl` (`https://openrouter.ai/api/v1`), optional `openrouter.referer`/`title` headers | **yes** |
| **Kimi** | `kimi.apiKey`, `kimi.baseUrl` (`https://api.moonshot.cn/v1` / `.ai` intl) | **yes** |

**No secure-storage pattern exists today** (settings are plaintext via `SettingsService`). **Recommendation — introduce a small `SecretsService` (main) wrapping Electron `safeStorage`**: `encryptString` → base64 stored in settings (or a sibling secrets file), `decryptString` on read, with a plaintext-fallback flag when OS encryption is unavailable (Linux without a keyring). A masked `SecretInput` control in the settings tab. Non-secret keys (baseUrl/model) stay in normal settings. This is a **prerequisite of the OpenRouter/Kimi cards**, not the Ollama card (keyless).

---

## Follow-on WS2 card breakdown

Dependency order (→ = blocks). **C** = core; existing cards in **bold**.

| # | Card | Scope (one line) | Effort | dependsOn |
|---|---|---|---|---|
| C | **WS2 core** — Shared HTTP-agentic runtime | `http-agentic/` tree: `HttpProvider` iface, OpenAI-compat `request`+`stream`, `HttpAgenticSession` skeleton, `AgentSessionService` wiring, add `openrouter`/`kimi` to `AgentBrand` | high | spike |
| 2 | Marker-grammar streaming scanner | implement `scanMarkers` stub (`markerFallbackParser.ts`); **extend `MarkerVerb` with core-tool verbs**; fence/partial-chunk handling | med-high | C |
| 3 | In-process tool loop + core tools | `loop.ts` (call→detect→execute→re-call→abort, max-iter); core tools (read/write/edit/list/bash, cwd-scoped, permission-gated via broker) | high | C |
| 4 | Capability auto-detection | per-provider probe + cache + `resolveCapabilities()` effective-caps resolver; invalidate on pull/delete | medium | C |
| 5 | Kleron-MCP exposure in-process | refactor `KleronToolRegistry` (shared by MCP server + dispatcher); wire kanban/wiki/preview/workstream/parity into the loop + synthetic events | medium | 3 |
| 6 | **Ollama adapter (full agentic)** | `providers/ollama.ts`; `/api/show` probe; route chat submit through agent-session transport (retire/fold `submitOllamaChat`, `chat.ts:1109-1140`) | med-high | C,2,3,4,5 |
| 7 | Rich-UI parity verification | checklist: tool-use/result, diff, plan, question, task, usage HUD all light up for Ollama; no renderer change needed | low-med | 6 |
| 8 | Secrets + settings surface | `SecretsService` (safeStorage), masked `SecretInput`, `openrouter.*`/`kimi.*` schema keys | medium | — (parallel) |
| 9 | **OpenRouter provider** (existing `01KV8HQT7WEE8H1HT2S1SE5226`) | `providers/openrouter.ts`; `/api/v1/models` cap probe; key wiring | medium | C,8 |
| 10 | **Kimi provider** (existing `01KV8HR134X34T6K4TX68Y8ZYE`) | `providers/kimi.ts`; direct Moonshot + via-OpenRouter routing | medium | C,8 (,9 for via-OR) |

**Critical path:** C → 3 → 5 → 6 → 7. Cards 2, 4, 8 parallelize off C. The two existing provider cards (9, 10) gain `dependsOn: [core, secrets]`.

## Verify (spike exit criteria)

- ✅ All 7 questions answered with a recommended path + named fallback.
- ✅ Follow-on cards drafted (titles + one-line scope + dependsOn), ready to spec.
- ✅ No runtime code change; `npm run lint && npm run typecheck` unaffected (this spike touches only the wiki + board).
