import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { api, type Progress, type TaskHit, type TimerState } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { useToast } from '../../shell/useToast'
import { TaskPicker } from '../../tasks/TaskPicker'
import { taskTitle } from '../../tasks/taskView'
import { TimeOwnerContext } from '../../time/owner'
import { at, companyClock, dateOf, hm, longDay, monthName, shortDate, timeOf } from '../../time/time'
import { timeKeys, useNow, useTimeAction, useTimerState } from '../../time/useTime'
import { MessagePage } from '../MessagePage'
import { PageHeader } from '../PageHeader'
import { Tracker } from './Tracker'
import { Week } from './Week'
import css from './HoursPage.module.css'

/** Opens the task picker; <c>done</c> gets the chosen task. */
export type Pick = (request: { title: string; start?: string; done: (task: TaskHit) => void }) => void

/** Ten minutes without mouse or keys while the timer runs: the person is asked whether that time counts. */
const idleAfter = 10 * 60_000

export function HoursPage() {
  const { t } = useTranslation()
  const state = useTimerState()
  const now = useNow(state.data, state.dataUpdatedAt)
  const [picking, setPicking] = useState<Parameters<Pick>[0] | null>(null)
  const pick: Pick = (request) => setPicking(request)
  const running = state.data?.running ?? null
  const pause = state.data?.break ?? null
  // ?day=2026-12-01 opens that day, as the Validations page does to fix a problem.
  const [params, setParams] = useSearchParams()
  const asked = params.get('day') ?? ''
  const askedDay = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : undefined
  // Admins can open someone else's hours: ?person=<id>, as the Validations page does.
  const me = useMe().data
  const isAdmin = me?.role === 'admin'
  const asking = params.get('person')
  const other = isAdmin && asking && asking !== me?.id ? asking : null
  const users = useQuery({ queryKey: ['users'], queryFn: api.users, enabled: isAdmin })
  const people = (users.data ?? []).filter((u) => u.id !== me?.id && (u.isActive || u.id === other)).sort((a, b) => a.name.localeCompare(b.name))

  // Ctrl+K (or Cmd+K) opens the task picker, as the task field does.
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        document.getElementById('tracker-task')?.click()
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  if (!state.data) {
    return (
      <>
        <PageHeader title={t('nav.hours')} />
        {state.isError
          ? <MessagePage text={t('error.noServer')} action={{ label: t('error.retry'), run: () => void state.refetch() }} />
          : <MessagePage text={t('loading')} />}
      </>
    )
  }
  const clock = companyClock(now)
  const picker = picking && (
    <TaskPicker title={picking.title} start={picking.start} onPick={picking.done} onClose={() => setPicking(null)} />
  )
  const header = (
    <PageHeader title={t('nav.hours')} intro={`${longDay(clock.date)} · ${clock.time}`}>
      <span className="spacer" />
      {isAdmin && me && (
        <label className={css.whose}>
          <span className="lbl">{t('hours.other.whose')}</span>
          <select className="input" value={other ?? ''} onChange={(event) => setParams(event.target.value ? { person: event.target.value } : {})}>
            <option value="">{me.name}</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      )}
      {!other && (
        <button type="button" className="btn sm" onClick={() => document.getElementById('tracker-task')?.click()}>
          {t('hours.searchTasks')} <span className={css.keyHint}>Ctrl K</span>
        </button>
      )}
    </PageHeader>
  )

  if (other) {
    return (
      <>
        {header}
        <OtherHours
          key={other} person={other} name={users.data?.find((u) => u.id === other)?.name ?? ''} now={now} pick={pick} start={askedDay}
        />
        {picker}
      </>
    )
  }

  return (
    <>
      {header}
      <IdleNotice state={state.data} offset={Date.parse(state.data.now) - state.dataUpdatedAt} />
      <Tracker key={running?.id ?? pause?.id ?? 'idle'} state={state.data} now={now} pick={pick} />
      <div className={css.totals}>
        <Tile label={t('hours.today')} progress={state.data.day} extra={liveMinutes(state.data, now)} />
        <Tile label={t('hours.thisWeek')} progress={state.data.week} extra={liveMinutes(state.data, now)} />
        <Tile label={monthName(state.data.today)} progress={state.data.month} extra={liveMinutes(state.data, now)} />
      </div>
      <Week key={askedDay ?? 'today'} now={now} running={!!running} pick={pick} start={askedDay} />
      {picker}
    </>
  )
}

/**
 * An admin looks at someone else's time: the same totals and week, and every change needs a reason that goes into
 * the history. A timer or break the person forgot can be stopped here.
 */
