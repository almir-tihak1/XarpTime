import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { api, ApiError, type ReportFilter, type ReportTask, type ReportView, type TaskHit } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { useDebounced } from '../../hooks/useDebounced'
import { formatCount, formatHours } from '../../i18n/format'
import { useToast } from '../../shell/useToast'
import { TaskPicker } from '../../tasks/TaskPicker'
import { taskColor, taskFullName, taskNumber, taskTitle } from '../../tasks/taskView'
import {
  companyClock, dateOf, dateRange, dateWithYear, hm, isoWeek, longDay, monthTitle, shortDate, shortWeekday, timeOf,
} from '../../time/time'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import { Pager } from './Pager'
import { isDate, isMode, modes, periodOf, shift, type Mode, type Period } from './period'
import css from './ReportsPage.module.css'

const reportKeys = {
  all: ['reports'] as const,
  view: (filter: ReportFilter) => ['reports', 'view', filter] as const,
  entries: (filter: ReportFilter, page: number) => ['reports', 'entries', filter, page] as const,
  users: ['reports', 'users'] as const,
}

/** Rows of the task table on one page. */
const taskRows = 10

/**
 * Reports: working time for any period, by person and by task, with every entry. Everyone sees their own time; admins
 * choose a person or Everyone. The period and the filters are in the address, so a report can be opened from a link.
 */
