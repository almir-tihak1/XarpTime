import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { hm } from '../time/time'

export const rulesKey = ['rules'] as const

/** The working rules in force today. They change seldom, so they are asked again at most every hour. */
export function useRules() {
  return useQuery({ queryKey: rulesKey, queryFn: api.rules, staleTime: 3_600_000 })
}

/** Hours for a sentence: 150 for whole hours, 7:30 otherwise. */
export const hoursText = (minutes: number) => (minutes % 60 === 0 ? String(minutes / 60) : hm(minutes))

/** The numbers the rule texts mention: from the rules in force, or the agreed ones until those are loaded. */
export function useRuleNumbers() {
  const now = useRules().data?.now
  return { monthly: hoursText(now?.monthlyMinutes ?? 9000), daily: hoursText(now?.dailyMinutes ?? 450) }
}

/**
 * Hours typed by a person: 7:30, 7,5, 7.5, 150 or -12:30. Minutes, or null when it is not a time.
 * Without <c>signed</c> a minus is refused.
 */
export function parseHours(text: string, signed = false): number | null {
  const clean = text.trim().replace(/\s+/g, '').replace('−', '-')
  const match = /^([+-]?)(\d{1,6})(?::(\d{1,2})|[.,](\d{1,2}))?$/.exec(clean)
  if (!match) return null
  const [, sign, whole, minutes, fraction] = match
  if (sign === '-' && !signed) return null
  if (minutes !== undefined && Number(minutes) > 59) return null
  const value = Number(whole) * 60 + (minutes !== undefined ? Number(minutes) : fraction !== undefined ? Math.round(Number(`0.${fraction}`) * 60) : 0)
  return sign === '-' ? -value : value
}
