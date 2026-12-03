import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { statusPill } from '../../absences/absences'
import { api, type EntryView, type TaskHit } from '../../api/client'
import { useToast } from '../../shell/useToast'
import { taskColor, taskTitle } from '../../tasks/taskView'
import {
  addDays, at, companyClock, dateOf, endAt, hm, isoWeek, isWeekend, longDay, minutesBetween, parseTime, shortDate,
  shortWeekday, timeOf, weekStart,
} from '../../time/time'
import { timeCalls, useTimeOwner } from '../../time/owner'
import { timeKeys, useTimeAction } from '../../time/useTime'
import { Cup } from './Cup'
import type { Pick } from './HoursPage'
import css from './HoursPage.module.css'

const orderKey = 'xarp.dayOrder'

function savedOrder(): 'asc' | 'desc' {
  try {
    return localStorage.getItem(orderKey) === 'desc' ? 'desc' : 'asc'
  } catch {
    return 'asc'
  }
}

/**
 * Monday to Friday of one week, plus a weekend day with time on it, and the chosen day's entries below.
 * <c>start</c>: a past day to open first instead of today.
 */
export function Week({ now, running, pick, start }: { now: number; running: boolean; pick: Pick; start?: string }) {
  const { t } = useTranslation()
  const today = companyClock(now).date
  const [first] = useState(() => (start && start <= today ? start : null))
  const [monday, setMonday] = useState(() => weekStart(first ?? today))
  const [day, setDay] = useState(() => first ?? (isWeekend(today) ? addDays(weekStart(today), 4) : today))
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (first) section.current?.scrollIntoView({ block: 'start' })
  }, [first])
  const sunday = addDays(monday, 6)
  const owner = useTimeOwner()
  const view = useQuery({
    queryKey: timeKeys.entries(monday, sunday, owner.person), queryFn: () => timeCalls(owner).entries(monday, sunday),
    placeholderData: keepPreviousData, refetchInterval: running ? 60_000 : false,
  })

  const days = (view.data?.days ?? []).filter((d) => !isWeekend(d.date) || d.worked > 0 || d.date === today || d.date === day)
  const worked = days.reduce((sum, d) => sum + d.worked, 0)
  const recognized = days.reduce((sum, d) => sum + d.recognized, 0)
  const target = days.reduce((sum, d) => sum + d.target, 0)
  const closedThrough = view.data?.closedThrough ?? null
  const thisWeek = monday === weekStart(today)

  function showWeek(next: string, chosen?: string) {
    setMonday(next)
    setDay(chosen ?? (next === weekStart(today) ? (isWeekend(today) ? addDays(next, 4) : today) : next))
  }

  return (
    <section ref={section} className="card" aria-labelledby="week-title">
      <div className={css.head}>
        <div>
          <h2 id="week-title">{t('hours.week.title', { n: isoWeek(monday), from: shortDate(monday), to: shortDate(addDays(monday, 4)) })}</h2>
          <p className="sub">
            {recognized
              ? t('hours.week.subRecognized', { worked: hm(worked + recognized), target: hm(target), recognized: hm(recognized) })
              : t('hours.week.sub', { worked: hm(worked), target: hm(target) })}
          </p>
        </div>
        <span className="spacer" />
        <div className={css.weekNav}>
          <button type="button" className="btn sm ghost" aria-label={t('hours.week.previous')} onClick={() => showWeek(addDays(monday, -7))}>←</button>
          <button type="button" className="btn sm" disabled={thisWeek} onClick={() => showWeek(weekStart(today))}>{t('hours.week.this')}</button>
          <button type="button" className="btn sm ghost" aria-label={t('hours.week.next')} onClick={() => showWeek(addDays(monday, 7))}>→</button>
        </div>
      </div>
      <div className={css.days} style={{ gridTemplateColumns: `repeat(${Math.max(days.length, 5)}, minmax(0, 1fr))` }}>
        {days.map((d) => {
          // Sick and paid leave fill the day as worked time does.
          const counted = d.worked + d.recognized
          const full = d.target > 0 && counted >= d.target
          const absence = isWeekend(d.date) ? undefined : view.data?.absences.find((a) => a.firstDay <= d.date && a.lastDay >= d.date)
          return (
            <button
              key={d.date} type="button" aria-pressed={d.date === day} onClick={() => setDay(d.date)}
              className={[css.dayTile, d.date === today ? css.today : '', d.date === day ? css.chosen : '', isWeekend(d.date) ? css.weekend : ''].join(' ')}
            >
              <span className={css.weekday}>{shortWeekday(d.date)}{d.date === today && <span className={css.todayWord}> · {t('hours.today')}</span>}</span>
              <b>{d.worked ? hm(d.worked) : '—'}</b>
              <span className={css.bar}><i style={{ width: `${d.target ? Math.min(100, (counted / d.target) * 100) : counted ? 100 : 0}%`, background: full ? 'var(--brand)' : undefined }} /></span>
              {absence ? (
                <span className={`pill ${statusPill(absence.status)} ${css.absence}`} title={t(`absence.status.${absence.status}`)}>
                  {t(`absence.kind.${absence.kind}`)}{absence.halfDay && ` ${t('absence.half')}`}
                </span>
              ) : <span className={css.of}>{d.target ? t('hours.of', { target: hm(d.target) }) : ' '}</span>}
            </button>
          )
        })}
      </div>
      <DayList
        key={day} day={day} today={today} now={now} pick={pick} locked={closedThrough !== null && day <= closedThrough}
        entries={view.data?.entries ?? []} worked={view.data?.days.find((d) => d.date === day)?.worked ?? 0}
        onShowDay={(date) => showWeek(weekStart(date), date)}
      />
    </section>
  )
}

