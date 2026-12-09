/**
 * The demo's data and the rules that work on it, the same as the API's: working time, absences, month results,
 * vacation days and checks. Everything lives in the browser; see install.ts.
 */
import type { AbsenceKind, AbsenceStatus, BalanceAccount, BalanceKind, CheckKind, TaskHit, UserRole } from '../api/client'
import {
  addDays, addMonths, boundsOf, countWorkdays, dayOf, firstOf, isWorkday, lastOf, maxDate, minDate, minutesBetween, yearOf,
} from './calendar'

export interface User {
  id: string; email: string; name: string; role: UserRole; isActive: boolean
  employedFrom: string; employedTo: string | null; language: string; vacationDaysPerYear: number
  openingDate: string | null; hasSignedIn: boolean; version: number
}

export interface Task {
  id: number; parentId: number | null; name: string; number: string | null
  isBookable: boolean; isActive: boolean; isOrderList: boolean; needsReview: boolean; fromTimr: boolean
  createdBy: string | null; createdAt: number; version: number
}

export interface Entry {
  id: string; userId: string; kind: 'work' | 'break'; taskId: number | null; note: string | null
  startedAt: number; endedAt: number | null; version: number
}

export interface Absence {
  id: string; userId: string; kind: AbsenceKind; firstDay: string; lastDay: string; halfDay: boolean; note: string | null
  status: AbsenceStatus; requestedAt: number; decidedBy: string | null; decidedAt: number | null; decisionNote: string | null
  version: number
}

export interface Line {
  id: number; userId: string; account: BalanceAccount; kind: BalanceKind; date: string; amount: number
  note: string | null; createdAt: number; createdBy: string | null
}

export interface Figures {
  month: string; from: string; to: string; workdays: number; norm: number; worked: number; recognized: number
  vacation: number; sick: number; paidLeave: number; unpaid: number; unrecorded: number; unrecordedDates: string[]
}

export interface Closing extends Figures {
  id: string; userId: string; result: number; closedAt: number; closedBy: string
  reopenedAt: number | null; reopenedBy: string | null; reopenReason: string | null; version: number
}

export interface Rules {
  validFrom: string; dailyMinutes: number; monthlyMinutes: number; vacationDays: number; createdAt: number; createdBy: string | null
}

export interface Ignored { userId: string; key: string; by: string; at: number }

export interface Audit {
  id: number; at: number; actorId: string; personId: string | null; entity: string; entityId: string; action: string
  old: unknown; new: unknown; reason: string | null
}

export interface Db {
  seededOn: string
  users: User[]; tasks: Task[]; entries: Entry[]; absences: Absence[]; lines: Line[]; closings: Closing[]
  rules: Rules[]; ignored: Ignored[]; audit: Audit[]
  nextLine: number; nextTask: number; nextAudit: number
}

export const beginning = '2000-01-01'

export const active = (a: Absence): boolean => a.status === 'pending' || a.status === 'approved' || a.status === 'cancelRequested'
export const approved = (a: Absence): boolean => a.status === 'approved' || a.status === 'cancelRequested'

/** Working days of the absence from one day to another, both included; half a day counts 0.5. */
export function absenceDays(a: Absence, from = a.firstDay, to = a.lastDay): number {
  const first = maxDate(a.firstDay, from)
  const last = minDate(a.lastDay, to)
  if (last < first) return 0
  const days = countWorkdays(first, last)
  return a.halfDay ? days * 0.5 : days
}

export const countedFrom = (u: User): string => (u.openingDate && u.openingDate > u.employedFrom ? u.openingDate : u.employedFrom)

/** The days of the month that count for the person; null when none do. */
export function countedDays(month: string, u: User): [string, string] | null {
  const from = maxDate(firstOf(month), countedFrom(u))
  const to = u.employedTo && u.employedTo < lastOf(month) ? u.employedTo : lastOf(month)
  return to >= from ? [from, to] : null
}

export function record(db: Db, at: number, actorId: string, entity: string, entityId: string | number, action: string,
  old: unknown, now: unknown, personId: string | null = null, reason: string | null = null) {
  db.audit.push({ id: db.nextAudit++, at, actorId, personId, entity, entityId: String(entityId), action, old, new: now, reason })
}

