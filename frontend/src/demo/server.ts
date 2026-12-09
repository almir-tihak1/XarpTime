/**
 * The demo API: answers the same requests as the real one, from the data in the browser, with the same rules and
 * the same error codes. Only the parts a person can reach from the pages are here.
 */
import type {
  AbsenceKind, AbsenceView, AdminTask, CheckKind, CheckView, EntryView, MonthView, Progress, ReportEntry, RulesView, TimerState,
} from '../api/client'
import {
  addDays, addMonths, boundsOf, countWorkdays, dayOf, daysBetween, firstOf, iso, isDate, isLocalDateTime, lastOf,
  maxDate, minDate, toInstant, toLocal, toMinute, weekStart, yearOf,
} from './calendar'
import {
  type Absence, type Closing, type Db, type Entry, type Figures, type Task, type User,
  absenceDays, active, addLine, addYearlyDays, approve, approved, beginning, cancelApproved, closedThrough, closingLines, closingOf,
  countedDays, countedFrom, dayTarget, daysLeft, earlierOpen, entriesOf, entryMinutes, figuresOf, hasOpenRequests, hasRunningTime,
  hitOf, inListOrder, isBookable, keyOf, minutesBalance, minutesByDay, minutesInYear, norm, normalize, openCheckCount, openDays,
  openingMinutes, overlapping, recognized, record, resultOf, rulesFor, runChecks, runningOf, severityOf, stateOf, target, taskInfo,
  toHit, workMinutes, yearsOf,
} from './model'
import { closingSnapshot, snapshotOf } from './seed'

export interface Reply { status: number; body?: unknown }
// oxlint-disable-next-line typescript/no-explicit-any
type Body = Record<string, any>
interface Ctx { db: Db; me: User; now: number; today: string; q: URLSearchParams; body: Body; p: string[] }
type Handler = (c: Ctx) => Reply

const ok = (body: unknown): Reply => ({ status: 200, body })
const noContent: Reply = { status: 204 }
const notFound: Reply = { status: 404 }
const conflict = (code: string): Reply => ({ status: 409, body: { status: 409, title: code, code } })
const bad = (code: string): Reply => ({ status: 400, body: { status: 400, title: code, code } })
const invalid = (field: string, code: string): Reply => ({ status: 400, body: { status: 400, errors: { [field]: [code] } } })

const nameOf = (db: Db, id: string | null) => db.users.find((u) => u.id === id)?.name ?? null
const userOf = (db: Db, id: string) => db.users.find((u) => u.id === id) ?? null

/** Trims a note; empty is nothing. */
const clean = (text: unknown): string | null => (typeof text === 'string' && text.trim() ? text.trim() : null)

// ---- Views ----

function entryView(db: Db, e: Entry, now: number): EntryView {
  return {
    id: e.id, kind: e.kind, task: hitOf(db, e.taskId), note: e.note, start: toLocal(e.startedAt),
    end: e.endedAt === null ? null : toLocal(e.endedAt), startedAt: iso(e.startedAt), endedAt: e.endedAt === null ? null : iso(e.endedAt),
    minutes: entryMinutes(e, now), version: e.version,
  }
}

function absenceView(db: Db, a: Absence): AbsenceView {
  return {
    id: a.id, kind: a.kind, firstDay: a.firstDay, lastDay: a.lastDay, halfDay: a.halfDay, days: absenceDays(a), note: a.note,
    status: a.status, requestedAt: iso(a.requestedAt), decidedBy: nameOf(db, a.decidedBy),
    decidedAt: a.decidedAt === null ? null : iso(a.decidedAt), decisionNote: a.decisionNote, version: a.version,
  }
}

const timeSnapshot = (e: Entry) => ({
  kind: e.kind, taskId: e.taskId, note: e.note, start: toLocal(e.startedAt), end: e.endedAt === null ? null : toLocal(e.endedAt),
})

const me = (u: User) => ({ id: u.id, name: u.name, email: u.email, role: u.role, language: u.language })

// ---- Time ----

function timerState(db: Db, userId: string, now: number): TimerState {
  const u = userOf(db, userId)!
  const today = dayOf(now)
  const week = weekStart(today)
  const [mFirst, mLast] = [firstOf(today), lastOf(today)]
  const counted = countedDays(mFirst, u)
  const monthNorm = counted ? norm(mFirst, counted[0], counted[1], rulesFor(db, mFirst).monthlyMinutes) : 0
  const from = minDate(week, mFirst)
  const to = maxDate(addDays(week, 6), mLast)
  const entries = overlapping(db, userId, boundsOf(from, to))
  const absences = db.absences.filter((a) => a.userId === userId && a.firstDay <= to && a.lastDay >= from && approved(a))
  const rec = (a: string, b: string) => {
    let minutes = 0
    for (let day = a; day <= b; day = addDays(day, 1)) minutes += recognized(db, absences, day)
    return minutes
  }
  const running = entries.filter((e) => e.endedAt === null)
  const progress = (a: string, b: string, goal: number): Progress => ({ worked: workMinutes(entries, boundsOf(a, b), now), target: goal, recognized: rec(a, b) })
  const work = running.find((e) => e.kind === 'work')
  const pause = running.find((e) => e.kind === 'break')
  return {
    running: work ? entryView(db, work, now) : null, break: pause ? entryView(db, pause, now) : null, today, now: iso(now),
    day: progress(today, today, dayTarget(db, today)),
    week: progress(week, addDays(week, 6), target(db, week, addDays(week, 6))),
    month: progress(mFirst, mLast, monthNorm),
  }
}

function entriesView(db: Db, userId: string, from: string | null, to: string | null, now: number): Reply {
  if (!isDate(from)) return invalid('from', 'invalid')
  if (!isDate(to) || to < from) return invalid('to', 'invalid')
  if (daysBetween(from, to) >= 62) return invalid('to', 'rangeTooLong')
  const entries = overlapping(db, userId, boundsOf(from, to))
  const absences = db.absences.filter((a) => a.userId === userId && a.firstDay <= to && a.lastDay >= from && active(a))
    .sort((a, b) => a.firstDay.localeCompare(b.firstDay))
  const days = [...minutesByDay(entries, from, to, now)].map(([date, worked]) => ({
    date, worked, target: dayTarget(db, date), recognized: recognized(db, absences, date),
  }))
  return ok({ days, entries: entries.map((e) => entryView(db, e, now)), absences: absences.map((a) => absenceView(db, a)), closedThrough: closedThrough(db, userId) })
}

/**
 * Applies a change to a person's time the way the database does: nothing may overlap, and nothing in a closed
 * month may change. Null when the change was saved, else the problem.
 */
function saveTime(db: Db, userId: string, change: (list: Entry[]) => void): Reply | null {
  const before = entriesOf(db, userId)
  const list = before.map((e) => ({ ...e }))
  change(list)
  const closed = closedThrough(db, userId)
  if (closed) {
    const limit = boundsOf(closed)[1]
    const same = (a: Entry, b: Entry) => a.startedAt === b.startedAt && a.endedAt === b.endedAt && a.taskId === b.taskId && a.note === b.note && a.kind === b.kind
    const touched = [
      ...before.filter((old) => !list.some((e) => e.id === old.id && same(e, old))),
      ...list.filter((e) => !before.some((old) => old.id === e.id && same(e, old))),
    ]
    if (touched.some((e) => e.startedAt < limit)) return conflict('monthClosed')
  }
  const sorted = [...list].sort((a, b) => a.startedAt - b.startedAt)
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i].endedAt === null || sorted[i].endedAt! > sorted[i + 1].startedAt) return conflict('overlaps')
  }
  if (list.filter((e) => e.endedAt === null).length > 1) return conflict('alreadyRunning')
  db.entries = db.entries.filter((e) => e.userId !== userId).concat(list)
  return null
}

const work = (userId: string, taskId: number | null, note: string | null, start: number): Entry =>
  ({ id: crypto.randomUUID(), userId, kind: 'work', taskId, note, startedAt: start, endedAt: null, version: 1 })

/** Ends an entry; one that would end where it began lasted less than a minute and is not kept. */
function close(list: Entry[], id: string, at: number) {
  const index = list.findIndex((e) => e.id === id)
  if (at <= list[index].startedAt) list.splice(index, 1)
  else list[index] = { ...list[index], endedAt: at, version: list[index].version + 1 }
}

const moment = (local: string) => toMinute(toInstant(local))

/** When the running entry ends: now, or a time typed in, which must be after its start and not ahead. */
function endOf(running: Entry, typed: unknown, now: number): number | Reply {
  if (typed === null || typed === undefined) return toMinute(now)
  if (!isLocalDateTime(typed)) return invalid('at', 'invalid')
  const end = moment(typed)
  if (end <= running.startedAt) return bad('endBeforeStart')
  if (end > now) return bad('future')
  return end
}

const isReply = (value: unknown): value is Reply => typeof value === 'object' && value !== null && 'status' in value

function undoBreak(list: Entry[], pause: Entry, userId: string) {
  list.splice(list.findIndex((e) => e.id === pause.id), 1)
  const before = list.find((e) => e.kind === 'work' && e.endedAt === pause.startedAt)
  if (before) Object.assign(before, { endedAt: null, version: before.version + 1 })
  else list.push(work(userId, pause.taskId, pause.note, pause.startedAt))
}

function stop(db: Db, userId: string, at: unknown, now: number, edit: Edit | null): Reply {
  const running = runningOf(db, userId)
  if (!running || (running.kind !== 'work' && !edit)) return conflict('notRunning')
  if (running.kind === 'work' && running.taskId === null) return conflict('taskRequired')
  const end = endOf(running, at, now)
  if (isReply(end)) return end
  const before = timeSnapshot(running)
  const problem = saveTime(db, userId, (list) => close(list, running.id, end))
  if (problem) return problem
  if (edit) {
    const after = db.entries.find((e) => e.id === running.id)
    record(db, now, edit.admin, 'time', running.id, 'stopped', before, after ? timeSnapshot(after) : null, userId, edit.reason)
  }
  return ok(timerState(db, userId, now))
}

interface Edit { admin: string; reason: string }