export function ReportsPage() {
  const { t } = useTranslation()
  const me = useMe().data
  const isAdmin = me?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const [today] = useState(() => companyClock(Date.now()).date)
  const [picking, setPicking] = useState(false)

  // The address holds the mode and a day in the period (for Custom: both ends), the person, the task and the note.
  const mode: Mode = isMode(params.get('mode')) ? params.get('mode') as Mode : 'month'
  const anchor = isDate(params.get('from')) ? params.get('from')! : today
  const end = isDate(params.get('to')) ? params.get('to')! : anchor
  const period: Period | null = mode === 'total' ? null : mode === 'custom' ? { from: anchor, to: end } : periodOf(mode, anchor)
  const person = isAdmin ? params.get('person') ?? '' : ''
  const taskId = Number(params.get('task')) || null
  const [noteText, setNoteText] = useState(params.get('note') ?? '')
  const note = useDebounced(noteText.trim(), 300)

  const change = (values: Record<string, string | null>) => setParams(changed(values), { replace: true })

  // Only a settled note is written to the address. The field stays as typed: the report always follows the field.
  useEffect(() => {
    if (note !== (new URLSearchParams(window.location.search).get('note') ?? '')) {
      setParams(changed({ note: note || null }), { replace: true })
    }
  }, [note, setParams])

  const filter: ReportFilter = {
    from: period?.from, to: period?.to, person: person || undefined, task: taskId, note: note || undefined,
  }
  const view = useQuery({ queryKey: reportKeys.view(filter), queryFn: () => api.report(filter), placeholderData: keepPreviousData })
  const users = useQuery({ queryKey: reportKeys.users, queryFn: api.users, enabled: isAdmin })
  const chosenTask = useQuery({ queryKey: ['tasks', 'level', taskId], queryFn: () => api.taskLevel(taskId), enabled: taskId !== null })
  const task: TaskHit | null = taskId === null ? null : chosenTask.data?.node ?? null
  const shown: Period | null = period ?? (view.data ? { from: view.data.from, to: view.data.to } : null)

  function setMode(next: Mode) {
    if (next === 'total') return change({ mode: next, from: null, to: null })
    if (next === 'custom') return change({ mode: next, from: shown?.from ?? today, to: shown?.to ?? today })
    // Switching keeps today in view when today is in the period shown; otherwise the period's first day.
    const day = shown && shown.from <= today && today <= shown.to ? today : shown?.from ?? today
    change({ mode: next, from: day, to: null })
  }

  function move(step: -1 | 1) {
    if (mode === 'total' || !period) return
    const next = shift(mode, period, step)
    change({ from: next.from, to: mode === 'custom' ? next.to : null })
  }

  function setFrom(day: string) {
    if (!isDate(day)) return
    if (mode === 'custom') change({ from: day, to: end < day ? day : end })
    else if (mode === 'total') change({ mode: 'custom', from: day, to: today < day ? day : today })
    else change({ from: day })
  }

  function setTo(day: string) {
    if (!isDate(day)) return
    const from = shown?.from ?? day
    change({ mode: 'custom', from: from > day ? day : from, to: day })
  }

  const others = (users.data ?? []).filter((u) => u.id !== me?.id && (u.isActive || u.id === person)).sort((a, b) => a.name.localeCompare(b.name))
  const whoLabel = !isAdmin || !person ? '' : person === 'all' ? t('reports.everyone') : users.data?.find((u) => u.id === person)?.name ?? ''
  const label = shown ? periodLabel(mode, shown, t) + (whoLabel ? ` · ${whoLabel}` : '') : ''

  return (
    <>
      <PageHeader title={t('nav.reports')} intro={isAdmin ? t('reports.introAdmin') : t('reports.intro')} />
      <section className={`card ${css.filters}`} aria-label={t('reports.filters')}>
        <div className={css.row}>
          <div className="seg" role="group" aria-label={t('reports.period')}>
            {modes.map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>{t(`reports.mode.${m}`)}</button>
            ))}
          </div>
          <div className={css.nav}>
            <button type="button" className="btn sm ghost" aria-label={t('reports.previous')} disabled={mode === 'total'} onClick={() => move(-1)}>←</button>
            <label className={css.date}>
              <span>{t('reports.from')}</span>
              <input className="input num" type="date" value={shown?.from ?? ''} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className={css.date}>
              <span>{t('reports.to')}</span>
              <input className="input num" type="date" value={shown?.to ?? ''} onChange={(event) => setTo(event.target.value)} />
            </label>
            <button type="button" className="btn sm ghost" aria-label={t('reports.next')} disabled={mode === 'total'} onClick={() => move(1)}>→</button>
            <button
              type="button" className="btn sm"
              onClick={() => change({ mode: mode === 'custom' || mode === 'total' ? 'day' : mode, from: today, to: null })}
            >{t('reports.today')}</button>
          </div>
        </div>
        <div className={css.row}>
          {isAdmin && me && (
            <label className="field">
              <span className="lbl">{t('reports.person')}</span>
              <select className={`input ${css.select}`} value={person} onChange={(event) => change({ person: event.target.value || null })}>
                <option value="">{me.name}</option>
                {others.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                <option value="all">{t('reports.everyone')}</option>
              </select>
            </label>
          )}
          <div className="field">
            <span className="lbl" id="report-task">{t('reports.task')}</span>
            <div className={css.taskField}>
              <button
                type="button" className={`input ${css.taskButton}`} aria-labelledby="report-task" title={task ? taskFullName(task) : undefined}
                onClick={() => setPicking(true)}
              >
                <i className={css.dot} style={{ background: task ? taskColor(task.id) : 'var(--line-strong)' }} />
                <span>{taskId === null ? t('reports.allTasks') : task ? taskFullName(task) : '…'}</span>
              </button>
              {taskId !== null && (
                <button type="button" className="btn sm ghost" aria-label={t('reports.clearTask')} title={t('reports.clearTask')} onClick={() => change({ task: null })}>✕</button>
              )}
            </div>
          </div>
          <label className={`field ${css.note}`}>
            <span className="lbl">{t('reports.note')}</span>
            <input
              className={`input ${css.select}`} type="search" value={noteText} maxLength={100} autoComplete="off"
              placeholder={t('reports.notePlaceholder')} onChange={(event) => setNoteText(event.target.value)}
            />
          </label>
        </div>
      </section>

      {view.data ? (
        <Report
          view={view.data} filter={filter} label={label} whoLabel={whoLabel} isAdmin={isAdmin}
          filtered={taskId !== null || !!note} everyone={person === 'all'}
        />
      ) : view.isError ? (
        <MessagePage text={problemText(view.error, t)} action={{ label: t('error.retry'), run: () => void view.refetch() }} />
      ) : <MessagePage text={t('loading')} />}

      {picking && (
        <TaskPicker
          title={t('reports.chooseTask')} forFilter onClose={() => setPicking(false)}
          onPick={(picked) => change({ task: String(picked.id) })}
        />
      )}
    </>
  )
}

/**
 * The address with these values set (or, for null, removed). Read from the address itself: the router renders a
 * change a moment later, so two quick changes made from its copy would undo each other.
 */
function changed(values: Record<string, string | null>): URLSearchParams {
  const next = new URLSearchParams(window.location.search)
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value)
    else next.delete(key)
  }
  return next
}

type T = ReturnType<typeof useTranslation>['t']

function periodLabel(mode: Mode, period: Period, t: T): string {
  switch (mode) {
    case 'day': return longDay(period.from)
    case 'week': return t('reports.label.week', { n: isoWeek(period.from), from: shortDate(period.from), to: dateWithYear(period.to) })
    case 'month': return monthTitle(period.from)
    case 'year': return period.from.slice(0, 4)
    case 'total': return t('reports.label.total', { range: dateRange(period.from, period.to) })
    case 'custom': return dateRange(period.from, period.to)
  }
}

function problemText(error: unknown, t: T): string {
  if (error instanceof ApiError && error.status === 400) return t('reports.error.dates')
  if (error instanceof ApiError && error.status === 404) return t('reports.error.person')
  return t('error.noServer')
}

