// @vitest-environment node
import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  AntigravityCascadeProtocol,
  isCascadeTurnTerminal,
  mapCascadeStepToEvents,
  quotaErrorMessage,
  STALE_ANSWER_NOTICE,
  STOP_REASON_CLIENT_STREAM_ERROR,
  STOP_REASON_MAX_TOKENS,
  stripWaitingForMessages,
  type CascadeInteractionRequest,
  type CascadeProtocolEvent
} from '../AntigravityCascadeProtocol'
import {
  STALL_NUDGE_TEXT,
  initialCascadeStallState,
  pendingStepFingerprint,
  planCascadeStallResponse,
  type CascadeStallState
} from '../cascadeStallWatchdog'
import type {
  AntigravityCascadeClient,
  CascadeStep,
  GetCascadeTrajectoryStepsResult
} from '../AntigravityCascadeClient'

type FakeClient = {
  getCascadeTrajectorySteps: Mock
  sendUserCascadeMessage: Mock
  cancelInvocation: Mock
  handleUserInteraction: Mock
}

function fakeClient(): FakeClient {
  return {
    getCascadeTrajectorySteps: vi.fn(),
    sendUserCascadeMessage: vi.fn().mockResolvedValue(undefined),
    cancelInvocation: vi.fn().mockResolvedValue(undefined),
    handleUserInteraction: vi.fn().mockResolvedValue(undefined)
  }
}

function client(fake: FakeClient): AntigravityCascadeClient {
  // The real stopCascade cancels the invocation (and stops the subagent tree);
  // forwarding to the cancel mock keeps the cancel assertions meaningful.
  const stopCascade = (id: string, signal?: AbortSignal): Promise<{ stopped: string[] }> =>
    fake.cancelInvocation(id, true, undefined, signal).then(() => ({ stopped: [] }))
  return { ...fake, stopCascade } as unknown as AntigravityCascadeClient
}

// Each poll costs `perPollMs` of wall time, so stall budgets are reached in a
// predictable number of polls without any real waiting.
function fakeClock(perPollMs: number): { t: number; now: () => number; tick: () => void } {
  const c = {
    t: 1_000_000,
    now: () => c.t,
    tick: () => {
      c.t += perPollMs
    }
  }
  return c
}

async function collect(gen: AsyncGenerator<CascadeProtocolEvent>): Promise<CascadeProtocolEvent[]> {
  const out: CascadeProtocolEvent[] = []
  for await (const ev of gen) out.push(ev)
  return out
}

const terminalPlannerResponse: CascadeStep = {
  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
  status: 'CORTEX_STEP_STATUS_DONE',
  plannerResponse: { response: 'All done.', toolCalls: [] }
}

describe('mapCascadeStepToEvents -- typed step mapping', () => {
  it('emits a tool_call announce for each toolCalls[] entry on a planner response, with no description yet', () => {
    // A tool_call announce carries no title: the confirmed-live source for
    // the title is the RESULT step's `metadata.toolSummary` (see the
    // tool_result/tool_error tests below), not anything inside the call's
    // own arguments -- a literal `toolSummary` key inside `argumentsJson`
    // here is incidental tool-argument data, not a title, and must NOT be
    // read as one.
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [
          {
            id: 'call_1',
            name: 'list_dir',
            argumentsJson: '{"DirectoryPath":".","toolSummary":"List files"}'
          }
        ]
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events).toEqual([
      {
        type: 'tool_call',
        id: 'call_1',
        name: 'list_dir',
        args: { DirectoryPath: '.', toolSummary: 'List files' }
      }
    ])
    expect(events[0]).not.toHaveProperty('description')
  })

  it('emits tool_error, not tool_call, when the server flags invalid tool-call JSON', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [{ id: 'call_1', name: 'list_dir', invalidJsonErr: 'bad json' }]
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'tool_error', id: 'call_1', name: 'list_dir', error: 'bad json' }
    ])
  })

  it('maps a DONE listDirectory step to a tool_result keyed on metadata.toolCall.id', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1', name: 'list_dir' } },
      listDirectory: {
        directoryPathUri: 'file:///proj',
        results: [{ name: 'a.txt', sizeBytes: 10 }]
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_result',
        id: 'call_1',
        name: 'list_dir',
        result: JSON.stringify({
          directoryPathUri: 'file:///proj',
          results: [{ name: 'a.txt', sizeBytes: 10 }]
        })
      }
    ])
  })

  it('sources the tool_result title from metadata.toolSummary, a sibling of metadata.toolCall', () => {
    // The confirmed-live location for the title (step3-results.md), NOT
    // anything inside the announcing tool call's own arguments -- regression
    // coverage for a bug where this read from `argumentsJson.toolSummary`
    // instead, which is a different, unrelated field.
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: {
        toolCall: { id: 'call_1', name: 'list_dir' },
        toolSummary: 'Listed project files'
      },
      listDirectory: {}
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_result',
        id: 'call_1',
        name: 'list_dir',
        result: '{}',
        description: 'Listed project files'
      }
    ])
  })

  it('falls back to metadata.toolAction when toolSummary is absent, on both tool_result and tool_error', () => {
    const doneStep: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1', name: 'list_dir' }, toolAction: 'list_directory' },
      listDirectory: {}
    }
    expect(mapCascadeStepToEvents(doneStep)[0]).toMatchObject({ description: 'list_directory' })

    const erroredStep: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_ERROR',
      metadata: { toolCall: { id: 'call_2', name: 'list_dir' }, toolAction: 'list_directory' },
      error: { shortError: 'boom' }
    }
    expect(mapCascadeStepToEvents(erroredStep)[0]).toMatchObject({ description: 'list_directory' })
  })

  it('maps a DONE codeAction step, carrying the raw payload for a later snapshot builder', () => {
    const codeAction = {
      actionSpec: {
        createFile: {
          instruction: 'x',
          path: { absoluteUri: 'file:///proj/a.txt' },
          overwrite: true
        }
      },
      actionResult: {
        edit: {
          diff: {
            unifiedDiff: { lines: [{ text: 'hello', type: 'UNIFIED_DIFF_LINE_TYPE_INSERT' }] }
          },
          absoluteUri: 'file:///proj/a.txt',
          createFile: true
        }
      }
    }
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_CODE_ACTION',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_2', name: 'write_to_file' } },
      codeAction
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_result',
        id: 'call_2',
        name: 'write_to_file',
        result: JSON.stringify(codeAction)
      }
    ])
  })

  it('falls back to generic.result.result for an untyped step (documented, not live-observed)', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_GENERIC',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_3', name: 'run_command' } },
      generic: { result: { result: 'exit code 0' } }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'tool_result', id: 'call_3', name: 'run_command', result: 'exit code 0' }
    ])
  })

  // Wire shape read from a live 2.31.0 trajectory. With no `generic` on the
  // step the result came out as "{}", drawn in the chat as "[object Object]".
  it("returns a search_web step's summary as its result", () => {
    const step = {
      type: 'CORTEX_STEP_TYPE_SEARCH_WEB',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_s', name: 'search_web' } },
      searchWeb: {
        query: 'double-double price irvine',
        summary: 'About $5.50 to $5.90 [1][2].',
        thirdPartyConfig: { provider: 'THIRD_PARTY_WEB_SEARCH_PROVIDER_GEMINI' },
        searchType: 'SEARCH_WEB_TYPE_WEB'
      }
    } as CascadeStep
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_result',
        id: 'call_s',
        name: 'search_web',
        result: 'About $5.50 to $5.90 [1][2].'
      }
    ])
  })

  it('returns the typed payload of a step it has no case for, not an empty object', () => {
    const readUrlContent = { url: 'https://example.com', webDocument: { title: 'Example' } }
    const step = {
      type: 'CORTEX_STEP_TYPE_READ_URL_CONTENT',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_u', name: 'read_url_content' } },
      readUrlContent
    } as CascadeStep
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_result',
        id: 'call_u',
        name: 'read_url_content',
        result: JSON.stringify(readUrlContent)
      }
    ])
  })

  it('maps an ERROR-status result step to tool_error using Step.error, not generic.result', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_ERROR',
      metadata: { toolCall: { id: 'call_4', name: 'list_dir' } },
      error: { userErrorMessage: 'permission denied' }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'tool_error', id: 'call_4', name: 'list_dir', error: 'permission denied' }
    ])
  })

  it('drops USER_INPUT/EPHEMERAL_MESSAGE/WAIT steps -- host input echoed back or status-line noise', () => {
    expect(
      mapCascadeStepToEvents({
        type: 'CORTEX_STEP_TYPE_USER_INPUT',
        status: 'CORTEX_STEP_STATUS_DONE'
      })
    ).toEqual([])
    expect(
      mapCascadeStepToEvents({
        type: 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE',
        status: 'CORTEX_STEP_STATUS_DONE'
      })
    ).toEqual([])
    expect(
      mapCascadeStepToEvents({ type: 'CORTEX_STEP_TYPE_WAIT', status: 'CORTEX_STEP_STATUS_DONE' })
    ).toEqual([])
  })

  it('surfaces an ERROR_MESSAGE step only when shouldShowUser is set', () => {
    const shown: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      errorMessage: { shouldShowUser: true, error: { userErrorMessage: 'boom' } }
    }
    expect(mapCascadeStepToEvents(shown)).toEqual([{ type: 'error', error: 'boom', fatal: false }])

    const modelOnly: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      errorMessage: { shouldShowModel: true }
    }
    expect(mapCascadeStepToEvents(modelOnly)).toEqual([])
  })

  it('maps non-DONE terminal tool statuses to tool_error so tool cards do not leak running', () => {
    for (const status of [
      'CORTEX_STEP_STATUS_CANCELED',
      'CORTEX_STEP_STATUS_INVALID',
      'CORTEX_STEP_STATUS_CLEARED',
      'CORTEX_STEP_STATUS_INTERRUPTED'
    ]) {
      const step: CascadeStep = {
        type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
        status,
        metadata: { toolCall: { id: 'call_x', name: 'run_command' } }
      }
      const events = mapCascadeStepToEvents(step)
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        type: 'tool_error',
        id: 'call_x',
        name: 'run_command'
      })
    }
  })

  it('maps non-DONE planner response status to fatal error and suppresses text', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_ERROR',
      plannerResponse: { response: 'partial text that must not be emitted' },
      error: { userErrorMessage: 'planner crashed' }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'error', error: 'planner crashed', fatal: true }
    ])
  })

  it('maps client_stream_error stop reason to fatal error and suppresses text', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        response: 'aborted stream text',
        stopReason: STOP_REASON_CLIENT_STREAM_ERROR
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'error', error: 'Cascade generation cancelled.', fatal: true }
    ])
  })

  it('emits no text event when a PLANNER_RESPONSE response is only a WAITING_FOR_MESSAGES block', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        response:
          '<WAITING_FOR_MESSAGES> Waiting for messages from:\n* Subagent abc (Git Integrator) </WAITING_FOR_MESSAGES>',
        toolCalls: []
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([])
  })
})