function addEntry(db: Db, userId: string, b: Body, now: number, edit: Edit | null): Reply {
  const note = clean(b.note)
  if (note && note.length > 500) return invalid('note', 'tooLong')
  if (!isLocalDateTime(b.start)) return invalid('start', 'invalid')
  if (!isLocalDateTime(b.end)) return invalid('end', 'invalid')
  const [start, end] = [moment(b.start), moment(b.end)]
  if (end <= start) return bad('endBeforeStart')
  if (end > now) return bad('future')
  if (!isBookable(db, b.taskId)) return bad('notBookable')
  const entry: Entry = { ...work(userId, b.taskId, note, start), endedAt: end }
  const problem = saveTime(db, userId, (list) => list.push(entry))
  if (problem) return problem
  if (edit) record(db, now, edit.admin, 'time', entry.id, 'added', null, timeSnapshot(entry), userId, edit.reason)
  return ok(entryView(db, entry, now))
}

function changeEntry(db: Db, userId: string, id: string, b: Body, now: number, edit: Edit | null): Reply {
  const entry = db.entries.find((e) => e.id === id && e.userId === userId)
  if (!entry) return notFound
  if (entry.version !== b.version) return conflict('changedMeanwhile')
  if (!isLocalDateTime(b.start)) return invalid('start', 'invalid')
  const start = moment(b.start)
  if (start > now) return bad('future')
  const changed: Entry = { ...entry, startedAt: start, version: entry.version + 1 }
  if (entry.endedAt !== null) {
    if (!isLocalDateTime(b.end)) return invalid('end', 'required')
    const end = moment(b.end)
    if (end <= start) return bad('endBeforeStart')
    if (end > now) return bad('future')
    changed.endedAt = end
  }
  if (entry.kind === 'work') {
    const note = clean(b.note)
    if (note && note.length > 500) return invalid('note', 'tooLong')
    changed.note = note
    if (typeof b.taskId === 'number' && b.taskId !== entry.taskId) {
      if (!isBookable(db, b.taskId)) return bad('notBookable')
      changed.taskId = b.taskId
    }
  }
  const before = timeSnapshot(entry)
  const problem = saveTime(db, userId, (list) => { list[list.findIndex((e) => e.id === id)] = changed })
  if (problem) return problem
  if (edit) record(db, now, edit.admin, 'time', id, 'changed', before, timeSnapshot(changed), userId, edit.reason)
  return ok(entryView(db, changed, now))
}

function deleteEntry(db: Db, userId: string, id: string, now: number, edit: Edit | null): Reply {
  const entry = db.entries.find((e) => e.id === id && e.userId === userId)
  if (!entry) return notFound
  const problem = saveTime(db, userId, (list) => {
    if (entry.kind === 'break' && entry.endedAt === null) undoBreak(list, entry, userId)
    else list.splice(list.findIndex((e) => e.id === id), 1)
  })
  if (problem) return problem
  if (edit) record(db, now, edit.admin, 'time', id, 'deleted', timeSnapshot(entry), null, userId, edit.reason)
  return noContent
}

function editOf(c: Ctx): Edit | Reply {
  const reason = typeof c.body.reason === 'string' ? c.body.reason.trim() : ''
  if (!reason) return invalid('reason', 'required')
  if (reason.length > 500) return invalid('reason', 'tooLong')
  return { admin: c.me.id, reason }
}

const time: Record<string, Handler> = {
  state: (c) => ok(timerState(c.db, c.me.id, c.now)),
  entries: (c) => entriesView(c.db, c.me.id, c.q.get('from'), c.q.get('to'), c.now),
  recent: (c) => {
    const ids = [...new Set(entriesOf(c.db, c.me.id).filter((e) => e.kind === 'work' && e.taskId !== null)
      .sort((a, b) => b.startedAt - a.startedAt).slice(0, 200).map((e) => e.taskId!))]
    return ok(ids.filter((id) => isBookable(c.db, id)).slice(0, 6).map((id) => hitOf(c.db, id)))
  },
  start: (c) => {
    const running = runningOf(c.db, c.me.id)
    if (running?.kind === 'work') return conflict('alreadyRunning')
    if (c.body.start != null && !isLocalDateTime(c.body.start)) return invalid('start', 'invalid')
    const start = c.body.start ? moment(c.body.start) : toMinute(c.now)
    if (start > c.now) return bad('future')
    const note = clean(c.body.note)
    if (note && note.length > 500) return invalid('note', 'tooLong')
    const taskId = typeof c.body.taskId === 'number' ? c.body.taskId : null
    if (taskId !== null && !isBookable(c.db, taskId)) return bad('notBookable')
    return saveTime(c.db, c.me.id, (list) => {
      if (running) close(list, running.id, start)
      list.push(work(c.me.id, taskId, note, start))
    }) ?? ok(timerState(c.db, c.me.id, c.now))
  },
  stop: (c) => stop(c.db, c.me.id, c.body.at, c.now, null),
  switch: (c) => {
    const running = runningOf(c.db, c.me.id)
    if (!running) return conflict('notRunning')
    if (running.kind === 'work' && running.taskId === null) return conflict('taskRequired')
    const note = clean(c.body.note)
    if (note && note.length > 500) return invalid('note', 'tooLong')
    if (!isBookable(c.db, c.body.taskId)) return bad('notBookable')
    let at = toMinute(c.now)
    if (running.kind === 'work') {
      const end = endOf(running, c.body.at, c.now)
      if (isReply(end)) return end
      at = end
    }
    return saveTime(c.db, c.me.id, (list) => {
      close(list, running.id, at)
      list.push(work(c.me.id, c.body.taskId, note, at))
    }) ?? ok(timerState(c.db, c.me.id, c.now))
  },
  break: (c) => {
    const running = runningOf(c.db, c.me.id)
    if (running?.kind !== 'work') return conflict('notRunning')
    if (running.taskId === null) return conflict('taskRequired')
    const at = endOf(running, c.body.at, c.now)
    if (isReply(at)) return at
    return saveTime(c.db, c.me.id, (list) => {
      close(list, running.id, at)
      list.push({ ...work(c.me.id, running.taskId, running.note, at), kind: 'break' })
    }) ?? ok(timerState(c.db, c.me.id, c.now))
  },
  resume: (c) => {
    const running = runningOf(c.db, c.me.id)
    if (running?.kind !== 'break') return conflict('notOnBreak')
    const at = toMinute(c.now)
    return saveTime(c.db, c.me.id, (list) => {
      if (at <= running.startedAt) undoBreak(list, running, c.me.id)
      else {
        close(list, running.id, at)
        list.push(work(c.me.id, running.taskId, running.note, at))
      }
    }) ?? ok(timerState(c.db, c.me.id, c.now))
  },
  endBreak: (c) => {
    const running = runningOf(c.db, c.me.id)
    if (running?.kind !== 'break') return conflict('notOnBreak')
    return saveTime(c.db, c.me.id, (list) => close(list, running.id, toMinute(c.now))) ?? ok(timerState(c.db, c.me.id, c.now))
  },
  running: (c) => {
    const running = runningOf(c.db, c.me.id)
    if (running?.kind !== 'work') return conflict('notRunning')
    const changed: Entry = { ...running, version: running.version + 1 }
    if (typeof c.body.taskId === 'number' && c.body.taskId !== running.taskId) {
      if (!isBookable(c.db, c.body.taskId)) return bad('notBookable')
      changed.taskId = c.body.taskId
    }
    if (c.body.note !== null && c.body.note !== undefined) {
      const note = clean(c.body.note)
      if (note && note.length > 500) return invalid('note', 'tooLong')
      changed.note = note
    }
    if (c.body.start !== null && c.body.start !== undefined) {
      if (!isLocalDateTime(c.body.start)) return invalid('start', 'invalid')
      const start = moment(c.body.start)
      if (start > c.now) return bad('future')
      changed.startedAt = start
    }
    return saveTime(c.db, c.me.id, (list) => { list[list.findIndex((e) => e.id === running.id)] = changed }) ?? ok(timerState(c.db, c.me.id, c.now))
  },
  add: (c) => addEntry(c.db, c.me.id, c.body, c.now, null),
  change: (c) => changeEntry(c.db, c.me.id, c.p[0], c.body, c.now, null),
  delete: (c) => deleteEntry(c.db, c.me.id, c.p[0], c.now, null),
}

const adminTime: Record<string, Handler> = {
  state: (c) => (userOf(c.db, c.p[0]) ? ok(timerState(c.db, c.p[0], c.now)) : notFound),
  entries: (c) => (userOf(c.db, c.p[0]) ? entriesView(c.db, c.p[0], c.q.get('from'), c.q.get('to'), c.now) : notFound),
  add: (c) => {
    if (!userOf(c.db, c.p[0])) return notFound
    const edit = editOf(c)
    return isReply(edit) ? edit : addEntry(c.db, c.p[0], c.body, c.now, edit)
  },
  change: (c) => {
    const edit = editOf(c)
    return isReply(edit) ? edit : changeEntry(c.db, c.p[0], c.p[1], c.body, c.now, edit)
  },
  delete: (c) => {
    const edit = editOf(c)
    return isReply(edit) ? edit : deleteEntry(c.db, c.p[0], c.p[1], c.now, edit)
  },
  stop: (c) => {
    if (!userOf(c.db, c.p[0])) return notFound
    const edit = editOf(c)
    return isReply(edit) ? edit : stop(c.db, c.p[0], c.body.at, c.now, edit)
  },
}

// ---- Tasks ----

const crumbs = (db: Db, task: Task | null) =>
  task ? [...taskInfo(db, task).ancestors, task].map((t) => ({ id: t.id, number: t.number, name: t.name })) : []

function adminTask(db: Db, t: Task): AdminTask {
  const info = taskInfo(db, t)
  return {
    id: t.id, parentId: t.parentId, number: t.number, name: t.name, numberPath: info.numberPath, isBookable: t.isBookable,
    isActive: t.isActive, isLive: info.isLive, needsReview: t.needsReview, isOrderList: t.isOrderList, fromTimr: t.fromTimr,
    children: db.tasks.filter((c) => c.parentId === t.id).length, version: t.version,
  }
}

