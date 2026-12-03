import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiError, type AbsenceKind, type AbsenceStatus } from '../api/client'
import { formatNumber } from '../i18n/format'
import { useToast } from '../shell/useToast'
import { addDays, isWeekend } from '../time/time'

export const absenceKeys = {
  all: ['absences'] as const,
  mine: ['absences', 'mine'] as const,
  team: (from: string, to: string) => ['absences', 'team', from, to] as const,
  admin: ['absences', 'admin'] as const,
}

export const absenceKinds: AbsenceKind[] = ['vacation', 'sick', 'paidLeave', 'unpaidLeave']

const kindColors: Record<AbsenceKind, string> = {
  vacation: 'var(--vac)', sick: 'var(--sick)', paidLeave: 'var(--comp)', unpaidLeave: 'var(--other)',
}

/** A colleague's absence shows without its kind. */
export const kindColor = (kind: AbsenceKind | null | undefined) => (kind ? kindColors[kind] : 'var(--faint)')

/** The pill style for a status, from base.css. */
export function statusPill(status: AbsenceStatus): string {
  switch (status) {
    case 'approved': return 'ok'
    case 'pending': case 'cancelRequested': return 'req'
    case 'rejected': return 'no'
    default: return 'ex'
  }
}

/** Waiting or approved: it still counts. */
export const isActive = (status: AbsenceStatus) => status === 'pending' || status === 'approved' || status === 'cancelRequested'

/** 4, 0,5 or 12,5 in the person's language. */
export const formatDays = (days: number) =>
  formatNumber(days, { maximumFractionDigits: 1 })

/** Monday to Friday from the first to the last day, both included. Half a day for a half day. */
export function workdays(first: string, last: string, halfDay = false): number {
  let count = 0
  for (let day = first; day <= last; day = addDays(day, 1)) if (!isWeekend(day)) count++
  return halfDay ? count * 0.5 : count
}

/** "4 days", "1 day", "0,5 days": the number in the person's language, the word in the right form. */
export function useDays() {
  const { t } = useTranslation()
  return (days: number) => t('absence.days', { count: days, n: formatDays(days) })
}

/** The message for a refused absence change, in the person's language. */
export function useAbsenceProblem() {
  const { t, i18n: language } = useTranslation()
  return (error: unknown) => {
    if (error instanceof ApiError) {
      if (error.code && language.exists(`absence.error.${error.code}`)) return t(`absence.error.${error.code}`)
      if (error.status === 404) return t('absence.error.gone')
    }
    return t('absence.error.failed')
  }
}

/**
 * A change to absences. Afterwards absences and the hours page (which shows absences) are loaded again.
 * A refusal is shown as a message, and the current state is loaded, as it may have changed elsewhere.
 */
export function useAbsenceAction<T>(action: (value: T) => Promise<unknown>, done?: string) {
  const queries = useQueryClient()
  const toast = useToast()
  const problem = useAbsenceProblem()
  return useMutation({
    mutationFn: action,
    onSuccess: () => {
      if (done) toast(done)
    },
    onError: (error) => toast(problem(error)),
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: absenceKeys.all })
      void queries.invalidateQueries({ queryKey: ['time'] })
      void queries.invalidateQueries({ queryKey: ['badges'] })
    },
  })
}