// Wire shapes from a Gemini chat on a 2.31.0 build (2026-11-13): the model
// reaches Kleron's MCP tools through Cascade's `call_mcp_tool` gateway, and the
// result arrives as a CORTEX_STEP_TYPE_MCP_TOOL step wrapping the server's
// reply. Left wrapped, eight parallel kleron_delegate calls drew as one
// "call_mcp_tool x8" chip plus seven bare "Result" rows, and no delegate card,
// since the card needs the real tool name and a top-level jobId.
describe('mapCascadeStepToEvents -- MCP tools called through call_mcp_tool', () => {
  const delegateArgs = {
    files: ['src/main/services/CapabilityService.ts'],
    prompt: 'Summarize src/main/services/CapabilityService.ts in a single concise line.',
    taskClass: 'read-digest'
  }
  const delegateAck = '{"jobId":"dlg-18","model":"claude:claude-sonnet-5","status":"started"}'

  it('announces the MCP tool by its own name and arguments', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [
          {
            id: 'call_1102683354471690240',
            name: 'call_mcp_tool',
            argumentsJson: JSON.stringify({
              Arguments: delegateArgs,
              ServerName: 'kleron-35c4cb4d',
              ToolName: 'kleron_delegate'
            })
          }
        ]
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_call',
        id: 'call_1102683354471690240',
        name: 'kleron_delegate',
        args: delegateArgs
      }
    ])
  })

  it('accepts the inner arguments as a JSON string too', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [
          {
            id: 'call_s',
            name: 'call_mcp_tool',
            argumentsJson: JSON.stringify({
              ServerName: 'kleron-35c4cb4d',
              ToolName: 'kleron_wiki_read',
              Arguments: JSON.stringify({ name: 'spec' })
            })
          }
        ]
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'tool_call', id: 'call_s', name: 'kleron_wiki_read', args: { name: 'spec' } }
    ])
  })

  it('leaves a call_mcp_tool call with no ToolName as it is', () => {
    const args = { ServerName: 'kleron-35c4cb4d' }
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [{ id: 'call_n', name: 'call_mcp_tool', argumentsJson: JSON.stringify(args) }]
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'tool_call', id: 'call_n', name: 'call_mcp_tool', args }
    ])
  })

  it("returns the MCP server's reply as the result, so a delegate's jobId is top-level", () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_MCP_TOOL',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1102683354471690240', name: 'call_mcp_tool' } },
      mcpTool: {
        serverName: 'kleron-35c4cb4d',
        toolCall: {
          id: 'call_1102683354471690240',
          name: 'kleron_delegate',
          argumentsJson: JSON.stringify(delegateArgs)
        },
        resultString: delegateAck
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events).toEqual([
      {
        type: 'tool_result',
        id: 'call_1102683354471690240',
        name: 'kleron_delegate',
        result: delegateAck
      }
    ])
    // The renderer's delegateJobIdFromToolResult reads exactly this.
    const result = (events[0] as Extract<CascadeProtocolEvent, { type: 'tool_result' }>).result
    expect(JSON.parse(result).jobId).toBe('dlg-18')
  })

  it('keeps the whole MCP payload when the step carries no resultString', () => {
    const mcpTool = {
      serverName: 'kleron-35c4cb4d',
      toolCall: { id: 'call_u', name: 'kleron_wiki_read', argumentsJson: '{}' },
      resultUri: 'file:///tmp/output.txt'
    }
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_MCP_TOOL',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_u', name: 'call_mcp_tool' } },
      mcpTool
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      {
        type: 'tool_result',
        id: 'call_u',
        name: 'kleron_wiki_read',
        result: JSON.stringify(mcpTool)
      }
    ])
  })

  it('names a failed MCP step after the tool it ran', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_MCP_TOOL',
      status: 'CORTEX_STEP_STATUS_ERROR',
      metadata: { toolCall: { id: 'call_e', name: 'call_mcp_tool' } },
      error: { userErrorMessage: 'MCP server unreachable' },
      mcpTool: {
        serverName: 'kleron-35c4cb4d',
        toolCall: { id: 'call_e', name: 'kleron_delegate', argumentsJson: '{}' }
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'tool_error', id: 'call_e', name: 'kleron_delegate', error: 'MCP server unreachable' }
    ])
  })
})

