import { addDays, addMonths, minutesBetween, monthEnd, monthStart, weekStart } from '../../time/time'

export const modes = ['day', 'week', 'month', 'year', 'total', 'custom'] as const
export type Mode = (typeof modes)[number]

/** A period, both days included. Total has none: the API runs it from the first entry to today. */
export interface Period { from: string; to: string }

export const isMode = (value: unknown): value is Mode => modes.includes(value as Mode)

export const isDate = (value: string | null | undefined): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

/** The day, week (Monday to Sunday), month or year the day is in. */
export function periodOf(mode: Exclude<Mode, 'total' | 'custom'>, day: string): Period {
  switch (mode) {
    case 'day': return { from: day, to: day }
    case 'week': return { from: weekStart(day), to: addDays(weekStart(day), 6) }
    case 'month': return { from: monthStart(day), to: monthEnd(day) }
    case 'year': return { from: `${day.slice(0, 4)}-01-01`, to: `${day.slice(0, 4)}-12-31` }
  }
}

/** The period before (−1) or after (+1). A chosen period moves by its own length. */
export function shift(mode: Exclude<Mode, 'total'>, period: Period, step: -1 | 1): Period {
  switch (mode) {
    case 'day': return periodOf('day', addDays(period.from, step))
    case 'week': return periodOf('week', addDays(period.from, 7 * step))
    case 'month': return periodOf('month', addMonths(period.from, step))
    case 'year': return periodOf('year', `${Number(period.from.slice(0, 4)) + step}-01-01`)
    case 'custom': {
      const days = Math.round(minutesBetween(`${period.from}T00:00`, `${period.to}T00:00`) / 1440) + 1
      return { from: addDays(period.from, step * days), to: addDays(period.to, step * days) }
    }
  }
}
