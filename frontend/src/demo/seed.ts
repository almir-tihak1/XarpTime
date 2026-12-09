/**
 * Invented sample data for the demo: five people, a few made-up clients and orders, and about three months of time
 * and absences up to today. The month before last is closed, last month waits to be closed, this month runs.
 * No name, client or order here is real.
 */
import { addDays, addMonths, dayOf, firstOf, isWorkday, lastOf, toInstant, toMinute } from './calendar'
import {
  type Absence, type Closing, type Db, type Task, type User,
  absenceDays, addLine, approve, calculate, closingLines, countedDays, record, resultOf,
} from './model'

/** The same "random" numbers every time, so the sample looks the same for everyone on the same day. */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const id = () => crypto.randomUUID()

export const adminEmail = 'admin@example.com'

export function seed(now: number): Db {
  const today = dayOf(now)
  const thisMonth = firstOf(today)
  const lastMonth = addMonths(thisMonth, -1)
  const closedMonth = addMonths(thisMonth, -2)
  const longAgo = toInstant('2025-01-01T09:00:00')

  const db: Db = {
    seededOn: today, users: [], tasks: [], entries: [], absences: [], lines: [], closings: [], ignored: [], audit: [],
    rules: [{ validFrom: '2000-01-01', dailyMinutes: 450, monthlyMinutes: 9000, vacationDays: 25, createdAt: longAgo, createdBy: null }],
    nextLine: 1, nextTask: 1000, nextAudit: 1,
  }

  // ---- People. Everyone starts using the app on the first day of the month before last. ----
  const person = (name: string, email: string, role: User['role'], employedFrom: string, minutes: number, days: number): User => {
    const user: User = {
      id: id(), email, name, role, isActive: true, employedFrom, employedTo: null, language: 'bs', vacationDaysPerYear: 25,
      openingDate: closedMonth, hasSignedIn: true, version: 1,
    }
    db.users.push(user)
    if (minutes) addLine(db, { userId: user.id, account: 'minutes', kind: 'opening', date: closedMonth, amount: minutes, note: null, createdAt: longAgo, createdBy: null })
    if (days) addLine(db, { userId: user.id, account: 'days', kind: 'opening', date: closedMonth, amount: days, note: null, createdAt: longAgo, createdBy: null })
    return user
  }
  const admin = person('Demo Admin', adminEmail, 'admin', '2019-04-01', 600, 8)
  const emina = person('Emina Kovač', 'emina.kovac@example.com', 'employee', '2022-09-01', 135, 12.5)
  const tarik = person('Tarik Mehić', 'tarik.mehic@example.com', 'employee', '2023-02-15', -90, 6)
  const selma = person('Selma Begić', 'selma.begic@example.com', 'employee', '2024-05-01', 0, 15)
  const haris = person('Haris Delić', 'haris.delic@example.com', 'employee', '2025-01-13', 45, 4.5)
  for (const u of db.users) record(db, longAgo, admin.id, 'person', u.id, 'added', null, { email: u.email, name: u.name, role: u.role }, u.id)

  // ---- Tasks: client › order › activity. ----
  const task = (taskId: number, parentId: number | null, number: string | null, name: string, extra: Partial<Task> = {}): Task => {
    const t: Task = {
      id: taskId, parentId, name, number, isBookable: parentId !== null, isActive: true, isOrderList: false, needsReview: false,
      fromTimr: true, createdBy: null, createdAt: longAgo, version: 1, ...extra,
    }
    db.tasks.push(t)
    return t
  }
  task(1, null, '100', 'Interno')
  const meetings = task(11, 1, '10', 'Sastanci')
  const learning = task(12, 1, '20', 'Edukacija')
  const office = task(13, 1, '30', 'Administracija')
  task(14, 1, '40', 'Interni alati')
  task(2, null, '300', 'Blue River GmbH')
  task(21, 2, '12345', 'Online shop', { isBookable: false })
  const shopDev = task(211, 21, '111', 'Razvoj')
  const shopTest = task(212, 21, '112', 'Testiranje')
  const shopCalls = task(213, 21, '113', 'Sastanci s klijentom')
  task(22, 2, '12346', 'Mobilna aplikacija', { isBookable: false })
  const appDev = task(221, 22, '111', 'Razvoj')
  const appDesign = task(222, 22, '114', 'Dizajn')
  task(3, null, '500', 'Nordwind Logistik AG', { isOrderList: true })
  task(31, 3, '24650', 'Stari portal', { isActive: false })
  const warehouse = task(32, 3, '24871', 'Skladišni sistem – izmjene')
  const erp = task(33, 3, '25012', 'Integracija ERP-a')
  const servers = task(34, 3, '25033', 'Migracija servera')
  const hotfix = task(35, 3, '25040', 'Hitna podrška – plaćanja')
  task(36, 3, '25051', '25051', { needsReview: true, fromTimr: false, createdBy: emina.id, createdAt: now - 2 * 86_400_000 })
  task(4, null, '700', 'Alpenblick Hotels')
  const hotelSite = task(41, 4, '12001', 'Web stranica')
  const hotelCare = task(42, 4, '12002', 'Održavanje')

  // ---- Absences. ----
  const workdaysOf = (month: string) => {
    const days: string[] = []
    for (let d = month; d <= lastOf(month); d = addDays(d, 1)) if (isWorkday(d)) days.push(d)
    return days
  }
  const inLast = workdaysOf(lastMonth)
  const inClosed = workdaysOf(closedMonth)
  const nextMonday = (() => {
    let d = addDays(today, 7)
    while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1)
    return d
  })()
  const absence = (u: User, kind: Absence['kind'], firstDay: string, lastDay: string, note: string | null, requestedAt: number, halfDay = false) => {
    const a: Absence = {
      id: id(), userId: u.id, kind, firstDay, lastDay, halfDay, note, status: 'pending', requestedAt,
      decidedBy: null, decidedAt: null, decisionNote: null, version: 1,
    }
    db.absences.push(a)
    record(db, requestedAt, u.id, 'absence', a.id, 'requested', null, snapshotOf(a), u.id)
    return a
  }
  const decide = (a: Absence, at: number) => {
    approve(db, a, admin.id, at)
    record(db, at, admin.id, 'absence', a.id, 'approved', null, snapshotOf(a), a.userId)
  }
  const before = (day: string, days: number) => toInstant(`${addDays(day, -days)}T10:15:00`)

  decide(absence(selma, 'vacation', inClosed[8], inClosed[10], 'Porodično putovanje', before(inClosed[8], 20)), before(inClosed[8], 19))
  const rejected = absence(haris, 'vacation', inClosed[14], inClosed[15], null, before(inClosed[14], 10))
  rejected.status = 'rejected'
  rejected.decidedBy = admin.id
  rejected.decidedAt = before(inClosed[14], 9)
  rejected.decisionNote = 'Preklapa se s rokom za Nordwind'
  record(db, rejected.decidedAt, admin.id, 'absence', rejected.id, 'rejected', null, snapshotOf(rejected), haris.id, rejected.decisionNote)
  decide(absence(emina, 'vacation', inLast[6], inLast[7], null, before(inLast[6], 14)), before(inLast[6], 13))
  decide(absence(tarik, 'sick', inLast[11], inLast[11], 'Prehlada', toInstant(`${inLast[11]}T07:40:00`)), toInstant(`${inLast[11]}T08:30:00`))
  const own = absence(admin, 'vacation', inLast[15], inLast[15], null, before(inLast[15], 7))
  approve(db, own, admin.id, own.requestedAt)
  db.audit[db.audit.length - 1].action = 'approvedOwn'
  db.audit[db.audit.length - 1].new = snapshotOf(own)
  absence(haris, 'paidLeave', inLast[17], inLast[17], 'Selidba', before(inLast[17], 3))
  absence(emina, 'vacation', nextMonday, addDays(nextMonday, 4), 'Porodično putovanje', now - 86_400_000)
  absence(tarik, 'vacation', addDays(nextMonday, 9), addDays(nextMonday, 9), 'Pola dana, prijepodne', now - 5 * 3_600_000, true)
  decide(absence(selma, 'vacation', addDays(nextMonday, 14), addDays(nextMonday, 18), null, now - 6 * 86_400_000), now - 5 * 86_400_000)

  // ---- Time, from the month before last to now. ----
  const notes = ['Code review', 'Sprint planiranje', 'Ispravka greške u korpi', 'Deploy na test', 'Dokumentacija API-ja', 'Analiza zahtjeva', null, null, null]
  const plans: Record<string, Task[]> = {
    [admin.id]: [meetings, office, shopCalls, erp, learning],
    [emina.id]: [shopDev, shopTest, appDev, shopCalls, meetings],
    [tarik.id]: [warehouse, erp, servers, hotfix, meetings],
    [selma.id]: [appDesign, hotelSite, appDev, learning, meetings],
    [haris.id]: [hotelCare, hotelSite, servers, office, meetings],
  }
  const rand = random(Number(today.replaceAll('-', '')))
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)]
  const add = (u: User, kind: 'work' | 'break', taskId: number | null, note: string | null, from: number, to: number | null) => {
    if (to !== null && to <= from) return
    db.entries.push({ id: id(), userId: u.id, kind, taskId, note, startedAt: from, endedAt: to, version: 1 })
  }
  const at = (day: string, minutes: number) => toInstant(`${day}T00:00:00`) + minutes * 60_000

  let lastWorkday = addDays(today, -1)
  while (!isWorkday(lastWorkday)) lastWorkday = addDays(lastWorkday, -1)
  const skip = new Set([`${haris.id}:${inLast[3]}`, `${tarik.id}:${lastWorkday}`])
  for (const u of db.users) {
    for (let day = closedMonth; day < today; day = addDays(day, 1)) {
      if (!isWorkday(day) || skip.has(`${u.id}:${day}`)) continue
      const away = db.absences.find((a) => a.userId === u.id && (a.status === 'approved' || a.status === 'pending')
        && a.firstDay <= day && a.lastDay >= day && !a.halfDay)
      if (away) continue
      const tasks = plans[u.id]
      const start = 7 * 60 + 30 + Math.floor(rand() * 4) * 15
      const first = 180 + Math.floor(rand() * 5) * 15
      const extra = u.id === selma.id && day === addDays(today, -2) && isWorkday(day) ? 200 : Math.floor(rand() * 7 - 2) * 10
      const total = 450 + extra
      add(u, 'work', pick(tasks).id, pick(notes), at(day, start), at(day, start + first))
      add(u, 'break', null, null, at(day, start + first), at(day, start + first + 30))
      const second = total - first
      const split = rand() < 0.4 ? Math.floor(second / 2) : second
      add(u, 'work', pick(tasks).id, pick(notes), at(day, start + first + 30), at(day, start + first + 30 + split))
      if (split < second) add(u, 'work', pick(tasks).id, pick(notes), at(day, start + first + 30 + split), at(day, start + first + 30 + second))
    }
  }

  // Today so far: Emina's timer runs, Tarik and the admin have the morning recorded.
  const nowMinutes = Math.floor((toMinute(now) - toInstant(`${today}T00:00:00`)) / 60_000)
  if (isWorkday(today) && nowMinutes > 17 * 60) {
    add(emina, 'work', shopDev.id, 'Filteri u pretrazi', at(today, 8 * 60 + 5), at(today, 12 * 60))
    add(emina, 'break', null, null, at(today, 12 * 60), at(today, 12 * 60 + 30))
    add(emina, 'work', shopTest.id, null, at(today, 12 * 60 + 30), at(today, 16 * 60 + 5))
    add(tarik, 'work', hotfix.id, 'Provjera povrata novca', at(today, 8 * 60 + 30), at(today, 16 * 60))
    add(admin, 'work', office.id, 'Planiranje sedmice', at(today, 8 * 60), at(today, 9 * 60 + 30))
  } else if (isWorkday(today) && nowMinutes > 8 * 60 + 30) {
    const switchAt = Math.max(8 * 60 + 5, nowMinutes - 95)
    add(emina, 'work', shopDev.id, 'Filteri u pretrazi', at(today, 8 * 60 + 5), at(today, switchAt))
    add(emina, 'work', shopTest.id, null, at(today, switchAt), null)
    add(tarik, 'work', hotfix.id, 'Provjera povrata novca', at(today, 8 * 60 + 30), at(today, Math.max(8 * 60 + 30, nowMinutes - 40)))
    add(admin, 'work', office.id, 'Planiranje sedmice', at(today, 8 * 60), at(today, Math.max(8 * 60, Math.min(nowMinutes - 20, 9 * 60 + 30))))
  }

  // ---- The month before last is closed for everyone. ----
  const closedAt = toInstant(`${addDays(lastMonth, 2)}T09:40:00`)
  for (const u of db.users) {
    const days = countedDays(closedMonth, u)!
    const f = calculate(db, u, closedMonth, days[0], days[1], lastOf(closedMonth), now)
    const closing: Closing = {
      ...f, id: id(), userId: u.id, result: resultOf(f), closedAt, closedBy: admin.id,
      reopenedAt: null, reopenedBy: null, reopenReason: null, version: 1,
    }
    db.closings.push(closing)
    closingLines(db, closing, +1, admin.id, closedAt)
    record(db, closedAt, admin.id, 'month', closing.id, 'closed', null, closingSnapshot(closing), u.id)
  }

  db.audit.sort((a, b) => a.at - b.at)
  db.audit.forEach((row, index) => { row.id = index + 1 })
  db.nextAudit = db.audit.length + 1
  return db
}

export function snapshotOf(a: Absence) {
  return {
    kind: a.kind, firstDay: a.firstDay, lastDay: a.lastDay, halfDay: a.halfDay, days: absenceDays(a),
    note: a.note, status: a.status, decisionNote: a.decisionNote,
  }
}

export function closingSnapshot(c: Closing) {
  return {
    month: c.month, countedFrom: c.from, countedTo: c.to, workdays: c.workdays, normMinutes: c.norm, workedMinutes: c.worked,
    recognizedMinutes: c.recognized, resultMinutes: c.result, vacationDays: c.vacation, sickDays: c.sick, paidLeaveDays: c.paidLeave,
    unpaidDays: c.unpaid, unrecordedDays: c.unrecorded, unrecordedDates: c.unrecordedDates,
  }
}