type Item = { entry: EntryView; from: string; to: string }

function DayList({ day, today, now, locked, entries, worked, pick, onShowDay }: {
  day: string
  today: string
  now: number
  /** In a closed month: nothing can be added, changed or deleted. */
  locked: boolean
  entries: EntryView[]
  worked: number
  pick: Pick
  onShowDay: (date: string) => void
}) {
  const { t } = useTranslation()
  const owner = useTimeOwner()
  const [order, setOrder] = useState(savedOrder)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const clock = companyClock(now)
  const nowLocal = at(clock.date, clock.time)
  const dayStart = `${day}T00:00:00`
  const dayEnd = `${addDays(day, 1)}T00:00:00`

  // Entries that touch this day, cut to it: work over midnight shows on both days with its own part.
  const items: Item[] = entries
    .filter((entry) => entry.start < dayEnd && (entry.end ?? nowLocal) > dayStart)
    .map((entry) => ({ entry, from: entry.start > dayStart ? entry.start : dayStart, to: (entry.end ?? nowLocal) < dayEnd ? entry.end ?? nowLocal : dayEnd }))
  const work = items.filter((item) => item.entry.kind === 'work')
  const future = day > today

  function flipOrder() {
    const next = order === 'asc' ? 'desc' : 'asc'
    setOrder(next)
    try { localStorage.setItem(orderKey, next) } catch { /* not remembered */ }
  }

  // Gaps of a quarter of an hour or more between items, in time order.
  const rows: ({ kind: 'item'; item: Item } | { kind: 'gap'; minutes: number; key: string })[] = []
  let lastEnd = ''
  for (const item of items) {
    if (lastEnd && minutesBetween(lastEnd, item.from) >= 15) rows.push({ kind: 'gap', minutes: minutesBetween(lastEnd, item.from), key: `gap-${item.entry.id}` })
    rows.push({ kind: 'item', item })
    if (item.to > lastEnd) lastEnd = item.to
  }
  if (order === 'desc') rows.reverse()

  return (
    <>
      <div className={css.dayHead}>
        <div>
          <h3>{longDay(day)}</h3>
          <p className="sub">{work.length ? t('hours.day.sub', { n: work.length, worked: hm(worked) }) : t('hours.day.nothing')}</p>
        </div>
        <span className="spacer" />
        <button type="button" className="btn sm" onClick={flipOrder} title={t('hours.day.orderHint')}>
          {order === 'asc' ? `↓ ${t('hours.day.oldestFirst')}` : `↑ ${t('hours.day.newestFirst')}`}
        </button>
        {!future && !locked && (
          <button type="button" className="btn sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? t('hours.cancel') : `+ ${t('hours.day.add')}`}
          </button>
        )}
      </div>
      {locked && <p className={css.locked}>{t('hours.day.locked')}</p>}
      {adding && !future && !locked && <AddForm day={day} today={today} pick={pick} onShowDay={onShowDay} />}
      <div className={css.list}>
        {rows.length === 0 && !locked && (
          <p className="empty">{day === today && !owner.person ? t('hours.day.emptyToday') : future ? t('hours.day.future') : t('hours.day.empty')}</p>
        )}
        {rows.map((row) => {
          if (row.kind === 'gap') return <div key={row.key} className={css.gap}>{t('hours.day.gap', { time: hm(row.minutes) })}</div>
          const { entry } = row.item
          if (editing === entry.id) return <EditRow key={entry.id} entry={entry} pick={pick} onDone={() => setEditing(null)} />
          if (deleting === entry.id) return <DeleteRow key={entry.id} entry={entry} onDone={() => setDeleting(null)} />
          return (
            <EntryRow
              key={entry.id} item={row.item} day={day} locked={locked}
              onEdit={() => { setEditing(entry.id); setDeleting(null) }}
              onDelete={() => { setDeleting(entry.id); setEditing(null) }}
            />
          )
        })}
      </div>
    </>
  )
}

