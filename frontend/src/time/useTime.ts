import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, ApiError, type TimerState } from '../api/client'
import { useToast } from '../shell/useToast'

export const timeKeys = {
  all: ['time'] as const,
  state: ['time', 'state'] as const,
  /** Your own entries, or someone else's for an admin. */
  entries: (from: string, to: string, person?: string | null) => ['time', 'entries', person ?? 'mine', from, to] as const,
  person: (person: string) => ['time', 'person', person] as const,
  recent: ['time', 'recent'] as const,
}

/**
 * What runs now. Asked again every half minute and whenever the window comes back, so a timer started
 * or stopped on another device shows up here too.
 */
export function useTimerState() {
  return useQuery({ queryKey: timeKeys.state, queryFn: api.timerState, refetchInterval: 30_000 })
}

/** The current moment, every second. Corrected by the server's clock, so a wrong clock on this computer does not matter. */
export function useNow(state: TimerState | undefined, updatedAt: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const offset = state ? Date.parse(state.now) - updatedAt : 0
  return now + offset
}

/** The message for a refused time action, in the person's language. */
export function useTimeProblem() {
  const { t, i18n } = useTranslation()
  return (error: unknown) => {
    if (error instanceof ApiError) {
      // A change to someone else's time needs a reason.
      if (error.field === 'reason') return t(error.code === 'tooLong' ? 'hours.other.reasonTooLong' : 'hours.other.reasonMissing')
      if (error.code && i18n.exists(`hours.error.${error.code}`)) return t(`hours.error.${error.code}`)
      if (error.status === 404) return t('hours.error.gone')
    }
    return t('hours.error.failed')
  }
}

/**
 * A change to the person's time. Afterwards everything about time is loaded again. When the change was refused
 * because the state changed elsewhere (another device), the current state is loaded too, and the reason is shown.
 */
export function useTimeAction<T>(action: (value: T) => Promise<unknown>, done?: (result: unknown, value: T) => void) {
  const queries = useQueryClient()
  const toast = useToast()
  const problem = useTimeProblem()
  return useMutation({
    mutationFn: action,
    onSuccess: (result, value) => {
      if (result && typeof result === 'object' && 'today' in result) queries.setQueryData(timeKeys.state, result)
      void queries.invalidateQueries({ queryKey: timeKeys.all })
      void queries.invalidateQueries({ queryKey: ['badges'] })
      done?.(result, value)
    },
    onError: (error) => {
      toast(problem(error))
      void queries.invalidateQueries({ queryKey: timeKeys.all })
    },
  })
}
