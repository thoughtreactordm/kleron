import { ref } from 'vue'

/**
 * The Hub is on screen (spec-hub). App.vue keeps it in step with the real
 * project: no project means the Hub, and a project opened from outside the
 * Hub (startup, File > Open) means the space. A project can be open behind
 * the Hub, so "is a project open?" is not "is the panel grid showing?": ask
 * this before opening anything into the grid.
 *
 * Kept apart from useSpacesStrip, which pulls in a .vue module, so stores and
 * openSettingsAt can import it in node-only unit tests.
 */
export const atHub = ref(true)
