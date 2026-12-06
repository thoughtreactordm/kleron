import type { InjectionKey, Ref } from 'vue'
import type { JSONSchema } from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'

/** What an `InspectorForm` hands its (recursive) fields. */
export interface InspectorFormContext {
  /** The record being edited; fields read and write it by dotted path. */
  state: Ref<Record<string, unknown>>
  disabled: Ref<boolean>
  /** The type's whole schema, so a JSON field's local `$ref`s resolve. */
  rootSchema: () => JSONSchema
  spaceId: () => SpaceId | null
}

export const INSPECTOR_FORM: InjectionKey<InspectorFormContext> = Symbol('inspectorForm')
