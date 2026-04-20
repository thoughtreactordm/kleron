# /audit-protocol

Validate agent protocol contracts: stream event schemas, handoff data structures, IPC message types, and agent lifecycle state machines. Ensures the protocol layer stays consistent as Phase 3 workstreams evolve independently.

## When to Use

- After modifying `src/shared/streamEvents.ts` (event types, handoff data)
- After changing `StreamParserService` event emission
- After modifying agent config types or spawn logic
- After adding new IPC channels for agent orchestration
- Before merging any Phase 3 workstream branch

## Steps

1. **Read the protocol contracts** — These are the source-of-truth type definitions:
   - `src/shared/streamEvents.ts` — `StreamEventType`, `StreamEvent`, `AgentCostData`, `HandoffData`
   - `src/renderer/src/types/agent.ts` — `AgentConfig` interface
   - `src/renderer/src/types/terminal.ts` — `TerminalTab`, `TerminalTabStatus`, `ExecutionMode`
   - `src/preload/index.d.ts` — IPC type declarations for `onParserEvent`, `onParserCost`, `onParserHandoff`

2. **Validate StreamParserService emission** — Read `src/main/services/StreamParserService.ts` and verify:

   | Check                      | What to verify                                                                                                                    |
   | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
   | **Event type coverage**    | Every `StreamEventType` value is emitted somewhere in the parser                                                                  |
   | **Event shape compliance** | Every emitted event object includes all required `StreamEvent` fields (`type`, `agentId`, `timestamp`, `message`)                 |
   | **Optional fields**        | Optional fields (`model`, `toolName`, `costUsd`, etc.) are only populated for the event types where they're semantically relevant |
   | **Cost data accuracy**     | `AgentCostData` is emitted with correct field mapping from the parsed JSON (inputTokens, outputTokens, costUsd)                   |
   | **Handoff completeness**   | `HandoffData` includes all required fields; `filesChanged` array entries have valid `action` values                               |
   | **No phantom events**      | The parser doesn't emit event types that aren't in the `StreamEventType` union                                                    |

3. **Validate renderer consumption** — Search `src/renderer/src/` for parser event consumers:
   - Grep for `onParserEvent`, `onParserCost`, `onParserHandoff` usage
   - For each consumer, verify it handles all relevant event types (no missing switch/if branches)
   - Check that timeline store, cost tracking, and any UI components properly handle the full event type union
   - Flag any event type that is emitted but never consumed (dead events)

4. **Validate agent lifecycle state machine** — Trace the agent lifecycle:

   ```
   spawn → running → [tool-use → tool-result]* → complete/error → handoff
   ```

   Verify:
   - `TerminalTabStatus` transitions are valid (no impossible states)
   - Terminal store updates status correctly on each lifecycle event
   - Worktree state (if applicable) is cleaned up on agent completion
   - Cost accumulation happens on every `cost-update` event, not just at completion

5. **Validate IPC contract alignment** — Cross-reference:
   - The `StreamEvent` type in `streamEvents.ts` matches what `onParserEvent` callback receives (check `index.d.ts`)
   - The `AgentCostData` type matches `onParserCost` callback parameter
   - The `HandoffData` type matches `onParserHandoff` callback parameter
   - The preload bridge forwards these types without loss (check `index.ts` wrapper)

6. **Check cross-workstream consistency** — If Phase 3 workstreams exist:
   - Verify WS-A (stream parser) event types are consumed by WS-F (SDK orchestrator)
   - Verify WS-C (orchestration protocol) message envelopes wrap `StreamEvent` correctly
   - Verify WS-D (agent registry) `AgentConfig` is compatible with WS-E (MCP server) tool definitions
   - Verify WS-G (cost tracking) reads from the same `AgentCostData` that WS-A emits

7. **Report** — Present a protocol health summary:

   ```
   Protocol Audit Results
   ═════════════════════

   Stream Events
     Types defined: 12    Emitted: 11    Consumed: 10
     Missing emission: agent:thinking (defined but never emitted)
     Unconsumed: agent:raw (emitted but no renderer handler)

   Handoff Contract
     Required fields: 7/7 populated ✓
     filesChanged actions: all valid ✓

   Agent Lifecycle
     States: spawn → running → complete ✓
     Cost accumulation: incremental ✓
     Worktree cleanup: on complete + error ✓

   IPC Alignment
     onParserEvent type: matches ✓
     onParserCost type: matches ✓
     onParserHandoff type: matches ✓
   ```

8. **Offer to fix** — For each issue:
   - Missing event emission → suggest where in StreamParserService to add it
   - Missing consumer → suggest which store/component should handle it
   - Type mismatches → show the diff between declared and actual types
   - Dead events → ask whether to remove from the union or add a consumer

## Notes

- The stream parser handles Claude's `--output-format stream-json` — each JSON object has a `type` field that maps to `StreamEventType`
- The parser uses brace-depth tracking to extract JSON from PTY output artifacts — don't assume clean JSON input
- Agent runs are keyed by terminal tab ID (`agentId` = tab ID), not by agent config ID
- Phase 3 will add new event types and message envelopes — this audit should be re-run after each workstream merge
- The ring buffer in StreamParserService keeps the last 1000 events — verify this limit is respected
