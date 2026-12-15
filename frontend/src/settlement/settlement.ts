import { useTranslation } from 'react-i18next'
import { formatDays } from '../absences/absences'
import type { MonthState, MonthView } from '../api/client'
import { hm } from '../time/time'

export const settlementKeys = {
  all: ['settlement'] as const,
  account: (year: number) => ['settlement', 'account', year] as const,
  team: (year: number) => ['settlement', 'team', year] as const,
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
export function monthPill(state: MonthState): string {
  switch (state) {
    case 'closed': return 'ok'
    case 'waiting': return 'req'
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