describe('stripWaitingForMessages', () => {
  it('strips a closed WAITING_FOR_MESSAGES block trailing response text', () => {
    expect(
      stripWaitingForMessages(
        'Done.\n\n<WAITING_FOR_MESSAGES> Waiting for messages from:\n* Subagent abc (Git Integrator) </WAITING_FOR_MESSAGES>'
      )
    ).toBe('Done.')
  })

  it('returns an empty string when the text is only the block', () => {
    expect(
      stripWaitingForMessages(
        '<WAITING_FOR_MESSAGES> Waiting for messages from:\n* Subagent abc (Git Integrator) </WAITING_FOR_MESSAGES>'
      )
    ).toBe('')
  })

  it('strips an unterminated block to the end of the string', () => {
    expect(
      stripWaitingForMessages(
        'Hi <WAITING_FOR_MESSAGES> Waiting for messages from:\n* Subagent abc'
      )
    ).toBe('Hi')
  })

  it('returns text with no block untouched, including leading indentation', () => {
    expect(stripWaitingForMessages('    indented code line\n')).toBe('    indented code line\n')
    expect(stripWaitingForMessages('Already clean text')).toBe('Already clean text')
  })

  it('keeps a reply that only mentions the tag, with no scaffolding body', () => {
    const prose = 'The `<WAITING_FOR_MESSAGES>` block is removed by the protocol before display.'
    expect(stripWaitingForMessages(prose)).toBe(prose)
  })
})

// Background work and self-resuming turns (see the file header and
// PROTOCOL.md's own section of the same name). SYSTEM_MESSAGE used to be
// unconditionally dropped -- these replace that half of the old
// USER_INPUT/SYSTEM_MESSAGE test above.
describe('mapCascadeStepToEvents -- SYSTEM_MESSAGE (background work reporting back)', () => {
  it('emits system_message from the typed agentMessage fields when present', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: {
        agentMessage: { sender: 'cascade-1/task-74', content: 'Check in on subagents.' }
      }
    }
    expect(mapCascadeStepToEvents(step)).toEqual([
      { type: 'system_message', sender: 'cascade-1/task-74', content: 'Check in on subagents.' }
    ])
  })

  it('falls back to regexing systemMessage.message when agentMessage is absent -- the on-disk transcript shape', () => {
    // Verbatim (modulo the ellipsis) from a real on-disk trajectory transcript
    // log -- step 37 of the evidence trail in AGENTS.md's bug report, a
    // background run_command's completion arriving mid-turn.
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: {
        message:
          '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-09-17T04:42:19Z ' +
          'sender=2367b7e9-01a0-4efb-95d3-ff7b9bce14fa/task-34 ' +
          'priority=MESSAGE_PRIORITY_HIGH content=Task id "…/task-34" finished with result:\n\n' +
          'The command exited with code 0.\n</SYSTEM_MESSAGE>'
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'system_message',
      sender: '2367b7e9-01a0-4efb-95d3-ff7b9bce14fa/task-34'
    })
    const content = (events[0] as { content: string }).content
    expect(content).toMatch(/^Task id "…\/task-34" finished with result:/)
    expect(content).not.toMatch(/<\/?SYSTEM_MESSAGE>/)
  })

  it('emits nothing for a SYSTEM_MESSAGE step carrying no systemMessage payload at all', () => {
    expect(
      mapCascadeStepToEvents({
        type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
        status: 'CORTEX_STEP_STATUS_DONE'
      })
    ).toEqual([])
  })
})

describe('mapCascadeStepToEvents -- background-task launch detection', () => {
  it('emits background_task_started right after tool_result when the result text matches the launch pattern', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_GENERIC',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_sched', name: 'schedule' } },
      generic: {
        result: {
          result:
            'Created At: 2026-09-17T04:00:00Z\n' +
            'Tool is running as a background task with task id: cascade-1/task-74\n' +
            'Task Description: Timer: 60s, Prompt: Check in on subagents\n' +
            'Task logs are available at: file:///tmp/log\nYOU MUST TAKE ONE OF ...'
        }
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events).toHaveLength(2)
    expect(events[0].type).toBe('tool_result')
    expect(events[1]).toEqual({
      type: 'background_task_started',
      taskId: 'cascade-1/task-74',
      toolCallId: 'call_sched',
      toolName: 'schedule',
      description: 'Timer: 60s, Prompt: Check in on subagents'
    })
  })

  it('extracts taskId and description from a JSON-stringified runCommand payload with escaped newlines', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_cmd', name: 'run_command' } },
      runCommand: {
        output:
          'Tool is running as a background task with task id: 334afb7c-fbe0-4864-89a1-122dc6a471d6/task-19\n' +
          'Task Description: Timer: 60s, Prompt: Check in on subagents\n' +
          'Task logs are available at: file:///tmp/log\nYOU MUST TAKE ONE OF ...'
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events).toHaveLength(2)
    expect(events[1]).toEqual({
      type: 'background_task_started',
      taskId: '334afb7c-fbe0-4864-89a1-122dc6a471d6/task-19',
      toolCallId: 'call_cmd',
      toolName: 'run_command',
      description: 'Timer: 60s, Prompt: Check in on subagents'
    })
  })

  it('does not fire on an ordinary tool_result with no launch text', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1', name: 'list_dir' } },
      listDirectory: { results: [] }
    }
    expect(mapCascadeStepToEvents(step).map((e) => e.type)).toEqual(['tool_result'])
  })
})

describe('background launch detection is gated by tool name', () => {
  const resultText = 'running as a background task with task id: task-1971'

  it('does not emit background_task_started for a view_file result', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_GENERIC',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1', name: 'view_file' } },
      generic: { result: { result: resultText } }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events.some((e) => e.type === 'tool_result')).toBe(true)
    expect(events.some((e) => e.type === 'background_task_started')).toBe(false)
  })

  it('emits background_task_started for a run_command result with taskId task-1971', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_GENERIC',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_2', name: 'run_command' } },
      generic: { result: { result: resultText } }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'background_task_started',
        taskId: 'task-1971'
      })
    )
  })
})