export function addLine(db: Db, line: Omit<Line, 'id'>) {
  db.lines.push({ id: db.nextLine++, ...line })
}

// ---- Rules ----

export function rulesFor(db: Db, day: string): Rules {
  const sorted = [...db.rules].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  let found = sorted[0]
  for (const rules of sorted) {
    if (rules.validFrom > day) break
    found = rules
  }
  return found
}

export const dayTarget = (db: Db, day: string): number => (isWorkday(day) ? rulesFor(db, day).dailyMinutes : 0)

export function target(db: Db, from: string, to: string): number {
  let minutes = 0
  for (let day = from; day <= to; day = addDays(day, 1)) minutes += dayTarget(db, day)
  return minutes
}

/** The month's norm: the whole of it, or a share by working days when only part of the month counts. */
export function norm(month: string, from: string, to: string, monthly: number): number {
  const all = countWorkdays(firstOf(month), lastOf(month))
  const counted = countWorkdays(from, to)
  return counted >= all ? monthly : Math.round(monthly * counted / all)
}

/** Sick leave and paid leave count as a working day's hours. */
export function recognized(db: Db, absences: Absence[], day: string): number {
  return isWorkday(day) && absences.some((a) => approved(a) && (a.kind === 'sick' || a.kind === 'paidLeave') && a.firstDay <= day && a.lastDay >= day)
    ? rulesFor(db, day).dailyMinutes
    : 0
}

// ---- Time ----

export const entriesOf = (db: Db, userId: string) => db.entries.filter((e) => e.userId === userId)

/** Entries that touch the moments from one to the other. */
export const overlapping = (db: Db, userId: string, [start, end]: [number, number]) =>
  entriesOf(db, userId).filter((e) => e.startedAt < end && (e.endedAt === null || e.endedAt > start)).sort((a, b) => a.startedAt - b.startedAt)

export const runningOf = (db: Db, userId: string) => db.entries.find((e) => e.userId === userId && e.endedAt === null) ?? null

export function workMinutes(entries: Entry[], [start, end]: [number, number], now: number): number {
  let total = 0
  for (const e of entries) {
    if (e.kind !== 'work') continue
    const from = Math.max(e.startedAt, start)
    const to = Math.min(e.endedAt ?? Math.max(now, e.startedAt), end)
    if (to > from) total += to - from
  }
  return Math.floor(total / 60_000)
}

export function minutesByDay(entries: Entry[], from: string, to: string, now: number): Map<string, number> {
  const days = new Map<string, number>()
  for (let day = from; day <= to; day = addDays(day, 1)) days.set(day, workMinutes(entries, boundsOf(day), now))
  return days
}

export const entryMinutes = (e: Entry, now: number): number => minutesBetween(e.startedAt, e.endedAt ?? Math.max(now, e.startedAt))

// ---- Tasks ----

export function normalize(text: string): string {
  return text.toLowerCase()
    .replaceAll('ß', 'ss').replaceAll('đ', 'd').replaceAll('ø', 'o').replaceAll('æ', 'ae').replaceAll('œ', 'oe').replaceAll('ł', 'l')
    .normalize('NFD').replace(/\p{Mn}/gu, '').normalize('NFC')
}

export interface TaskInfo { task: Task; ancestors: Task[]; numberPath: string; isLive: boolean; ownText: string; searchText: string }

export function taskInfo(db: Db, task: Task): TaskInfo {
  const ancestors: Task[] = []
  for (let parent = db.tasks.find((t) => t.id === task.parentId); parent; parent = db.tasks.find((t) => t.id === parent!.parentId)) {
    ancestors.unshift(parent)
  }
  let path = ''
  for (const t of [...ancestors, task]) path = t.number === null ? '' : path === '' ? t.number : `${path}-${t.number}`
  const own = (t: Task) => normalize(`${t.number ? `${t.number} ` : ''}${t.name}`)
  return {
    task, ancestors, numberPath: path,
    isLive: [...ancestors, task].every((t) => t.isActive),
    ownText: own(task),
    searchText: [...ancestors, task].map(own).join(' '),
  }
}