function OtherHours({ person, name, now, pick, start }: { person: string; name: string; now: number; pick: Pick; start?: string }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const state = useQuery({ queryKey: timeKeys.person(person), queryFn: () => api.personState(person), refetchInterval: 30_000 })
  // Their state must not replace your own, so the answer is not handed on.
  const stop = useTimeAction(async () => { await api.personStop(person, null, reason) })
  const running = state.data?.running ?? state.data?.break ?? null
  const since = running && (dateOf(running.start) === companyClock(now).date ? timeOf(running.start) : `${shortDate(dateOf(running.start))} ${timeOf(running.start)}`)

  return (
    <TimeOwnerContext.Provider value={{ person, reason: reason.trim() }}>
      <section className={`card ${css.other}`} aria-label={t('hours.other.title', { name })}>
        <p className={css.otherIntro}>{t('hours.other.intro', { name })}</p>
        <label className={`field ${css.reason}`}>
          <span className="lbl">{t('hours.other.reason')}</span>
          <input
            className="input" autoComplete="off" maxLength={500} value={reason} placeholder={t('hours.other.reasonPlaceholder')}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {running && (
          <div className={css.otherRunning} role="status">
            <span className={css.liveDot} />
            <span>
              {running.kind === 'break'
                ? t('hours.other.onBreak', { name, since })
                : t('hours.other.running', { name, since, task: running.task ? taskTitle(running.task) : t('hours.noTask') })}
            </span>
            <button
              type="button" className="btn sm" disabled={stop.isPending}
              onClick={() => stop.mutate(undefined, { onSuccess: () => toast(t('hours.other.stopped')) })}
            >{t('hours.other.stop')}</button>
          </div>
        )}
      </section>
      {state.data && (
        <div className={css.totals}>
          <Tile label={t('hours.today')} progress={state.data.day} extra={liveMinutes(state.data, now)} />
          <Tile label={t('hours.thisWeek')} progress={state.data.week} extra={liveMinutes(state.data, now)} />
          <Tile label={monthName(state.data.today)} progress={state.data.month} extra={liveMinutes(state.data, now)} />
        </div>
      )}
      <Week key={start ?? 'today'} now={now} running={!!running} pick={pick} start={start} />
    </TimeOwnerContext.Provider>
  )
}

/** Minutes the running timer added since the state was loaded. */
function liveMinutes(state: TimerState, now: number) {
  return state.running ? Math.max(0, Math.floor((now - Date.parse(state.now)) / 60_000)) : 0
}

/** Worked time plus recognized sick and paid leave, against the norm. */
function Tile({ label, progress, extra }: { label: string; progress: Progress; extra: number }) {
  const { t } = useTranslation()
  const counted = progress.worked + progress.recognized + extra
  const left = progress.target - counted
  return (
    <div>
      <span className="lbl">{label}</span>
      <div className={css.value}><b>{hm(counted)}</b><span>{t('hours.of', { target: hm(progress.target) })}</span></div>
      <span className={css.bar}>
        <i style={{ width: `${progress.target ? Math.min(100, (counted / progress.target) * 100) : 0}%`, background: progress.target && left <= 0 ? 'var(--brand)' : undefined }} />
      </span>
      <small>
        {!progress.target ? t('hours.noTarget') : left > 0 ? t('hours.toGo', { time: hm(left) }) : t('hours.over', { time: hm(-left) })}
        {progress.recognized > 0 && ` · ${t('hours.recognized', { time: hm(progress.recognized) })}`}
      </small>
    </div>
  )
}

/** Asks whether time away from the computer counts, after ten minutes without activity while the timer ran. */
function IdleNotice({ state, offset }: { state: TimerState; /** Server clock minus this computer's clock. */ offset: number }) {
  const { t } = useTranslation()
  const toast = useToast()
  const lastActive = useRef(0)
  const [away, setAway] = useState<{ from: number; to: number } | null>(null)
  const running = state.running
  const isRunning = !!running
  const run = useTimeAction((work: () => Promise<unknown>) => work())

  useEffect(() => {
    lastActive.current = Date.now()
    function active() {
      const moment = Date.now()
      if (isRunning && moment - lastActive.current > idleAfter) setAway({ from: lastActive.current, to: moment })
      lastActive.current = moment
    }
    const events = ['pointermove', 'keydown', 'pointerdown', 'scroll'] as const
    for (const name of events) addEventListener(name, active, { passive: true })
    document.addEventListener('visibilitychange', active)
    return () => {
      for (const name of events) removeEventListener(name, active)
      document.removeEventListener('visibilitychange', active)
    }
  }, [isRunning])

  if (!away || !running) return null
  const from = companyClock(away.from + offset)
  const to = companyClock(away.to + offset)

  function removeAway() {
    if (!running?.task) return setAway(null)
    const task = running.task
    const note = running.note
    run.mutate(async () => {
      await api.stop(at(from.date, from.time))
      return api.start({ taskId: task.id, note, start: at(to.date, to.time) })
    }, { onSuccess: () => { setAway(null); toast(t('hours.idle.removed')) } })
  }

  return (
    <div className={css.notice} role="alert">
      <p>{t('hours.idle.text', { time: hm(Math.round((away.to - away.from) / 60_000)), from: from.time })}</p>
      <button type="button" className="btn sm" onClick={() => setAway(null)}>{t('hours.idle.keep')}</button>
      <button type="button" className="btn sm" onClick={removeAway} disabled={run.isPending || !running.task}>{t('hours.idle.remove')}</button>
    </div>
  )
}