describe('mapCascadeStepToEvents -- invoke_subagent (native subagent spawn)', () => {
  const announceCall = { id: 'call_sub', name: 'invoke_subagent' }

  it('typed invokeSubagent.results: tool_result carries the real payload (no longer {}) and subagents_spawned lists both children', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: announceCall },
      invokeSubagent: {
        subagents: [
          {
            role: 'DRY & Pattern Reviewer',
            model: 'gemini-3.7-flash-high',
            initialPrompt: 'Review the diff for reuse.'
          },
          {
            role: 'Test Coverage Reviewer',
            model: 'gemini-3.7-flash-high',
            initialPrompt: 'Check test coverage.'
          }
        ],
        results: [
          {
            conversationId: 'eb356078-f6ef-4531-b011-6f3210da5ccf',
            logAbsoluteUri: 'file:///a/transcript.jsonl'
          },
          {
            conversationId: 'e5e997a8-9967-4480-aa19-42ac217ec948',
            logAbsoluteUri: 'file:///b/transcript.jsonl'
          }
        ]
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events[0]).toEqual({
      type: 'tool_result',
      id: 'call_sub',
      name: 'invoke_subagent',
      result: JSON.stringify(step.invokeSubagent)
    })
    expect((events[0] as { result: string }).result).not.toBe('{}')
    expect(events[1]).toEqual({
      type: 'subagents_spawned',
      toolCallId: 'call_sub',
      children: [
        {
          conversationId: 'eb356078-f6ef-4531-b011-6f3210da5ccf',
          role: 'DRY & Pattern Reviewer',
          prompt: 'Review the diff for reuse.',
          model: 'gemini-3.7-flash-high'
        },
        {
          conversationId: 'e5e997a8-9967-4480-aa19-42ac217ec948',
          role: 'Test Coverage Reviewer',
          prompt: 'Check test coverage.',
          model: 'gemini-3.7-flash-high'
        }
      ]
    })
  })

  it('typed invokeSubagent.results: preserves index alignment when an earlier result is missing a conversationId', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: announceCall },
      invokeSubagent: {
        subagents: [
          {
            role: 'Subagent 0',
            model: 'gemini-3.7-flash',
            initialPrompt: 'Prompt 0'
          },
          {
            role: 'Subagent 1',
            model: 'gemini-3.7-pro',
            initialPrompt: 'Prompt 1'
          }
        ],
        results: [
          {
            // Missing conversationId at index 0
            logAbsoluteUri: 'file:///failed/transcript.jsonl'
          },
          {
            conversationId: 'child-1-id',
            logAbsoluteUri: 'file:///b/transcript.jsonl'
          }
        ]
      }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events[1]).toEqual({
      type: 'subagents_spawned',
      toolCallId: 'call_sub',
      children: [
        {
          conversationId: 'child-1-id',
          role: 'Subagent 1',
          prompt: 'Prompt 1',
          model: 'gemini-3.7-pro'
        }
      ]
    })
  })

  it("generic-text fallback: extracts both conversationIds via regex from today's actual (untyped) wire shape", () => {
    const resultText =
      'Created the following subagents:\n' +
      '{\n  "conversationId": "eb356078-f6ef-4531-b011-6f3210da5ccf",\n' +
      '  "logAbsoluteUri": "file:///a/transcript.jsonl",\n  "workspaceUris": []\n}\n' +
      '{\n  "conversationId": "e5e997a8-9967-4480-aa19-42ac217ec948",\n' +
      '  "logAbsoluteUri": "file:///b/transcript.jsonl",\n  "workspaceUris": []\n}'
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_GENERIC',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: announceCall },
      generic: { result: { result: resultText } }
    }
    const events = mapCascadeStepToEvents(step)
    expect(events[0]).toEqual({
      type: 'tool_result',
      id: 'call_sub',
      name: 'invoke_subagent',
      result: resultText
    })
    // No typed invokeSubagent.subagents[] on this (untyped) step -- role/
    // prompt/model are left for the session to fill from the announcing
    // tool call's own arguments.
    expect(events[1]).toEqual({
      type: 'subagents_spawned',
      toolCallId: 'call_sub',
      children: [
        { conversationId: 'eb356078-f6ef-4531-b011-6f3210da5ccf' },
        { conversationId: 'e5e997a8-9967-4480-aa19-42ac217ec948' }
      ]
    })
  })

  it('does not fire subagents_spawned for a tool other than invoke_subagent, even if its result mentions conversationId', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_GENERIC',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1', name: 'run_command' } },
      generic: { result: { result: 'unrelated output mentioning "conversationId": "not-a-child"' } }
    }
    expect(mapCascadeStepToEvents(step).map((e) => e.type)).toEqual(['tool_result'])
  })
})

describe('isCascadeTurnTerminal -- terminal-signal detection', () => {
  it('is terminal for a planner response with no tool calls', () => {
    expect(isCascadeTurnTerminal(terminalPlannerResponse)).toBe(true)
  })

  // Decision point: a planner response that is still announcing a tool call
  // (non-empty toolCalls) must NOT be treated as the end of the turn -- more
  // steps (the tool's result, then another planner response) are still coming.
  it('is NOT terminal for a planner response that still has pending tool calls', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { toolCalls: [{ id: 'call_1', name: 'list_dir', argumentsJson: '{}' }] }
    }
    expect(isCascadeTurnTerminal(step)).toBe(false)
  })

  it('is NOT terminal for a non-planner-response step, even if DONE', () => {
    expect(
      isCascadeTurnTerminal({
        type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
        status: 'CORTEX_STEP_STATUS_DONE',
        metadata: { toolCall: { id: 'call_1', name: 'list_dir' } }
      })
    ).toBe(false)
  })

  it('is terminal when stopReason signals a cancelled generation, even with pending tool calls', () => {
    const step: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        stopReason: STOP_REASON_CLIENT_STREAM_ERROR,
        toolCalls: [{ id: 'call_1', name: 'list_dir', argumentsJson: '{}' }]
      }
    }
    expect(isCascadeTurnTerminal(step)).toBe(true)
  })
})

describe('AntigravityCascadeProtocol.run -- polling loop', () => {
  it('sends blocking:false by default, and polls until a terminal planner response', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] } satisfies GetCascadeTrajectoryStepsResult) // baseline capture
      .mockResolvedValueOnce({
        steps: [
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING' }
        ]
      })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledWith(
      expect.objectContaining({ cascadeId: 'c1', blocking: false }),
      expect.any(Number),
      undefined
    )
    // 3 fetches: baseline, one GENERATING poll (no progress), one DONE poll.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(3)
    expect(events).toEqual([
      { type: 'text', content: 'All done.' },
      { type: 'complete', cursor: 1 }
    ])
  })

  it('sends blocking:true when constructed with the blocking flag', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      blocking: true
    })
    await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledWith(
      expect.objectContaining({ blocking: true }),
      expect.any(Number),
      undefined
    )
  })

  it("captures the baseline step count as a cursor so a resumed cascade's prior turn is not re-emitted", async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({
        steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }, terminalPlannerResponse]
      }) // baseline: 2 prior steps
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] }) // this turn's own step, offset 2

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.getCascadeTrajectorySteps).toHaveBeenNthCalledWith(2, 'c1', 2, undefined, undefined)
  })

  it('announces a tool call, then resolves it once the matching result step arrives', async () => {
    const fake = fakeClient()
    const announce: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [{ id: 'call_1', name: 'list_dir', argumentsJson: '{"DirectoryPath":"."}' }]
      }
    }
    const result: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'call_1', name: 'list_dir' } },
      listDirectory: { results: [] }
    }
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [announce, result, terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(events[0]).toEqual({
      type: 'tool_call',
      id: 'call_1',
      name: 'list_dir',
      args: { DirectoryPath: '.' }
    })
    expect(events[1]).toEqual({
      type: 'tool_result',
      id: 'call_1',
      name: 'list_dir',
      result: JSON.stringify({ results: [] })
    })
    expect(events[events.length - 1]).toEqual({ type: 'complete', cursor: 3 })
  })

  it('does not advance the cursor past a still-mutating step, so its eventual result is not lost', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({
        steps: [{ type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY', status: 'CORTEX_STEP_STATUS_RUNNING' }]
      })
      .mockResolvedValueOnce({
        steps: [
          {
            type: 'CORTEX_STEP_TYPE_LIST_DIRECTORY',
            status: 'CORTEX_STEP_STATUS_DONE',
            metadata: { toolCall: { id: 'call_1', name: 'list_dir' } },
            listDirectory: {}
          },
          terminalPlannerResponse
        ]
      })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    // Third call must re-fetch from the SAME offset (0) as the second, not
    // advance past the RUNNING step.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenNthCalledWith(2, 'c1', 0, undefined, undefined)
    expect(fake.getCascadeTrajectorySteps).toHaveBeenNthCalledWith(3, 'c1', 0, undefined, undefined)
    expect(events.some((e) => e.type === 'tool_result')).toBe(true)
  })

  it('surfaces an error, cancels, and stops (rather than hanging) when a step is WAITING on user interaction', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] }).mockResolvedValueOnce({
      steps: [{ type: 'CORTEX_STEP_TYPE_ASK_QUESTION', status: 'CORTEX_STEP_STATUS_WAITING' }]
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(events).toHaveLength(1)
    expect(events[0].type).toBe('error')
    expect((events[0] as { error: string }).error).toMatch(/waiting on a user interaction/i)
    // Must not have kept polling forever.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(2)
    // Phase 2A step 9: a WAITING cascade can't be answered yet, so it must
    // not be left parked server-side.
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    // Plan step 4 is opt-in: with no handler the answer RPC is never reached
    // and the default request body carries no interaction mode.
    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.sendUserCascadeMessage.mock.calls[0][0]).not.toHaveProperty('interactionMode')
  })

  it('names the interaction kind in the error when Step.requestedInteraction identifies it', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] }).mockResolvedValueOnce({
      steps: [
        {
          type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
          status: 'CORTEX_STEP_STATUS_WAITING',
          requestedInteraction: { runCommand: { proposedCommandLine: 'rm -rf /' } }
        }
      ]
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect((events[0] as { error: string }).error).toMatch(/"runCommand" interaction/)
  })

  it('cancels even when the step carries no identifiable interaction kind', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] }).mockResolvedValueOnce({
      steps: [{ type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_WAITING' }]
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect((events[0] as { error: string }).error).not.toMatch(/"/)
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
  })

  it('surfaces a rejected SendUserCascadeMessage as an error event, not a thrown exception', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })
    fake.sendUserCascadeMessage.mockRejectedValueOnce(
      new Error('neither PlanModel nor RequestedModel specified')
    )

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(events).toEqual([
      { type: 'error', error: 'neither PlanModel nor RequestedModel specified', fatal: true }
    ])
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(1)
  })

  it('gives up on a step frozen in flight, and cancels rather than leaving it parked', async () => {
    const fake = fakeClient()
    const clock = fakeClock(30_000)
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      clock.tick()
      return {
        steps: [
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING' }
        ]
      }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now: clock.now
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
        userMessage: 'hi',
        timeoutMs: 60_000
      })
    )

    // A visible in-flight step is the server asserting liveness, so it is
    // waited out, never nudged.
    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events[events.length - 1]).toEqual({
      type: 'error',
      error: expect.stringMatching(/timed out/i),
      fatal: true
    })
  })

  it('respects an aborted signal instead of continuing to poll', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })
    fake.sendUserCascadeMessage.mockImplementationOnce(async () => {
      controller.abort()
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
        userMessage: 'hi',
        abortSignal: controller.signal
      })
    )

    expect(events).toEqual([])
    // Must not have polled after the abort.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(1)
  })

  it('retries transient poll failures with backoff and succeeds on subsequent poll', async () => {
    const fake = fakeClient()
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] } // baseline cursor capture
      if (polls === 2) throw new Error('transient 503 network glitch')
      return { steps: [terminalPlannerResponse] }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    // Poll 2 threw, was retried, Poll 3 succeeded and returned terminalPlannerResponse + complete
    expect(events.some((e) => e.type === 'complete')).toBe(true)
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(3)
  })

  it('yields fatal error when consecutive poll retries are exhausted', async () => {
    const fake = fakeClient()
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] } // baseline cursor capture
      throw new Error('persistent connection refusal')
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(events).toEqual([{ type: 'error', error: 'persistent connection refusal', fatal: true }])
    // 1 baseline + 1 initial fail + 3 retries = 5 calls
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(5)
  })

  it('handles malformed responses where steps is not an array without crashing', async () => {
    const fake = fakeClient()
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] }
      if (polls === 2) return { steps: null as unknown as CascadeStep[] }
      return { steps: [terminalPlannerResponse] }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(events.some((e) => e.type === 'complete')).toBe(true)
  })
})

