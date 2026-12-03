import { useQuery } from '@tanstack/react-query'
import { api, ApiError, type Me } from '../api/client'

export const meKey = ['me']

/** The signed-in person, or null when nobody is signed in. */
export function useMe() {
  return useQuery<Me | null>({
    queryKey: meKey,
    queryFn: async () => {
      try {
        return await api.me()
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    staleTime: 60_000,
    retry: false,
  })
}