const taskSnapshot = (t: Task) => ({ parentId: t.parentId, name: t.name, number: t.number, isBookable: t.isBookable, isActive: t.isActive, needsReview: t.needsReview })

const orderList = (db: Db) => db.tasks.filter((t) => t.isOrderList && taskInfo(db, t).isLive).sort((a, b) => a.id - b.id)[0] ?? null

function canTypeOrder(db: Db, number: string, under: number | null): boolean {
  const list = orderList(db)
  if (!list) return false
  if (under !== null && under !== list.id) {
    const scope = db.tasks.find((t) => t.id === under)
    if (!scope || !taskInfo(db, scope).ancestors.some((t) => t.id === list.id)) return false
  }
  return !db.tasks.some((t) => t.parentId === list.id && t.number === number)
}

const numberValid = (n: string) => n.length <= 20 && /^[^\s-]+$/.test(n)
const optionalNumber = (value: unknown) => (typeof value === 'string' && value.trim() ? Number(value) : null)

const tasks: Record<string, Handler> = {
  search: (c) => {
    const query = (c.q.get('q') ?? '').trim()
    if (!query) return ok({ items: [], more: 0, moreIsAtLeast: false, freeNumber: null })
    const under = optionalNumber(c.q.get('under'))
    let found = c.db.tasks.map((t) => taskInfo(c.db, t))
      .filter((i) => i.isLive && i.task.parentId !== null && (under === null || i.ancestors.some((a) => a.id === under)))
    if (/^\d+(-\d*)+$/.test(query)) {
      found = found.filter((i) => i.numberPath.startsWith(query) && i.numberPath.includes('-'))
        .sort((a, b) => Number(b.numberPath === query) - Number(a.numberPath === query) || a.ancestors.length - b.ancestors.length
          || a.numberPath.length - b.numberPath.length || a.numberPath.localeCompare(b.numberPath))
    } else {
      const words = normalize(query).split(/\s+/).filter(Boolean)
      found = found.filter((i) => words.every((w) => i.searchText.includes(w))
        && (i.task.isBookable || c.db.tasks.some((child) => child.parentId === i.task.id && taskInfo(c.db, child).isLive)))
      const rank = (i: (typeof found)[number]) => {
        const number = i.task.number?.toLowerCase() ?? ''
        return number === words[0] ? 0 : number.startsWith(words[0]) && number ? 1 : words.every((w) => i.ownText.includes(w)) ? 2 : 3
      }
      found.sort((a, b) => rank(a) - rank(b) || a.ancestors.length - b.ancestors.length || a.numberPath.length - b.numberPath.length
        || a.numberPath.localeCompare(b.numberPath) || a.task.name.localeCompare(b.task.name))
    }
    const shown = found.slice(0, 60)
    return ok({
      items: shown.map((i) => toHit(c.db, i.task)), more: Math.min(found.length, 1000) - shown.length, moreIsAtLeast: found.length >= 1000,
      freeNumber: /^\d{3,}$/.test(query) && canTypeOrder(c.db, query, under) ? query : null,
    })
  },
  level: (c) => {
    const parent = optionalNumber(c.q.get('parent'))
    const node = parent === null ? null : c.db.tasks.find((t) => t.id === parent && taskInfo(c.db, t).isLive) ?? null
    if (parent !== null && !node) return notFound
    const children = c.db.tasks.filter((t) => t.parentId === parent && taskInfo(c.db, t).isLive)
    const items = inListOrder(children, node?.isOrderList ?? false).slice(0, 60)
    return ok({
      node: node ? toHit(c.db, node) : null, crumbs: crumbs(c.db, node), items: items.map((t) => toHit(c.db, t)),
      more: children.length - items.length, isOrderList: node?.isOrderList ?? false,
    })
  },
  addOrder: (c) => {
    const number = typeof c.body.number === 'string' ? c.body.number.trim() : ''
    if (!/^\d{3,}$/.test(number) || number.length > 20) return invalid('number', 'notAnOrderNumber')
    const list = orderList(c.db)
    if (!list) return conflict('noOrderList')
    const existing = c.db.tasks.find((t) => t.parentId === list.id && t.number === number)
    if (existing) return taskInfo(c.db, existing).isLive ? ok(toHit(c.db, existing)) : conflict('orderClosed')
    const order: Task = {
      id: c.db.nextTask++, parentId: list.id, name: number, number, isBookable: true, isActive: true, isOrderList: false,
      needsReview: true, fromTimr: false, createdBy: c.me.id, createdAt: c.now, version: 1,
    }
    c.db.tasks.push(order)
    record(c.db, c.now, c.me.id, 'task', order.id, 'create', null, taskSnapshot(order))
    return ok(toHit(c.db, order))
  },
}

function validTask(name: string, number: string | null): Reply | null {
  if (!name) return invalid('name', 'required')
  if (name.length > 300) return invalid('name', 'tooLong')
  if (number !== null && !numberValid(number)) return invalid('number', 'invalid')
  return null
}

const adminTasks: Record<string, Handler> = {
  level: (c) => {
    const parent = optionalNumber(c.q.get('parent'))
    const node = parent === null ? null : c.db.tasks.find((t) => t.id === parent) ?? null
    if (parent !== null && !node) return notFound
    const words = normalize(c.q.get('q') ?? '').split(/\s+/).filter(Boolean)
    const level = c.db.tasks.filter((t) => t.parentId === parent && (c.q.get('inactive') === 'true' || t.isActive)
      && words.every((w) => taskInfo(c.db, t).ownText.includes(w)))
    return ok({
      node: node ? adminTask(c.db, node) : null, crumbs: crumbs(c.db, node),
      items: inListOrder(level, node?.isOrderList ?? false).slice(0, 100).map((t) => adminTask(c.db, t)), total: level.length,
    })
  },
  get: (c) => {
    const task = c.db.tasks.find((t) => t.id === Number(c.p[0]))
    return task ? ok(adminTask(c.db, task)) : notFound
  },
  review: (c) => ok(c.db.tasks.filter((t) => t.needsReview).sort((a, b) => a.createdAt - b.createdAt).slice(0, 100).map((t) => ({
    id: t.id, parentId: t.parentId, number: t.number, name: t.name, path: toHit(c.db, t).path,
    createdBy: nameOf(c.db, t.createdBy), createdAt: iso(t.createdAt),
  }))),
  add: (c) => {
    const name = typeof c.body.name === 'string' ? c.body.name.trim() : ''
    const number = clean(c.body.number)
    const wrong = validTask(name, number)
    if (wrong) return wrong
    const parentId = typeof c.body.parentId === 'number' ? c.body.parentId : null
    if (parentId !== null && !c.db.tasks.some((t) => t.id === parentId)) return invalid('parentId', 'notFound')
    if (number !== null && c.db.tasks.some((t) => t.parentId === parentId && t.number === number)) return conflict('numberTaken')
    const task: Task = {
      id: c.db.nextTask++, parentId, name, number, isBookable: parentId !== null && !!c.body.isBookable, isActive: true,
      isOrderList: false, needsReview: false, fromTimr: false, createdBy: c.me.id, createdAt: c.now, version: 1,
    }
    c.db.tasks.push(task)
    record(c.db, c.now, c.me.id, 'task', task.id, 'create', null, taskSnapshot(task))
    return ok(adminTask(c.db, task))
  },
  change: (c) => {
    const task = c.db.tasks.find((t) => t.id === Number(c.p[0]))
    const name = typeof c.body.name === 'string' ? c.body.name.trim() : ''
    const number = clean(c.body.number)
    const wrong = validTask(name, number)
    if (wrong) return wrong
    if (!task) return notFound
    const before = taskSnapshot(task)
    const after = {
      ...task, name, number, isBookable: task.parentId !== null && !!c.body.isBookable, isActive: !!c.body.isActive, needsReview: !!c.body.needsReview,
    }
    if (JSON.stringify(taskSnapshot(after)) === JSON.stringify(before)) return ok(adminTask(c.db, task))
    if (task.version !== c.body.version) return conflict('changedMeanwhile')
    if (number !== null && c.db.tasks.some((t) => t.id !== task.id && t.parentId === task.parentId && t.number === number)) return conflict('numberTaken')
    Object.assign(task, after, { version: task.version + 1 })
    record(c.db, c.now, c.me.id, 'task', task.id, 'update', before, taskSnapshot(task))
    return ok(adminTask(c.db, task))
  },
  import: () => ok({ added: 0, updated: 0, switchedOff: 0 }),
}

// ---- Absences ----

function checkAbsence(b: Body, u: User): Reply | null {
  if (!['vacation', 'sick', 'paidLeave', 'unpaidLeave'].includes(b.kind)) return invalid('kind', 'invalid')
  if (!isDate(b.firstDay)) return invalid('firstDay', 'invalid')
  if (!isDate(b.lastDay)) return invalid('lastDay', 'invalid')
  if (b.lastDay < b.firstDay) return invalid('lastDay', 'beforeFirst')
  if (daysBetween(b.firstDay, b.lastDay) >= 366) return invalid('lastDay', 'tooLong')
  if (b.halfDay && (b.kind !== 'vacation' || b.firstDay !== b.lastDay)) return invalid('halfDay', 'oneVacationDay')
  if (countWorkdays(b.firstDay, b.lastDay) === 0) return invalid('lastDay', 'noWorkdays')
  if (b.firstDay < u.employedFrom || (u.employedTo && b.lastDay > u.employedTo)) return invalid('firstDay', 'notEmployed')
  return null
}

/** What the database refuses for an absence: one in a closed month, or one that overlaps another that counts. */
function absenceProblem(db: Db, a: Absence, adding: boolean): Reply | null {
  const closed = closedThrough(db, a.userId)
  if (closed && a.firstDay <= closed) return conflict('monthClosed')
  if (adding && db.absences.some((x) => x.userId === a.userId && x.id !== a.id && active(x) && x.firstDay <= a.lastDay && x.lastDay >= a.firstDay)) {
    return conflict('overlaps')
  }
  return null
}