// A cascade whose agent loop dies mid-turn is indistinguishable from one that
// is thinking: every step is DONE and nothing is left pending. Replay of the
// 2026-09-14 22:05 trace -- steps ran to 22:07:44, then silence, and a
// re-prompt 14 minutes later resumed the same cascade instantly.
describe('AntigravityCascadeProtocol.run -- stall nudging', () => {
  // DONE, but carries a tool call, so it is not turn-terminal -- the exact
  // shape the stalled turn ended on.
  const workStep: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: { toolCalls: [{ id: 'call_1', name: 'view_file', argumentsJson: '{}' }] }
  }
  const userInputEcho: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_USER_INPUT',
    status: 'CORTEX_STEP_STATUS_DONE'
  }

  it('nudges a silent cascade once and resumes when it answers', async () => {
    const fake = fakeClient()
    const clock = fakeClock(30_000)
    let pollsAfterNudge = 0
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] } // baseline cursor capture
      if (polls > 20) throw new Error('no nudge sent')
      clock.tick()
      if (polls === 2) return { steps: [workStep] }
      if (fake.sendUserCascadeMessage.mock.calls.length < 2) return { steps: [] }
      // The echo does not land on the very first poll after the nudge.
      if (pollsAfterNudge++ === 0) return { steps: [] }
      return { steps: [userInputEcho, terminalPlannerResponse] }
    })

    const mcpEndpoints = [
      { serverName: 'nimbalyst', url: 'http://127.0.0.1:3456/mcp/core', bearerToken: 't' }
    ]
    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now: clock.now
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
        userMessage: 'hi',
        mcpEndpoints
      })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(2)
    // The nudge must carry the turn's own send params -- dropping mcpEndpoints
    // would silently strip Kleron's tools for the rest of the turn.
    expect(fake.sendUserCascadeMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cascadeId: 'c1',
        text: STALL_NUDGE_TEXT,
        mcpEndpoints,
        blocking: false
      }),
      expect.any(Number),
      undefined
    )
    expect(events).toContainEqual(expect.objectContaining({ type: 'stall_nudge', attempt: 1 }))
    expect(events[events.length - 1]).toEqual({ type: 'complete', cursor: 3 })
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('gives up, cancelling, when the nudge goes unanswered', async () => {
    const fake = fakeClient()
    const clock = fakeClock(30_000)
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] }
      if (polls > 20) throw new Error('never gave up')
      clock.tick()
      return polls === 2 ? { steps: [workStep] } : { steps: [] }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now: clock.now
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    // Exactly one nudge: a loop that ignored the first gives no reason to
    // think a second would land.
    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(2)
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events[events.length - 1]).toEqual({
      type: 'error',
      error: expect.stringMatching(/did not respond to a nudge/),
      fatal: true
    })
    expect(events.some((e) => e.type === 'complete')).toBe(false)
  })

  it('gives up when the nudge itself is rejected', async () => {
    const fake = fakeClient()
    const clock = fakeClock(30_000)
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] }
      if (polls > 20) throw new Error('never nudged')
      clock.tick()
      return polls === 2 ? { steps: [workStep] } : { steps: [] }
    })
    fake.sendUserCascadeMessage
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('busy'))

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now: clock.now
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events[events.length - 1]).toEqual({
      type: 'error',
      error: expect.stringMatching(/nudge was rejected/),
      fatal: true
    })
  })

  it('waits out a slow step past the idle budget without nudging it', async () => {
    const fake = fakeClient()
    const clock = fakeClock(30_000)
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] }
      clock.tick()
      // 5 polls x 30s = 150s in flight, well past the 90s idle budget.
      if (polls <= 6) {
        return {
          steps: [
            { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING' }
          ]
        }
      }
      return { steps: [terminalPlannerResponse] }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now: clock.now
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'stall_nudge' }))
    expect(events[events.length - 1]).toEqual({ type: 'complete', cursor: 1 })
  })
})

