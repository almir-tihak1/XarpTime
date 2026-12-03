import type { components } from './schema'

export type Me = components['schemas']['MeResponse']
export type DevUser = components['schemas']['DevUserResponse']
export type UserRole = components['schemas']['UserRole']

export class ApiError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`The API answered ${status}`)
    this.status = status
  }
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
  if (!response.ok) throw new ApiError(response.status)
  return (response.status === 204 ? undefined : await response.json()) as T
}

export const api = {
  me: () => request<Me>('GET', '/auth/me'),
  changeLanguage: (language: string) => request<Me>('PUT', '/auth/me/language', { language }),
  logout: () => request<void>('POST', '/auth/logout'),
  devUsers: () => request<DevUser[]>('GET', '/auth/dev-users'),
  devLogin: (email: string) => request<Me>('POST', '/auth/dev-login', { email }),
}