export const isBookable = (db: Db, id: number | null): boolean => {
  const task = db.tasks.find((t) => t.id === id)
  return !!task && task.isBookable && task.parentId !== null && taskInfo(db, task).isLive
}

export function toHit(db: Db, task: Task): TaskHit {
  const info = taskInfo(db, task)
  return {
    id: task.id, number: task.number, name: task.name, numberPath: info.numberPath,
    path: info.ancestors.map((t) => t.name).join(' › '),
    isBookable: task.isBookable && task.parentId !== null,
    hasChildren: db.tasks.some((c) => c.parentId === task.id && taskInfo(db, c).isLive),
  }
}

export const hitOf = (db: Db, id: number | null): TaskHit | null => {
  const task = db.tasks.find((t) => t.id === id)
  return task ? toHit(db, task) : null
}

/** Orders newest first; everything else in number order, then by name. Numbers that are not digits, and no number, last. */
export function inListOrder(tasks: Task[], newestFirst: boolean): Task[] {
  const rank = (t: Task) => (t.number === null ? 2 : /^[0-9]+$/.test(t.number) ? 0 : 1)
  return [...tasks].sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    const an = a.number ?? ''
    const bn = b.number ?? ''
    const byNumber = an.length - bn.length || (an < bn ? -1 : an > bn ? 1 : 0)
    return (newestFirst ? -byNumber : byNumber) || a.name.localeCompare(b.name)
  })
}

// ---- Settlement ----

export function closingOf(db: Db, userId: string, month: string): Closing | null {
  return db.closings.find((c) => c.userId === userId && c.month === firstOf(month) && c.reopenedAt === null) ?? null
}

/** The last day of the last closed month: every day up to it is closed. */
export function closedThrough(db: Db, userId: string): string | null {
  const months = db.closings.filter((c) => c.userId === userId && c.reopenedAt === null).map((c) => c.month).sort()
  return months.length ? lastOf(months[months.length - 1]) : null
}

export function stateOf(db: Db, userId: string, month: string, today: string): 'running' | 'waiting' | 'closed' {
  return closingOf(db, userId, month) ? 'closed' : lastOf(month) < today ? 'waiting' : 'running'
}

/** A month worked out from the time: the norm, what was worked and recognized, absences and days without time. */
export function calculate(db: Db, u: User, month: string, from: string, to: string, settledTo: string, now: number): Figures {
  const rules = rulesFor(db, firstOf(month))
  const worked = minutesByDay(overlapping(db, u.id, boundsOf(from, to)), from, to, now)
  const absences = db.absences.filter((a) => a.userId === u.id && approved(a) && a.firstDay <= to && a.lastDay >= from)
  const f: Figures = {
    month: firstOf(month), from, to, workdays: 0, norm: norm(month, from, to, rules.monthlyMinutes), worked: 0, recognized: 0,
    vacation: 0, sick: 0, paidLeave: 0, unpaid: 0, unrecorded: 0, unrecordedDates: [],
  }
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const minutes = worked.get(day) ?? 0
    f.worked += minutes
    if (!isWorkday(day)) continue
    f.workdays++
    const absence = absences.find((a) => a.firstDay <= day && a.lastDay >= day)
    const dayOff = minutes === 0 && day <= settledTo
    if (absence?.kind === 'sick') { f.sick++; f.recognized += rules.dailyMinutes }
    else if (absence?.kind === 'paidLeave') { f.paidLeave++; f.recognized += rules.dailyMinutes }
    else if (absence?.kind === 'unpaidLeave') f.unpaid++
    else if (absence?.kind === 'vacation' && absence.halfDay) {
      f.vacation += 0.5
      if (dayOff) { f.unrecorded += 0.5; f.unrecordedDates.push(day) }
    } else if (absence?.kind === 'vacation') f.vacation++
    else if (dayOff) { f.unrecorded++; f.unrecordedDates.push(day) }
  }
  return f
}

export const resultOf = (f: Figures): number => f.worked + f.recognized - f.norm

/** As closed, or worked out now. Null when no day of the month counts or it has not started. */
export function figuresOf(db: Db, u: User, month: string, today: string, now: number): Figures | null {
  const closing = closingOf(db, u.id, month)
  if (closing) return closing
  const days = countedDays(month, u)
  if (firstOf(month) > today || !days) return null
  const settledTo = lastOf(month) < today ? lastOf(month) : addDays(today, -1)
  return calculate(db, u, month, days[0], days[1], settledTo, now)
}

