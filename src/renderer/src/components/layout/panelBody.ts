import { defineAsyncComponent, defineComponent, h, type Component } from 'vue'
import DockviewProviders from '../panels/DockviewProviders.vue'
import FileExplorer from '../FileExplorer.vue'

/**
 * Wraps a view that has no panel chrome of its own (Explorer, Agents, Git) as a
 * Dockview panel: reka-ui providers (Dockview mounts panels outside the app's
 * tree) around a full-size `data-panel-body` box. One wrapper for every such
 * panel instead of a near-identical SFC per view.
 */
function panelBody(name: string, view: Component): Component {
  return defineComponent({
    name,
    inheritAttrs: false,
    setup() {
      return () =>
        h(DockviewProviders, null, () =>
          h(
            'div',
            { class: 'flex size-full flex-col overflow-hidden', 'data-panel-body': '' },
            h(view)
          )
        )
    }
  })
}

export const FileExplorerPanel = panelBody('FileExplorerPanel', FileExplorer)
// Agents and Git load on first mount; Explorer is a boot surface and stays eager.
export const AgentsPanel = panelBody(
  'AgentsPanel',
  defineAsyncComponent(() => import('../panels/AgentsPanel.vue'))
)
export const GitPanel = panelBody(
  'GitPanel',
  defineAsyncComponent(() => import('../panels/git/VersionControlView.vue'))
)
