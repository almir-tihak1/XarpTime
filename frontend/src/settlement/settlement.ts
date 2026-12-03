import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { formatDays } from '../absences/absences'
import { ApiError, type CloseState, type MonthState, type MonthView } from '../api/client'
import { useToast } from '../shell/useToast'
import { hm } from '../time/time'

export const settlementKeys = {
  all: ['settlement'] as const,
  account: (year: number) => ['settlement', 'account', year] as const,
  team: (year: number) => ['settlement', 'team', year] as const,
  month: (month: string | null) => ['settlement', 'month', month] as const,
}

/** +7:30, −7:30 or 0:00: a result or balance in hours, with its sign. */
export function signedHm(minutes: number): string {
  if (Math.round(minutes) === 0) return '0:00'
  return minutes > 0 ? `+${hm(minutes)}` : hm(minutes)
}

/** Above zero green, below zero red. */
export const tone = (minutes: number | null | undefined) =>
  minutes == null || Math.round(minutes) === 0 ? undefined : minutes > 0 ? 'var(--brand)' : 'var(--danger)'

/** The pill style for a month's state, from base.css. */
export function monthPill(state: MonthState | CloseState): string {
  switch (state) {
    case 'closed': return 'ok'
    case 'ready': return 'go'
    case 'waiting': case 'blocked': return 'req'
    default: return 'ex'
  }
}

/** Sick leave, paid leave, unpaid leave and vacation days of a month, as short text: "2 vacation · 1 sick leave". */
export function useAbsenceSummary() {
  const { t } = useTranslation()
  return (month: MonthView) => [
    month.vacation > 0 && t('extra.away.vacation', { count: month.vacation, n: formatDays(month.vacation) }),
    month.sick > 0 && t('extra.away.sick', { count: month.sick, n: formatDays(month.sick) }),
    month.paidLeave > 0 && t('extra.away.paidLeave', { count: month.paidLeave, n: formatDays(month.paidLeave) }),
    month.unpaid > 0 && t('extra.away.unpaid', { count: month.unpaid, n: formatDays(month.unpaid) }),
  ].filter(Boolean).join(' · ')
}

/** The message for a refused closing or reopening, in the person's language. */
export function useMonthProblem() {
  const { t, i18n } = useTranslation()
  return (error: unknown) => {
    if (error instanceof ApiError) {
      if (error.code && i18n.exists(`months.error.${error.code}`)) return t(`months.error.${error.code}`)
      if (error.status === 404) return t('months.error.gone')
    }
    return t('months.error.failed')
  }
}

/**
 * Closing or reopening a month. Afterwards everything the month touches is loaded again: the accounts, vacation
 * days, absences and the hours page. A refusal is shown as a message.
 */
export function useMonthAction<T, R>(action: (value: T) => Promise<R>) {
  const queries = useQueryClient()
  const toast = useToast()
  const problem = useMonthProblem()
  return useMutation({
    mutationFn: action,
    onError: (error) => toast(problem(error)),
    onSettled: () => {
      void queries.invalidateQueries({ queryKey: settlementKeys.all })
      void queries.invalidateQueries({ queryKey: ['absences'] })
      void queries.invalidateQueries({ queryKey: ['time'] })
    },
  })
}
