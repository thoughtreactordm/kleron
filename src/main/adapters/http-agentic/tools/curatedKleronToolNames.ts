/**
 * Kleron tools advertised to the in-process http-agentic loop.
 * MCP still exposes the full KLERON_TOOLS registry; this curated menu keeps
 * small local models focused. Ouro (LM-23) is included in full for parity.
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
  'kleron_wiki_list',
  'kleron_wiki_read',
  'kleron_wiki_search',
  'kleron_wiki_create',
  'kleron_wiki_update',
  'kleron_create_artifact',
  'kleron_screenshot_artifact',
  // Preview observe loop (WS18) — text-legible only; screenshot, network and
  // evaluate are excluded because curated targets small local models that
  // usually lack vision and drown in a full request log.
  'kleron_preview_navigate',
  'kleron_preview_current',
  'kleron_preview_snapshot',
  'kleron_preview_console',
  'kleron_delegate',
  'kleron_delegate_await',
  'kleron_delegate_status',
  // Ouro (LM-23) — full family for http-agentic parity with MCP (no omissions).
  'kleron_ouro_list_loops',
  'kleron_ouro_get_loop',
  'kleron_ouro_list_runs',
  'kleron_ouro_get_run',
  'kleron_ouro_list_iterations',
  'kleron_ouro_create_loop',
  'kleron_ouro_update_loop',
  'kleron_ouro_delete_loop',
  'kleron_ouro_run_loop',
  'kleron_ouro_pause_run',
  'kleron_ouro_resume_run',
  'kleron_ouro_decide_run',
  'kleron_ouro_stop_run',
  'kleron_ouro_kill_run',
  'kleron_ouro_delete_run'
])
