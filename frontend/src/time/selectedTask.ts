import type { TaskHit } from '../api/client'

const key = 'xarp.task'

/** The task chosen for the next start, remembered on this device. */
export function loadSelectedTask(): TaskHit | null {
  try {
    const saved = localStorage.getItem(key)
    return saved ? (JSON.parse(saved) as TaskHit) : null
  } catch {
    return null
  }
}

export function saveSelectedTask(task: TaskHit | null) {
  try {
    if (task) localStorage.setItem(key, JSON.stringify(task))
    else localStorage.removeItem(key)
  } catch {
    // Private window: the choice is not remembered.
  }
}
