/** Every query of the Tasks page starts with "admin-tasks", so one call can refresh them all. */
export const taskKeys = {
  all: ['admin-tasks'] as const,
  level: (at: number | null, q: string, inactive: boolean) => ['admin-tasks', 'level', at, q, inactive] as const,
  one: (id: number) => ['admin-tasks', 'one', id] as const,
  review: ['admin-tasks', 'review'] as const,
}