/** The earliest month before this one that counts for the person and is not closed. */
export function earlierOpen(db: Db, u: User, month: string): string | null {
  for (let m = firstOf(countedFrom(u)); m < firstOf(month); m = addMonths(m, 1)) {
    if (countedDays(m, u) && !closingOf(db, u.id, m)) return m
  }
  return null
}

export function hasRunningTime(db: Db, userId: string, month: string): boolean {
  const end = boundsOf(lastOf(month))[1]
  return entriesOf(db, userId).some((e) => e.endedAt === null && e.startedAt < end)
}

export function hasOpenRequests(db: Db, userId: string, month: string): boolean {
  return db.absences.some((a) => a.userId === userId && (a.status === 'pending' || a.status === 'cancelRequested')
    && a.firstDay <= lastOf(month) && a.lastDay >= firstOf(month))
}

const linesOf = (db: Db, userId: string, account: BalanceAccount) => db.lines.filter((l) => l.userId === userId && l.account === account)

/** The hours account in minutes: every line, or only those dated before a day. */
export const minutesBalance = (db: Db, userId: string, before?: string): number =>
  linesOf(db, userId, 'minutes').filter((l) => !before || l.date < before).reduce((sum, l) => sum + l.amount, 0)

export const openingMinutes = (db: Db, userId: string): number =>
  linesOf(db, userId, 'minutes').filter((l) => l.kind === 'opening').reduce((sum, l) => sum + l.amount, 0)

export const minutesInYear = (db: Db, userId: string, year: number): number =>
  linesOf(db, userId, 'minutes').filter((l) => l.kind !== 'opening' && yearOf(l.date) === year).reduce((sum, l) => sum + l.amount, 0)

/** The lines a closed month puts on the accounts (+1), or takes back when it is reopened (−1). */
export function closingLines(db: Db, c: Closing, sign: number, actor: string, at: number, note: string | null = null) {
  addLine(db, { userId: c.userId, account: 'minutes', kind: 'month', date: c.month, amount: sign * c.result, note, createdAt: at, createdBy: actor })
  if (c.unrecorded !== 0) {
    addLine(db, { userId: c.userId, account: 'days', kind: 'month', date: c.month, amount: -sign * c.unrecorded, note, createdAt: at, createdBy: actor })
  }
}

// ---- Vacation days ----

export function yearsOf(u: User): [number, number] {
  let first = yearOf(u.employedFrom)
  if (u.openingDate) first = Math.max(first, u.openingDate.slice(5) === '01-01' ? yearOf(u.openingDate) : yearOf(u.openingDate) + 1)
  return [first, u.employedTo ? yearOf(u.employedTo) : 9999]
}

/** Adds the yearly vacation days the person does not have yet, on 1 January, up to the year given. */
export function addYearlyDays(db: Db, u: User, upToYear: number, at: number) {
  const [first, last] = yearsOf(u)
  const have = new Set(linesOf(db, u.id, 'days').filter((l) => l.kind === 'yearly').map((l) => yearOf(l.date)))
  for (let year = first; year <= Math.min(last, upToYear); year++) {
    if (have.has(year)) continue
    addLine(db, { userId: u.id, account: 'days', kind: 'yearly', date: `${year}-01-01`, amount: u.vacationDaysPerYear, note: null, createdAt: at, createdBy: null })
  }
}

export function daysLeft(db: Db, u: User, year: number, at: number): number {
  addYearlyDays(db, u, year, at)
  return linesOf(db, u.id, 'days').reduce((sum, l) => sum + l.amount, 0)
}

/** The lines that take an approved vacation's days off (−1) or give them back (+1), one per calendar year. */
export function vacationLines(db: Db, a: Absence, sign: number, actor: string, at: number, note: string | null = null) {
  for (let year = yearOf(a.firstDay); year <= yearOf(a.lastDay); year++) {
    const days = absenceDays(a, `${year}-01-01`, `${year}-12-31`)
    if (days === 0) continue
    addLine(db, {
      userId: a.userId, account: 'days', kind: 'vacation', date: maxDate(a.firstDay, `${year}-01-01`),
      amount: sign * days, note, createdAt: at, createdBy: actor,
    })
  }
}