// Modelled on steps 73-116 of a real on-disk trajectory transcript (see the
// file header / PROTOCOL.md): a `schedule` timer launches to the background,
// the turn ends with the model waiting on it, and 60s later the server posts
// a SYSTEM_MESSAGE waking the model on its own -- no new
// SendUserCascadeMessage from any client. `run()` and `resume()` are tested
// as the two legs a session would drive.
describe('AntigravityCascadeProtocol -- background tasks and self-resuming turns', () => {
  const scheduleAnnounce: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: {
      response: 'Kicking off a check-in timer.',
      toolCalls: [{ id: 'call_sched', name: 'schedule', argumentsJson: '{"DurationSeconds":60}' }]
    }
  }
  const scheduleLaunchResult: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_GENERIC',
    status: 'CORTEX_STEP_STATUS_DONE',
    metadata: { toolCall: { id: 'call_sched', name: 'schedule' } },
    generic: {
      result: {
        result:
          'Created At: 2026-09-17T04:00:00Z\n' +
          'Tool is running as a background task with task id: cascade-1/task-74\n' +
          'Task Description: Timer: 60s, Prompt: Check in on subagents\n' +
          'Task logs are available at: file:///tmp/log\nYOU MUST TAKE ONE OF ...'
      }
    }
  }
  const waitingPlannerResponse: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: { response: 'Subagents are active. Waiting…', toolCalls: [] }
  }

  it('run() yields background_task_started right after the launch tool_result, then completes with the next-unconsumed cursor', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] }) // baseline
      .mockResolvedValueOnce({
        steps: [scheduleAnnounce, scheduleLaunchResult, waitingPlannerResponse]
      })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'cascade-1', modelKeyOrEnum: 'MODEL_X', userMessage: 'hi' })
    )

    expect(events).toEqual([
      { type: 'text', content: 'Kicking off a check-in timer.' },
      { type: 'tool_call', id: 'call_sched', name: 'schedule', args: { DurationSeconds: 60 } },
      {
        type: 'tool_result',
        id: 'call_sched',
        name: 'schedule',
        result: scheduleLaunchResult.generic!.result!.result
      },
      {
        type: 'background_task_started',
        taskId: 'cascade-1/task-74',
        toolCallId: 'call_sched',
        toolName: 'schedule',
        description: 'Timer: 60s, Prompt: Check in on subagents'
      },
      { type: 'text', content: 'Subagents are active. Waiting…' },
      { type: 'complete', cursor: 3 }
    ])
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(2)
  })

  it('resume() streams a SYSTEM_MESSAGE wake to a final planner response, WITHOUT ever calling sendUserCascadeMessage', async () => {
    const fake = fakeClient()
    const wake: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: {
        agentMessage: {
          sender: 'cascade-1/task-74',
          content: 'Check in on subagents if neither has responded yet'
        }
      }
    }
    const final: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { response: 'All subagents reported back.', toolCalls: [] }
    }
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [wake, final] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.resume({ cascadeId: 'cascade-1', modelKeyOrEnum: 'MODEL_X', cursor: 3 })
    )

    expect(events).toEqual([
      {
        type: 'system_message',
        sender: 'cascade-1/task-74',
        content: 'Check in on subagents if neither has responded yet'
      },
      { type: 'text', content: 'All subagents reported back.' },
      { type: 'complete', cursor: 5 }
    ])
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(1)
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledWith(
      'cascade-1',
      3,
      undefined,
      undefined
    )
    expect(fake.sendUserCascadeMessage).not.toHaveBeenCalled()
  })

  it("resume() still nudges a stalled leg using the turn's own params, since a resumed leg can stall like a fresh one", async () => {
    const fake = fakeClient()
    const clock = fakeClock(30_000)
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      clock.tick()
      if (polls <= 3) return { steps: [] } // idle -- past the 90s budget by poll 3
      return {
        steps: [
          {
            type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
            status: 'CORTEX_STEP_STATUS_DONE',
            plannerResponse: { response: 'woke up', toolCalls: [] }
          }
        ]
      }
    })

    const mcpEndpoints = [
      { serverName: 'nimbalyst', url: 'http://127.0.0.1:3456/mcp/core', bearerToken: 't' }
    ]
    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now: clock.now
    })
    const events = await collect(
      protocol.resume({
        cascadeId: 'cascade-1',
        modelKeyOrEnum: 'MODEL_X',
        cursor: 5,
        mcpEndpoints
      })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    expect(fake.sendUserCascadeMessage).toHaveBeenCalledWith(
      expect.objectContaining({ cascadeId: 'cascade-1', text: STALL_NUDGE_TEXT, mcpEndpoints }),
      expect.any(Number),
      undefined
    )
    expect(events.some((e) => e.type === 'complete')).toBe(true)
  })
})

describe('planCascadeStallResponse -- stall decision', () => {
  const budgets = { idleStallMs: 90_000, pendingStepStallMs: 600_000, maxNudges: 1 }
  const pending = { status: 'CORTEX_STEP_STATUS_GENERATING', fingerprint: 'GENERATING:120' }

  function plan(
    obs: Partial<Parameters<typeof planCascadeStallResponse>[0]>,
    state: Partial<CascadeStallState> = {},
    over: Partial<typeof budgets> = {}
  ): ReturnType<typeof planCascadeStallResponse> {
    return planCascadeStallResponse(
      { now: 0, consumed: 0, remaining: 0, pendingStep: null, ...obs },
      { ...initialCascadeStallState(0), ...state },
      { ...budgets, ...over }
    )
  }

  it('treats a consumed step as progress and restarts the clock', () => {
    const result = plan({ now: 50_000, consumed: 1 })
    expect(result).toMatchObject({ action: 'poll', reason: 'progress' })
    expect(result.state.lastProgressAt).toBe(50_000)
  })

  it('keeps polling inside the idle budget, and nudges once at it', () => {
    expect(plan({ now: 89_999 })).toMatchObject({ action: 'poll', reason: 'idle-within-budget' })
    const nudge = plan({ now: 90_000 })
    expect(nudge).toMatchObject({ action: 'nudge', reason: 'idle-no-pending-step', idleMs: 90_000 })
    // Clock resets at nudge time so a slow echo still gets a full budget.
    expect(nudge.state).toMatchObject({ nudgesSent: 1, lastProgressAt: 90_000 })
  })

  it('gives up once the nudge is spent', () => {
    expect(plan({ now: 90_000 }, { nudgesSent: 1 })).toMatchObject({
      action: 'give-up',
      reason: 'idle-after-nudge'
    })
  })

  // The false-positive guard: a long single step must never read as a dead
  // loop, however long it runs.
  it('never nudges while a step is in flight, however long it sits', () => {
    for (let now = 0; now <= 600_000; now += 10_000) {
      const result = plan(
        { now, pendingStep: pending },
        { lastPendingFingerprint: pending.fingerprint }
      )
      expect(result.action).not.toBe('nudge')
      if (now < 600_000) expect(result.reason).toBe('pending-within-budget')
    }
  })

  it('counts a changed in-flight step, or a new step behind it, as progress', () => {
    expect(
      plan({ now: 500_000, pendingStep: pending }, { lastPendingFingerprint: 'GENERATING:80' })
    ).toMatchObject({
      action: 'poll',
      reason: 'progress'
    })
    expect(plan({ now: 500_000, remaining: 2 }, { lastRemaining: 1 })).toMatchObject({
      action: 'poll',
      reason: 'progress'
    })
  })

  it('gives up on an in-flight step frozen past its budget', () => {
    expect(
      plan({ now: 600_000, pendingStep: pending }, { lastPendingFingerprint: pending.fingerprint })
    ).toMatchObject({
      action: 'give-up',
      reason: 'pending-step-frozen'
    })
  })

  it('skips straight to give-up when nudging is disabled', () => {
    expect(plan({ now: 90_000 }, {}, { maxNudges: 0 })).toMatchObject({
      action: 'give-up',
      reason: 'idle-after-nudge'
    })
  })

  it('fingerprints an in-flight step by status and payload size', () => {
    const step = {
      type: 'T',
      status: 'CORTEX_STEP_STATUS_GENERATING',
      plannerResponse: { response: 'ab' }
    }
    expect(pendingStepFingerprint(step)).toBe(pendingStepFingerprint({ ...step }))
    expect(pendingStepFingerprint({ ...step, status: 'CORTEX_STEP_STATUS_RUNNING' })).not.toBe(
      pendingStepFingerprint(step)
    )
    expect(pendingStepFingerprint({ ...step, plannerResponse: { response: 'abcd' } })).not.toBe(
      pendingStepFingerprint(step)
    )
  })
})