function EntryRow({ item, day, locked, onEdit, onDelete }: { item: Item; day: string; locked: boolean; onEdit: () => void; onDelete: () => void }) {
  const { t } = useTranslation()
  const { entry } = item
  const isBreak = entry.kind === 'break'
  const label = (local: string) => (dateOf(local) === day ? timeOf(local) : `${shortDate(dateOf(local))} ${timeOf(local)}`)
  const minutes = minutesBetween(item.from, item.to)
  const running = entry.end === null
  return (
    <div className={[css.row, isBreak ? css.breakRow : '', running ? css.live : ''].join(' ')}>
      <span className={css.when}>{label(entry.start)} – {entry.end ? label(entry.end) : t('hours.now')}</span>
      {isBreak ? <i className={css.cup}><Cup /></i> : <i className={css.swatch} style={{ background: taskColor(entry.task?.id) }} />}
      <div className={css.what}>
        <b>{isBreak ? t('hours.break') : entry.task ? taskTitle(entry.task) : t('hours.noTask')}</b>
        <span>{isBreak ? t('hours.breakNote') : [entry.task?.path, entry.note].filter(Boolean).join(' · ')}</span>
      </div>
      <span className={css.duration}>{hm(minutes)}</span>
      <span className={css.rowActions} hidden={locked}>
        <button type="button" className="btn sm ghost" onClick={onEdit} aria-label={isBreak ? t('hours.editBreak') : t('hours.editEntry')} title={isBreak ? t('hours.editBreak') : t('hours.editEntry')}>✎</button>
        <button type="button" className="btn sm ghost" onClick={onDelete} aria-label={isBreak ? t('hours.deleteBreak') : t('hours.deleteEntry')} title={isBreak ? t('hours.deleteBreak') : t('hours.deleteEntry')}>✕</button>
      </span>
    </div>
  )
}

function DeleteRow({ entry, onDone }: { entry: EntryView; onDone: () => void }) {
  const { t } = useTranslation()
  const toast = useToast()
  const calls = timeCalls(useTimeOwner())
  const remove = useTimeAction((id: string) => calls.deleteEntry(id))
  const runningBreak = entry.kind === 'break' && entry.end === null
  const what = `${timeOf(entry.start)} – ${entry.end ? timeOf(entry.end) : t('hours.now')} (${hm(entry.minutes)} h)`
  return (
    <div className={css.confirm} role="alert">
      <p>
        <b>{runningBreak ? t('hours.removeBreak') : entry.kind === 'break' ? t('hours.deleteBreak') : t('hours.deleteEntry')}?</b>{' '}
        {runningBreak ? t('hours.removeBreakNote', { time: timeOf(entry.start) }) : what}
      </p>
      <button
        type="button" className="btn sm primary" disabled={remove.isPending}
        onClick={() => remove.mutate(entry.id, { onSuccess: () => { toast(t('hours.toast.deleted')); onDone() } })}
      >
        {runningBreak ? t('hours.removeBreak') : t('hours.delete')}
      </button>
      <button type="button" className="btn sm" onClick={onDone}>{t('hours.cancel')}</button>
    </div>
  )
}