function newAbsence(c: Ctx, u: User): Absence | Reply {
  const wrong = checkAbsence(c.body, u)
  if (wrong) return wrong
  const note = clean(c.body.note)
  if (note && note.length > 500) return invalid('note', 'tooLong')
  const a: Absence = {
    id: crypto.randomUUID(), userId: u.id, kind: c.body.kind as AbsenceKind, firstDay: c.body.firstDay, lastDay: c.body.lastDay,
    halfDay: !!c.body.halfDay, note, status: 'pending', requestedAt: c.now, decidedBy: null, decidedAt: null, decisionNote: null, version: 1,
  }
  return absenceProblem(c.db, a, true) ?? a
}

function vacationBalance(db: Db, u: User, today: string, now: number) {
  addYearlyDays(db, u, yearOf(today), now)
  const lines = db.lines.filter((l) => l.userId === u.id && l.account === 'days')
  const vacations = db.absences.filter((a) => a.userId === u.id && a.kind === 'vacation' && active(a))
  const yearStart = `${yearOf(today)}-01-01`
  const taken = vacations.filter(approved)
  const sum = (values: number[]) => values.reduce((s, v) => s + v, 0)
  return {
    year: yearOf(today),
    left: sum(lines.map((l) => l.amount)),
    carriedOver: sum(lines.filter((l) => l.date < yearStart).map((l) => l.amount)),
    allowance: sum(lines.filter((l) => l.kind === 'yearly' && yearOf(l.date) === yearOf(today)).map((l) => l.amount)),
    taken: sum(taken.map((a) => absenceDays(a, yearStart, addDays(today, -1)))),
    planned: sum(taken.map((a) => absenceDays(a, today, a.lastDay))),
    requested: sum(vacations.filter((a) => a.status === 'pending').map((a) => absenceDays(a))),
    unrecorded: -sum(lines.filter((l) => l.kind === 'month' && yearOf(l.date) === yearOf(today)).map((l) => l.amount)),
  }
}

function decide(c: Ctx, apply: (a: Absence, reason: string | null) => string | null): Reply {
  const a = c.db.absences.find((x) => x.id === c.p[0])
  if (!a) return notFound
  if (a.version !== c.body.version) return conflict('changedMeanwhile')
  const reason = clean(c.body.reason)
  if (reason && reason.length > 500) return invalid('reason', 'tooLong')
  const problem = absenceProblem(c.db, a, false)
  if (problem) return problem
  const before = snapshotOf(a)
  const action = apply(a, reason)
  if (!action) return conflict('alreadyDecided')
  record(c.db, c.now, c.me.id, 'absence', a.id, action, before, snapshotOf(a), a.userId, reason)
  return ok(absenceView(c.db, a))
}

const absences: Record<string, Handler> = {
  mine: (c) => ok({
    balance: vacationBalance(c.db, c.me, c.today, c.now),
    absences: c.db.absences.filter((a) => a.userId === c.me.id)
      .sort((a, b) => b.firstDay.localeCompare(a.firstDay) || b.requestedAt - a.requestedAt).map((a) => absenceView(c.db, a)),
    closedThrough: closedThrough(c.db, c.me.id),
  }),
  team: (c) => {
    const [from, to] = [c.q.get('from'), c.q.get('to')]
    if (!isDate(from)) return invalid('from', 'invalid')
    if (!isDate(to) || to < from) return invalid('to', 'invalid')
    if (daysBetween(from, to) >= 62) return invalid('to', 'rangeTooLong')
    const admin = c.me.role === 'admin'
    const people = c.db.users.filter((u) => (u.isActive || u.id === c.me.id) && u.employedFrom <= to && (!u.employedTo || u.employedTo >= from))
      .sort((a, b) => Number(b.id === c.me.id) - Number(a.id === c.me.id) || a.name.localeCompare(b.name))
    return ok({
      from, to,
      people: people.map((u) => ({
        id: u.id, name: u.name, isMe: u.id === c.me.id,
        absences: c.db.absences.filter((a) => a.userId === u.id && active(a) && a.firstDay <= to && a.lastDay >= from)
          .sort((a, b) => a.firstDay.localeCompare(b.firstDay))
          .map((a) => ({ firstDay: a.firstDay, lastDay: a.lastDay, halfDay: a.halfDay, status: a.status, kind: admin || u.id === c.me.id ? a.kind : null })),
      })),
    })
  },
  request: (c) => {
    const a = newAbsence(c, c.me)
    if (isReply(a)) return a
    c.db.absences.push(a)
    if (c.me.role === 'admin') {
      approve(c.db, a, c.me.id, c.now)
      record(c.db, c.now, c.me.id, 'absence', a.id, 'approvedOwn', null, snapshotOf(a), c.me.id)
    } else {
      record(c.db, c.now, c.me.id, 'absence', a.id, 'requested', null, snapshotOf(a), c.me.id)
    }
    return ok(absenceView(c.db, a))
  },
  cancel: (c) => {
    const a = c.db.absences.find((x) => x.id === c.p[0] && x.userId === c.me.id)
    if (!a) return notFound
    if (a.version !== c.body.version) return conflict('changedMeanwhile')
    const reason = clean(c.body.reason)
    const problem = absenceProblem(c.db, a, false)
    if (problem) return problem
    const before = snapshotOf(a)
    let action: string
    if (a.status === 'pending') { a.status = 'withdrawn'; a.version++; action = 'withdrawn' }
    else if (a.status === 'approved' && c.me.role === 'admin') { cancelApproved(c.db, a, c.me.id, c.now, reason); action = 'cancelledOwn' }
    else if (a.status === 'approved') { a.status = 'cancelRequested'; a.version++; action = 'cancelRequested' }
    else return conflict('alreadyDecided')
    record(c.db, c.now, c.me.id, 'absence', a.id, action, before, snapshotOf(a), c.me.id, reason)
    return ok(absenceView(c.db, a))
  },
}

const adminAbsences: Record<string, Handler> = {
  list: (c) => {
    const row = (a: Absence) => {
      const u = userOf(c.db, a.userId)!
      const closed = closedThrough(c.db, u.id)
      return { personId: u.id, personName: u.name, daysLeft: daysLeft(c.db, u, yearOf(c.today), c.now), locked: !!closed && a.firstDay <= closed, absence: absenceView(c.db, a) }
    }
    const open = c.db.absences.filter((a) => a.status === 'pending' || a.status === 'cancelRequested').sort((a, b) => a.requestedAt - b.requestedAt)
    const decided = c.db.absences.filter((a) => a.status !== 'pending' && a.status !== 'cancelRequested')
      .sort((a, b) => (b.decidedAt ?? b.requestedAt) - (a.decidedAt ?? a.requestedAt)).slice(0, 200)
    return ok({ open: open.map(row), decided: decided.map(row) })
  },
  enter: (c) => {
    const u = userOf(c.db, c.body.personId)
    if (!u) return notFound
    const a = newAbsence(c, u)
    if (isReply(a)) return a
    c.db.absences.push(a)
    approve(c.db, a, c.me.id, c.now)
    record(c.db, c.now, c.me.id, 'absence', a.id, 'entered', null, snapshotOf(a), u.id)
    return ok(absenceView(c.db, a))
  },
  approve: (c) => decide(c, (a) => {
    if (a.status !== 'pending') return null
    approve(c.db, a, c.me.id, c.now)
    return 'approved'
  }),
  reject: (c) => decide(c, (a, reason) => {
    if (a.status !== 'pending') return null
    Object.assign(a, { status: 'rejected', decidedBy: c.me.id, decidedAt: c.now, decisionNote: reason, version: a.version + 1 })
    return 'rejected'
  }),
  cancel: (c) => decide(c, (a, reason) => {
    if (!approved(a)) return null
    cancelApproved(c.db, a, c.me.id, c.now, reason)
    return 'cancelled'
  }),
  keep: (c) => decide(c, (a, reason) => {
    if (a.status !== 'cancelRequested') return null
    Object.assign(a, { status: 'approved', decidedBy: c.me.id, decidedAt: c.now, decisionNote: reason, version: a.version + 1 })
    return 'kept'
  }),
}

// ---- Hours account and months ----

function monthsOf(year: number, today: string): string[] {
  const months: string[] = []
  for (let m = `${year}-01-01`; yearOf(m) === year && m <= today; m = addMonths(m, 1)) months.push(m)
  return months
}

function monthView(db: Db, u: User, month: string, f: Figures, today: string): MonthView {
  const closing = closingOf(db, u.id, month)
  return {
    month: f.month, state: stateOf(db, u.id, month, today), from: f.from, to: f.to, workdays: f.workdays, norm: f.norm, worked: f.worked,
    recognized: f.recognized, result: resultOf(f), vacation: f.vacation, sick: f.sick, paidLeave: f.paidLeave, unpaid: f.unpaid,
    unrecorded: f.unrecorded, unrecordedDates: [...f.unrecordedDates],
    balanceAfter: closing ? minutesBalance(db, u.id, addMonths(month, 1)) : null,
    closedBy: closing ? nameOf(db, closing.closedBy) : null, closedAt: closing ? iso(closing.closedAt) : null,
  }
}

function yearParam(c: Ctx): number | Reply {
  const raw = c.q.get('year')
  const year = raw ? Number(raw) : yearOf(c.today)
  return Number.isInteger(year) && year >= 2000 && year <= yearOf(c.today) ? year : invalid('year', 'invalid')
}

function parseMonth(text: string | null): string | null {
  return text && /^\d{4}-\d{2}$/.test(text) && isDate(`${text}-01`) && +text.slice(0, 4) >= 2000 && +text.slice(0, 4) <= 2100 ? `${text}-01` : null
}

