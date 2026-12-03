import type { TaskHit } from '../api/client'

/** The same task always gets the same of the six brand colours. */
export function taskColor(id: number | null | undefined): string {
  if (id === null || id === undefined) return 'var(--line-strong)'
  let hash = 0
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return `var(--c${hash % 6})`
}

/** 100-12345-32 for tasks inside an order, otherwise the task's own number. */
export const taskNumber = (task: TaskHit) => (task.numberPath.includes('-') ? task.numberPath : task.number ?? '')

/** "32 · Vorbereitung" */
export const taskTitle = (task: TaskHit) => (task.number ? `${task.number} · ${task.name}` : task.name)

/** "Acme GmbH › Daily Scrum › Vorbereitung" */
export const taskFullName = (task: TaskHit) => (task.path ? `${task.path} › ${task.name}` : task.name)
