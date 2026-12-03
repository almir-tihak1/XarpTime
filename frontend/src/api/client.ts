import type { components } from './schema'

type Schemas = components['schemas']
export type Me = Schemas['MeResponse']
export type DevUser = Schemas['DevUserResponse']
export type UserRole = Schemas['UserRole']
export type TaskHit = Schemas['TaskHit']
export type TaskCrumb = Schemas['TaskCrumb']
export type TaskLevel = Schemas['TaskLevel']
export type TaskSearchResult = Schemas['TaskSearchResult']
export type AdminTask = Schemas['AdminTask']
export type AdminTaskLevel = Schemas['AdminTaskLevel']
export type ReviewTask = Schemas['ReviewTask']
export type NewTaskRequest = Schemas['NewTaskRequest']
export type ChangeTaskRequest = Schemas['ChangeTaskRequest']

export class ApiError extends Error {
  readonly status: number
  /** The API's short reason, such as "numberTaken" or "required", for a message in the person's language. */
  readonly code: string | undefined
  /** For a refused form: the field the code is about. */
  readonly field: string | undefined

  constructor(status: number, code?: string, field?: string) {
    super(`The API answered ${status}${code ? ` (${code})` : ''}`)
    this.status = status
    this.code = code
    this.field = field
  }
}

/** Reads { code } from a problem answer, or the first { errors: { field: [code] } } from a refused form. */
async function toError(response: Response): Promise<ApiError> {
  try {
    const problem = await response.json() as { code?: string; errors?: Record<string, string[]> }
    if (problem.code) return new ApiError(response.status, problem.code)
    const [field, codes] = Object.entries(problem.errors ?? {})[0] ?? []
    if (field) return new ApiError(response.status, codes?.[0], field.charAt(0).toLowerCase() + field.slice(1))
  } catch {
    // No problem details in the answer.
  }
  return new ApiError(response.status)
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      // The API refuses changes without this header, so other websites cannot send them in our name.
      'X-Xarp-Time': '1',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw await toError(response)
  return (response.status === 204 ? undefined : await response.json()) as T
}

function query(values: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== '' && value !== false) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

export const api = {
  me: () => request<Me>('GET', '/auth/me'),
  changeLanguage: (language: string) => request<Me>('PUT', '/auth/me/language', { language }),
  logout: () => request<void>('POST', '/auth/logout'),
  devUsers: () => request<DevUser[]>('GET', '/auth/dev-users'),
  devLogin: (email: string) => request<Me>('POST', '/auth/dev-login', { email }),

  searchTasks: (q: string, under?: number | null) => request<TaskSearchResult>('GET', `/tasks/search${query({ q, under })}`),
  taskLevel: (parent?: number | null) => request<TaskLevel>('GET', `/tasks/level${query({ parent })}`),
  addOrder: (number: string) => request<TaskHit>('POST', '/tasks/orders', { number }),

  adminTaskLevel: (parent: number | null, q: string, inactive: boolean) =>
    request<AdminTaskLevel>('GET', `/admin/tasks${query({ parent, q, inactive })}`),
  adminTask: (id: number) => request<AdminTask>('GET', `/admin/tasks/${id}`),
  tasksToReview: () => request<ReviewTask[]>('GET', '/admin/tasks/review'),
  addTask: (task: NewTaskRequest) => request<AdminTask>('POST', '/admin/tasks', task),
  changeTask: (id: number, change: ChangeTaskRequest) => request<AdminTask>('PUT', `/admin/tasks/${id}`, change),
}