function overview(db: Db, month: string, today: string, now: number) {
  const [first, last] = [firstOf(month), lastOf(month)]
  const people = db.users.filter((u) => u.employedFrom <= last && (!u.employedTo || u.employedTo >= first)).sort((a, b) => a.name.localeCompare(b.name))
  return {
    month: first, isOver: last < today,
    people: people.map((u) => {
      const reopenings = db.closings.filter((c) => c.userId === u.id && c.month === first && c.reopenedAt !== null)
        .sort((a, b) => a.reopenedAt! - b.reopenedAt!)
        .map((c) => ({ closedAt: iso(c.closedAt), reopenedAt: iso(c.reopenedAt!), reopenedBy: nameOf(db, c.reopenedBy) ?? '', reason: c.reopenReason!, result: c.result, unrecorded: c.unrecorded }))
      const base = { id: u.id, name: u.name, isActive: u.isActive, reopenings }
      const figures = figuresOf(db, u, first, today, now)
      if (!countedDays(first, u) || !figures) {
        return { ...base, state: 'beforeStart', blocker: null, waitsFor: null, figures: null, balance: null, daysLeft: null, canReopen: false, version: null }
      }
      const view = monthView(db, u, first, figures, today)
      const left = daysLeft(db, u, yearOf(today), now)
      const closing = closingOf(db, u.id, first)
      if (closing) {
        return {
          ...base, state: 'closed', blocker: null, waitsFor: null, figures: view, balance: minutesBalance(db, u.id, addMonths(first, 1)),
          daysLeft: left, canReopen: closedThrough(db, u.id) === last, version: closing.version,
        }
      }
      const waitsFor = earlierOpen(db, u, first)
      const blocker = last >= today ? 'monthNotOver' : waitsFor ? 'earlierOpen' : hasRunningTime(db, u.id, first) ? 'timerRunning'
        : hasOpenRequests(db, u.id, first) ? 'openRequests' : null
      return {
        ...base, state: blocker ? 'blocked' : 'ready', blocker, waitsFor, figures: view,
        balance: waitsFor ? null : minutesBalance(db, u.id) + resultOf(figures),
        daysLeft: waitsFor ? null : left - figures.unrecorded, canReopen: false, version: null,
      }
    }),
  }
}

function defaultMonth(db: Db, today: string): string {
  const thisMonth = firstOf(today)
  let oldest: string | null = null
  for (const u of db.users) {
    const months = db.closings.filter((c) => c.userId === u.id && c.reopenedAt === null).map((c) => c.month).sort()
    const next = months.length ? addMonths(months[months.length - 1], 1) : firstOf(countedFrom(u))
    if (next >= thisMonth || !countedDays(next, u)) continue
    if (!oldest || next < oldest) oldest = next
  }
  return oldest ?? addMonths(thisMonth, -1)
}

function closeOne(c: Ctx, personId: string, month: string): string | null {
  if (lastOf(month) >= c.today) return 'monthNotOver'
  const u = userOf(c.db, personId)
  if (!u) return 'notFound'
  if (!countedDays(month, u)) return month < firstOf(countedFrom(u)) ? 'beforeStart' : 'notEmployed'
  if (closingOf(c.db, u.id, month)) return 'alreadyClosed'
  if (earlierOpen(c.db, u, month)) return 'earlierOpen'
  if (hasRunningTime(c.db, u.id, month)) return 'timerRunning'
  if (hasOpenRequests(c.db, u.id, month)) return 'openRequests'
  const f = figuresOf(c.db, u, month, c.today, c.now)!
  const closing: Closing = {
    ...f, unrecordedDates: [...f.unrecordedDates], id: crypto.randomUUID(), userId: u.id, result: resultOf(f), closedAt: c.now, closedBy: c.me.id,
    reopenedAt: null, reopenedBy: null, reopenReason: null, version: 1,
  }
  c.db.closings.push(closing)
  closingLines(c.db, closing, +1, c.me.id, c.now)
  record(c.db, c.now, c.me.id, 'month', closing.id, 'closed', null, closingSnapshot(closing), u.id)
  return null
}

const settlement: Record<string, Handler> = {
  mine: (c) => {
    const year = yearParam(c)
    if (isReply(year)) return year
    const u = c.me
    const months = monthsOf(year, c.today).flatMap((m) => {
      const f = figuresOf(c.db, u, m, c.today, c.now)
      return f ? [monthView(c.db, u, m, f, c.today)] : []
    })
    return ok({
      year, firstYear: yearOf(countedFrom(u)), countedFrom: countedFrom(u), balance: minutesBalance(c.db, u.id), opening: openingMinutes(c.db, u.id),
      yearResult: minutesInYear(c.db, u.id, year), closedThrough: closedThrough(c.db, u.id), months,
    })
  },
  team: (c) => {
    const year = yearParam(c)
    if (isReply(year)) return year
    const months = monthsOf(year, c.today)
    const people = c.db.users.filter((u) => u.employedFrom <= `${year}-12-31` && (!u.employedTo || u.employedTo >= `${year}-01-01`))
    const rows = people.map((u) => ({
      id: u.id, name: u.name, isMe: u.id === c.me.id, isActive: u.isActive, balance: minutesBalance(c.db, u.id), yearResult: minutesInYear(c.db, u.id, year),
      months: months.flatMap((m) => {
        const f = figuresOf(c.db, u, m, c.today, c.now)
        return f ? [{ month: m, state: stateOf(c.db, u.id, m, c.today), result: resultOf(f) }] : []
      }),
    })).sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name))
    return ok({ year, months, people: rows })
  },
  overview: (c) => {
    const raw = c.q.get('month')
    const month = raw === null ? defaultMonth(c.db, c.today) : parseMonth(raw)
    return month ? ok(overview(c.db, month, c.today, c.now)) : invalid('month', 'invalid')
  },
  close: (c) => {
    const month = parseMonth(c.p[0])
    if (!month) return invalid('month', 'invalid')
    const people: unknown = c.body.people
    if (!Array.isArray(people) || people.length === 0) return invalid('people', 'required')
    const refused = [...new Set(people as string[])].flatMap((id) => {
      const code = closeOne(c, id, month)
      return code ? [{ personId: id, code }] : []
    })
    return ok({ overview: overview(c.db, month, c.today, c.now), refused })
  },
  reopen: (c) => {
    const month = parseMonth(c.p[0])
    if (!month) return invalid('month', 'invalid')
    const reason = clean(c.body.reason)
    if (!reason) return invalid('reason', 'required')
    if (reason.length > 500) return invalid('reason', 'tooLong')
    const closing = closingOf(c.db, c.body.personId, month)
    if (!closing) return notFound
    if (closing.version !== c.body.version) return conflict('changedMeanwhile')
    if (c.db.closings.some((x) => x.userId === closing.userId && x.reopenedAt === null && x.month > month)) return conflict('laterClosed')
    const before = closingSnapshot(closing)
    Object.assign(closing, { reopenedAt: c.now, reopenedBy: c.me.id, reopenReason: reason, version: closing.version + 1 })
    closingLines(c.db, closing, -1, c.me.id, c.now, 'reopened')
    record(c.db, c.now, c.me.id, 'month', closing.id, 'reopened', before, null, closing.userId, reason)
    return ok(overview(c.db, month, c.today, c.now))
  },
}

// ---- Checks ----

const kindOrder: CheckKind[] = ['noTask', 'taskOff', 'running', 'longEntry', 'longDay', 'noTime', 'halfDayNoTime', 'workOnAbsence']

function checkList(db: Db, users: User[], meId: string, now: number) {
  const today = dayOf(now)
  const checks: CheckView[] = users.flatMap((u) => runChecks(db, u, now).map((f) => {
    const entry = f.entryId ? db.entries.find((e) => e.id === f.entryId) ?? null : null
    const ignore = db.ignored.find((i) => i.userId === u.id && i.key === keyOf(f))
    return {
      personId: u.id, personName: u.name, key: keyOf(f), kind: f.kind, severity: severityOf(f.kind), day: f.day, entryId: f.entryId,
      isBreak: entry?.kind === 'break', start: entry ? toLocal(entry.startedAt) : null, end: entry?.endedAt ? toLocal(entry.endedAt) : null,
      task: entry ? hitOf(db, entry.taskId) : null, minutes: f.minutes, absence: f.absence,
      ignored: !!ignore, ignoredBy: ignore ? nameOf(db, ignore.by) : null, ignoredAt: ignore ? iso(ignore.at) : null,
    }
  })).sort((a, b) => b.day.localeCompare(a.day) || a.severity.localeCompare(b.severity) || a.personName.localeCompare(b.personName)
    || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind))
  const people = users.map((u) => ({ id: u.id, name: u.name, isMe: u.id === meId, from: openDays(db, u, today)[0] }))
    .sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name))
  return { people, checks }
}

function ignore(c: Ctx, personId: string): Reply {
  const key = typeof c.body.key === 'string' ? c.body.key : ''
  if (!key.trim()) return invalid('key', 'required')
  if (key.length > 200) return invalid('key', 'tooLong')
  const existing = c.db.ignored.find((i) => i.userId === personId && i.key === key)
  if (c.body.ignore) {
    if (existing) return noContent
    const u = userOf(c.db, personId)
    if (!u || !runChecks(c.db, u, c.now).some((f) => keyOf(f) === key)) return notFound
    c.db.ignored.push({ userId: personId, key, by: c.me.id, at: c.now })
    record(c.db, c.now, c.me.id, 'check', key, 'ignored', null, null, personId)
  } else if (existing) {
    c.db.ignored = c.db.ignored.filter((i) => i !== existing)
    record(c.db, c.now, c.me.id, 'check', key, 'restored', { ignoredBy: existing.by, ignoredAt: iso(existing.at) }, null, personId)
  }
  return noContent
}

const checks: Record<string, Handler> = {
  mine: (c) => ok(checkList(c.db, [c.me], c.me.id, c.now)),
  team: (c) => {
    const person = c.q.get('person')
    const users = c.db.users.filter((u) => (person ? u.id === person : u.isActive))
    if (person && users.length === 0) return notFound
    return ok(checkList(c.db, users, c.me.id, c.now))
  },
  ignoreMine: (c) => ignore(c, c.me.id),
  ignoreAny: (c) => ignore(c, c.body.personId),
  badges: (c) => {
    const admin = c.me.role === 'admin'
    return ok({
      requests: admin ? c.db.absences.filter((a) => a.status === 'pending' || a.status === 'cancelRequested').length : 0,
      checks: openCheckCount(c.db, admin ? c.db.users.filter((u) => u.isActive) : [c.me], c.now),
    })
  },
}

// ---- Reports ----

interface Query { people: User[]; from: string; to: string; task: number | null; note: string | null }