/** The main task the task is under, such as Acme GmbH, and the names between it and the task. */
function placeOf(task: TaskHit): { main: string; between: string } {
  if (!task.path) return { main: task.name, between: '' }
  const [main, ...rest] = task.path.split(' › ')
  return { main, between: rest.join(' › ') }
}

function Report({ view, filter, label, whoLabel, isAdmin, filtered, everyone }: {
  view: ReportView; filter: ReportFilter; label: string; whoLabel: string; isAdmin: boolean; filtered: boolean; everyone: boolean
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const { total, target, recognized } = view
  const share = (minutes: number) => (total > 0 ? `${Math.round((minutes / total) * 100)} %` : '—')
  const diff = target === null || target === undefined ? 0 : total + (recognized ?? 0) - target
  // A new period or filter starts both tables on their first page.
  const shownKey = JSON.stringify(filter)

  function copy() {
    const lines = view.tasks.map((row) => {
      const place = row.task ? placeOf(row.task) : { main: t('reports.noTask'), between: '' }
      return [place.main, row.task ? taskNumber(row.task) : '', row.task?.name ?? '', `${formatHours(row.minutes)} h`].join('\t')
    })
    const text = [`Xarp Tec · ${label}`, ...lines, `${t('reports.total')}\t\t\t${formatHours(total)} h`].join('\n')
    navigator.clipboard.writeText(text).then(() => toast(t('reports.copied')), () => toast(t('reports.copyBlocked')))
  }

  return (
    <>
      <h2 className={css.label}>{label}</h2>
      <div className={css.kpis}>
        <div>
          <span className="lbl">{t('reports.total')}</span>
          <b>{hm(total)}</b>
          <small>{t('reports.decimal', { h: formatHours(total) })}</small>
        </div>
        <div>
          <span className="lbl">{t('reports.entries')}</span>
          <b>{formatCount(view.entries)}</b>
          <small>{t('reports.tasks', { count: view.tasks.length })}</small>
        </div>
        <div>
          <span className="lbl">{t('reports.days')}</span>
          <b>{formatCount(view.days)}</b>
          <small>{view.days > 0 ? t('reports.average', { time: hm(total / view.days) }) : '—'}</small>
        </div>
        {target !== null && target !== undefined ? (
          <div>
            <span className="lbl">{t('reports.target')}</span>
            <b>{hm(target)}</b>
            <small>
              {diff > 0 ? t('reports.above', { time: hm(diff) }) : diff < 0 ? t('reports.below', { time: hm(-diff) }) : t('reports.onTarget')}
              {recognized ? ` · ${t('reports.withRecognized', { time: hm(recognized) })}` : ''}
            </small>
          </div>
        ) : (
          <div>
            <span className="lbl">{t('reports.people')}</span>
            <b>{formatCount(view.people.length)}</b>
            <small>{whoLabel || t('reports.you')}</small>
          </div>
        )}
      </div>

      {view.people.length > 1 && (
        <section className="card" aria-labelledby="report-people">
          <h2 id="report-people" className={css.cardTitle}>{t('reports.byPerson')}</h2>
          <div className={css.tableWrap}>
            <table className={css.table}>
              <thead>
                <tr>
                  <th scope="col">{t('reports.col.person')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.entries')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.hours')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.decimal')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.share')}</th>
                </tr>
              </thead>
              <tbody>
                {view.people.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">{p.name}</th>
                    <td className={css.number}>{formatCount(p.entries)}</td>
                    <td className={`${css.number} num`}>{hm(p.minutes)}</td>
                    <td className={`${css.number} num`}>{formatHours(p.minutes)}</td>
                    <td className={css.number}>{share(p.minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <Tasks key={`tasks:${shownKey}`} rows={view.tasks} total={total} entries={view.entries} share={share} filtered={filtered} copy={isAdmin ? copy : null} />
      <Entries key={`entries:${shownKey}`} filter={filter} count={view.entries} withNames={everyone || view.people.length > 1} filtered={filtered} />
    </>
  )
}

function Tasks({ rows, total, entries, share, filtered, copy }: {
  rows: ReportTask[]; total: number; entries: number; share: (minutes: number) => string; filtered: boolean; copy: (() => void) | null
}) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const pages = Math.max(1, Math.ceil(rows.length / taskRows))
  const current = Math.min(page, pages)
  const shown = rows.slice((current - 1) * taskRows, current * taskRows)

  return (
    <section className="card" aria-labelledby="report-tasks">
      <div className={css.cardHead}>
        <h2 id="report-tasks" className={css.cardTitle}>{t('reports.byTask')}</h2>
        <span className="spacer" />
        {copy && <button type="button" className="btn sm" disabled={rows.length === 0} onClick={copy}>{t('reports.copy')}</button>}
      </div>
      {rows.length === 0 ? <p className="empty">{filtered ? t('reports.empty.filtered') : t('reports.empty.none')}</p> : (
        <>
          <div className={css.tableWrap}>
            <table className={css.table}>
              <thead>
                <tr>
                  <th scope="col">{t('reports.col.main')}</th>
                  <th scope="col">{t('reports.col.number')}</th>
                  <th scope="col">{t('reports.col.task')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.entries')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.hours')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.decimal')}</th>
                  <th scope="col" className={css.number}>{t('reports.col.share')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const place = row.task ? placeOf(row.task) : null
                  return (
                    <tr key={row.task?.id ?? 'none'}>
                      <td>
                        <span className={css.withDot}>
                          <i className={css.dot} style={{ background: taskColor(row.task?.id) }} />
                          {place ? place.main : <span className={css.muted}>{t('reports.noTask')}</span>}
                        </span>
                      </td>
                      <td className={`num ${css.nowrap}`}>{row.task ? taskNumber(row.task) || '—' : '—'}</td>
                      <td>
                        {row.task?.path ? row.task.name : ''}
                        {place?.between && <span className={css.sub}>{place.between}</span>}
                      </td>
                      <td className={css.number}>{formatCount(row.entries)}</td>
                      <td className={`${css.number} num`}>{hm(row.minutes)}</td>
                      <td className={`${css.number} num`}>{formatHours(row.minutes)}</td>
                      <td className={css.number}>{share(row.minutes)}</td>
                    </tr>
                  )
                })}
                <tr className={css.totalRow}>
                  <td />
                  <td />
                  <th scope="row">{t('reports.total')}</th>
                  <td className={css.number}>{formatCount(entries)}</td>
                  <td className={`${css.number} num`}>{hm(total)}</td>
                  <td className={`${css.number} num`}>{formatHours(total)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          <Pager page={current} count={rows.length} perPage={taskRows} onPage={setPage} />
        </>
      )}
    </section>
  )
}

function Entries({ filter, count, withNames, filtered }: { filter: ReportFilter; count: number; withNames: boolean; filtered: boolean }) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const list = useQuery({
    queryKey: reportKeys.entries(filter, page), queryFn: () => api.reportEntries(filter, page), placeholderData: keepPreviousData,
  })
  const data = list.data

  return (
    <section className="card" aria-labelledby="report-entries">
      <div className={css.cardHead}>
        <div>
          <h2 id="report-entries" className={css.cardTitle}>{t('reports.entriesTitle')}</h2>
          {count > 0 && <p className="sub">{t('reports.entriesSub', { count, n: formatCount(count) })}</p>}
        </div>
      </div>
      {!data ? <p className="empty">{list.isError ? t('error.noServer') : t('loading')}</p>
        : data.count === 0 ? <p className="empty">{filtered ? t('reports.empty.filtered') : t('reports.empty.none')}</p> : (
          <>
            <div className={css.tableWrap} aria-busy={list.isFetching}>
              <table className={css.table}>
                <thead>
                  <tr>
                    <th scope="col">{t('reports.col.date')}</th>
                    {withNames && <th scope="col">{t('reports.col.person')}</th>}
                    <th scope="col">{t('reports.col.time')}</th>
                    <th scope="col">{t('reports.col.task')}</th>
                    <th scope="col">{t('reports.col.note')}</th>
                    <th scope="col" className={css.number}>{t('reports.col.hours')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((entry) => {
                    const day = dateOf(entry.start)
                    return (
                      <tr key={entry.id}>
                        <td className={`num ${css.nowrap}`} title={longDay(day)}>{`${shortWeekday(day).split(' ')[0]} ${dateWithYear(day)}`}</td>
                        {withNames && <td className={css.nowrap}>{entry.personName}</td>}
                        <td className={`num ${css.nowrap}`}>
                          {timeOf(entry.start)}–{entry.end ? timeOf(entry.end) : t('reports.now')}
                          {entry.end && dateOf(entry.end) !== day && <sup className={css.muted}> +1</sup>}
                        </td>
                        <td>
                          {entry.task ? (
                            <>
                              <span className={css.withDot}>
                                <i className={css.dot} style={{ background: taskColor(entry.task.id) }} />
                                {taskTitle(entry.task)}
                              </span>
                              {entry.task.path && <span className={css.sub}>{entry.task.path}</span>}
                            </>
                          ) : <span className={css.muted}>{t('reports.noTask')}</span>}
                        </td>
                        <td className={css.noteCell}>{entry.note || <span className={css.muted}>—</span>}</td>
                        <td className={`${css.number} num`}>{hm(entry.minutes)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} count={data.count} perPage={data.pageSize} onPage={setPage} />
          </>
        )}
    </section>
  )
}
