/**
 * The company calendar for the demo, as the API has it: every Monday to Friday is a working day, days are counted
 * on the clock in Sarajevo, and every stored time is a whole minute. Dates are ISO strings like 2026-12-03, so they
 * compare as text; moments are milliseconds.
 */

const zone = 'Europe/Sarajevo'
const minute = 60_000

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function fields(ms: number): Record<string, string> {
  const found: Record<string, string> = {}
  for (const part of parts.formatToParts(new Date(ms))) found[part.type] = part.value
  return found
}

/** A moment on the company clock, like 2026-12-03T08:30:00. */
export function toLocal(ms: number): string {
  const f = fields(ms)
  return `${f.year}-${f.month}-${f.day}T${f.hour}:${f.minute}:${f.second}`
}

export function dayOf(ms: number): string {
  return toLocal(ms).slice(0, 10)
}

function offsetAt(ms: number): number {
  const f = fields(ms)
  return Date.UTC(+f.year, +f.month - 1, +f.day, +f.hour, +f.minute, +f.second) - Math.floor(ms / 1000) * 1000
}

/** A date and time on the company clock as a moment. Takes 2026-12-03T08:30 with or without seconds. */
export function toInstant(local: string): number {
  const [date, time = '00:00:00'] = local.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [h, mi, s = 0] = time.split(':').map(Number)
  const asUtc = Date.UTC(y, m - 1, d, h, mi, Math.floor(s))
  let ms = asUtc - offsetAt(asUtc)
  const again = offsetAt(ms)
  if (asUtc - ms !== again) ms = asUtc - again
  return ms
}

export const toMinute = (ms: number): number => Math.floor(ms / minute) * minute
export const minutesBetween = (from: number, to: number): number => Math.floor((to - from) / minute)
export const iso = (ms: number): string => new Date(ms).toISOString()

/** A local date and time typed in the browser is a valid one. */
export const isLocalDateTime = (text: unknown): text is string =>
  typeof text === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text)

export const isDate = (text: unknown): text is string =>
  typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`))

function utc(date: string): Date {
  return new Date(`${date}T00:00:00Z`)
}

export function addDays(date: string, days: number): string {
  const d = utc(date)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function addMonths(date: string, months: number): string {
  const d = utc(firstOf(date))
  d.setUTCMonth(d.getUTCMonth() + months)
  return d.toISOString().slice(0, 10)
}

export const firstOf = (date: string): string => `${date.slice(0, 7)}-01`
export const lastOf = (date: string): string => addDays(addMonths(date, 1), -1)
export const yearOf = (date: string): number => Number(date.slice(0, 4))

/** 0 is Sunday. */
export const weekday = (date: string): number => utc(date).getUTCDay()
export const isWorkday = (date: string): boolean => weekday(date) !== 0 && weekday(date) !== 6
export const weekStart = (date: string): string => addDays(date, -((weekday(date) + 6) % 7))

export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000)
}

export function countWorkdays(from: string, to: string): number {
  let count = 0
  for (let day = from; day <= to; day = addDays(day, 1)) if (isWorkday(day)) count++
  return count
}

/** The moments a day starts and ends. */
export function boundsOf(from: string, to = from): [number, number] {
  return [toInstant(`${from}T00:00:00`), toInstant(`${addDays(to, 1)}T00:00:00`)]
}

export const minDate = (...dates: string[]): string => dates.reduce((a, b) => (b < a ? b : a))
export const maxDate = (...dates: string[]): string => dates.reduce((a, b) => (b > a ? b : a))
