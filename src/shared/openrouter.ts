/** Selectable OpenRouter model as returned by `GET /api/v1/models`. */
export interface OpenRouterModelInfo {
  id: string
  label: string
  /** `supported_parameters` includes `"tools"`. */
  tools: boolean
  /** Architecture advertises image input. */
  vision: boolean
}
