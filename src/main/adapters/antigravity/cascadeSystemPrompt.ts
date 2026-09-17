/**
 * Kleron's behavioral contract for the Antigravity Cascade transport.
 *
 * [LIVE] Attach at `cascadeConfig.plannerConfig.promptSectionCustomizationConfig`
 * (field 41) on `SendUserCascadeMessage`. Do NOT attach under `customAgentSpec`:
 * that placement is rejected outright with HTTP 500 ("CustomAgentSpec is only
 * allowed to specify builtin_agent unless specified by or forwarded to an SDK
 * executable") and the turn never reaches the model. The field-41 placement is
 * accepted and demonstrably read — a canary token injected this way came back
 * in the model's reply.
 *
 * There is a second, on-disk `GEMINI.md`-file injection route (Cascade's
 * directory-based rules walk) that was researched but never confirmed live —
 * deliberately not ported here. This is the one proven route.
 *
 * Pure request-shape builder; calls no RPC and does not depend on the client.
 */

import * as fs from 'fs'
import * as path from 'path'

export interface CascadePromptSection {
  title: string
  content: string
}

export interface AppendPromptSectionsConfig {
  appendPromptSections: CascadePromptSection[]
}

export function buildAntigravitySystemPrompt(cwd: string, delegatorEnabled: boolean, mcpServerName?: string): string {
  let prompt = 'You are working inside Kleron, a local-first agentic workspace.\n\n'
  
  // Explain Kleron's environment
  prompt += 'Available MCP tools include `kleron_ask_user`, `kleron_delegate`, `kleron_wiki_*`, and `kleron_kanban_*`.\n'
  if (mcpServerName) {
    prompt += `The MCP tool group named "${mcpServerName}" is Kleron's own bridge - use those tools when the user's request calls for managing this project's kanban board, wiki, or other Kleron-specific project state.\n`
  }
  prompt += '\n'

  if (delegatorEnabled) {
    prompt +=
      'You have access to subagent tools: `kleron_delegate(prompt, files, wikiDocs, id)` and ' +
      '`kleron_delegate_await(jobId)`. When faced with large file reading, broad repository grepping, ' +
      'or bounded subtasks, DELEGATE them to a subagent instead of exhausting your own context window.\n\n'
  }

  // Load AGENTS.md and project instructions from cwd if present
  try {
    const agentsMdPath = path.join(cwd, 'AGENTS.md')
    if (fs.existsSync(agentsMdPath)) {
      prompt += '--- Project Rules (AGENTS.md) ---\n'
      prompt += fs.readFileSync(agentsMdPath, 'utf8') + '\n'
    }
  } catch (e) {
    // Ignore read errors
  }

  return prompt
}

export function buildAppendPromptSectionsConfig(promptText: string): AppendPromptSectionsConfig {
  return { appendPromptSections: [{ title: 'Kleron', content: promptText }] }
}