function reportQuery(c: Ctx, admin: boolean): Query | Reply {
  const person = admin ? c.q.get('person') : null
  const people = admin ? c.db.users.filter((u) => !person || u.id === person) : [c.me]
  if (person && people.length === 0) return notFound
  const validDay = (text: string | null) => isDate(text) && yearOf(text) >= 2000 && yearOf(text) <= 2100
  let last = c.today
  const to = c.q.get('to')
  if (to !== null) {
    if (!validDay(to)) return invalid('to', 'invalid')
    last = to
  }
  let first: string
  const from = c.q.get('from')
  if (from !== null) {
    if (!validDay(from)) return invalid('from', 'invalid')
    first = from
  } else {
    const ids = new Set(people.map((u) => u.id))
    const earliest = c.db.entries.filter((e) => ids.has(e.userId) && e.kind === 'work').reduce((m, e) => Math.min(m, e.startedAt), Infinity)
    first = Number.isFinite(earliest) ? dayOf(earliest) : c.today
    if (first > last) first = last
  }
  if (last < first) return invalid('to', 'beforeFrom')
  const note = clean(c.q.get('note'))
  if (note && note.length > 100) return invalid('note', 'tooLong')
  return { people, from: first, to: last, task: optionalNumber(c.q.get('task')), note }
}

function reportRows(db: Db, q: Query, now: number): { entry: Entry; minutes: number }[] {
  const range = boundsOf(q.from, q.to)
  const ids = new Set(q.people.map((u) => u.id))
  let found = db.entries.filter((e) => ids.has(e.userId) && e.kind === 'work' && e.startedAt < range[1] && (e.endedAt === null || e.endedAt > range[0]))
  if (q.task !== null) {
    found = found.filter((e) => {
      const task = db.tasks.find((t) => t.id === e.taskId)
      return !!task && (task.id === q.task || taskInfo(db, task).ancestors.some((a) => a.id === q.task))
    })
  }
  if (q.note) {
    const wanted = normalize(q.note)
    found = found.filter((e) => e.note !== null && normalize(e.note).includes(wanted))
  }
  return found.map((entry) => ({ entry, minutes: workMinutes([entry], range, now) }))
}

/** The norm of the person's counted days in the period up to today, and the sick and paid leave in them. */
function reportTarget(db: Db, u: User, from: string, to: string, today: string): [number, number] {
  const start = countedFrom(u)
  const first = maxDate(from, start)
  const last = minDate(to, today, u.employedTo ?? to)
  if (last < first) return [0, 0]
  const absences = db.absences.filter((a) => a.userId === u.id && approved(a) && (a.kind === 'sick' || a.kind === 'paidLeave'))
  let goal = 0
  let rec = 0
  for (let month = firstOf(first); month <= last; month = addMonths(month, 1)) {
    const counted = countedDays(month, u)
    if (!counted) continue
    const a = maxDate(first, counted[0])
    const b = minDate(last, counted[1])
    if (b < a) continue
    goal += countWorkdays(a, b) >= countWorkdays(counted[0], counted[1])
      ? norm(month, counted[0], counted[1], rulesFor(db, month).monthlyMinutes)
      : target(db, a, b)
    for (let day = a; day <= b; day = addDays(day, 1)) rec += recognized(db, absences, day)
  }
  return [goal, rec]
}

const topOf = (path: string, name: string) => (path ? path.split(' › ')[0] : name)

function report(c: Ctx, admin: boolean): Reply {
  const q = reportQuery(c, admin)
  if (isReply(q)) return q
  const rows = reportRows(c.db, q, c.now)
  const byTask = new Map<number | null, { minutes: number; entries: number }>()
  const byPerson = new Map<string, { minutes: number; entries: number }>()
  for (const { entry, minutes } of rows) {
    const t = byTask.get(entry.taskId) ?? { minutes: 0, entries: 0 }
    byTask.set(entry.taskId, { minutes: t.minutes + minutes, entries: t.entries + 1 })
    const p = byPerson.get(entry.userId) ?? { minutes: 0, entries: 0 }
    byPerson.set(entry.userId, { minutes: p.minutes + minutes, entries: p.entries + 1 })
  }
  const taskRows = [...byTask].map(([id, sum]) => ({ task: hitOf(c.db, id), ...sum }))
    .sort((a, b) => Number(a.task === null) - Number(b.task === null)
      || (a.task && b.task ? topOf(a.task.path, a.task.name).localeCompare(topOf(b.task.path, b.task.name), undefined, { sensitivity: 'accent' }) : 0)
      || b.minutes - a.minutes)
  const people = [...byPerson].map(([id, sum]) => ({ id, name: nameOf(c.db, id)!, ...sum }))
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name))
  const days = [...minutesByDay(rows.map((r) => r.entry), q.from, q.to, c.now).values()].filter((m) => m > 0).length
  const [goal, rec] = q.people.length === 1 && q.task === null && q.note === null ? reportTarget(c.db, q.people[0], q.from, q.to, c.today) : [null, null]
  return ok({
    from: q.from, to: q.to, total: rows.reduce((s, r) => s + r.minutes, 0), entries: rows.length, days,
    target: goal, recognized: rec, people, tasks: taskRows,
  })
}

function reportEntries(c: Ctx, admin: boolean): Reply {
  const q = reportQuery(c, admin)
  if (isReply(q)) return q
  const rows = reportRows(c.db, q, c.now).sort((a, b) => b.entry.startedAt - a.entry.startedAt)
  const pages = Math.max(1, Math.ceil(rows.length / 20))
  const page = Math.min(Math.max(Number(c.q.get('page') ?? 1) || 1, 1), pages)
  const entries: ReportEntry[] = rows.slice((page - 1) * 20, page * 20).map(({ entry, minutes }) => ({
    id: entry.id, personId: entry.userId, personName: nameOf(c.db, entry.userId)!, start: toLocal(entry.startedAt),
    end: entry.endedAt === null ? null : toLocal(entry.endedAt), task: hitOf(c.db, entry.taskId), note: entry.note, minutes,
  }))
  return ok({ count: rows.length, page, pageSize: 20, entries })
}

// ---- People ----

const emailShape = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function details(b: Body): Reply | { email: string; name: string } {
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : ''
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!email) return invalid('email', 'required')
  if (email.length > 254 || !emailShape.test(email)) return invalid('email', 'invalid')
  if (!name) return invalid('name', 'required')
  if (name.length > 120) return invalid('name', 'tooLong')
  if (!isDate(b.employedFrom) || yearOf(b.employedFrom) < 1990 || yearOf(b.employedFrom) > 2100) return invalid('employedFrom', 'invalid')
  if (b.employedTo !== null && b.employedTo !== undefined && (!isDate(b.employedTo) || b.employedTo < b.employedFrom)) return invalid('employedTo', 'beforeFirst')
  const days = Number(b.vacationDaysPerYear)
  if (!(days >= 0 && days <= 60) || (days * 2) % 1 !== 0) return invalid('vacationDaysPerYear', 'invalid')
  if (b.language !== null && b.language !== undefined && !['bs', 'en'].includes(b.language)) return invalid('language', 'invalid')
  return { email, name }
}

function amounts(minutes: number, days: number, prefix: string): Reply | null {
  const field = (name: string) => (prefix ? prefix + name.charAt(0).toUpperCase() + name.slice(1) : name)
  if (!Number.isInteger(minutes) || Math.abs(minutes) > 1_000_000) return invalid(field('minutes'), 'invalid')
  if (Math.abs(days) > 1000 || (days * 2) % 1 !== 0) return invalid(field('days'), 'invalid')
  return null
}

function openingLines(db: Db, userId: string, day: string, minutes: number, days: number, admin: string, at: number, note: string | null) {
  if (minutes !== 0) addLine(db, { userId, account: 'minutes', kind: 'opening', date: day, amount: minutes, note, createdAt: at, createdBy: admin })
  if (days !== 0) addLine(db, { userId, account: 'days', kind: 'opening', date: day, amount: days, note, createdAt: at, createdBy: admin })
}

const personSnapshot = (u: User, openingMinutes: number | null = null, openingDays: number | null = null) => ({
  email: u.email, name: u.name, role: u.role, isActive: u.isActive, employedFrom: u.employedFrom, employedTo: u.employedTo,
  vacationDaysPerYear: u.vacationDaysPerYear, language: u.language, openingDate: u.openingDate, openingMinutes, openingDays,
})

/** Yearly days already given for a year that no longer gets them are taken back, and given again when it does. */
function alignYearlyDays(db: Db, u: User, actor: string, at: number) {
  const [first, last] = yearsOf(u)
  const lines = db.lines.filter((l) => l.userId === u.id && l.account === 'days' && (l.kind === 'yearly' || (l.kind === 'correction' && l.note === 'yearlyDays')))
  for (const yearly of lines.filter((l) => l.kind === 'yearly')) {
    const standing = lines.filter((l) => l.date === yearly.date).reduce((s, l) => s + l.amount, 0)
    const wanted = yearOf(yearly.date) >= first && yearOf(yearly.date) <= last ? yearly.amount : 0
    if (standing !== wanted) {
      addLine(db, { userId: u.id, account: 'days', kind: 'correction', date: yearly.date, amount: wanted - standing, note: 'yearlyDays', createdAt: at, createdBy: actor })
    }
  }
}

function personView(c: Ctx, u: User) {
  const left = daysLeft(c.db, u, yearOf(c.today), c.now)
  const lines = c.db.lines.filter((l) => l.userId === u.id).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
  const sum = (account: string, kind?: string) => lines.filter((l) => l.account === account && (!kind || l.kind === kind)).reduce((s, l) => s + l.amount, 0)
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, language: u.language, employedFrom: u.employedFrom,
    employedTo: u.employedTo, vacationDaysPerYear: u.vacationDaysPerYear, openingDate: u.openingDate,
    openingMinutes: sum('minutes', 'opening'), openingDays: sum('days', 'opening'), countedFrom: countedFrom(u),
    hours: sum('minutes'), daysLeft: left, closedThrough: closedThrough(c.db, u.id), hasSignedIn: u.hasSignedIn, isMe: u.id === c.me.id,
    version: u.version,
    lines: lines.map((l) => ({
      id: l.id, account: l.account, kind: l.kind, date: l.date, amount: l.amount, note: l.note, createdAt: iso(l.createdAt), createdBy: nameOf(c.db, l.createdBy),
    })),
  }
}

