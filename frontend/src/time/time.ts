import i18n from '../i18n'

/**
 * Times in the app are on the company clock (Europe/Sarajevo). Dates are plain text like 2026-12-03 and times
 * like 08:30; the server turns them into moments. Plain dates are calculated in UTC, so no time zone moves them.
 */
export const companyZone = 'Europe/Sarajevo'

/** Times are typed as HH:MM. Shortcuts work too: 8 → 08:00, 830 → 08:30, 17.45 → 17:45, 8:3 → 08:30. */
export function parseTime(text: string): string | null {
  const value = text.trim()
  let hours: number
  let minutes: number
  if (/^\d{3,4}$/.test(value)) {
    hours = Number(value.slice(0, -2))
    minutes = Number(value.slice(-2))
  } else {
    const match = /^(\d{1,2})(?:[:.h](\d{1,2}))?$/.exec(value)
    if (!match) return null
    hours = Number(match[1])
    minutes = !match[2] ? 0 : match[2].length === 1 ? Number(match[2]) * 10 : Number(match[2])
  }
  return hours <= 23 && minutes <= 59 ? `${pad(hours)}:${pad(minutes)}` : null
}

const pad = (value: number) => String(value).padStart(2, '0')

/** 2026-12-03 and 08:30 → 2026-12-03T08:30:00, as the API expects it. */
export const at = (date: string, time: string) => `${date}T${time}:00`

/** An end time typed for something that started at the given date and time. Over midnight only where allowed. */
export function endAt(startDate: string, startTime: string, endTime: string, nextDayAllowed: boolean): string | null {
  if (endTime > startTime) return at(startDate, endTime)
  return nextDayAllowed ? at(addDays(startDate, 1), endTime) : null
}

export const dateOf = (localDateTime: string) => localDateTime.slice(0, 10)
export const timeOf = (localDateTime: string) => localDateTime.slice(11, 16)

function toUtc(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

const fromUtc = (moment: Date) => moment.toISOString().slice(0, 10)

export const addDays = (date: string, days: number) => fromUtc(new Date(toUtc(date).getTime() + days * 86_400_000))

/** 0 is Monday, 6 is Sunday. */
export const weekday = (date: string) => (toUtc(date).getUTCDay() + 6) % 7

export const isWeekend = (date: string) => weekday(date) >= 5

export const weekStart = (date: string) => addDays(date, -weekday(date))

/** The ISO week number: weeks start on Monday, and week 1 holds the year's first Thursday. */
export function isoWeek(date: string): number {
  const thursday = toUtc(addDays(date, 3 - weekday(date)))
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1)
  return Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7)
}

/** Minutes from one local date-time to another, as on a wall clock. */
export const minutesBetween = (from: string, to: string) => Math.round((Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000)

/** The date and time on the company clock at a moment. */
export function companyClock(moment: number): { date: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: companyZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(moment)).map((part) => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** 450 → 7:30. */
export function hm(minutes: number): string {
  const sign = minutes < 0 ? '−' : ''
  const value = Math.abs(Math.round(minutes))
  return `${sign}${Math.floor(value / 60)}:${pad(value % 60)}`
}

/** Milliseconds as 1:02:03. */
export function hms(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
}

const format = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(toUtc(date))

/**
 * Bosnian names are written out here rather than taken from the browser: not every browser has Bosnian date data
 * (the Chromium in the Claude app showed "2026 M12" and "Thu"). The names are CLDR's; the year has no closing period, so a
 * sentence that ends with a date does not end with two. Numeric dates keep together on one line (no-break spaces).
 * English comes from the browser, which always has it.
 */
const bosnian = {
  months: ['januar', 'februar', 'mart', 'april', 'maj', 'juni', 'juli', 'august', 'septembar', 'oktobar', 'novembar', 'decembar'],
  // Monday first, as weekday() counts.
  weekdays: ['ponedjeljak', 'utorak', 'srijeda', 'četvrtak', 'petak', 'subota', 'nedjelja'],
  short: ['pon', 'uto', 'sri', 'čet', 'pet', 'sub', 'ned'],
  narrow: ['p', 'u', 's', 'č', 'p', 's', 'n'],
}

const inBosnian = () => i18n.language === 'bs'

/** A space a line does not break at, so 1. 11. 2026 never splits over lines in a narrow column. */
const nb = '\u00a0'

function parts(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return { year, month, day }
}

/** četvrtak, 3. decembar 2026 or Thursday, 3 December 2026 */
export function longDay(date: string): string {
  if (!inBosnian()) return format(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const { year, month, day } = parts(date)
  return `${bosnian.weekdays[weekday(date)]}, ${day}. ${bosnian.months[month - 1]} ${year}`
}

/** čet 3 or Thu 3 */
export const shortWeekday = (date: string) =>
  `${inBosnian() ? bosnian.short[weekday(date)] : format(date, { weekday: 'short' })} ${Number(date.slice(8, 10))}`

/** 3. 12. or 3 Dec */
export function shortDate(date: string): string {
  if (!inBosnian()) return format(date, { day: 'numeric', month: 'short' })
  const { month, day } = parts(date)
  return `${day}.${nb}${month}.`
}

/** decembar or December */
export const monthName = (date: string) => (inBosnian() ? bosnian.months[parts(date).month - 1] : format(date, { month: 'long' }))

/** decembar 2026 or December 2026 */
export const monthTitle = (date: string) =>
  inBosnian() ? `${monthName(date)}${nb}${parts(date).year}` : format(date, { month: 'long', year: 'numeric' })

/** 3. 12. 2026 or 3 Dec 2026 */
export function dateWithYear(date: string): string {
  if (!inBosnian()) return format(date, { day: 'numeric', month: 'short', year: 'numeric' })
  const { year, month, day } = parts(date)
  return `${day}.${nb}${month}.${nb}${year}`
}

/** 21. 12. – 24. 12. 2026, or one date. */
export function dateRange(first: string, last: string): string {
  if (first === last) return dateWithYear(first)
  return first.slice(0, 4) === last.slice(0, 4) ? `${shortDate(first)} – ${dateWithYear(last)}` : `${dateWithYear(first)} – ${dateWithYear(last)}`
}

/** The first day of the month the date is in. */
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`

/** The first day of the month <c>months</c> later (or earlier). */
export function addMonths(date: string, months: number): string {
  const [year, month] = date.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`
}

/** The last day of the month the date is in. */
export const monthEnd = (date: string) => addDays(addMonths(monthStart(date), 1), -1)

/** Th, F: the first letters of the weekday. */
export const weekdayInitial = (date: string) => (inBosnian() ? bosnian.narrow[weekday(date)] : format(date, { weekday: 'narrow' }))
