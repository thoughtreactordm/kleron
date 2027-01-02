// Streams a turn's text and thinking as one chat segment per model request, so a request that
// failed and is sent again can be taken back instead of showing twice.
import type { StreamEvent } from '../../../shared/streamEvents'
import type { TurnEmitter } from './loop'

type StreamedType = 'agent:reasoning' | 'agent:thinking'

export function requestSegments(
  emit: (event: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void,
  turn: number
): Required<Pick<TurnEmitter, 'text' | 'thinking' | 'requestStarted' | 'discardRequest'>> {
  let request = 0
  const shown = new Set<StreamedType>()
  const send = (type: StreamedType, content: string, replaceSegment?: true): void =>
    emit({
      type,
      message: '',
      content,
      segmentId: `${turn}:${request}`,
      ...(replaceSegment && { replaceSegment })
    })
  const stream =
    (type: StreamedType) =>
    (delta: string): void => {
      shown.add(type)
      send(type, delta)
    }
  return {
    requestStarted: () => {
      request++
      shown.clear()
    },
    discardRequest: () => {
      for (const type of shown) send(type, '', true)
      shown.clear()
    },
    text: stream('agent:reasoning'),
    thinking: stream('agent:thinking')
  }
}