function employmentProblem(c: Ctx, u: User, from: string, to: string | null): Reply | null {
  const start = boundsOf(from)[0]
  const mine = entriesOf(c.db, u.id)
  const counting = c.db.absences.filter((a) => a.userId === u.id && active(a))
  if (mine.some((e) => e.startedAt < start) || counting.some((a) => a.firstDay < from)) return invalid('employedFrom', 'hasTimeBefore')
  if (to) {
    const end = boundsOf(to)[1]
    if (mine.some((e) => e.startedAt >= end || (e.endedAt ?? (c.now > end ? Infinity : 0)) > end) || counting.some((a) => a.lastDay > to)) {
      return invalid('employedTo', 'hasTimeAfter')
    }
  }
  const closed = closedThrough(c.db, u.id)
  if (closed) {
    const counted = u.openingDate && u.openingDate > from ? u.openingDate : from
    if (counted !== countedFrom(u)) return invalid('employedFrom', 'monthClosed')
    if (to && to < closed) return invalid('employedTo', 'monthClosed')
  }
  return null
}

const people: Record<string, Handler> = {
  users: (c) => ok([...c.db.users].sort((a, b) => a.name.localeCompare(b.name)).map((u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, employedFrom: u.employedFrom, employedTo: u.employedTo,
  }))),
  list: (c) => ok(c.db.users.map((u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, employedFrom: u.employedFrom, employedTo: u.employedTo,
    hours: minutesBalance(c.db, u.id), daysLeft: daysLeft(c.db, u, yearOf(c.today), c.now), isMe: u.id === c.me.id,
  })).sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name))),
  get: (c) => {
    const u = userOf(c.db, c.p[0])
    return u ? ok(personView(c, u)) : notFound
  },
  add: (c) => {
    const d = details(c.body)
    if (isReply(d)) return d
    const [minutes, days] = [Number(c.body.openingMinutes ?? 0), Number(c.body.openingDays ?? 0)]
    const opening: string | null = isDate(c.body.openingDate) ? c.body.openingDate : null
    if (!opening && (minutes !== 0 || days !== 0)) return invalid('openingDate', 'required')
    const wrong = amounts(minutes, days, 'opening')
    if (wrong) return wrong
    if (opening && c.body.employedTo && opening > c.body.employedTo) return invalid('openingDate', 'afterEmployment')
    if (c.db.users.some((u) => u.email === d.email)) return invalid('email', 'taken')
    const u: User = {
      id: crypto.randomUUID(), email: d.email, name: d.name, role: c.body.role === 'admin' ? 'admin' : 'employee', isActive: true,
      employedFrom: c.body.employedFrom, employedTo: c.body.employedTo ?? null, language: c.body.language ?? 'bs',
      vacationDaysPerYear: Number(c.body.vacationDaysPerYear), openingDate: opening, hasSignedIn: false, version: 1,
    }
    c.db.users.push(u)
    if (opening) openingLines(c.db, u.id, opening, minutes, days, c.me.id, c.now, null)
    record(c.db, c.now, c.me.id, 'person', u.id, 'added', null, personSnapshot(u, minutes, days), u.id)
    return ok(personView(c, u))
  },
  change: (c) => {
    const u = userOf(c.db, c.p[0])
    if (!u) return notFound
    if (u.version !== c.body.version) return conflict('changedMeanwhile')
    const d = details(c.body)
    if (isReply(d)) return d
    if (u.id === c.me.id && c.body.role !== 'admin') return invalid('role', 'self')
    if (u.id === c.me.id && !c.body.isActive) return invalid('isActive', 'self')
    const to: string | null = c.body.employedTo ?? null
    if (u.openingDate && to && u.openingDate > to) return invalid('employedTo', 'beforeOpening')
    const outside = employmentProblem(c, u, c.body.employedFrom, to)
    if (outside) return outside
    if (c.db.users.some((x) => x.id !== u.id && x.email === d.email)) return invalid('email', 'taken')
    const before = personSnapshot(u)
    Object.assign(u, {
      email: d.email, name: d.name, role: c.body.role, isActive: !!c.body.isActive, employedFrom: c.body.employedFrom, employedTo: to,
      vacationDaysPerYear: Number(c.body.vacationDaysPerYear), language: c.body.language ?? u.language, version: u.version + 1,
    })
    alignYearlyDays(c.db, u, c.me.id, c.now)
    record(c.db, c.now, c.me.id, 'person', u.id, 'changed', before, personSnapshot(u), u.id)
    return ok(personView(c, u))
  },
  opening: (c) => {
    const u = userOf(c.db, c.p[0])
    if (!u) return notFound
    if (u.version !== c.body.version) return conflict('changedMeanwhile')
    const reason = clean(c.body.reason)
    if (reason && reason.length > 500) return invalid('reason', 'tooLong')
    const date: string | null = isDate(c.body.date) ? c.body.date : null
    const [minutes, days] = [Number(c.body.minutes ?? 0), Number(c.body.days ?? 0)]
    if (!date && (minutes !== 0 || days !== 0)) return invalid('date', 'required')
    const wrong = amounts(minutes, days, '')
    if (wrong) return wrong
    if (date && u.employedTo && date > u.employedTo) return invalid('date', 'afterEmployment')
    const lines = c.db.lines.filter((l) => l.userId === u.id && l.kind === 'opening')
    const oldMinutes = lines.filter((l) => l.account === 'minutes').reduce((s, l) => s + l.amount, 0)
    const oldDays = lines.filter((l) => l.account === 'days').reduce((s, l) => s + l.amount, 0)
    const before = { date: u.openingDate, minutes: oldMinutes, days: oldDays }
    if (date !== u.openingDate) {
      if (closedThrough(c.db, u.id)) return invalid('date', 'monthClosed')
      const start = date && date > u.employedFrom ? date : u.employedFrom
      if (c.db.absences.some((a) => a.userId === u.id && a.kind === 'vacation' && a.firstDay < start && approved(a))) return invalid('date', 'vacationBefore')
      if (u.openingDate) openingLines(c.db, u.id, u.openingDate, -oldMinutes, -oldDays, c.me.id, c.now, reason)
      if (date) openingLines(c.db, u.id, date, minutes, days, c.me.id, c.now, reason)
      u.openingDate = date
    } else if (date) {
      openingLines(c.db, u.id, date, minutes - oldMinutes, days - oldDays, c.me.id, c.now, reason)
    }
    u.version++
    alignYearlyDays(c.db, u, c.me.id, c.now)
    record(c.db, c.now, c.me.id, 'person', u.id, 'opening', before, { date, minutes, days }, u.id, reason)
    return ok(personView(c, u))
  },
  correct: (c) => {
    const u = userOf(c.db, c.p[0])
    if (!u) return notFound
    const reason = clean(c.body.reason)
    if (!reason) return invalid('reason', 'required')
    if (reason.length > 500) return invalid('reason', 'tooLong')
    const amount = Number(c.body.amount)
    if (!amount) return invalid('amount', 'required')
    const fits = c.body.account === 'minutes' ? Number.isInteger(amount) && Math.abs(amount) <= 1_000_000 : (amount * 2) % 1 === 0 && Math.abs(amount) <= 1000
    if (!fits) return invalid('amount', 'invalid')
    if (!isDate(c.body.date)) return invalid('date', 'invalid')
    if (c.body.date > c.today) return invalid('date', 'future')
    if (c.body.date < countedFrom(u)) return invalid('date', 'beforeStart')
    const closed = closedThrough(c.db, u.id)
    if (closed && c.body.date <= closed) return invalid('date', 'inClosedMonth')
    const account = c.body.account === 'minutes' ? 'minutes' : 'days'
    addLine(c.db, { userId: u.id, account, kind: 'correction', date: c.body.date, amount, note: reason, createdAt: c.now, createdBy: c.me.id })
    record(c.db, c.now, c.me.id, 'person', u.id, 'correction', null, { account, date: c.body.date, amount }, u.id, reason)
    return ok(personView(c, u))
  },
}

// ---- Settings and history ----

const rulesView = (db: Db, r: Db['rules'][number]): RulesView => ({
  validFrom: r.validFrom, dailyMinutes: r.dailyMinutes, monthlyMinutes: r.monthlyMinutes, vacationDays: r.vacationDays,
  setBy: nameOf(db, r.createdBy), createdAt: iso(r.createdAt),
})

function firstOpen(db: Db): string {
  const months = db.closings.filter((c) => c.reopenedAt === null).map((c) => c.month).sort()
  return months.length ? addMonths(months[months.length - 1], 1) : beginning
}

const settingsView = (c: Ctx) => ({
  versions: [...c.db.rules].sort((a, b) => b.validFrom.localeCompare(a.validFrom)).map((r) => rulesView(c.db, r)), today: c.today, firstOpen: firstOpen(c.db),
})

const ruleSnapshot = (r: Db['rules'][number]) => ({ validFrom: r.validFrom, dailyMinutes: r.dailyMinutes, monthlyMinutes: r.monthlyMinutes, vacationDays: r.vacationDays })

