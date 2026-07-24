import type { InjectionKey, Ref } from 'vue'
import type { NodeRunStatus } from './runOverlay'

/** Live per-node paint map from {@link useOuroRun} → {@link OuroNode}. */
export const OURO_NODE_STATUSES_KEY: InjectionKey<Ref<Record<string, NodeRunStatus>>> =
  Symbol('ouro-node-statuses')

/** Currently executing node id (for edge highlight). */
export const OURO_ACTIVE_NODE_KEY: InjectionKey<Ref<string | null>> = Symbol('ouro-active-node')