export function approve(db: Db, a: Absence, admin: string, at: number) {
  a.status = 'approved'
  a.decidedBy = admin
  a.decidedAt = at
  a.version++
  if (a.kind === 'vacation') vacationLines(db, a, -1, admin, at)
}

export function cancelApproved(db: Db, a: Absence, admin: string, at: number, reason: string | null) {
  a.status = 'cancelled'
  a.decidedBy = admin
  a.decidedAt = at
  a.decisionNote = reason
  a.version++
  if (a.kind === 'vacation') vacationLines(db, a, +1, admin, at, 'cancelled')
}

// ---- Checks ----

export interface Finding { kind: CheckKind; day: string; entryId: string | null; minutes: number | null; absence: AbsenceKind | null }

const pascal = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1)

/** Stays the same while the problem lasts, so it can be ignored. */
export const keyOf = (f: Finding): string => `${pascal(f.kind)}:${f.entryId ?? f.day}`

export const severityOf = (kind: CheckKind): 'error' | 'warning' => (kind === 'noTask' || kind === 'running' ? 'error' : 'warning')

/** The days that can still change: after the last closed month, at most a year back, up to today or the last day of work. */
export function openDays(db: Db, u: User, today: string): [string, string] {
  const closed = closedThrough(db, u.id)
  const from = maxDate(countedFrom(u), closed ? addDays(closed, 1) : countedFrom(u), addDays(today, -366))
  const to = u.employedTo && u.employedTo < today ? u.employedTo : today
  return [from, to]
}

export function runChecks(db: Db, u: User, now: number): Finding[] {
  const today = dayOf(now)
  const [from, to] = openDays(db, u, today)
  const findings: Finding[] = []
  if (from > to) return findings
  const start = boundsOf(from)[0]
  const entries = entriesOf(db, u.id).filter((e) => e.endedAt === null || e.endedAt > start)
  const absences = db.absences.filter((a) => a.userId === u.id && active(a) && a.lastDay >= from && a.firstDay <= today)
  for (const e of entries.filter((x) => x.startedAt >= start)) {
    const day = dayOf(e.startedAt)
    const minutes = entryMinutes(e, now)
    if (e.kind === 'work') {
      if (e.taskId === null) findings.push({ kind: 'noTask', day, entryId: e.id, minutes: null, absence: null })
      else if (!isBookable(db, e.taskId)) findings.push({ kind: 'taskOff', day, entryId: e.id, minutes: null, absence: null })
    }
    if (e.endedAt === null && minutes > 12 * 60) findings.push({ kind: 'running', day, entryId: e.id, minutes, absence: null })
    else if (e.endedAt !== null && e.kind === 'work' && minutes > 12 * 60) findings.push({ kind: 'longEntry', day, entryId: e.id, minutes, absence: null })
  }
  for (const [day, minutes] of minutesByDay(entries, from, to, now)) {
    if (minutes > 10 * 60) findings.push({ kind: 'longDay', day, entryId: null, minutes, absence: null })
    if (!isWorkday(day)) continue
    const absence = absences.find((a) => a.firstDay <= day && a.lastDay >= day)
    if (minutes === 0 && day < today) {
      if (!absence) findings.push({ kind: 'noTime', day, entryId: null, minutes: null, absence: null })
      else if (approved(absence) && absence.kind === 'vacation' && absence.halfDay) {
        findings.push({ kind: 'halfDayNoTime', day, entryId: null, minutes: null, absence: 'vacation' })
      }
    } else if (minutes > 0 && absence && approved(absence) && !absence.halfDay) {
      findings.push({ kind: 'workOnAbsence', day, entryId: null, minutes, absence: absence.kind })
    }
  }
  return findings
}

export function openCheckCount(db: Db, users: User[], now: number): number {
  return users.reduce((count, u) => count + runChecks(db, u, now)
    .filter((f) => !db.ignored.some((i) => i.userId === u.id && i.key === keyOf(f))).length, 0)
}