// The server caps output at `completionConfigOverride.maxTokens` and, when a
// response overruns it, truncates mid-sentence and RETRIES with its own
// "cut off ... exceeded the output token limit" message (probe d5/d6). The
// truncated fragment carries no tool calls, so it used to read as a finished
// answer: the turn was declared complete and the fragment persisted as the
// assistant message. Observed live 2026-09-14 - the user saw a half-sentence
// of the model's own deliberation presented as its reply.
describe('truncated responses are not the turn answer', () => {
  const truncated: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: {
      response: 'is choosing Route 1: Could `writeCascade',
      stopReason: STOP_REASON_MAX_TOKENS
    }
  }

  it('does not treat a token-capped response as terminal', () => {
    expect(isCascadeTurnTerminal(truncated)).toBe(false)
  })

  it('does not emit the truncated fragment as assistant text', () => {
    expect(mapCascadeStepToEvents(truncated)).toEqual([])
  })

  it('still ends the turn on an untruncated response with no tool calls', () => {
    expect(isCascadeTurnTerminal(terminalPlannerResponse)).toBe(true)
  })
})

// Plan step 4, opt-in. [DESCRIPTOR-ONLY] end to end: no WAITING step with a
// populated requestedInteraction has been seen live, so these fixtures use the
// schema's arm names and the one live-confirmed fact -- trajectoryId rides on
// the USER_INPUT echo's metadata.sourceTrajectoryStepInfo, not on the step
// that needs answering.
describe('WAITING with an interaction handler', () => {
  const echo = (trajectoryId?: string): CascadeStep => ({
    type: 'CORTEX_STEP_TYPE_USER_INPUT',
    status: 'CORTEX_STEP_STATUS_DONE',
    metadata: trajectoryId ? { sourceTrajectoryStepInfo: { trajectoryId, cascadeId: 'c1' } } : {}
  })
  const announce: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: {
      toolCalls: [{ id: 'tc1', name: 'run_command', argumentsJson: '{"CommandLine":"npm test"}' }]
    }
  }
  const waiting: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
    status: 'CORTEX_STEP_STATUS_WAITING',
    metadata: { toolCall: { id: 'tc1', name: 'run_command' } },
    requestedInteraction: { runCommand: {} }
  }
  const ran: CascadeStep = {
    type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
    status: 'CORTEX_STEP_STATUS_DONE',
    metadata: { toolCall: { id: 'tc1', name: 'run_command' }, toolSummary: 'Run tests' },
    runCommand: { exitCode: 0 }
  }
  // Three steps from an earlier turn, so the absolute index arithmetic is
  // exercised rather than coinciding with the batch position.
  const priorTurn = { steps: [echo('t0'), terminalPlannerResponse, terminalPlannerResponse] }

  it('answers once with the harvested trajectoryId and absolute stepIndex, then keeps polling to the result', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce(priorTurn)
      .mockResolvedValueOnce({ steps: [echo('t1'), announce, waiting] })
      .mockResolvedValueOnce({ steps: [waiting] }) // re-read before answering
      .mockResolvedValueOnce({ steps: [ran, terminalPlannerResponse] })
    // The param isn't read in the body, but it must stay typed so the mock's
    // recorded call args below (`handler.mock.calls[0][0]`) infer correctly.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const handler = vi.fn(async (_req: CascadeInteractionRequest) => ({
      runCommand: { confirm: true }
    }))

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: handler
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    // Consulted regardless of interactionMode (none was set here): an
    // askQuestion can arrive despite auto-allow (doc 04 §3.1).
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0][0]).toMatchObject({
      cascadeId: 'c1',
      trajectoryId: 't1',
      stepIndex: 5,
      kind: 'runCommand',
      requestedInteraction: { runCommand: {} },
      step: waiting
    })
    // Identity fields are the protocol's, merged beside the handler's arm.
    expect(fake.handleUserInteraction).toHaveBeenCalledWith(
      'c1',
      { trajectoryId: 't1', stepIndex: 5, runCommand: { confirm: true } },
      undefined,
      undefined
    )
    // Call 3 re-reads the step before answering. The WAITING step was not
    // consumed: the next poll (call 4) re-fetches from it.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenNthCalledWith(3, 'c1', 5, undefined, undefined)
    expect(fake.getCascadeTrajectorySteps).toHaveBeenNthCalledWith(4, 'c1', 5, undefined, undefined)
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
    expect(events.map((e) => e.type)).toEqual(['tool_call', 'tool_result', 'text', 'complete'])
  })

  // The user can take minutes to answer. The server may have retried the
  // step at a higher index, or moved it on, by the time the answer is sent.
  const timedOut: CascadeStep = { ...waiting, status: 'CORTEX_STEP_STATUS_ERROR' }

  it('sends the answer to a retried step that asks the same thing, without asking the user again', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce(priorTurn)
      .mockResolvedValueOnce({ steps: [echo('t1'), announce, waiting] })
      .mockResolvedValueOnce({ steps: [timedOut, waiting] }) // re-read: retried at 6
      .mockResolvedValueOnce({ steps: [timedOut, ran, terminalPlannerResponse] })
    const handler = vi.fn(async () => ({ runCommand: { confirm: true } }))

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: handler
    })
    await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(handler).toHaveBeenCalledTimes(1)
    expect(fake.handleUserInteraction).toHaveBeenCalledTimes(1)
    expect(fake.handleUserInteraction).toHaveBeenCalledWith(
      'c1',
      { trajectoryId: 't1', stepIndex: 6, runCommand: { confirm: true } },
      undefined,
      undefined
    )
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('sends nothing when the step moved on before the answer, and keeps the turn going', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce(priorTurn)
      .mockResolvedValueOnce({ steps: [echo('t1'), announce, waiting] })
      .mockResolvedValueOnce({ steps: [ran] }) // re-read: no longer waiting
      .mockResolvedValueOnce({ steps: [ran, terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => ({ runCommand: { confirm: true } })
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
    expect(events.at(-1)?.type).toBe('complete')
    // The user's card shows the decision they made, so the chat says it wasn't applied.
    expect(events).toContainEqual({ type: 'error', error: STALE_ANSWER_NOTICE, fatal: false })
  })

  it('ends as an abort, not a failure, when Stop lands during the re-read', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce(priorTurn)
      .mockResolvedValueOnce({ steps: [echo('t1'), announce, waiting] })
      .mockImplementationOnce(async () => {
        // The user presses Stop while the re-read is in flight.
        controller.abort()
        throw new Error('Operation cancelled')
      })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => ({ runCommand: { confirm: true } })
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
        userMessage: 'hi',
        abortSignal: controller.signal
      })
    )

    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    // No giveUp: it would send a second cancel and a fatal error for a turn the user stopped.
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
    expect(events.some((e) => e.type === 'error' && e.fatal !== false)).toBe(false)
  })

  it('re-reads once on "input not registered" and answers the retried step instead of ending the turn', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce(priorTurn)
      .mockResolvedValueOnce({ steps: [echo('t1'), announce, waiting] })
      .mockResolvedValueOnce({ steps: [waiting] }) // re-read: still current
      .mockResolvedValueOnce({ steps: [timedOut, waiting] }) // after the rejection: retried at 6
      .mockResolvedValueOnce({ steps: [timedOut, ran, terminalPlannerResponse] })
    fake.handleUserInteraction
      .mockRejectedValueOnce(
        new Error(
          'Antigravity HandleCascadeUserInteraction HTTP 500: input not registered for step 5'
        )
      )
      .mockResolvedValueOnce(undefined)

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => ({ runCommand: { confirm: true } })
    })
    await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.handleUserInteraction).toHaveBeenCalledTimes(2)
    expect(fake.handleUserInteraction).toHaveBeenLastCalledWith(
      'c1',
      { trajectoryId: 't1', stepIndex: 6, runCommand: { confirm: true } },
      undefined,
      undefined
    )
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('answers a step exactly once: a still-WAITING step on later polls is in-flight, not a new prompt and not a stall', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t1'), announce, waiting] })
      .mockResolvedValueOnce({ steps: [waiting] })
      .mockResolvedValueOnce({ steps: [waiting] })
      .mockResolvedValueOnce({ steps: [ran, terminalPlannerResponse] })
    const handler = vi.fn(async () => ({ runCommand: { confirm: true } }))

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: handler
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(handler).toHaveBeenCalledTimes(1)
    expect(fake.handleUserInteraction).toHaveBeenCalledTimes(1)
    // No nudge: the only send is the user's message. A nudge here would inject
    // a user turn into a cascade that is mid-prompt.
    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    // The harvested trajectoryId rides out on `complete` so the next leg (a
    // resume, which has no USER_INPUT echo of its own) can be seeded with it.
    expect(events[events.length - 1]).toEqual({
      type: 'complete',
      cursor: 4,
      trajectoryId: 't1'
    })
  })

  it('cancels when the handler declines (null), without calling the answer RPC', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t1'), waiting] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => null
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events).toEqual([
      { type: 'error', error: expect.stringMatching(/declined .* "runCommand"/), fatal: true }
    ])
  })

  it('cancels when the handler throws', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t1'), waiting] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => {
        throw new Error('renderer gone')
      }
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events).toEqual([
      {
        type: 'error',
        error: expect.stringMatching(/handler failed \(renderer gone\)/),
        fatal: true
      }
    ])
  })

  it('cancels when HandleCascadeUserInteraction itself is rejected', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t1'), waiting] })
    fake.handleUserInteraction.mockRejectedValueOnce(new Error('400 unknown interaction'))

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => ({ runCommand: { confirm: true } })
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events).toEqual([
      {
        type: 'error',
        error: expect.stringMatching(/rejected \(400 unknown interaction\)/),
        fatal: true
      }
    ])
  })

  it('cancels before consulting the handler when no step of the turn exposed a trajectoryId', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo(undefined), waiting] })
    const handler = vi.fn(async () => ({ runCommand: { confirm: true } }))

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: handler
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(handler).not.toHaveBeenCalled()
    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
    expect(events).toEqual([
      { type: 'error', error: expect.stringMatching(/no trajectoryId/), fatal: true }
    ])
  })

  it('returns silently, without answering, when the turn is aborted while the handler is waiting on a human', async () => {
    const fake = fakeClient()
    const ac = new AbortController()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t1'), waiting] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async (req) => {
        expect(req.abortSignal).toBe(ac.signal)
        ac.abort()
        return { runCommand: { confirm: true } }
      }
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
        userMessage: 'hi',
        abortSignal: ac.signal
      })
    )

    expect(events).toEqual([])
    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    // Same contract as every other abort: the provider cancels server-side.
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('forwards an explicit interactionMode to the send, and only then', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
        userMessage: 'hi',
        interactionMode: 'ask'
      })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledWith(
      expect.objectContaining({ interactionMode: 'ask' }),
      expect.any(Number),
      undefined
    )
  })
})

