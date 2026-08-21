import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { ContextCard } from '@shared/contextCards'
import { useContextCardsStore } from './contextCards'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export interface TodoTask {
  id: string
  text: string
  done: boolean
  createdAt: number
}

function normalizeTaskText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').slice(0, 160)
}

export const useTodoWidgetStore = defineStore('todoWidget', () => {
  const tasks = ref<TodoTask[]>([])

  const sortedTasks = computed(() =>
    [...tasks.value].sort((a, b) => {
      if (a.done !== b.done) return Number(a.done) - Number(b.done)
      return b.createdAt - a.createdAt
    })
  )

  const openTasks = computed(() => sortedTasks.value.filter((task) => !task.done))
  const doneTasks = computed(() => sortedTasks.value.filter((task) => task.done))
  const openCount = computed(() => openTasks.value.length)
  const doneCount = computed(() => doneTasks.value.length)
  const label = computed(() => `${openCount.value} open`)
  const tooltip = computed(() => {
    if (tasks.value.length === 0) return 'No tasks yet'
    return `${openCount.value} open, ${doneCount.value} done`
  })

  function addTask(text: string): void {
    const normalized = normalizeTaskText(text)
    if (!normalized) return

    tasks.value.unshift({
      id: crypto.randomUUID(),
      text: normalized,
      done: false,
      createdAt: Date.now()
    })
  }

  function toggleTask(id: string): void {
    const task = tasks.value.find((entry) => entry.id === id)
    if (!task) return
    task.done = !task.done
  }

  function removeTask(id: string): void {
    const index = tasks.value.findIndex((entry) => entry.id === id)
    if (index === -1) return
    tasks.value.splice(index, 1)
  }

  function clearCompleted(): void {
    tasks.value = tasks.value.filter((task) => !task.done)
  }

  function buildSnapshotContent(): string {
    if (tasks.value.length === 0) {
      return 'Active Todo List\n- No tasks yet'
    }

    const lines = sortedTasks.value.map((task) => `- [${task.done ? 'x' : ' '}] ${task.text}`)
    return ['Active Todo List', ...lines].join('\n')
  }

  function buildSummary(): string {
    if (tasks.value.length === 0) return 'No tasks yet'
    const nextTask = openTasks.value[0]?.text
    return nextTask
      ? `${openCount.value} open, ${doneCount.value} done, next: ${nextTask}`
      : `${openCount.value} open, ${doneCount.value} done`
  }

  function pinSnapshot(): void {
    const summary = buildSummary()
    const content = buildSnapshotContent()
    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'widget-output',
      title: 'Todo Snapshot',
      summary,
      content,
      preview: summary,
      source: {
        panelId: 'todo',
        metadata: {
          widgetId: 'todo',
          widgetName: 'Todo'
        }
      },
      pinned: true,
      createdAt: Date.now()
    }
    useContextCardsStore().add(card)
  }

  // PROJECT-SCOPED: the todo list tracks the current project's work. Clear it on
  // switch so project B starts empty, matching a cold start.
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    tasks.value = []
  })

  return {
    tasks,
    sortedTasks,
    openTasks,
    doneTasks,
    openCount,
    doneCount,
    label,
    tooltip,
    addTask,
    toggleTask,
    removeTask,
    clearCompleted,
    pinSnapshot
  }
})
