/**
 * Kleron tools advertised to the in-process http-agentic loop.
 * MCP still exposes the full KLERON_TOOLS registry; this curated menu keeps
 * small local models focused.
 */
export const CURATED_KLERON_TOOL_NAMES = new Set([
  'kleron_ask_user',
  'kleron_task_create',
  'kleron_task_update',
  'kleron_report_progress',
  'kleron_propose_plan',
  'kleron_kanban_get_board',
  'kleron_kanban_list_cards',
  'kleron_kanban_get_card',
  'kleron_kanban_create_card',
  'kleron_kanban_update_card',
  'kleron_kanban_move_card',
  'kleron_kanban_assign_to_me',
  'kleron_kanban_unassign',
  'kleron_task_status',
  'kleron_task_in_review',
  'kleron_task_blocked',
  'kleron_workspace_info',
  // Hub chats only (gateHub): how a Hub chat finds its spaces and sends work to them.
  'kleron_spaces_list',
  'kleron_space_dispatch',
  'kleron_space_result',
  // Squad jobs only (gateSquadJob): hand-backs, hand-off cards for another domain, memory.
  'kleron_squad_ask',
  'kleron_squad_file_card',
  'kleron_squad_remember',
  'kleron_squad_recall',
  // A Familiar's thread starts its jobs; a Hub chat passes messages to the squad (WS37-8).
  'kleron_squad_start_job',
  'kleron_squad_message',
  'kleron_wiki_list',
  'kleron_wiki_read',
  'kleron_wiki_search',
  'kleron_wiki_create',
  'kleron_wiki_update',
  // Chat history FTS. Text-only and cheap — it returns snippets, not whole
  // messages, unless the caller opts in.
  'kleron_chat_search',
  'kleron_create_artifact',
  'kleron_screenshot_artifact',
  // Preview observe loop (WS18) — text-legible; screenshot is vision-curated
  // below, network and evaluate stay out (volume). start/status are in since
  // WS18-7: the curated tools tell the model to call start, and start only
  // spawns in a web folder or one with a user-saved config (WS18-6).
  'kleron_preview_start',
  'kleron_preview_status',
  'kleron_preview_navigate',
  'kleron_preview_current',
  'kleron_preview_snapshot',
  'kleron_preview_console',
  'kleron_delegate',
  'kleron_delegate_await',
  'kleron_delegate_status',
  'kleron_delegate_cancel',
  // Familiar runs only (gated by the familiar tool profile): an HTTP-brand run
  // has no other way to ask for an outward action.
  'kleron_familiar_request',
  'kleron_familiar_remember',
  'kleron_familiar_findings',
  'kleron_familiar_report',
  // Every Familiar session but a coordinator's.
  'kleron_familiar_brief',
  // Chats only, while Familiar is on: hand work to Familiar and read it back.
  'kleron_familiar_handoff',
  'kleron_familiar_result',
  // Supervisor turns only (gated by the supervisor tool profile).
  'kleron_familiar_runs',
  'kleron_familiar_steer',
  'kleron_familiar_start',
  'kleron_familiar_file',
  'kleron_familiar_run_control',
  'kleron_familiar_run_budget',
  'kleron_familiar_override',
  'kleron_familiar_propose',
  'kleron_familiar_schedule',
  'kleron_familiar_chain_control',
  'kleron_familiar_chain_skip_card',
  'kleron_familiar_chain_reprioritize',
  'kleron_familiar_chain_note',
  // Chain coordinator turns only (gated by the coordinator tool profile).
  'kleron_familiar_chain_retry',
  'kleron_familiar_chain_skip',
  'kleron_familiar_chain_rescope',
  'kleron_familiar_chain_resolve',
  'kleron_familiar_chain_park'
])

/**
 * Curated only for a model that accepts images: the loop feeds these tools'
 * image results back to a vision model and drops them for everyone else, so a
 * text-only model would get the metadata without the picture it asked for.
 */
export const VISION_CURATED_KLERON_TOOL_NAMES = new Set(['kleron_preview_screenshot'])

/**
 * Registry tools deliberately kept off the curated menu, so that "not curated"
 * is always a decision rather than an oversight.
 *
 * Every `KLERON_TOOLS` entry must appear in exactly one of these three sets --
 * `curatedKleronToolNames.test.ts` fails otherwise. Without that, a newly
 * registered tool silently defaults to invisible on the http-agentic loop while
 * still working over MCP, which is hard to notice: it looks like the model
 * "chose not to" use it. `kleron_chat_search` shipped that way.
 */
export const DELIBERATELY_UNCURATED_KLERON_TOOL_NAMES = new Set([
  // Volume-heavy or page-driving preview tools: curated targets small local
  // models that drown in a full request log.
  'kleron_preview_network',
  'kleron_preview_evaluate',
  'kleron_preview_click',
  'kleron_preview_type',
  'kleron_preview_press',
  'kleron_preview_hover',
  'kleron_preview_scroll',
  // Observe-tier extras (WS18-13): wait_for and viewport serve the screenshot
  // loop, which small text-only models don't run; navigate already settles.
  'kleron_preview_wait_for',
  'kleron_preview_viewport',
  // Stopping or reloading the dev server is an operator action, not something
  // a small local model should do on its own.
  'kleron_preview_stop',
  'kleron_preview_reload',
  // Workspace-mutating or window-driving verbs, held back for the same reason.
  'kleron_open_project',
  'kleron_create_project',
  'kleron_change_settings',
  'kleron_open_card',
  'kleron_open_doc',
  // Destructive; the curated menu offers create/update/move but not delete.
  'kleron_kanban_delete_card',
  // Workstreams are themselves gated off by default (workstreams.enabled).
  'kleron_workstream_list',
  'kleron_workstream_create',
  'kleron_workstream_update',
  // Diagnostic router preview for debugging a ladder; small local models
  // should just call kleron_delegate.
  'kleron_delegate_route'
])