const settings: Record<string, Handler> = {
  current: (c) => {
    const next = [...c.db.rules].sort((a, b) => a.validFrom.localeCompare(b.validFrom)).find((r) => r.validFrom > c.today)
    return ok({ now: rulesView(c.db, rulesFor(c.db, c.today)), next: next ? rulesView(c.db, next) : null })
  },
  list: (c) => ok(settingsView(c)),
  set: (c) => {
    const b = c.body
    if (!isDate(b.validFrom) || b.validFrom.slice(8) !== '01') return invalid('validFrom', 'firstOfMonth')
    if (b.validFrom < firstOpen(c.db)) return invalid('validFrom', 'monthClosed')
    if (!(Number.isInteger(b.dailyMinutes) && b.dailyMinutes >= 1 && b.dailyMinutes <= 1440)) return invalid('dailyMinutes', 'invalid')
    if (!(Number.isInteger(b.monthlyMinutes) && b.monthlyMinutes >= 1 && b.monthlyMinutes <= 31 * 1440)) return invalid('monthlyMinutes', 'invalid')
    if (!(b.vacationDays >= 0 && b.vacationDays <= 60) || (b.vacationDays * 2) % 1 !== 0) return invalid('vacationDays', 'invalid')
    const existing = c.db.rules.find((r) => r.validFrom === b.validFrom)
    const before = existing ? ruleSnapshot(existing) : null
    const rules = existing ?? { validFrom: b.validFrom, dailyMinutes: 0, monthlyMinutes: 0, vacationDays: 0, createdAt: c.now, createdBy: c.me.id }
    Object.assign(rules, { dailyMinutes: b.dailyMinutes, monthlyMinutes: b.monthlyMinutes, vacationDays: b.vacationDays, createdAt: c.now, createdBy: c.me.id })
    if (!existing) c.db.rules.push(rules)
    record(c.db, c.now, c.me.id, 'settings', b.validFrom, existing ? 'changed' : 'added', before, ruleSnapshot(rules))
    return ok(settingsView(c))
  },
  remove: (c) => {
    const rules = c.db.rules.find((r) => r.validFrom === c.p[0])
    if (!rules) return notFound
    if (!c.db.rules.some((r) => r.validFrom < rules.validFrom)) return invalid('validFrom', 'first')
    if (rules.validFrom < firstOpen(c.db)) return invalid('validFrom', 'monthClosed')
    c.db.rules = c.db.rules.filter((r) => r !== rules)
    record(c.db, c.now, c.me.id, 'settings', rules.validFrom, 'removed', ruleSnapshot(rules), null)
    return ok(settingsView(c))
  },
  history: (c) => {
    const person = c.q.get('person')
    const entity = c.q.get('entity')
    if (entity && !['time', 'absence', 'month', 'person', 'settings', 'task', 'check'].includes(entity)) return invalid('entity', 'invalid')
    const rows = c.db.audit.filter((r) => (!person || r.personId === person) && (!entity || r.entity === entity)).sort((a, b) => b.id - a.id)
    const pages = Math.max(1, Math.ceil(rows.length / 25))
    const page = Math.min(Math.max(Number(c.q.get('page') ?? 1) || 1, 1), pages)
    const shown = rows.slice((page - 1) * 25, page * 25)
    const taskNames: Record<string, string> = {}
    for (const row of shown) {
      for (const snapshot of [row.old, row.new]) {
        if (!snapshot || typeof snapshot !== 'object') continue
        for (const field of ['taskId', 'parentId']) {
          const id = (snapshot as Record<string, unknown>)[field]
          const task = typeof id === 'number' ? c.db.tasks.find((t) => t.id === id) : undefined
          if (task) {
            const path = taskInfo(c.db, task).numberPath
            taskNames[task.id] = path ? `${task.name} · ${path}` : task.name
          }
        }
      }
    }
    return ok({
      total: rows.length, page, pageSize: 25, tasks: taskNames,
      rows: shown.map((r) => ({
        id: r.id, at: iso(r.at), actor: nameOf(c.db, r.actorId) ?? '?', personId: r.personId, person: nameOf(c.db, r.personId),
        entity: r.entity, entityId: r.entityId, action: r.action, old: r.old ?? null, new: r.new ?? null, reason: r.reason,
      })),
    })
  },
}

// ---- Routing ----

type Route = [method: string, pattern: RegExp, handler: Handler, admin?: boolean]

const id = '([0-9a-f-]{36})'
const routes: Route[] = [
  ['GET', /^\/auth\/me$/, (c) => ok(me(c.me))],
  ['PUT', /^\/auth\/me\/language$/, (c) => {
    if (!['bs', 'en'].includes(c.body.language)) return invalid('language', 'unsupported')
    c.me.language = c.body.language
    return ok(me(c.me))
  }],
  ['GET', /^\/rules$/, settings.current],
  ['GET', /^\/badges$/, checks.badges],
  ['GET', /^\/tasks\/search$/, tasks.search],
  ['GET', /^\/tasks\/level$/, tasks.level],
  ['POST', /^\/tasks\/orders$/, tasks.addOrder],
  ['GET', /^\/time\/state$/, time.state],
  ['GET', /^\/time\/entries$/, time.entries],
  ['GET', /^\/time\/recent-tasks$/, time.recent],
  ['POST', /^\/time\/start$/, time.start],
  ['POST', /^\/time\/stop$/, time.stop],
  ['POST', /^\/time\/switch$/, time.switch],
  ['POST', /^\/time\/break$/, time.break],
  ['POST', /^\/time\/resume$/, time.resume],
  ['POST', /^\/time\/end-break$/, time.endBreak],
  ['PATCH', /^\/time\/running$/, time.running],
  ['POST', /^\/time\/entries$/, time.add],
  ['PUT', new RegExp(`^/time/entries/${id}$`), time.change],
  ['DELETE', new RegExp(`^/time/entries/${id}$`), time.delete],
  ['GET', /^\/absences\/mine$/, absences.mine],
  ['GET', /^\/absences\/team$/, absences.team],
  ['POST', /^\/absences$/, absences.request],
  ['POST', new RegExp(`^/absences/${id}/cancel$`), absences.cancel],
  ['GET', /^\/extra$/, settlement.mine],
  ['GET', /^\/checks$/, checks.mine],
  ['POST', /^\/checks\/ignore$/, checks.ignoreMine],
  ['GET', /^\/reports$/, (c) => report(c, false)],
  ['GET', /^\/reports\/entries$/, (c) => reportEntries(c, false)],

  ['GET', /^\/admin\/users$/, people.users, true],
  ['GET', /^\/admin\/tasks$/, adminTasks.level, true],
  ['GET', /^\/admin\/tasks\/review$/, adminTasks.review, true],
  ['GET', /^\/admin\/tasks\/(\d+)$/, adminTasks.get, true],
  ['POST', /^\/admin\/tasks$/, adminTasks.add, true],
  ['PUT', /^\/admin\/tasks\/(\d+)$/, adminTasks.change, true],
  ['POST', /^\/admin\/tasks\/import$/, adminTasks.import, true],
  ['GET', /^\/admin\/absences$/, adminAbsences.list, true],
  ['POST', /^\/admin\/absences$/, adminAbsences.enter, true],
  ['POST', new RegExp(`^/admin/absences/${id}/approve$`), adminAbsences.approve, true],
  ['POST', new RegExp(`^/admin/absences/${id}/reject$`), adminAbsences.reject, true],
  ['POST', new RegExp(`^/admin/absences/${id}/cancel$`), adminAbsences.cancel, true],
  ['POST', new RegExp(`^/admin/absences/${id}/keep$`), adminAbsences.keep, true],
  ['GET', /^\/admin\/extra$/, settlement.team, true],
  ['GET', /^\/admin\/months$/, settlement.overview, true],
  ['POST', /^\/admin\/months\/([0-9-]+)\/close$/, settlement.close, true],
  ['POST', /^\/admin\/months\/([0-9-]+)\/reopen$/, settlement.reopen, true],
  ['GET', /^\/admin\/checks$/, checks.team, true],
  ['POST', /^\/admin\/checks\/ignore$/, checks.ignoreAny, true],
  ['GET', /^\/admin\/reports$/, (c) => report(c, true), true],
  ['GET', /^\/admin\/reports\/entries$/, (c) => reportEntries(c, true), true],
  ['GET', /^\/admin\/people$/, people.list, true],
  ['GET', new RegExp(`^/admin/people/${id}$`), people.get, true],
  ['POST', /^\/admin\/people$/, people.add, true],
  ['PUT', new RegExp(`^/admin/people/${id}$`), people.change, true],
  ['PUT', new RegExp(`^/admin/people/${id}/opening$`), people.opening, true],
  ['POST', new RegExp(`^/admin/people/${id}/corrections$`), people.correct, true],
  ['GET', /^\/admin\/history$/, settings.history, true],
  ['GET', /^\/admin\/settings$/, settings.list, true],
  ['PUT', /^\/admin\/settings$/, settings.set, true],
  ['DELETE', /^\/admin\/settings\/(\d{4}-\d{2}-\d{2})$/, settings.remove, true],
  ['GET', new RegExp(`^/admin/time/${id}/state$`), adminTime.state, true],
  ['GET', new RegExp(`^/admin/time/${id}/entries$`), adminTime.entries, true],
  ['POST', new RegExp(`^/admin/time/${id}/entries$`), adminTime.add, true],
  ['PUT', new RegExp(`^/admin/time/${id}/entries/${id}$`), adminTime.change, true],
  ['DELETE', new RegExp(`^/admin/time/${id}/entries/${id}$`), adminTime.delete, true],
  ['POST', new RegExp(`^/admin/time/${id}/stop$`), adminTime.stop, true],
]

export interface Session { db: Db; userId: string | null }

/** Answers one request. The path is without /api, like /time/state. */
export function handle(session: Session, method: string, path: string, query: URLSearchParams, body: Body, now: number): Reply {
  const db = session.db
  if (method === 'GET' && path === '/auth/methods') return ok({ microsoft: false, dev: true })
  if (method === 'GET' && path === '/auth/dev-users') {
    return ok(db.users.filter((u) => u.isActive).sort((a, b) => a.name.localeCompare(b.name)).map((u) => ({ email: u.email, name: u.name, role: u.role })))
  }
  if (method === 'POST' && path === '/auth/dev-login') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const user = db.users.find((u) => u.email === email && u.isActive)
    if (!user) return notFound
    session.userId = user.id
    return ok(me(user))
  }
  const user = db.users.find((u) => u.id === session.userId && u.isActive)
  if (!user) return { status: 401 }
  if (method === 'POST' && path === '/auth/logout') {
    session.userId = null
    return noContent
  }
  for (const [m, pattern, handler, admin] of routes) {
    if (m !== method) continue
    const match = pattern.exec(path)
    if (!match) continue
    if (admin && user.role !== 'admin') return { status: 403 }
    return handler({ db, me: user, now, today: dayOf(now), q: query, body, p: match.slice(1) })
  }
  return notFound
}

