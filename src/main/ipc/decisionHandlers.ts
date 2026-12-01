import { testDecision } from '../services/decision'
import { DECISION_TRANSPORT_IDS, type DecisionTransportId } from '../../shared/decision/types'
import { handleIpc } from './typedIpc'

export function registerDecisionHandlers(): void {
  handleIpc('decision:test', (_event, transport?: string) => {
    if (
      transport !== undefined &&
      !DECISION_TRANSPORT_IDS.includes(transport as DecisionTransportId)
    )
      throw new Error(`Unknown decision transport: ${transport}`)
    return testDecision(transport as DecisionTransportId | undefined)
  })
}