function EditRow({ entry, pick, onDone }: { entry: EntryView; pick: Pick; onDone: () => void }) {
  const { t } = useTranslation()
  const toast = useToast()
  const isBreak = entry.kind === 'break'
  const running = entry.end === null
  const [task, setTask] = useState<TaskHit | null>(entry.task)
  const [start, setStart] = useState(timeOf(entry.start))
  const [end, setEnd] = useState(entry.end ? timeOf(entry.end) : '')
  const [note, setNote] = useState(entry.note ?? '')
  const calls = timeCalls(useTimeOwner())
  const save = useTimeAction((change: Parameters<typeof api.changeEntry>[1]) => calls.changeEntry(entry.id, change))

  function submit(event: FormEvent) {
    event.preventDefault()
    const startTime = parseTime(start)
    if (!startTime) return toast(t('hours.error.badTime'))
    const date = dateOf(entry.start)
    let until: string | null = null
    if (!running) {
      const endTime = parseTime(end)
      // An entry that already ran over midnight may keep doing so; otherwise the end is on the same day.
      until = endTime && endAt(date, startTime, endTime, !!entry.end && dateOf(entry.end) > date)
      if (!until) return toast(t('hours.error.endBeforeStart'))
    }
    save.mutate(
      { taskId: task?.id ?? null, note: note || null, start: at(date, startTime), end: until, version: entry.version },
      { onSuccess: () => { toast(t('hours.toast.saved')); onDone() } },
    )
  }

  return (
    <form
      className={`${css.editRow} ${isBreak ? css.breakEdit : ''}`} onSubmit={submit} aria-label={isBreak ? t('hours.editBreak') : t('hours.editEntry')}
      onKeyDown={(event) => { if (event.key === 'Escape') onDone() }}
    >
      {isBreak ? (
        <span className={css.breakLabel}><Cup />{t('hours.break')}</span>
      ) : (
        <button
          type="button" className={`input ${css.picker}`}
          onClick={() => pick({ title: t('hours.picker.entry'), start: task?.numberPath.includes('-') ? task.numberPath : '', done: setTask })}
        >
          <i className={css.dot} style={{ background: taskColor(task?.id) }} />
          <span className={css.pickerText}>{task ? taskTitle(task) : t('hours.choose')}</span>
        </button>
      )}
      <label className={css.timeField}>
        <span className="lbl">{t('hours.start')}</span>
        <input className={`input num ${css.time}`} inputMode="numeric" autoComplete="off" maxLength={5} value={start} autoFocus onChange={(event) => setStart(event.target.value)} />
      </label>
      <label className={css.timeField}>
        <span className="lbl">{t('hours.end')}</span>
        <input
          className={`input num ${css.time}`} inputMode="numeric" autoComplete="off" maxLength={5} value={end} disabled={running}
          placeholder={running ? t('hours.now') : 'HH:MM'} onChange={(event) => setEnd(event.target.value)}
        />
      </label>
      {isBreak ? <span className="sub">{t('hours.breakNote')}</span> : (
        <input className="input" autoComplete="off" maxLength={500} value={note} placeholder={t('hours.note')} aria-label={t('hours.note')} onChange={(event) => setNote(event.target.value)} />
      )}
      <button type="submit" className="btn sm primary" disabled={save.isPending}>{t('hours.save')}</button>
      <button type="button" className="btn sm" onClick={onDone}>{t('hours.cancel')}</button>
    </form>
  )
}

function AddForm({ day, today, pick, onShowDay }: { day: string; today: string; pick: Pick; onShowDay: (date: string) => void }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [task, setTask] = useState<TaskHit | null>(null)
  const [date, setDate] = useState(day > today ? today : day)
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('12:00')
  const [note, setNote] = useState('')
  const calls = timeCalls(useTimeOwner())
  const add = useTimeAction((entry: Parameters<typeof api.addEntry>[0]) => calls.addEntry(entry))

  const chooseTask = () => pick({ title: t('hours.picker.entry'), done: setTask })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!task) {
      toast(t('hours.chooseFirst'))
      return chooseTask()
    }
    const startTime = parseTime(start)
    const endTime = parseTime(end)
    if (!startTime || !endTime) return toast(t('hours.error.badTime'))
    const until = endAt(date, startTime, endTime, false)
    if (!until) return toast(t('hours.error.endBeforeStart'))
    add.mutate({ taskId: task.id, note: note || null, start: at(date, startTime), end: until }, {
      onSuccess: () => {
        toast(t('hours.toast.added'))
        // Ready for the next piece of the day: it starts where this one ended.
        setNote('')
        setStart(endTime)
        setEnd('')
        if (date !== day) onShowDay(date)
      },
    })
  }

  return (
    <form className={css.addRow} onSubmit={submit} aria-label={t('hours.day.add')}>
      <button type="button" className={`input ${css.picker}`} onClick={chooseTask} aria-label={t('hours.picker.entry')}>
        <i className={css.dot} style={{ background: taskColor(task?.id) }} />
        <span className={css.pickerText}>{task ? taskTitle(task) : t('hours.choose')}</span>
      </button>
      <label className={css.timeField}>
        <span className="lbl">{t('hours.date')}</span>
        <input className={`input num ${css.date}`} type="date" value={date} max={today} required onChange={(event) => setDate(event.target.value)} />
      </label>
      <label className={css.timeField}>
        <span className="lbl">{t('hours.start')}</span>
        <input className={`input num ${css.time}`} inputMode="numeric" autoComplete="off" maxLength={5} placeholder="HH:MM" value={start} onChange={(event) => setStart(event.target.value)} />
      </label>
      <label className={css.timeField}>
        <span className="lbl">{t('hours.end')}</span>
        <input className={`input num ${css.time}`} inputMode="numeric" autoComplete="off" maxLength={5} placeholder="HH:MM" value={end} onChange={(event) => setEnd(event.target.value)} />
      </label>
      <input className="input" autoComplete="off" maxLength={500} value={note} placeholder={t('hours.noteOptional')} aria-label={t('hours.note')} onChange={(event) => setNote(event.target.value)} />
      <button type="submit" className="btn primary" disabled={add.isPending}>{t('hours.add')}</button>
    </form>
  )
}