describe('send retry on executor-busy', () => {
  it('retries when sendUserCascadeMessage rejects with executor-busy and succeeds on retry', async () => {
    const fake = fakeClient()
    const sleep = vi.fn().mockResolvedValue(undefined)
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })
    fake.sendUserCascadeMessage
      .mockRejectedValueOnce(
        new Error(
          'Antigravity SendUserCascadeMessage HTTP 500: {"code":"unknown","message":"executor has not processed the previous input yet (error ID: x)"}'
        )
      )
      .mockResolvedValueOnce(undefined)

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      sleep
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(sleep).toHaveBeenCalledWith(150, undefined)
    expect(events.some((e) => e.type === 'error')).toBe(false)
    expect(events).toEqual([
      { type: 'text', content: 'All done.' },
      { type: 'complete', cursor: 1 }
    ])
  })

  it('does not retry when sendUserCascadeMessage rejects with a different HTTP 500 error', async () => {
    const fake = fakeClient()
    const sleep = vi.fn().mockResolvedValue(undefined)
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })
    fake.sendUserCascadeMessage.mockRejectedValueOnce(
      new Error('Antigravity SendUserCascadeMessage HTTP 500: internal server error')
    )

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      sleep
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
    expect(events).toEqual([
      {
        type: 'error',
        error: 'Antigravity SendUserCascadeMessage HTTP 500: internal server error',
        fatal: true
      }
    ])
  })

  it('yields fatal error when executor-busy retries are exhausted after 5 attempts', async () => {
    const fake = fakeClient()
    const sleep = vi.fn().mockResolvedValue(undefined)
    const executorError = new Error(
      'Antigravity SendUserCascadeMessage HTTP 500: {"code":"unknown","message":"executor has not processed the previous input yet (error ID: x)"}'
    )
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })
    fake.sendUserCascadeMessage.mockRejectedValue(executorError)

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      sleep
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(5)
    expect(sleep).toHaveBeenCalledTimes(4)
    expect(sleep).toHaveBeenNthCalledWith(1, 150, undefined)
    expect(sleep).toHaveBeenNthCalledWith(2, 300, undefined)
    expect(sleep).toHaveBeenNthCalledWith(3, 600, undefined)
    expect(sleep).toHaveBeenNthCalledWith(4, 900, undefined)
    expect(events).toEqual([
      {
        type: 'error',
        error: executorError.message,
        fatal: true
      }
    ])
  })
})

// Shape captured live 2026-09-27 from GetCascadeTrajectorySteps with the Gemini quota used up.
function quotaStep(attempt: number): Record<string, unknown> {
  return {
    type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
    status: 'CORTEX_STEP_STATUS_DONE',
    errorMessage: {
      error: {
        shortError: `API error (attempt ${attempt}): RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13m27s.`,
        errorId: 'x'
      }
    }
  }
}

describe('quota exhausted', () => {
  it('quotaErrorMessage turns the server error into a readable message with the reset time', () => {
    expect(quotaErrorMessage(quotaStep(1) as never)).toBe(
      'Antigravity quota reached. Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13m27s.'
    )
  })

  it('quotaErrorMessage ignores other error steps and other step types', () => {
    const other = {
      type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      errorMessage: { error: { shortError: 'API error: INTERNAL (code 500)' } }
    }
    expect(quotaErrorMessage(other as never)).toBeNull()
    expect(quotaErrorMessage(terminalPlannerResponse as never)).toBeNull()
  })

  it('ends the turn on the first quota step and cancels the server-side retries', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [quotaStep(1), quotaStep(2)] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318', userMessage: 'hi' })
    )

    expect(events).toEqual([
      {
        type: 'error',
        error:
          'Antigravity quota reached. Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 13m27s.',
        fatal: true
      }
    ])
    expect(fake.cancelInvocation).toHaveBeenCalledTimes(1)
    expect(fake.cancelInvocation.mock.calls[0][0]).toBe('c1')
    // Only the user's message was sent: no stall nudge after the quota error.
    expect(fake.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
  })
})
